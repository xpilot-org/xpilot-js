// SPDX-License-Identifier: GPL-2.0-only
// Build the ElevenLabs pack's Ogg Opus + MP3 files from Bjørn's sound-lab WAVs (made with ElevenLabs; 48 kHz stereo 16-bit PCM):
//   bun tools/gen-elevenlabs-pack.ts <directory with the downloaded .wav files>   (FFmpeg on PATH)
// Each WAV is decoded by FFmpeg only and downmixed to mono like every other pack (the engine pans each voice to its event's
// position), then trimmed, faded and level-matched exactly as the Classic pack (tools/gen-classic-pack.ts). sources.json is
// rewritten; then run bun tools/normalize-audio.ts to measure the files into loudness.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AudioPackManifest } from "../client/src/audio";
import { decode, encode, level, sampleRate, trim } from "./gen-classic-pack";

const lab = "https://play.xpilot.org/sound-lab/elevenlabs/";
const directory = new URL("../client/public/audio/elevenlabs/", import.meta.url);
/** Source WAV → the Vector Arcade tokens it replaces (xpilot-js issue #64). The three shots are one token's variants, played in turn. */
const SOURCES: Record<string, string[]> = {
  "shot-1.wav": ["weapon.fire"], "shot-2-high.wav": ["weapon.fire"], "shot-3-low.wav": ["weapon.fire"],
  "explosion-big-6s.wav": ["ship.explode"], "explosion-small-2.5s.wav": ["explode.cannon"],
  "elevenlabs-wall-bounce-1.wav": ["ship.wall_hit", "ship.bounce"],
};
const va = JSON.parse(readFileSync(new URL("../client/public/audio/vector-arcade/pack.json", import.meta.url), "utf8")) as AudioPackManifest;

const [sourceDir, ...extra] = Bun.argv.slice(2);
if (!sourceDir || extra.length) throw new Error("usage: bun tools/gen-elevenlabs-pack.ts <directory with the downloaded .wav files>");
const provenance: Record<string, unknown> = {};
for (const [file, tokens] of Object.entries(SOURCES)) {
  const path = join(sourceDir, file), name = file.replace(/\.wav$/, ""), pcm = level(trim(decode(path)));
  await encode(pcm, directory, name);
  provenance[`${name}.ogg`] = {
    source: file, source_sha256: Bun.CryptoHasher.hash("sha256", readFileSync(path), "hex"), source_url: lab + file,
    author: "Bjørn (beorn), made with ElevenLabs (elevenlabs.io)", license: "ElevenLabs plan and license terms still to be confirmed (see CREDITS.md)",
    tokens, events: Object.entries(va.server ?? {}).filter(([, t]) => t && tokens.includes(t)).map(([n]) => n),
    duration_s: Number((pcm.length / sampleRate).toFixed(3)), note: "48 kHz stereo downmixed to mono, leading silence trimmed, 5 ms fade-out",
  };
}
await Bun.write(new URL("sources.json", directory), JSON.stringify(provenance, null, 2) + "\n");
console.log(`Encoded ${Object.keys(SOURCES).length} sounds to ${directory.pathname}`);
