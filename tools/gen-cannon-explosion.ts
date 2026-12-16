// SPDX-License-Identifier: GPL-2.0-only
// Run with bun tools/gen-cannon-explosion.ts and ffmpeg on PATH.
const sampleRate = 48_000;
const duration = 0.38;
const formats = [["ogg", "libopus", "80k"], ["mp3", "libmp3lame", "96k"]] as const;
const directory = new URL("../client/public/audio/vector-arcade/", import.meta.url);
const partials = [1_450, 2_310, 3_570, 4_810, 6_370];
const strikes = [[0, 1], [0.036, 0.38], [0.078, 0.26], [0.148, 0.20], [0.216, 0.13]] as const;

for (const variant of [1, 2]) {
  const samples = new Float32Array(sampleRate * duration);
  const detune = variant === 1 ? 0.96 : 1.06;
  let seed = variant * 0x12b47;
  let slowNoise = 0;
  let bandNoise = 0;
  let peak = 0;

  for (let i = 0; i < samples.length; i++) {
    const time = i / sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = seed / 2 ** 31 - 1;
    slowNoise += 0.11 * (white - slowNoise);
    bandNoise += 0.46 * (white - slowNoise - bandNoise);
    let mixed = 0;

    for (const [start, level] of strikes) {
      const age = time - start * detune;
      if (age < 0) continue;
      const attack = Math.min(1, age / 0.0008);
      let metal = 0;
      for (const [index, frequency] of partials.entries()) {
        const phase = 2 * Math.PI * frequency * detune * age;
        metal += Math.sin(phase) * Math.exp(-age * (18 + index * 7)) / (1 + index * 0.4);
      }
      mixed += level * attack * (0.65 * bandNoise * Math.exp(-age / 0.009) + 0.55 * metal);
    }
    samples[i] = Math.tanh(2.6 * mixed) * Math.min(1, (duration - time) / 0.025);
    peak = Math.max(peak, Math.abs(samples[i]));
  }

  // Match the two decoded variants at the pack's existing mixer gain.
  const levelDb = variant === 1 ? -5.5 : -4;
  const gain = 10 ** (levelDb / 20) / peak;
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;

  for (const [extension, codec, rate] of formats) {
    const output = new URL(`explode.cannon.${variant}.${extension}`, directory).pathname;
    const encode = Bun.spawn([
      "ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", String(sampleRate), "-ac", "1",
      "-i", "pipe:0", "-c:a", codec, "-b:a", rate, output,
    ], { stdin: new Uint8Array(samples.buffer), stderr: "inherit" });
    if (await encode.exited !== 0) throw new Error(`Failed to encode ${output}`);
  }
}
