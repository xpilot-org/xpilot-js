// SPDX-License-Identifier: GPL-2.0-only
// Build the Classic pack's Ogg Opus + MP3 files from the original XPilot sound archive (sounds.tar.z, 1993):
//   bun tools/gen-classic-pack.ts <directory with the extracted .au files>   (FFmpeg on PATH)
// Each .au (8-bit mu-law, 8 kHz) is decoded by FFmpeg only, its leading near-silence trimmed, faded out over 5 ms, level-matched
// to the pack target and encoded. thrust.au becomes a seamless loop for the continuous engine voice. Then run
// bun tools/normalize-audio.ts to measure the files into loudness.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const archive = { url: "https://www.ftp.funet.fi/pub/unix/games/xpilot/sound/sounds.tar.z", sha256: "2c927b4e92c7ad3bdd823c4212da77c6db75254df7cd823bc6401f707da1f62a" };
const sampleRate = 48_000, target = -16, peakMax = -1.22;   // the targets of tools/normalize-audio.ts
const directory = new URL("../client/public/audio/classic/", import.meta.url);
const formats = [["ogg", "libopus", "64k"], ["mp3", "libmp3lame", "96k"]] as const;

/** Original file → the classic `lib/sounds` events that name it first (or as the only existing alternative). */
const SOURCES: Record<string, string[]> = {
  "Explosion.au": ["player_explosion", "player_hit_wall", "player_hit_cannon", "player_hit_mine", "explode_ball", "destroy_ball"],
  "F_Troop.au": ["start"], "JFS.au": ["energy_pack_pickup"], "MORON.au": ["player_hit_cannonfire"], "Missle1.au": ["fire_smart_shot"],
  "Oomph.au": ["mine_explosion"], "Teeswing.au": ["back_shot_pickup"], "Whoosh.au": ["smart_shot_pickup"], "arrp.au": ["player_eat_shot"],
  "beep_arcade.au": ["ecm_pickup"], "beep_bassoon_and_bone.au": ["ecm"], "beep_laughing_warning.au": ["worm_hole"],
  "beep_metal.au": ["mine_pack_pickup"], "beep_multi.au": ["tank_pickup"], "beep_pure_saw.au": ["afterburner_pickup"],
  "beep_space_code.au": ["tank_detach"], "boink2.au": ["player_hit_player"], "dadan.au": ["cloaking_device_pickup"],
  "drip.au": ["object_explosion"], "drum.au": ["sensor_pack_pickup"], "hey_what_are_you_doing.au": ["change_home"],
  "ouch.au": ["player_eat_torpedo_shot", "player_eat_heat_shot", "player_eat_smart_shot"], "ploop.au": ["drop_mine"],
  "spin.au": ["drop_moving_mine"], "squish.au": ["cloak"], "swish.au": ["wideangle_shot_pickup"], "tap3.au": ["fire_shot", "cannon_fire"],
  "this_means_war.au": ["declare_war"], "thrust.au": ["thrust"],
};
const LOOP_REPEATS = 14, LOOP_FADE_S = 0.01;   // thrust.au (0.14 s) tiled 14 times with 10 ms crossfades: a ~1.9 s seamless loop

function decode(path: string) {
  const result = Bun.spawnSync(["ffmpeg", "-nostdin", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", String(sampleRate), "-f", "f32le", "pipe:1"]);
  if (result.exitCode !== 0) throw new Error(`decode ${path}: ${result.stderr.toString().trim() || `FFmpeg exited ${result.exitCode}`}`);
  const pcm = new Float32Array(result.stdout.buffer.slice(result.stdout.byteOffset, result.stdout.byteOffset + result.stdout.byteLength));
  if (!pcm.length) throw new Error(`decode ${path}: no audio`);
  return pcm;
}

/** Drop leading samples below -50 dBFS (keeping 1 ms) and fade the last 5 ms, so a cue starts at once and ends without a click. */
function trim(x: Float32Array) {
  const floor = 10 ** (-50 / 20), first = x.findIndex(v => Math.abs(v) > floor);
  if (first < 0) throw new Error("source is silent");
  const out = x.slice(Math.max(0, first - sampleRate / 1000)), fade = Math.min(out.length, sampleRate * 0.005);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

/** Copies of x every (length - fade) samples, each faded in and out over `fade`; wrapping the last overlap onto the start makes it seamless. */
function loop(x: Float32Array) {
  const fade = Math.round(LOOP_FADE_S * sampleRate), hop = x.length - fade, out = new Float32Array(hop * LOOP_REPEATS);
  for (let k = 0; k < LOOP_REPEATS; k++) {
    for (let j = 0; j < x.length; j++) {
      const w = j < fade ? Math.sin(j / fade * Math.PI / 2) : j >= hop ? Math.cos((j - hop) / fade * Math.PI / 2) : 1;
      out[(k * hop + j) % out.length] += x[j] * w;
    }
  }
  return out;
}

/** Active RMS (50 ms windows within 30 dB of the loudest, as tools/normalize-audio.ts measures) to the target, peak at most -1.22 dBFS. */
function level(x: Float32Array) {
  const w = sampleRate / 20, windows: { sum: number; count: number }[] = [];
  let peak = 0, loudest = 0;
  for (let i = 0; i < x.length; i += w) {
    let sum = 0; const count = Math.min(w, x.length - i);
    for (let j = i; j < i + count; j++) { sum += x[j] ** 2; peak = Math.max(peak, Math.abs(x[j])); }
    windows.push({ sum, count }); loudest = Math.max(loudest, sum / count);
  }
  const active = windows.filter(v => v.sum / v.count >= loudest / 1000);
  const rms = 10 * Math.log10(active.reduce((a, v) => a + v.sum, 0) / active.reduce((a, v) => a + v.count, 0));
  const gain = 10 ** (Math.min(target - rms, peakMax - 20 * Math.log10(peak)) / 20);
  return x.map(v => v * gain);
}

const [sourceDir, ...extra] = Bun.argv.slice(2);
if (!sourceDir || extra.length) throw new Error("usage: bun tools/gen-classic-pack.ts <directory with the extracted .au files>");
const provenance: Record<string, unknown> = {};
for (const [file, events] of Object.entries(SOURCES)) {
  const path = join(sourceDir, file), bytes = readFileSync(path), base = file.replace(/\.au$/, "").toLowerCase();
  const name = file === "thrust.au" ? "thrust.loop" : base, pcm = level(file === "thrust.au" ? loop(decode(path)) : trim(decode(path)));
  for (const [extension, codec, bitrate] of formats) {
    const output = new URL(`${name}.${extension}`, directory).pathname;
    const encode = Bun.spawn(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-f", "f32le", "-ar", String(sampleRate), "-ac", "1",
      "-i", "pipe:0", "-c:a", codec, "-b:a", bitrate, "-fflags", "+bitexact", output], { stdin: new Uint8Array(pcm.buffer), stderr: "inherit" });
    if (await encode.exited !== 0) throw new Error(`Failed to encode ${output}`);
  }
  provenance[`${name}.ogg`] = {
    source: file, source_sha256: Bun.CryptoHasher.hash("sha256", bytes, "hex"), archive: archive.url, archive_sha256: archive.sha256,
    events, license: "none stated in the archive (see CREDITS.md)", duration_s: Number((pcm.length / sampleRate).toFixed(3)),
    note: file === "thrust.au" ? `tiled ${LOOP_REPEATS} times with ${LOOP_FADE_S * 1000} ms crossfades into a seamless loop` : "leading silence trimmed, 5 ms fade-out",
  };
}
await Bun.write(new URL("sources.json", directory), JSON.stringify(provenance, null, 2) + "\n");
console.log(`Encoded ${Object.keys(SOURCES).length} sounds to ${directory.pathname}`);
