// SPDX-License-Identifier: GPL-2.0-only
// Run with bun tools/gen-ship-bounce.ts and ffmpeg on PATH.
const sampleRate = 48_000;
const duration = 0.176;
const samples = new Float32Array(Math.round(sampleRate * duration));
let phase = 0;
let peak = 0;

for (let i = 0; i < samples.length; i++) {
  const time = i / sampleRate;
  const wobble = 8 * Math.sin(2 * Math.PI * 15 * time) * Math.exp(-time / 0.05);
  const frequency = 178 + 114 * Math.exp(-time / 0.038) + wobble;
  phase += 2 * Math.PI * frequency / sampleRate;
  const attack = Math.min(1, time / 0.006);
  const tail = Math.min(1, (duration - time) / 0.024) * Math.exp(-time / 0.047);
  const spring = Math.sin(phase) + 0.19 * Math.sin(2.11 * phase) * Math.exp(-time / 0.028);
  samples[i] = attack * tail * spring;
  peak = Math.max(peak, Math.abs(samples[i]!));
}

const gain = 10 ** (-6 / 20) / peak;
for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! * gain;

const directory = new URL("../client/public/audio/vector-arcade/", import.meta.url);
const formats = [["ogg", "libopus", "64k"], ["mp3", "libmp3lame", "96k"]] as const;
for (const [extension, codec, rate] of formats) {
  const output = new URL(`ship.bounce.${extension}`, directory).pathname;
  const encode = Bun.spawn([
    "ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", String(sampleRate), "-ac", "1",
    "-i", "pipe:0", "-c:a", codec, "-b:a", rate, output,
  ], { stdin: new Uint8Array(samples.buffer), stderr: "inherit" });
  if (await encode.exited !== 0) throw new Error(`Failed to encode ${output}`);
}
