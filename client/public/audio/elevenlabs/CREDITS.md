# ElevenLabs — credits, provenance and processing

Six sound effects Bjørn (beorn) made with [ElevenLabs](https://elevenlabs.io), offered as the "ElevenLabs" pack next to Vector
Arcade and Classic (xpilot-js issue #64). Sound stays off by default; the pack is chosen in Controls → Audio → Pack. Anything
it has no sound for plays the Vector Arcade sound (`"extends": "vector-arcade"` in `pack.json`).

## Credit and license

- **Made by Bjørn with ElevenLabs** (https://elevenlabs.io), December 2026.
- **The ElevenLabs plan and license terms these sounds were made under are still to be confirmed.** Until they are, these files
  are **not covered by this repository's GPL-2.0 license**, and whether they may be redistributed is unconfirmed.
- Source files: https://play.xpilot.org/sound-lab/elevenlabs/ (48 kHz stereo 16-bit PCM WAV). Each file's URL and sha256 is in
  `sources.json`. The `elevenlabs-*-original.wav` files there are reference only and are not shipped.
- Nobody has listened to the converted files in the game yet.

## Mapping

| Source file | Token | Server events (Vector Arcade map) |
|---|---|---|
| `shot-1.wav` (0.36 s, original pitch) | `weapon.fire`, 1st of 3 | `fire_shot`, and our own shots the client detects |
| `shot-2-high.wav` (0.32 s, about +12%) | `weapon.fire`, 2nd of 3 | the same |
| `shot-3-low.wav` (0.40 s, about −11%) | `weapon.fire`, 3rd of 3 | the same |
| `explosion-big-6s.wav` (6 s) | `ship.explode` | `player_explosion`, `nuke_explosion` |
| `explosion-small-2.5s.wav` (2.5 s) | `explode.cannon` | `cannon_explosion`, `destroy_target` |
| `elevenlabs-wall-bounce-1.wav` (1.02 s) | `ship.wall_hit` | `player_hit_wall`, `player_hit_player`, `player_hit_cannon`, `player_ran_over_player` |
| `elevenlabs-wall-bounce-1.wav` | `ship.bounce` | `player_bounced`, and our own ship hitting a wall |

The three shots are variants of one token and play in turn (1, 2, 3, 1, …). `ship.bounce` is listed because the client plays it,
not `ship.wall_hit`, when our own ship hits a wall; without it the bounce would only be heard for other ships.

## Processing

`bun tools/gen-elevenlabs-pack.ts <directory with the downloaded .wav files>` decodes each WAV with FFmpeg, downmixes it to mono
(as every other pack: the engine places each voice in the stereo field from the event's position), trims leading silence below
−50 dBFS (keeping 1 ms), fades the last 5 ms, and level-matches it to −16 dBFS active RMS with the peak at most −1.22 dBFS —
the same steps as the Classic pack. Each file is Ogg Opus (64 kbps) with an MP3 twin (96 kbps). `bun tools/normalize-audio.ts`
then measures both codecs into `../loudness.json`. Samples play unpitched (no pitch jitter): the shot variants carry the pitch.
Token gains, buses, cooldowns, priorities and explosion tails are those of the Vector Arcade token each one replaces.
