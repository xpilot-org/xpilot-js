# Classic — credits, provenance and processing

The sound effects of the original XPilot client (early 1990s), offered as the "Classic" pack next to Vector Arcade. Sound stays
off by default; Classic is chosen in Controls → Audio → Pack. Anything Classic has no sound for plays the Vector Arcade sound
(`"extends": "vector-arcade"` in `pack.json`).

## Provenance and license

- **Event mapping:** `lib/sounds` of classic XPilot (https://github.com/xpilot-org/xpilot-classic, `lib/sounds`, documented
  in `doc/README.sounds`). Classic XPilot is GPL-2.0-or-later. `lib/sounds` names 90 files; 46 of them are here.
- **29 files from the 1993 sound archive:** `sounds.tar.z` (192,606 bytes, sha256
  `2c927b4e92c7ad3bdd823c4212da77c6db75254df7cd823bc6401f707da1f62a`), from
  https://www.ftp.funet.fi/pub/unix/games/xpilot/sound/sounds.tar.z — the "xpilot-sounds" set that `README.sounds` points to.
  The archive states no license and no authors.
- **17 files from fun-lover.com:** https://www.fun-lover.com/music/au/ (better_boing, whistle, gong, boom, Cork, HitMe, Missed,
  Tire_skids, ayaah, bats, beep_drop_of_water, beep_fm, beep_kind_warning, beep_robotic, bloop2, Evil_Laugh, magic). This is a
  **third-party copy, not an official XPilot distribution**. The site states no source and no license. The file names match
  `lib/sounds` and they are probably the classic originals, but no XPilot release proves it. Each file's URL and sha256 is in
  `sources.json`. Added with Bjørn's approval (xpilot-js issue #62, 2026-12-16).
- **None of these sounds are covered by this repository's GPL-2.0 license**; their copyright status is unknown.
- **Some clips are likely recordings from TV or film.** `lib/sounds` as a whole uses many (The Simpsons, Star Trek, HAL 9000,
  Arnold Schwarzenegger lines); most of those are among the 44 files still missing. Of the files here, `f_troop` is by its
  name from the 1960s TV series *F Troop*, and the speech clips (`this_means_war`, `hey_what_are_you_doing`, `moron`, `ouch`,
  `arrp`, `jfs`, `ayaah`, `hitme`, `evil_laugh`) are of unknown origin. Nobody has listened to identify them.

Per-file provenance (original file name, its sha256, the archive or URL it came from, and the classic events) is in
`sources.json`. Events with no classic file keep the Vector Arcade sound; no XPilot NG sounds are used.

## Processing

`bun tools/gen-classic-pack.ts <extracted sounds.tar.z dir> <fun-lover .au dir> [files...]` decodes each 8-bit µ-law 8 kHz
`.au` with FFmpeg (resampled to 48 kHz mono), trims leading silence below −50 dBFS (keeping 1 ms), fades the last 5 ms, and
level-matches it to −16 dBFS active RMS with the peak at most −1.22 dBFS. Two short sustained sounds that the classic client
re-triggered while the state lasted become seamless loops, tiled with 10 ms equal-power crossfades: `thrust.au` (0.14 s × 14,
1.9 s) for the engine voice and `beep_robotic.au` (0.32 s × 13, 4.0 s) for the tractor/pressor beam. Each file is Ogg Opus
(64 kbps) with an MP3 twin (96 kbps). `bun tools/normalize-audio.ts` then measures both codecs into `../loudness.json` (it
re-encoded a few files by at most 0.35 dB and compensated their token gains). Samples play unpitched (no pitch jitter), as
the original client played them; where classic chose at random among several existing files, the token cycles through them.
Token gains, buses, cooldowns, priorities and explosion tails are those of the Vector Arcade token each one replaces.

## Files

| File | Original | From | Classic events | Tokens | Length |
|---|---|---|---|---|---|
| arrp.ogg | arrp.au | sounds.tar.z | player_eat_shot | `ship.hit:shot` | 0.07 s |
| ayaah.ogg | ayaah.au | fun-lover.com | player_roasted | `ship.hit:roasted` | 1.18 s |
| bats.ogg | bats.au | fun-lover.com | player_eat_laser | `ship.hit:laser` | 0.66 s |
| beep_arcade.ogg | beep_arcade.au | sounds.tar.z | ecm_pickup | `item.pickup:ecm` | 0.23 s |
| beep_bassoon_and_bone.ogg | beep_bassoon_and_bone.au | sounds.tar.z | ecm | `device.ecm` | 1.03 s |
| beep_drop_of_water.ogg | beep_drop_of_water.au | fun-lover.com | drop_ball | `ball.drop` | 0.24 s |
| beep_fm.ogg | beep_fm.au | fun-lover.com | autopilot_pickup | `item.pickup:autopilot` | 0.52 s |
| beep_kind_warning.ogg | beep_kind_warning.au | fun-lover.com | tractor_beam_pickup | `item.pickup:tractor` | 0.69 s |
| beep_laughing_warning.ogg | beep_laughing_warning.au | sounds.tar.z | worm_hole | `device.warp:wormhole` | 2.90 s |
| beep_metal.ogg | beep_metal.au | sounds.tar.z | mine_pack_pickup | `item.pickup:mine` | 0.45 s |
| beep_multi.ogg | beep_multi.au | sounds.tar.z | tank_pickup | `item.pickup:tank` | 0.48 s |
| beep_pure_saw.ogg | beep_pure_saw.au | sounds.tar.z | afterburner_pickup | `item.pickup:afterburner` | 0.24 s |
| beep_robotic.loop.ogg | beep_robotic.au | fun-lover.com | tractor_beam, pressor_beam | `ship.tractor` | 4.00 s |
| beep_space_code.ogg | beep_space_code.au | sounds.tar.z | tank_detach | `device.off:tank` | 0.75 s |
| better_boing.ogg | better_boing.au | fun-lover.com | player_bounced | `ship.bounce` | 0.36 s |
| bloop2.ogg | bloop2.au | fun-lover.com | connect_ball | `ball.connect` | 0.35 s |
| boink2.ogg | boink2.au | sounds.tar.z | player_hit_player | `ship.wall_hit:player` | 0.18 s |
| boom.ogg | boom.au | fun-lover.com | destroy_target, cannon_explosion | `explode.cannon`, `explode.cannon:target` | 1.19 s |
| cork.ogg | Cork.au | fun-lover.com | cannon_explosion, tank_detach | `device.off:tank`, `explode.cannon` | 0.17 s |
| dadan.ogg | dadan.au | sounds.tar.z | cloaking_device_pickup | `item.pickup:cloak` | 1.03 s |
| drip.ogg | drip.au | sounds.tar.z | object_explosion | `explode.small:object` | 0.09 s |
| drum.ogg | drum.au | sounds.tar.z | sensor_pack_pickup | `item.pickup:sensor` | 0.94 s |
| evil_laugh.ogg | Evil_Laugh.au | fun-lover.com | worm_hole | `device.warp:wormhole` | 2.52 s |
| explosion.ogg | Explosion.au | sounds.tar.z | player_explosion, player_hit_wall, player_hit_cannon, player_hit_mine, explode_ball, destroy_ball | `ship.explode`, `explode.small:blast`, `ship.wall_hit:crash` | 2.30 s |
| f_troop.ogg | F_Troop.au | sounds.tar.z | start | `hud.alert:join` | 2.52 s |
| gong.ogg | gong.au | fun-lover.com | team_draw, player_draw | `round.draw` | 5.25 s |
| hey_what_are_you_doing.ogg | hey_what_are_you_doing.au | sounds.tar.z | change_home | `hud.alert` | 2.38 s |
| hitme.ogg | HitMe.au | fun-lover.com | player_eat_laser | `ship.hit:laser` | 1.22 s |
| jfs.ogg | JFS.au | sounds.tar.z | energy_pack_pickup | `item.pickup:energy` | 2.92 s |
| magic.ogg | magic.au | fun-lover.com | laser_pickup | `item.pickup:laser` | 0.47 s |
| missed.ogg | Missed.au | fun-lover.com | transporter_pickup | `item.pickup:transporter` | 1.50 s |
| missle1.ogg | Missle1.au | sounds.tar.z | fire_smart_shot | `weapon.missile:smart` | 0.99 s |
| moron.ogg | MORON.au | sounds.tar.z | player_hit_cannonfire | `ship.hit:moron` | 0.86 s |
| oomph.ogg | Oomph.au | sounds.tar.z | mine_explosion | `explode.small:mine` | 1.15 s |
| ouch.ogg | ouch.au | sounds.tar.z | player_eat_torpedo_shot, player_eat_heat_shot, player_eat_smart_shot | `ship.hit:ouch` | 0.80 s |
| ploop.ogg | ploop.au | sounds.tar.z | drop_mine | `mine.drop` | 0.35 s |
| spin.ogg | spin.au | sounds.tar.z | drop_moving_mine | `mine.drop:moving` | 1.13 s |
| squish.ogg | squish.au | sounds.tar.z | cloak | `device.on:cloak` | 0.35 s |
| swish.ogg | swish.au | sounds.tar.z | wideangle_shot_pickup | `item.pickup:wideangle` | 0.94 s |
| tap3.ogg | tap3.au | sounds.tar.z | fire_shot, cannon_fire | `weapon.fire`, `weapon.cannon` | 0.06 s |
| teeswing.ogg | Teeswing.au | sounds.tar.z | back_shot_pickup | `item.pickup:back_shot` | 0.37 s |
| this_means_war.ogg | this_means_war.au | sounds.tar.z | declare_war | `hud.alert:war` | 2.42 s |
| thrust.loop.ogg | thrust.au | sounds.tar.z | thrust | `ship.thrust` | 1.84 s |
| tire_skids.ogg | Tire_skids.au | fun-lover.com | emergency_thrust_off | `device.off:ethrust` | 0.62 s |
| whistle.ogg | whistle.au | fun-lover.com | team_win, player_win | `round.win` | 1.57 s |
| whoosh.ogg | Whoosh.au | sounds.tar.z | smart_shot_pickup | `item.pickup:smart_shot` | 0.96 s |
