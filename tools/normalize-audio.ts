// Measure or normalize all pack assets. Use bun tools/normalize-audio.ts [--check] with FFmpeg on PATH.
import { readdir } from "node:fs/promises";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AudioPackManifest } from "../client/src/audio";

const audioDir = join(import.meta.dir, "../client/public/audio");
const sampleRate = 48_000;
const target = -16;
const tolerance = 1;
const peakMax = -1;
const encodePeak = -1.22; // Leave room for decoder differences at the ceiling.

type Audio = { channels: number; samples: Float32Array };
type Levels = { rms: number; peak: number };
type Measurement = Levels & { bytes: number; sha256: string };
type Asset = Measurement & { mp3: Measurement };
type Update = { path: string; before: Uint8Array; after: Uint8Array };

function ffmpeg(args: string[], input: Uint8Array, operation: string) {
  const result = Bun.spawnSync(["ffmpeg", "-nostdin", "-loglevel", "error", ...args], { stdin: input });
  if (result.exitCode !== 0) throw new Error(`${operation}: ${result.stderr.toString().trim() || `FFmpeg exited ${result.exitCode}`}`);
  return result.stdout;
}

function decode(bytes: Uint8Array, path: string): Audio {
  // WAV framing carries the channel count, so peak checks include each source channel.
  const wave = ffmpeg(["-i", "pipe:0", "-map", "0:a:0", "-ar", String(sampleRate), "-c:a", "pcm_f32le", "-f", "wav", "pipe:1"], bytes, `decode ${path}`);
  const view = new DataView(wave.buffer, wave.byteOffset, wave.byteLength);
  let channels = 0;
  for (let offset = 12; offset + 8 <= wave.length;) {
    const id = String.fromCharCode(...wave.subarray(offset, offset + 4));
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (id === "fmt " && length >= 16 && start + length <= wave.length) channels = view.getUint16(start + 2, true);
    if (id === "data") {
      const pcm = wave.slice(start, start + Math.min(length, wave.length - start));
      if (channels > 0 && pcm.length > 0 && pcm.length % (channels * 4) === 0) {
        return { channels, samples: new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4) };
      }
      break;
    }
    offset = start + length + length % 2;
  }
  throw new Error(`decode ${path}: FFmpeg did not emit usable PCM`);
}

function measure({ channels, samples }: Audio): Levels {
  const windowSamples = sampleRate * channels / 20;
  const windows = [];
  let peak = 0, maxMean = 0;
  for (let start = 0; start < samples.length; start += windowSamples) {
    const count = Math.min(windowSamples, samples.length - start);
    let sum = 0;
    for (let i = start; i < start + count; i++) {
      peak = Math.max(peak, Math.abs(samples[i]));
      sum += samples[i] ** 2;
    }
    const mean = sum / count;
    windows.push({ sum, count, mean });
    maxMean = Math.max(maxMean, mean);
  }
  if (!(peak > 0) || !Number.isFinite(peak)) throw new Error("decoded audio is silent or invalid");
  let sum = 0, count = 0;
  for (const window of windows) {
    if (window.mean >= maxMean / 1_000) { sum += window.sum; count += window.count; }
  }
  return { rms: 10 * Math.log10(sum / count), peak: 20 * Math.log10(peak) };
}

function meetsTarget({ rms, peak }: Levels) {
  return peak <= peakMax && (Math.abs(rms - target) <= tolerance || (rms < target - tolerance && peak >= peakMax - 0.5));
}

function encode(audio: Audio, gain: number, path: string) {
  const factor = 10 ** (gain / 20);
  const scaled = audio.samples.map(value => value * factor);
  const mp3 = path.endsWith(".mp3");
  // A seekable file lets FFmpeg write MP3 encoder delay and padding metadata.
  const temp = mkdtempSync(join(tmpdir(), "xpilot-audio-"));
  const output = join(temp, mp3 ? "sample.mp3" : "sample.ogg");
  try {
    ffmpeg([
      "-f", "f32le", "-ac", String(audio.channels), "-ar", String(sampleRate), "-i", "pipe:0",
      "-c:a", mp3 ? "libmp3lame" : "libopus", "-b:a", mp3 ? "96k" : "64k", "-fflags", "+bitexact", output,
    ], new Uint8Array(scaled.buffer), `encode ${path}`);
    return readFileSync(output);
  } finally {
    rmSync(temp, { recursive: true });
  }
}

function report(bytes: Uint8Array, { rms, peak }: Levels): Measurement {
  return {
    rms: Number(rms.toFixed(2)), peak: Number(peak.toFixed(2)), bytes: bytes.length,
    sha256: Bun.CryptoHasher.hash("sha256", bytes, "hex"),
  };
}

function readFile(path: string) { return Bun.file(path).bytes(); }
function json(value: unknown) { return new TextEncoder().encode(JSON.stringify(value, null, 2) + "\n"); }

async function inspect(path: string, check: boolean, updates: Update[], problems: string[]) {
  const before = await readFile(path);
  const audio = decode(before, path);
  const initial = measure(audio);
  if (meetsTarget(initial)) return { measurement: report(before, initial), delta: 0 };
  const correction = (levels: Levels) => Math.min(target - levels.rms, encodePeak - levels.peak);
  let gain = correction(initial);
  let levels = initial;
  // Codec peaks jump with gain (a peak-limited Opus file went -1.44 → -0.94 dBFS for +0.1 dB), so once one gain is known to be too
  // quiet and one too loud, bisect between them instead of stepping past the window again.
  let quiet = -Infinity, loud = Infinity;
  if (!check) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const after = encode(audio, gain, path);
      levels = measure(decode(after, path));
      if (meetsTarget(levels)) {
        updates.push({ path, before, after });
        return { measurement: report(after, levels), delta: initial.rms - levels.rms };
      }
      const step = correction(levels);
      if (step > 0) quiet = Math.max(quiet, gain); else loud = Math.min(loud, gain);
      gain = Number.isFinite(quiet) && Number.isFinite(loud) ? (quiet + loud) / 2 : gain + step;
    }
  }
  problems.push(`${path}: active RMS ${levels.rms.toFixed(2)} dBFS, peak ${levels.peak.toFixed(2)} dBFS`);
  return { measurement: report(before, initial), delta: 0 };
}

function sameMeasurement(previous: Measurement | undefined, current: Measurement) {
  return !!previous && previous.sha256 === current.sha256 && previous.bytes === current.bytes &&
    Math.abs(previous.rms - current.rms) <= 0.05 && Math.abs(previous.peak - current.peak) <= 0.05;
}

async function main(args: string[]) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
    throw new Error(`unknown arguments ${JSON.stringify(args)}. Use bun tools/normalize-audio.ts [--check]`);
  }
  const check = args[0] === "--check", assets: Record<string, Asset> = {};
  const updates: Update[] = [], problems: string[] = [];
  const directories = await readdir(audioDir, { withFileTypes: true });
  let packCount = 0;
  for (const entry of directories.filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = join(audioDir, entry.name), path = join(dir, "pack.json");
    if (!await Bun.file(path).exists()) continue;
    const before = await readFile(path);
    const pack = JSON.parse(new TextDecoder().decode(before)) as AudioPackManifest;
    if (pack.id !== entry.name) throw new Error(`${path}: pack ID ${pack.id} does not match its directory`);
    packCount++;
    const tokens = Object.values(pack.tokens), stems = Object.values(pack.stems ?? {});
    const sources = new Set([...tokens.flatMap(token => token.srcs), ...stems.map(stem => stem.src)]);
    const deltas = new Map<string, number>();
    for (const src of [...sources].sort()) {
      if (!src.endsWith(".ogg")) throw new Error(`${path}: expected an Opus source with an MP3 fallback, found ${src}`);
      const ogg = await inspect(join(dir, src), check, updates, problems);
      const mp3 = await inspect(join(dir, src.replace(/\.ogg$/, ".mp3")), check, updates, problems);
      assets[`${pack.id}/${src}`] = { ...ogg.measurement, mp3: mp3.measurement };
      deltas.set(src, (ogg.delta + mp3.delta) / 2);
    }
    let modified = false;
    for (const token of tokens) {
      if (!token.srcs.length) continue;
      const gainDb = token.srcs.reduce((sum, src) => sum + deltas.get(src)!, 0) / token.srcs.length;
      if (!gainDb) continue;
      token.gain = Number(((token.gain ?? 1) * 10 ** (gainDb / 20)).toFixed(4));
      modified = true;
    }
    if (modified) updates.push({ path, before, after: json(pack) });
  }
  if (!Object.keys(assets).length) throw new Error(`no pack assets declared under ${audioDir}`);
  const reportPath = join(audioDir, "loudness.json");
  const output = { target_rms_dbfs: target, tolerance_db: tolerance, peak_max_dbfs: peakMax, assets };
  if (check) {
    const previous = await Bun.file(reportPath).json() as typeof output;
    const stale = !previous.assets || Object.keys(previous.assets).length !== Object.keys(assets).length ||
      previous.target_rms_dbfs !== target || previous.tolerance_db !== tolerance || previous.peak_max_dbfs !== peakMax ||
      Object.entries(assets).some(([name, value]) => {
        const recorded = previous.assets[name];
        return !sameMeasurement(recorded, value) || !sameMeasurement(recorded?.mp3, value.mp3);
      });
    if (stale) problems.push(`${reportPath} is stale. Run bun tools/normalize-audio.ts`);
  }
  if (problems.length) throw new Error(problems.join("\n"));
  if (!check) {
    const reportFile = Bun.file(reportPath);
    const reportText = JSON.stringify(output, null, 2) + "\n";
    const attempted: Update[] = [];
    try {
      for (const update of updates) {
        attempted.push(update);
        await Bun.write(update.path, update.after);
      }
      if (!await reportFile.exists() || await reportFile.text() !== reportText) await Bun.write(reportPath, reportText);
    } catch (error) {
      for (const update of attempted.reverse()) await Bun.write(update.path, update.before);
      throw error;
    }
  }
  console.log(`${check ? "Checked" : "Measured"} ${Object.keys(assets).length * 2} codec files across ${packCount} packs. ${updates.length} assets or manifests updated.`);
}

try {
  await main(Bun.argv.slice(2));
} catch (error) {
  console.error(`normalize-audio: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
