#!/usr/bin/env python3
"""Generates the 0.5.26 sound palette (GPL-2.0-only, generated here; numpy + ffmpeg). Run from the repo root:
    python3 tools/gen-palette.py
Fills the classic server sound set (weapons, hits, devices, ball, round end) and the client game-state cues (respawn, ball lost,
alerts). Each cue is short, mono, and peak-normalized; tools/normalize-audio.py then sets the loudness."""
import numpy as np, wave, subprocess, os
sr = 48000
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, "client/public/audio/vector-arcade") + "/"
rng = np.random.default_rng(526)
def T(d): return np.arange(int(d * sr)) / sr
def band(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / sr); X[(f < lo) | (f > hi)] = 0; return np.fft.irfft(X, len(x))
def sweep(f0, f1, d, curve=1.0):
    t = T(d); f = f0 + (f1 - f0) * (t / d) ** curve; return np.sin(2 * np.pi * np.cumsum(f) / sr)
def env(d, a=0.003, tau=0.08):
    t = T(d); return (1 - np.exp(-t / a)) * np.exp(-t / tau)
def tone(f, d, tau=0.12, h=(1, 0.3, 0.1)):
    t = T(d); return sum(a * np.sin(2 * np.pi * f * (k + 1) * t) for k, a in enumerate(h)) * env(d, 0.004, tau)
def cat(*parts, gap=0.0):
    out = np.zeros(0)
    for p in parts: out = np.concatenate([out, p, np.zeros(int(gap * sr))])
    return out
def mix(n, *layers):
    out = np.zeros(int(n * sr))
    for at, x in layers: i = int(at * sr); out[i:i + len(x)] += x[:len(out) - i]
    return out
def write(name, x, peak_db=-3.0):
    x = x - np.mean(x); fi = int(0.0015 * sr); x[:fi] *= np.linspace(0, 1, fi); fo = min(len(x) // 4, int(0.03 * sr)); x[-fo:] *= np.linspace(1, 0, fo)
    x *= 10 ** (peak_db / 20) / (np.abs(x).max() + 1e-12)
    p = "/tmp/" + name + ".wav"; w = wave.open(p, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
    w.writeframes((x * 32767).astype(np.int16).tobytes()); w.close()
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", p, "-c:a", "libopus", "-b:a", "64k", "-ar", "48000", "-ac", "1", D + name + ".ogg"], check=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", p, "-c:a", "libmp3lame", "-b:a", "96k", "-ar", "48000", "-ac", "1", D + name + ".mp3"], check=True)
    print(name, round(len(x) / sr, 3), "s")
N = lambda d: rng.standard_normal(int(d * sr))
# weapons
write("weapon.missile", band(N(0.4), 500, 4000) * env(0.4, 0.03, 0.12) * (0.4 + sweep(300, 900, 0.4) * 0.0 + 0.6) + 0.5 * sweep(180, 520, 0.4, 0.6) * env(0.4, 0.01, 0.1))
write("weapon.laser", sweep(2400, 380, 0.18, 0.5) * env(0.18, 0.002, 0.07) + 0.4 * sweep(4800, 760, 0.18, 0.5) * env(0.18, 0.002, 0.04))
write("weapon.cannon", sweep(220, 70, 0.22, 0.4) * env(0.22, 0.002, 0.06) + 0.6 * band(N(0.22), 300, 2500) * env(0.22, 0.001, 0.02))
write("weapon.nuke", mix(0.9, (0, sweep(40, 160, 0.9, 1.5) * env(0.9, 0.2, 0.5)), (0, band(N(0.9), 60, 600) * env(0.9, 0.3, 0.4) * 0.7)))
# hits
write("ship.hit", band(N(0.16), 400, 5000) * env(0.16, 0.001, 0.03) + 0.8 * sweep(260, 120, 0.16) * env(0.16, 0.002, 0.04))
write("mine.drop", cat(tone(330, 0.09, 0.03, (1, 0.5)), tone(220, 0.12, 0.04, (1, 0.5)), gap=0.015))
# ball
write("ball.connect", mix(0.28, (0, band(N(0.02), 2000, 8000) * env(0.02, 0.0005, 0.004)), (0.02, sweep(440, 880, 0.24, 0.7) * env(0.24, 0.005, 0.1))))
write("ball.drop", sweep(660, 300, 0.26, 0.7) * env(0.26, 0.004, 0.1))
write("ball.lost", cat(tone(523.3, 0.16, 0.1), tone(415.3, 0.16, 0.1), tone(349.2, 0.3, 0.18), gap=0.0))
# devices
write("device.on", sweep(300, 1200, 0.22, 0.8) * env(0.22, 0.01, 0.12))
write("device.off", sweep(1200, 300, 0.22, 0.8) * env(0.22, 0.01, 0.12))
write("device.ecm", band(N(0.4), 800, 6000) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 28 * T(0.4)))) * env(0.4, 0.01, 0.18) + 0.4 * sweep(900, 600, 0.4) * env(0.4, 0.01, 0.15))
t6 = T(0.6); write("device.warp", sweep(200, 1800, 0.6, 1.2) * np.sin(np.pi * t6 / 0.6) * (0.7 + 0.3 * np.sin(2 * np.pi * 9 * t6)) + 0.3 * band(N(0.6), 1000, 6000) * np.sin(np.pi * t6 / 0.6))
write("device.fail", np.sign(np.sin(2 * np.pi * 140 * T(0.3))) * 0.5 * env(0.3, 0.005, 0.15) + 0.3 * np.sin(2 * np.pi * 147 * T(0.3)) * env(0.3, 0.005, 0.15))
# round end and alerts
write("round.win", cat(tone(523.3, 0.14, 0.12), tone(659.3, 0.14, 0.12), tone(784.0, 0.14, 0.12), tone(1046.5, 0.5, 0.25)))
write("round.draw", cat(tone(587.3, 0.22, 0.15), tone(587.3, 0.4, 0.22), gap=0.05))
write("hud.alert", cat(tone(988, 0.12, 0.05, (1, 0.2)), tone(988, 0.12, 0.05, (1, 0.2)), gap=0.07))
t5 = T(0.55); write("ship.respawn", sum(np.sin(2 * np.pi * f * t5) * env(0.55, 0.05 + k * 0.03, 0.25) for k, f in enumerate([523.3, 784.0, 1046.5, 1568.0])) * (1 - np.exp(-t5 / 0.08)))
