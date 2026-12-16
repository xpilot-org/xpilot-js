#!/usr/bin/env python3
"""Loudness normalization for the audio packs (0.5.27). Every pack asset is brought to one loudness target. The mix balance lives in
pack.json token gains, which this script compensates so the game sounds the same after normalizing.

Loudness metric: "active RMS", the RMS (dBFS) of the 50 ms windows within 30 dB of the file's loudest window. Integrated LUFS
needs 400 ms gating blocks, and most of our cues are shorter than that. Peaks are kept at or below PEAK_MAX.

  python3 tools/normalize-audio.py           # normalize files outside the tolerance, compensate gains, write loudness.json
  python3 tools/normalize-audio.py --check   # CI: exit 1 if any asset is off target or loudness.json is stale (needs ffmpeg + numpy)
"""
import json, os, subprocess, sys, numpy as np
TARGET, TOL, PEAK_MAX = -16.0, 1.0, -1.0
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO = os.path.join(ROOT, "client/public/audio")
def decode(p):
    r = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", p, "-f", "f32le", "-ac", "1", "-ar", "48000", "-"], capture_output=True, check=True)
    return np.frombuffer(r.stdout, dtype=np.float32)
def measure(x):
    w = 2400; n = max(1, len(x) // w); win = x[:n * w].reshape(n, w) if len(x) >= w else x.reshape(1, -1)
    r = 10 * np.log10(np.mean(win.astype(np.float64) ** 2, axis=1) + 1e-12); act = win[r >= r.max() - 30]
    return round(float(10 * np.log10(np.mean(act.astype(np.float64) ** 2) + 1e-12)), 2), round(float(20 * np.log10(np.abs(x).max() + 1e-12)), 2)
def encode(x, ogg):
    tmp = ogg + ".wav"; import wave
    w = wave.open(tmp, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(48000); w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes()); w.close()
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", tmp, "-c:a", "libopus", "-b:a", "64k", "-ar", "48000", "-ac", "1", ogg], check=True)
    mp3 = ogg[:-4] + ".mp3"
    if os.path.exists(mp3): subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", tmp, "-c:a", "libmp3lame", "-b:a", "96k", "-ar", "48000", "-ac", "1", mp3], check=True)
    os.remove(tmp)
def main(check):
    report, bad = {}, []
    for pack in sorted(os.listdir(AUDIO)):
        d = os.path.join(AUDIO, pack); pj = os.path.join(d, "pack.json")
        if not os.path.isfile(pj): continue
        manifest = json.load(open(pj)); used = sorted({s for t in manifest["tokens"].values() for s in t["srcs"]})
        changed = False; delta = {}
        for src in used:
            p = os.path.join(d, src); x = decode(p); rms, peak = measure(x)
            if abs(rms - TARGET) > TOL and not check:
                g = min(TARGET - rms, PEAK_MAX - peak)   # never push peaks past PEAK_MAX
                if abs(g) > 0.05:
                    encode(x * 10 ** (g / 20), p); x = decode(p); rms2, peak = measure(x)
                    delta[src] = rms - rms2
                    print(f"{pack}/{src}: {rms:+.1f} -> {rms2:+.1f} dB (peak {peak:+.1f})"); rms = rms2; changed = True
            report[f"{pack}/{src}"] = {"rms": rms, "peak": peak, "bytes": os.path.getsize(p)}
            if abs(rms - TARGET) > TOL and peak < PEAK_MAX - 0.5: bad.append(f"{pack}/{src}: active RMS {rms} dBFS, target {TARGET}±{TOL}")
            if peak > PEAK_MAX + 0.6: bad.append(f"{pack}/{src}: peak {peak} dBFS > {PEAK_MAX}")
        for t in manifest["tokens"].values():   # same output level as before: the token gain absorbs the (mean) file change of its variants
            ds = [delta.get(x, 0.0) for x in t["srcs"]]
            if ds and any(ds): t["gain"] = round(t.get("gain", 1) * 10 ** (sum(ds) / len(ds) / 20), 3)
        if changed: json.dump(manifest, open(pj, "w"), indent=2); open(pj, "a").write("\n")
    out = os.path.join(AUDIO, "loudness.json"); doc = {"target_rms_dbfs": TARGET, "tolerance_db": TOL, "peak_max_dbfs": PEAK_MAX, "assets": report}
    if check:
        try: old = json.load(open(out))
        except Exception: old = {}
        if {k: v["bytes"] for k, v in old.get("assets", {}).items()} != {k: v["bytes"] for k, v in report.items()}: bad.append("loudness.json is stale: run python3 tools/normalize-audio.py")
    else: json.dump(doc, open(out, "w"), indent=2); open(out, "a").write("\n")
    for b in bad: print("FAIL", b)
    print(f"{len(report)} assets, {len(bad)} problems"); return 1 if (check and bad) else 0
if __name__ == "__main__": sys.exit(main("--check" in sys.argv))
