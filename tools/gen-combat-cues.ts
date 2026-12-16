// SPDX-License-Identifier: GPL-2.0-only
// Run with bun tools/gen-combat-cues.ts [cue names...] and ffmpeg on PATH.
const sampleRate = 48_000;
const directory = new URL("../client/public/audio/vector-arcade/", import.meta.url);
const formats = [["ogg", "libopus", "80k"], ["mp3", "libmp3lame", "96k"]] as const;

function zap(time: number, frequency: number, sweepRate: number, decay: number) {
  const phase = 2 * Math.PI * (frequency * time + sweepRate * time * time / 2);
  const modulation = 0.7 * Math.exp(-time / 0.018) * Math.sin(phase * 2.18);
  return Math.sin(phase + modulation) * Math.min(1, time / 0.003) * Math.exp(-time / decay);
}

function spark(time: number, frequency: number, decay: number) {
  if (time < 0) return 0;
  const phase = 2 * Math.PI * frequency * time;
  const partials = Math.sin(phase) + 0.48 * Math.sin(phase * 1.73) + 0.21 * Math.sin(phase * 2.71);
  return partials * Math.min(1, time / 0.0015) * Math.exp(-time / decay);
}

const pickupNotes = [[0, 349.2, 0.16, 0.10], [0.16, 415.3, 0.16, 0.10], [0.32, 523.3, 0.30, 0.18]] as const;
function ballPickup(time: number) {
  const [start, frequency, length, decay] = pickupNotes.findLast(([start]) => start <= time)!;
  const age = time - start, phase = 2 * Math.PI * frequency * age;
  const sound = Math.sin(phase) + 0.3 * Math.sin(2 * phase) + 0.1 * Math.sin(3 * phase);
  return sound * (1 - Math.exp(-age / 0.004)) * Math.exp(-age / decay) * Math.min(1, (length - age) / 0.012);
}

function pop(time: number, bodyHz: number) {
  const phase = 2 * Math.PI * (bodyHz * time - 400 * time * time);
  const body = Math.sin(phase) * Math.min(1, time / 0.006) * Math.exp(-time / 0.035);
  return 0.85 * body + 0.48 * spark(time, bodyHz * 2.4, 0.012) +
    0.27 * spark(time - 0.023, bodyHz * 3.7, 0.009) + 0.17 * spark(time - 0.057, bodyHz * 5.1, 0.008);
}

const cues = [
  { name: "weapon.cannon", duration: 0.182, sample: (t: number) => zap(t, 1_080, -3_500, 0.046) },
  { name: "weapon.fire.1", duration: 0.115, sample: (t: number) => zap(t, 1_530, -8_200, 0.022) },
  { name: "weapon.fire.2", duration: 0.125, sample: (t: number) => zap(t, 1_280, -5_700, 0.025) },
  { name: "ship.hit", duration: 0.085, sample: (t: number) => spark(t, 1_140, 0.009) + 0.4 * spark(t - 0.017, 1_770, 0.007) },
  { name: "explode.small.1", duration: 0.15, sample: (t: number) => pop(t, 430) },
  { name: "explode.small.2", duration: 0.15, sample: (t: number) => pop(t, 485) },
  { name: "ship.wall_hit.1", duration: 0.15, sample: (t: number) => spark(t, 460, 0.026) + 0.24 * spark(t - 0.026, 1_310, 0.012) },
  { name: "ship.wall_hit.2", duration: 0.15, sample: (t: number) => spark(t, 580, 0.025) + 0.29 * spark(t - 0.020, 1_570, 0.010) },
  { name: "ship.wall_hit.3", duration: 0.16, sample: (t: number) => spark(t, 680, 0.024) + 0.44 * spark(t - 0.025, 1_270, 0.016) + 0.2 * spark(t - 0.054, 1_780, 0.012) },
  { name: "ball.enemy_pickup", duration: 0.62, sample: ballPickup },
];

const requested = process.argv.slice(2);
for (const name of requested) if (!cues.some(cue => cue.name === name)) throw new Error(`Unknown cue ${name}`);
const selected = requested.length ? cues.filter(cue => requested.includes(cue.name)) : cues;
for (const { name, duration, sample } of selected) {
  const samples = new Float32Array(Math.round(duration * sampleRate));
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const time = i / sampleRate;
    samples[i] = sample(time) * Math.min(1, (duration - time) / 0.008);
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  const gain = 0.75 / peak;
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;

  for (const [extension, codec, bitrate] of formats) {
    const output = new URL(`${name}.${extension}`, directory).pathname;
    const encode = Bun.spawn([
      "ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", String(sampleRate), "-ac", "1",
      "-i", "pipe:0", "-c:a", codec, "-b:a", bitrate, output,
    ], { stdin: new Uint8Array(samples.buffer), stderr: "inherit" });
    if (await encode.exited !== 0) throw new Error(`Failed to encode ${output}`);
  }
}
