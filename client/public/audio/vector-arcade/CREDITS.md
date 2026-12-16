# Vector Arcade (Soundza) — credits and processing

Sound effects for XPilot JS (default sample pack when sound is enabled; the synthesized tones remain the fallback). Approved by Bjørn for shipping as-is on 2026-12-14; individual sounds may be swapped later.

**These audio files are NOT covered by the repository's GPL-2.0 license.** They are Soundza-licensed (see below).

## License note

All 15 source sounds are non-AI sounds from the Soundza library (https://soundza.com), downloaded through the Soundza API with a free key, under the **Soundza Standard License** (https://soundza.com/license). Soundza's Sean Miller OK'd shipping modified/processed Soundza sounds in the public GPL repo `xpilot-org/xpilot-js`; he is updating the Soundza license to say so. Until that wording is published, treat the files as Soundza-licensed (not GPL) and keep this credit file next to them. The API terms ask for a link back to soundza.com and a monthly check of `GET /v1/removals`. No AI-generated (`/v1/generations`) sounds were used.

Link back: Sound effects from [Soundza](https://soundza.com).

## Files

Levels are matched to about −16 dBFS RMS over the file (peak at most −1.5 dBFS). Short transient hits (wall hits, high-speed whoosh) are peak-limited, so their RMS is lower. Format: Ogg Opus, mono, 48 kHz, 56 kbps. Each `.ogg` has an `.mp3` twin (LAME VBR `-q:a 4`, mono, 44.1 kHz, transcoded from the `.ogg` with ffmpeg) for browsers that cannot decode Ogg Opus (older Safari). Same license as the `.ogg`.

| File | Soundza title | Soundza ID | Source pack | Length | RMS / peak dBFS |
|---|---|---|---|---|---|
| weapon.fire.1.ogg | Retro Shooter Fire 2 | `cmwy53jbu005807leh5ylzo5i` | — | 0.20 s | -16.0 / -2.5 |
| weapon.fire.2.ogg | Retro Shooter Fire 3 | `cmwy53jbu005907lebamvwnse` | — | 0.19 s | -16.0 / -2.9 |
| ship.wall_hit.1.ogg | Thud Impact | `cmtm6y6e4l6wg4pijef5xboug` | BLACKOUT - Impacts, Downlifters and Drops | 0.33 s | -21.9 / -1.8 |
| ship.wall_hit.2.ogg | Short Metallic Impact Hit | `cmtm74ceq6thuf0l90g11327j` | BLACKOUT - Impacts, Downlifters and Drops | 0.36 s | -17.2 / -1.4 |
| ship.wall_hit.3.ogg | Metal Falling 3 | `cmv5o3mqs02mx06l4snfeezy8` | Breaks, Hits & Bangs | 0.25 s | -20.8 / -1.5 |
| ship.explode.1.ogg | Space Explosion 6 | `cmv5oyf2v00j006l5vx63us2y` | Retro Arcade SFX | 3.00 s | -16.0 / -5.7 |
| ship.explode.2.ogg | Explosion 15 | `cmv5o33sx02ju06l4zbgu0m1z` | Synthesized Retro Game SFX | 3.00 s | -16.0 / -4.0 |
| hud.lock.ogg | Beep 14 | `cmv5oaxx5000w06l5yo2nf2i5` | Beeps & Background Sounds | 0.14 s | -17.0 / -1.4 |
| ball.team_pickup.ogg | Power Up 5 | `cmv0gr2dk00oe06i948vd5xhx` | Retro Game Sounds | 0.33 s | -16.0 / -4.0 |
| ball.enemy_pickup.ogg | Retro Death 2 | `cmwx96r7l006a08jpdsu96zmr` | 75+ Retro Game Sound Effects | 0.38 s | -16.0 / -3.3 |
| hud.low_fuel.ogg | Alarm 1 | `cmv5nr9z5028u06l4ycp4os3w` | 8-bit FX for Games | 0.20 s | -16.0 / -5.4 |
| ship.high_speed.ogg | Fast Swipe Whoosh | `cmujfekraohu3qi2km2avxy6s` | — | 0.51 s | -21.7 / -1.6 |
| ship.shield.ogg | Phaser Up 6 | `cmuynws8x000806nvaymp7el8` | Sci-Fi Game FX Pack | 0.26 s | -16.0 / -6.7 |
| item.pickup.ogg | Generated two-note rising chime E6→B6 (not Soundza; see tools/gen-small-sfx.py) | — | — | 0.32 s | — / -6.0 |
| ship.thrust.loop.ogg | Generated rocket-engine roar (not Soundza; see tools/gen-thrust-loop.py) | — | — | 9.50 s | -16.0 / -2.4 |


## Processing

Every sound went through Soundza's effects chain (`POST https://api.soundza.com/v1/process`), delivered as 24-bit WAV, then got a final trim/fade, level-match and encode with ffmpeg (libopus). Exact Soundza chains are in `sources.json`.

| Group | Soundza chain (in order) | ffmpeg step |
|---|---|---|
| weapon.fire.* | trim −55 dB → mono → eq (low cut 150 Hz, +2 dB high shelf at 6 kHz) → transient (attack +4, sustain −3) → normalize peak −3 → limiter −1 dBTP | 20 ms fade-out, level match |
| ship.explode.* | trim → mono → eq (low cut 35 Hz, +2 dB low shelf at 120 Hz, high cut 12 kHz) → saturation 0.15 → normalize peak −3 → limiter | 60 ms fade-out, level match | 0.5.22: a generated (GPL) decaying low rumble tail (35–220 Hz plus some 200–900 Hz debris noise) is layered under the original sample, extending it to 1.8 s; see tools/gen-explosion-tails.py; 0.5.23: rebuilt by tools/gen-explosion-big.py to ~3 s: original punch low-passed at 1.1 kHz, the original slowed to 0.68x, a generated sub-bass boom (85→38 Hz) and a long rumble tail with debris crackle |
| ship.wall_hit.* | trim → mono → eq (low cut 60 Hz, high cut 9 kHz) → transient (attack +5, sustain −6/−8) → compressor (−26 dB, 4:1, 1 ms attack, +6 dB makeup) → normalize peak −3 → limiter | wall_hit.2 cut to 0.35 s with 120 ms fade; others 30 ms fade; level match |
| ship.shield | trim → mono → eq (low cut 200 Hz, +2 dB high shelf at 5 kHz) → normalize → limiter | cut to 0.25 s, 60 ms fade, level match |
| item.pickup | generated (0.5.23): two-note rising chime, soft bell partials | 20 ms fade-out |
| hud.lock, hud.low_fuel | trim → mono → eq (low cut 250 Hz) → normalize → limiter | short fade, level match |
| ball.team_pickup | trim → mono → eq (low cut 250 Hz, +1.5 dB high shelf) → delay (90 ms, feedback 0.25, mix 0.15, tail 0.2 s) → normalize → limiter | 60 ms fade, level match |
| ball.enemy_pickup | trim → mono → eq (low cut 100 Hz, high cut 8 kHz) → saturation 0.1 → normalize → limiter | 40 ms fade, level match |
| ship.high_speed | trim → mono → eq (low cut 200 Hz, high cut 9 kHz) → normalize peak −6 → limiter | cut to 0.5 s, 160 ms fade-out, level match |
| ship.thrust.loop | generated, not processed from a sample: pink-tilted noise → fixed lowpass (≈850 Hz) → faint steady 1.2–3.2 kHz air hiss → 60 Hz high-pass → normalize (rms −16 dBFS). 9.5 s loop, no slow cutoff or amplitude modulation (0.5.22 removed the breathing cutoff and ±10% flutter that sounded like waves); FFT-domain filtering is circular, so the loop is seamless | none |

`weapon.fire.3` (Retro Shooter Fire 4) was dropped from the shipped pack: it is darker than the other two fire variants. Retuned per-token gains live in `pack.json`.

0.5.23 generated cues: `ship.tractor.loop` (4.0 s seamless electric buzz, 92 Hz hum with a gentle 5.5 Hz warble, tools/gen-tractor-loop.py) and `item.bounce` (0.14 s soft tink/thud, tools/gen-small-sfx.py). Both GPL-2.0-only.

0.5.24 generated cues (GPL-2.0-only): `item.bounce` replaced by a quick springy bounce (0.11 s rubbery thump with a fast 150 to 470 Hz upward pitch blip, tools/gen-small-sfx.py); `explode.cannon.1/2` (0.9 s metallic crack and clank with debris ticks) and `explode.small.1/2` (0.32 s light pop) for cannon, mine, object and asteroid explosions (tools/gen-explosion-kinds.py). Explosion rumble tails are synthesized at play time, with a length set by explosion size.

0.5.27 generated cue (GPL-2.0-only): `ship.bounce` is a 124 ms rising spring for ship wall bounces. Rebuild the Ogg Opus and MP3 files with `bun tools/gen-ship-bounce.ts`.

0.5.26 palette (GPL-2.0-only, tools/gen-palette.py): `weapon.missile`, `weapon.laser`, `weapon.cannon`, `weapon.nuke`, `ship.hit`, `mine.drop`, `ball.connect`, `ball.drop`, `ball.lost`, `device.on`, `device.off`, `device.ecm`, `device.warp`, `device.fail`, `round.win`, `round.draw`, `hud.alert`, `ship.respawn`. Synthesized tones, sweeps and filtered noise; they cover the rest of the classic server sound set and the client game-state cues.

0.5.28 normalizes decoded Opus and MP3 assets to −16 dBFS active RMS within
1 dB, subject to a −1 dBFS sample peak ceiling. Pack token gains compensate
for the normalization. The loudness report records both formats. Run
`bun tools/normalize-audio.ts --check` to verify it.

0.5.27 cannon explosion (GPL-2.0-only, `tools/gen-cannon-explosion.ts`)
adds two generated broadband cracks with inharmonic metallic strikes.
The engine adds sparse, band-passed debris over the size-scaled tail.
