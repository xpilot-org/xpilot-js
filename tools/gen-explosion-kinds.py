#!/usr/bin/env python3
"""Generates the 0.5.24 per-object explosion heads (GPL, generated here; numpy + ffmpeg). Run from the repo root:
    python3 tools/gen-explosion-kinds.py
- explode.cannon.{1,2}: a sharp metallic crack / clank (inharmonic struck-metal partials over a short noise crack) with a scatter of
  debris ticks, ~0.9 s. The lingering rumble is not baked in: the engine adds a size-scaled rumble tail at play time (cannon ~2-3 s).
- explode.small.{1,2}: a light pop for mines, objects, asteroids and balls, ~0.3 s (engine tail ~0.5-1 s).
Player-ship explosions keep ship.explode.{1,2} (tools/gen-explosion-big.py) plus the longest engine tail (~4-6 s)."""
import numpy as np, wave, subprocess, os
sr = 48000
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, "client/public/audio/vector-arcade") + "/"
def write(name, x, peak_db):
    x = x - np.mean(x); fi = int(0.001 * sr); x[:fi] *= np.linspace(0, 1, fi); fo = int(0.03 * sr); x[-fo:] *= np.linspace(1, 0, fo)
    x *= 10 ** (peak_db / 20) / np.abs(x).max()
    p = "/tmp/" + name + ".wav"; w = wave.open(p, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
    w.writeframes((x * 32767).astype(np.int16).tobytes()); w.close()
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", p, "-c:a", "libopus", "-b:a", "64k", "-ar", "48000", "-ac", "1", D + name + ".ogg"], check=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", p, "-c:a", "libmp3lame", "-b:a", "96k", "-ar", "48000", "-ac", "1", D + name + ".mp3"], check=True)
    print(name, round(len(x) / sr, 3), "s")
def band(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / sr); X[(f < lo) | (f > hi)] = 0; return np.fft.irfft(X, len(x))
def cannon(seed, base):
    rng = np.random.default_rng(seed); N = int(0.9 * sr); t = np.arange(N) / sr; x = np.zeros(N)
    crack = band(rng.standard_normal(N), 1500, 9000) * np.exp(-t / 0.012); x += 1.0 * crack
    for k, (r, a, d) in enumerate([(1.0, 1.0, 0.22), (2.32, 0.7, 0.16), (3.71, 0.5, 0.11), (5.18, 0.35, 0.07), (0.53, 0.6, 0.30)]):
        x += 0.45 * a * np.sin(2 * np.pi * base * r * t + rng.uniform(0, 6.28)) * np.exp(-t / d)
    x += 0.9 * np.sin(2 * np.pi * 95 * t * (1 - 0.3 * t)) * np.exp(-t / 0.14)   # body thump
    for _ in range(28):   # debris ticks, thinning out
        s = int(sr * (0.05 + rng.exponential(0.22))); n = int(sr * rng.uniform(0.004, 0.012))
        if s + n >= N: continue
        tick = band(rng.standard_normal(n), 2000, 7000) * np.exp(-np.arange(n) / (n / 4)); x[s:s + n] += rng.uniform(0.05, 0.25) * tick
    return x
def small(seed, f0):
    rng = np.random.default_rng(seed); N = int(0.32 * sr); t = np.arange(N) / sr
    pop = band(rng.standard_normal(N), 600, 4000) * np.exp(-t / 0.035)
    thump = np.sin(2 * np.pi * f0 * t * (1 - 0.8 * t)) * np.exp(-t / 0.05)
    fizz = band(rng.standard_normal(N), 3000, 9000) * np.exp(-t / 0.09) * 0.15
    return pop + 0.9 * thump + fizz
write("explode.cannon.1", cannon(11, 523), -3.0)
write("explode.cannon.2", cannon(23, 587), -3.0)
write("explode.small.1", small(5, 210), -5.0)
write("explode.small.2", small(9, 250), -5.0)
