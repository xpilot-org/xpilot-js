# Classic — credits, provenance and processing

The sound effects of the original XPilot client (early 1990s), offered as the "Classic" pack next to Vector Arcade. Sound stays
off by default; Classic is chosen in Controls → Audio → Pack. Anything Classic has no sound for plays the Vector Arcade sound
(`"extends": "vector-arcade"` in `pack.json`).

## Provenance and license — decision needed before shipping

- **Event mapping:** `lib/sounds` of classic XPilot (https://github.com/xpilot-org/xpilot-classic, `lib/sounds`, documented
  in `doc/README.sounds`). Classic XPilot is GPL-2.0-or-later.
- **Audio:** `sounds.tar.z` (192,606 bytes, sha256 `2c927b4e92c7ad3bdd823c4212da77c6db75254df7cd823bc6401f707da1f62a`),
  dated 1993, from https://www.ftp.funet.fi/pub/unix/games/xpilot/sound/sounds.tar.z — the "xpilot-sounds" set that
  `README.sounds` points to. It holds 29 of the 90 files `lib/sounds` names; the other 61 (including the later 1994 archive)
  could not be found.
- **The sound archive states no license and no authors.** It is therefore **not covered by this repository's GPL-2.0
  license**, and its copyright status is unknown.
- **Some clips are likely recordings from TV or film.** `lib/sounds` as a whole uses many (The Simpsons, Star Trek, HAL 9000,
  Arnold Schwarzenegger lines); most of those are among the 61 missing files. Of the 29 shipped here, `f_troop` is by its name
  from the 1960s TV series *F Troop*, and the speech clips (`this_means_war`, `hey_what_are_you_doing`, `moron`, `ouch`,
  `arrp`, `jfs`) are of unknown origin. Nobody has listened to identify them.
- **For Bjørn to decide:** ship the set as is, ship only the non-speech effects, or keep Classic out of the public build.
  The tool and manifest make either cut a small change (drop files from `tools/gen-classic-pack.ts` and their tokens).

Per-file provenance (original file name, its sha256, the archive and the classic events) is in `sources.json`.

## Processing

`bun tools/gen-classic-pack.ts <extracted sounds dir>` decodes each 8-bit µ-law 8 kHz `.au` with FFmpeg (resampled to
48 kHz mono), trims leading silence below −50 dBFS (keeping 1 ms), fades the last 5 ms, and level-matches it to −16 dBFS
active RMS with the peak at most −1.22 dBFS. `thrust.au` (0.14 s of steady noise) is tiled 14 times with 10 ms equal-power
crossfades into a seamless 1.9 s loop for the continuous engine voice, much as the classic client re-triggered it while
thrusting. Each file is Ogg Opus (64 kbps) with an MP3 twin (96 kbps). `bun tools/normalize-audio.ts` then measures both
codecs into `../loudness.json` (it re-encoded a few files by at most 0.35 dB and compensated their token gains). Samples play
unpitched (no pitch jitter), as the original client played them; token gains, buses, cooldowns, priorities and explosion
tails are those of the Vector Arcade token each one replaces.

## Files

| File | Original | Classic events | Tokens | Length |
|---|---|---|---|---|
| arrp.ogg | arrp.au | player_eat_shot | `ship.hit:shot` | 0.07 s |
| beep_arcade.ogg | beep_arcade.au | ecm_pickup | `item.pickup:ecm` | 0.23 s |
| beep_bassoon_and_bone.ogg | beep_bassoon_and_bone.au | ecm | `device.ecm` | 1.03 s |
| beep_laughing_warning.ogg | beep_laughing_warning.au | worm_hole | `device.warp:wormhole` | 2.90 s |
| beep_metal.ogg | beep_metal.au | mine_pack_pickup | `item.pickup:mine` | 0.45 s |
| beep_multi.ogg | beep_multi.au | tank_pickup | `item.pickup:tank` | 0.48 s |
| beep_pure_saw.ogg | beep_pure_saw.au | afterburner_pickup | `item.pickup:afterburner` | 0.24 s |
| beep_space_code.ogg | beep_space_code.au | tank_detach | `device.off:tank` | 0.75 s |
| boink2.ogg | boink2.au | player_hit_player | `ship.wall_hit:player` | 0.18 s |
| dadan.ogg | dadan.au | cloaking_device_pickup | `item.pickup:cloak` | 1.03 s |
| drip.ogg | drip.au | object_explosion | `explode.small:object` | 0.09 s |
| drum.ogg | drum.au | sensor_pack_pickup | `item.pickup:sensor` | 0.94 s |
| explosion.ogg | Explosion.au | player_explosion, player_hit_wall, player_hit_cannon, player_hit_mine, explode_ball, destroy_ball | `ship.explode`, `explode.small:blast`, `ship.wall_hit:crash` | 2.30 s |
| f_troop.ogg | F_Troop.au | start | `hud.alert:join` | 2.52 s |
| hey_what_are_you_doing.ogg | hey_what_are_you_doing.au | change_home | `hud.alert` | 2.38 s |
| jfs.ogg | JFS.au | energy_pack_pickup | `item.pickup:energy` | 2.92 s |
| missle1.ogg | Missle1.au | fire_smart_shot | `weapon.missile:smart` | 0.99 s |
| moron.ogg | MORON.au | player_hit_cannonfire | `ship.hit:moron` | 0.86 s |
| oomph.ogg | Oomph.au | mine_explosion | `explode.small:mine` | 1.15 s |
| ouch.ogg | ouch.au | player_eat_torpedo_shot, player_eat_heat_shot, player_eat_smart_shot | `ship.hit:ouch` | 0.80 s |
| ploop.ogg | ploop.au | drop_mine | `mine.drop` | 0.35 s |
| spin.ogg | spin.au | drop_moving_mine | `mine.drop:moving` | 1.13 s |
| squish.ogg | squish.au | cloak | `device.on:cloak` | 0.35 s |
| swish.ogg | swish.au | wideangle_shot_pickup | `item.pickup:wideangle` | 0.94 s |
| tap3.ogg | tap3.au | fire_shot, cannon_fire | `weapon.fire`, `weapon.cannon` | 0.06 s |
| teeswing.ogg | Teeswing.au | back_shot_pickup | `item.pickup:back_shot` | 0.37 s |
| this_means_war.ogg | this_means_war.au | declare_war | `hud.alert:war` | 2.42 s |
| thrust.loop.ogg | thrust.au | thrust | `ship.thrust` | 1.84 s |
| whoosh.ogg | Whoosh.au | smart_shot_pickup | `item.pickup:smart_shot` | 0.96 s |
