# XPilot native web — architecture & roadmap

Goal: a playable, full-screen, high-framerate XPilot in the browser. It should speak the real protocols to the real
servers (no VNC or emulator), and later get a modern server. Status: **Phase 1 is implemented and verified live
against `game1.xpilot.org:15345`.**

```
 browser (TS, Canvas2D, 60–240 Hz rAF)
 ┌──────────────────────────────────────────┐
 │ ClassicClient (classic binary protocol)  │
 │ Renderer · Input                         │
 │ connectTransport():                      │
 │   1. WebTransport + serverCertificateHashes
 │   2. direct WSS (operator-pem only)      │
 │   3. play.xpilot.org WS→UDP gateway      │
 └──────────────┬───────────────┬───────────┘
                │               │
    WT/WSS      │               │  legacy WSS /native-ws
    [u16be port][dgram]         │
                v               v
     xpilot-edge :4433     Node gateway :8095
     (co-located sidecar)  (any meta-listed server)
                \             /
                 \   UDP    /
                  v         v
              xpilots contact + login ports
```

The HTTPS meta directory (`https://meta.xpilot.org/v1/servers.json`, failing over to
`https://meta2.xpilot.org`) advertises `transports` (`webtransport`, `certHashSha256`,
`websocket`) for servers that run `xpilot-edge`. See
[HTTPS Meta API v1](https://github.com/xpilot-org/xpilot-meta/blob/main/docs/HTTPS-API.md) and
[WebTransport & WebSocket transport](https://github.com/xpilot-org/xpilot-edge/blob/main/docs/TRANSPORT-PROTOCOL.md).

### Direct connect (`/join?host=…&port=…&direct=1`)

play.xpilot.org's lobby has a **Direct connect** box (`host`, `host:port`, `[v6]:port`, or a pasted `https://host:port`)
that opens `/join?host=H&port=P&direct=1` (`P` defaults to 15345; a pasted `https://`/`wss://` URL becomes `&edge=H:EP`).
`connectTransport()` first asks the meta directory (`lookupListing`):

- **Listed** (even if flagged unreachable): its published `transports` are used as usual (WebTransport → trusted WSS →
  gateway), exactly like a click in the lobby.
- **Not listed** (or the directory is down and `direct=1` was asked for): only the target's own `xpilot-edge` is tried,
  `https://H:4433/info` for the certificate hash (CORS is open; needs a publicly trusted edge certificate), then WebTransport with
  `serverCertificateHashes`, then WSS on the same edge if `/info` was fetchable. `&edge=host:port` points at an edge elsewhere or on
  another port; `&hash=<base64|hex>` pins a self-signed edge's certificate (LAN / personal servers) so `/info` is not needed.
  The play.xpilot.org gateway is **never** used for such a target (it only relays meta-listed, probe-verified servers, so it
  cannot be turned into an open UDP proxy); if no edge answers, the join fails with an explanation.

### XPilot Infinity WebSocket (`xpilot-infinity-v1`)

[XPilot Infinity](https://github.com/kekyo/xpilot-infinity) servers started with `-listen …,websocket:15347` are joined
natively, without an edge or the gateway: `ws[s]://host:15347/xpilot`, subprotocol `xpilot-infinity-v1`, one binary
WebSocket message per record (`client/src/net/infinity.ts`, transport label **WebSocket (Infinity)**).

- **Admission** (`SESSION_PROTOCOL_VERSION 2`): the first record is `OPEN` = `[F4 ED][02][01][purpose]…`; GAME (1) carries
  `[u16 0x4F1B][u16 0x4507][user\0][nick\0][display\0][host\0][u16 team|0xFFFF]` and the server answers `GAME_REPLY`
  `[F4 ED][02][02][status][u16 selected version][reason\0]`. CONTROL (2, one-shot `pack.h` command) and RESUME (3, four u32
  token words) are encoded too. A taken nick is retried with a digit, like the UDP join.
- **Gameplay**: after the reply the socket carries the ordinary game stream (records = what UDP datagrams to the login port
  carry). There is no contact/queue/`PKT_VERIFY`: `ClassicClient.startSession()` waits for the first reliable data,
  `PKT_MAGIC %u` + `PKT_SESSION_TOKEN (64) %u%u%u%u`, then receives the map as usual. 0x4F1B behaves as NG 0x4F15 (polygon
  maps), 0x4507 as classic 4.5 (block maps). Text frames close the socket, so no control JSON is ever sent.
- **Resume**: if the socket drops, a new one sends `RESUME` with the token within 30 s (`GAME_RECONNECT_GRACE_SECONDS`).
- **How it is reached**: `/join?host=H&port=15347&direct=1&proto=infinity[&scheme=ws|wss]`, a pasted `ws[s]://H:P/xpilot`,
  a meta `transports` entry `infinity` (or a `websocket` URL ending in `/xpilot`, or `protocol: "xpilot-infinity-v1"`) after
  the edge paths and before the relay, and, for an unlisted Direct connect, `ws[s]://H:15347/xpilot` after the edge probe
  (first, when the port given is 15347).
- **Browser caveats**: an `https://` page may only open `wss://` (or `ws://` to loopback), so a public server needs a TLS
  frontend (Infinity `doc/BROWSER.md`, "HTTPS and WSS"); and xpilots-infinity accepts only one browser Origin, by default
  its own `http://Host`, so it must run with `-webOrigin https://play.xpilot.org` for play.xpilot.org players.

## Layout

| Path | What |
|---|---|
| `client/src/net/buf.ts` | `Reader`/`Writer`: the network byte order `%c %hd %ld %s %S` codec from `sockbuf`/`net.c` |
| `client/src/net/proto.ts` | packet numbers, key bits, setup block types, mode flags, the default ship shape |
| `client/src/net/map.ts` | `Uncompress_map` port (checked byte-for-byte against the C code) and `GameMap`: fuel/cannon/target/base/check tables in `Map_init` order, wall outline edges like `Map_blue` |
| `client/src/net/classic.ts` | `ClassicClient`: the full 4.x client protocol engine, transport-agnostic (`send(port, bytes)` / `input(port, bytes)`) |
| `client/src/net/transport.ts` | Meta failover, `choosePath`, `[u16be port][payload]` framing, `WebTransportTransport`, `connectTransport()` (WT → trusted WSS → gateway) |
| `client/src/net/infinity.ts` | XPilot Infinity `xpilot-infinity-v1`: session record codec (OPEN/GAME/CONTROL/RESUME + replies), `InfinityWebSocketTransport` (admission, record backlog, resume), URL / mixed-content helpers |
| `client/src/net/ws.ts` | `GatewayTransport`: WebSocket framing for direct WSS and the legacy play.xpilot.org gateway, `rebind()` |
| `client/src/render.ts` | Canvas2D renderer and HUD (walls, objects, radar, pilots, inventory, callouts, chat + talk composer) |
| `client/src/fx.ts` | Neon (bloom at 1/4 size + light pools stamped from pre-rendered gradient sprites) and Scenery background (star sky and parallax nebula baked at device resolution, drawn as unscaled whole-pixel pattern blits; world-locked dust specks) |
| `client/src/tiles.ts` | bounded LRU of 256 px device tiles for the static wall layer (rock, rim light, surface features, outlines); the renderer snaps the camera to whole device pixels and blits the visible tiles once the zoom has settled, drawing directly while it moves |
| `client/src/terrain.ts` | Scenery terrain: per-island biomes, seamless rock tiles, province blending, crust decorations, wall wobble |
| `client/src/items.ts` | item bitmaps (classic XBMs), names and activation keys |
| `client/src/util.ts` | shared pure helpers: `clamp`, `mod`, `wrapDelta` (toroidal math), seeded `rng`, `hashStr`, `tileNoise`, `mkCanvas` |
| `client/src/input.ts` | classic key bindings → `KEY_*` bit vector, help table |
| `client/src/main.ts` | shell: join modal, server list, full-screen + Keyboard Lock, talk, rAF loop, `window.__xp` debug |
| `gateway/server.mjs` | static hosting, `/servers.json`, `/healthz`, WS→UDP bridge |
| `gateway/allowlist.mjs` | shared allowlist (meta list + static hosts, DNS pins, DoH fallback), the same policy as the browser/phase2 gateway |
| `test/unit.ts` | offline tests: codec, map RLE vs C reference, NG setup + handshake, inventory reset/pickups, helpers, malformed streams, gateway never-an-open-relay and crash-safety, certHash / datagram framing / transport fallback |
| `test/node-live.ts` | headless Node UDP client against a live server |
| `test/e2e.mjs` | headless Chrome 1280×800 via CDP: autojoin, fly, fire, shield, screenshots → `verify/` |

## Phase 1: classic 4.5.x client + WS→UDP gateway (done)

### Protocol coverage (`ClassicClient`)
- **Join:** contact (`MAGIC 0x4501F4ED` + `CONTACT_pack`) → `ENTER_QUEUE_pack` (queue position) → `ENTER_GAME` reply with
  the login port → `PKT_VERIFY` → reliable `PKT_REPLY(VERIFY)` + `PKT_MAGIC` + setup header + RLE map, which can span several
  reliable chunks → SHAPE, PLAY, power/turnspeed/turnresistance (+`_S`), DISPLAY, modifier banks, audio request,
  ASYNC_FPS → `PKT_REPLY(PLAY)` → playing.
- **Reliable stream:** `PKT_RELIABLE` offsets/loops, out-of-order and duplicate handling, `PKT_ACK` for every chunk, reliable
  types: MESSAGE, TALK_ACK, LEAVE/PLAYER/TEAM/SCORE/BASE, QUIT, REPLY, STRING, timing, etc.
- **Unreliable frame stream:** `PKT_START…PKT_END` with stale-frame rejection, SELF (+ SELF_ITEMS), MODIFIERS,
  FUEL/CANNON/TARGET (with ACK_*), RADAR/FASTRADAR, DAMAGED, LEAVE, WAR, SEEK, TIMING, SCORE_OBJECT, SHIP, ECM, REFUEL,
  CONNECTOR, LASER, MISSILE, BALL, MINE, ITEM, WRECKAGE, ASTEROID, WORMHOLE, DESTRUCT, SHUTDOWN, THRUSTTIME, SHIELDTIME,
  PHASINGTIME, ROUNDDELAY, LOSEITEM, PAUSED, APPEARING, EYES, TRANS, MESSAGE/TALK_ACK, debris and fastshot area
  encoding (`type / areas` → colour), and so on. Branches for older server versions follow `netclient.c`.
- **Keyboard:** `PKT_KEYBOARD` with a 9-byte bit vector, at most one per datagram (the server kicks "macros").
  Resent until `key_ack` catches up, plus a keepalive. Key RTT is measured from `key_ack`.
- **Talk** with retry until TALK_ACK. **View** negotiation: the server clamps it to 384–1024, and the client scales up to cover the screen.

### Rendering (`Renderer`)
- Canvas2D, `alpha:false`, `desynchronized`, DPR up to 3, so lines stay crisp on HiDPI. It redraws every rAF (60/120/144 Hz) on top of the 14–60 Hz
  server stream:
  frames sit on the server's own clock (`loops` tick counter; arrival times only steer the offset slowly and size the
  jitter headroom, `clock.ts`), everything (self ship and heading included) is **interpolated** on one alpha about
  1.5–3 frames behind, with bounded, saturating extrapolation (≤ 1.25 frames) when a frame is late, and the own heading
  is **predicted** locally from A/S and reconciled with the server's. Scenery off shows a faint world-locked starfield;
  ships flash the classic red/green marking lights; item glyphs are redrawn per device pixel ratio (Scale2x).
- Classic vector look: blue (#4e7cff) wall **outlines** with a soft glow, faint wall fill, diagonal blocks, fuel stations with
  level gauge, cannons, bases with owner names and team colours, targets, treasure, wormholes, gravity, checkpoints.
- Objects: ships from their parsed shape strings (self glow, cosmetic thrust flame, shields, names), shots and debris by
  colour, missiles, lasers, mines, items, balls and connectors, ECM, wreckage, asteroids, refuel beams.
- HUD: translucent panels. It has a status line (fps · server Hz · ping · KB/s), a radar on a **prebuilt map canvas** with the view rectangle,
  a PILOTS scoreboard, a fuel/speed panel, fading messages, notices, a lock-target arrow, a damage flash and an idle backdrop.
- Wrap-aware projection: every object is drawn at its nearest wrapped instance.

### Chrome & controls
Dark/cyan top bar that auto-hides after 2.5 s of no mouse movement, "← xpilot.org" link, join modal ("Multiplayer space
action since 1991") with the meta server list. Only 4.0–4.5 servers can be joined; NG servers show as "(NG — soon)". `?` opens help,
`⛶`/F11 goes full-screen with `navigator.keyboard.lock()` so Tab, Esc and friends reach the game. Classic keys are A/S turn,
Shift thrust, Enter fire, Space shield, F refuel, Tab mine, Ctrl connector, PgUp/PgDn/↓ lock, M talk, and the rest of
the classic set; arrow keys work as aliases. URL parameters are `?server=&port=&name=&autojoin=1&gw=`.

### Gateway security model (never an open relay)
- **Destination allowlist:** the host must resolve to a server in the live meta list or `STATIC_HOSTS`. Both the resolved IP
  and the hostname are checked. Private, CGNAT, multicast and 198.18/15 addresses are rejected, and DNS goes over DoH when the system resolver lies.
- **Port learning:** a session may only send to the contact port it opened with. Login ports are added only when the
  allowlisted server says so (the `ENTER_GAME` reply) or sends from them. Datagrams from any other source are dropped.
- **Limits:** Origin check (same host or `ALLOWED_ORIGINS`), 4 sessions per IP and 400 in total, token buckets at 120 pkt/s and 64 KiB/s, 2048 B
  max datagram, WS backpressure drop above 512 KB, 120 s idle timeout, one ephemeral UDP socket per session (closed on WS close).
- `test/unit.ts` proves the refusal of non-allowlisted hosts and of unlearned ports.

### Wire framing & WebTransport upgrade path
WS binary frame = `[u16 BE destination/source port][raw XPilot datagram]`. Text frames carry control messages:
`{"op":"hello"}`, `{"op":"rebind"}` and `{"op":"ping"}`. The framing is chosen to map 1:1 onto **WebTransport
datagrams** (the same 2-byte port prefix). The gateway would add an HTTP/3 listener (e.g. `@fails-components/webtransport` or a small
Rust `wtransport` sidecar), keep the same allowlist and session code, and the client would pick WT when `WebTransport` exists and fall back to WS.
Because WT datagrams are unreliable and unordered, they get rid of TCP head-of-line stalls, which is the main latency cost of the WS hop. The ClassicClient stays unchanged,
since it already tolerates loss and reordering like the C client.

### Field finding: multi-egress NAT
The build box picks one of about 8 public IPs per UDP flow. The server replies to the login packet at the **contact** flow's IP,
so the reply never arrives. The client therefore has `verifyTimeoutMs` (900 ms) + `rebind`: it opens a fresh gateway UDP socket and re-joins
as `nick2`, `nick3`, … (ghost slots expire after the server's 15 s setup timeout). Joins on the box take about 2–7 tries
(10–20 s). On a normal single-IP host (a deployed gateway), the first try succeeds and the code path stays dormant.

### Metrics (headless Chrome, 1280×800, game1)
`RESULT fps=60.0 serverFps=13.8 ping≈20–55 ms kbps≈0.8–3.4 frames≈158/12 s players=5 moved=155–537 px jsErrors=0`.
The bundle is `app.js` at 45 KB minified / about 17 KB gzip, with zero runtime dependencies. The whole page is about 59 KB on the wire.

## Prior art reviewed, and what we borrowed

**WPilot** (jfd/wpilot, about 2010; Node + WebSocket + Canvas): JSON messages over WebSocket, server-authoritative. The client
`GameLoop` uses a fixed-step accumulator and renders with an interpolation alpha, and the camera is a viewport centred on the player.
GUI elements fade in and out with alpha steps. It has a netstat/FPS readout, a message log, a scoreboard, warm-up and round states, a chat prompt and
a faint background grid. *Lessons:* the fading HUD and the always-visible netstat are good UX, while JSON over TCP is too heavy and too
jittery for 60 Hz.

**xpilot.io** (mpdairy, Rust → WASM): WebRTC DataChannel (unreliable) with WebSocket signalling, a 60 Hz sim with about 30 Hz
snapshots, local prediction with reconciliation, and other entities interpolated about 100 ms behind. Particles are client-only. The camera is
wrap-aware (nearest instance), the radar wall layer is a prebuilt canvas, HUD panels are translucent (`rgba(0,0,0,.55)`), and it has a
target/lock indicator, kill feed and respawn countdown. *Lessons:* an unreliable transport is essential, client-side smoothing makes
low server rates feel fluid, and an offscreen radar cache is cheap.

**Borrowed in Phase 1:** the prebuilt radar canvas, translucent panels, the auto-fading top bar, the netstat/FPS panel, the lock/target
indicator, the cosmetic thrust flame, wrap-aware nearest-instance projection, and camera/ship extrapolation between server frames.
**Planned:** kill feed and respawn countdown (Phase 2 HUD), true prediction and reconciliation and interpolation buffers (Phase 3/4,
when we own the protocol), and a WebTransport or WebRTC-style unreliable channel (Phase 2).

## Phase 2: NG/TNG + BloodsPilot, WebTransport, WebAudio
- **Protocols:** XPilot NG 4.7.x (`MAGIC 0x4F00…` family), plus TNG/5.x and BloodsPilot. They differ in version magic, new
  packets (polygon maps / `.xp2`, `PKT_SELF` fields, `PKT_POLYSTYLE`, `PKT_FASTSHOT` variants, team/score changes) and the
  setup stream (polygon map instead of a block map). Plan: a `ProtocolProfile` table that selects pack formats per version, as
  `netclient.c` does with `version >= 0x4xxx` branches, plus a polygon renderer path (edge styles, textures off).
- **Transport:** a WebTransport datagram listener in the gateway with the same framing and allowlist. The client prefers WT and falls back to WS.
- **Audio:** WebAudio with sample buffers keyed by the `PKT_AUDIO` sound ids (thrust loop, fire, explosion, …), plus spatial pan
  and volume falloff by distance.
- **HUD:** kill feed, respawn countdown, team colours, a talk history panel and touch/gamepad input (Gamepad API → key bits).
- Enable the NG entries in the server list.

## Phase 3: JSON-RPC 2.0 control plane + versioned binary datagrams
- **Control plane** (HTTPS + WS, JSON-RPC 2.0): `meta.list`, `meta.subscribe` (live server list), `auth.login` (optional
  accounts / OAuth, signed nickname tokens), `lobby.join`/`lobby.ready`, `chat.send`/`chat.subscribe`, `stats.player`. It is
  shared by play.xpilot.org, the lobby and the Rust server, and is easy to script and observe.
- **Data plane:** binary datagrams over WebTransport or UDP with a 1-byte version and 1-byte type header, 60 Hz state snapshots
  with delta compression against acked baselines, input packets carrying sequence numbers and the last N inputs (redundancy), and server
  acks for reconciliation. The gateway is unnecessary for servers that speak WT natively, and classic servers keep using
  the Phase 1 bridge.

## Phase 4: `xpilot-server-rs`
- Rust, a single binary: classic UDP protocol (so existing C and NG clients still work) **and** WebTransport + the Phase 3
  protocol on the same game state.
- Map loader for `.xp` (block maps) and `.xp2` (polygon XML), and server options parsing compatible with `defaults.txt` and map
  options.
- **Physics parity** with 4.5.5 (`update.c`, `collision.c`, `walls.c`): ship mass and thrust, gravity, friction, wall bounce,
  shots and items, with golden-trace tests that replay recorded C-server ticks and compare positions.
- Fixed 60 Hz tick, with clients interpolating about 2 ticks behind and predicting their own ship. Classic clients get the legacy
  frame rate (FPS option).
- An optional **WASM build of the shared physics crate**, so the browser runs the exact same prediction code.
- Robots (port of the classic robot AI), recording and replay, metrics (Prometheus), and a meta server registration.

## Running

```
npm i && npm run build && npm test
PORT=8095 node gateway/server.mjs            # env: STATIC_HOSTS, META, ALLOWED_ORIGINS, TRUST_PROXY, DNS_OVERRIDE
open http://localhost:8095/?server=game1.xpilot.org&autojoin=1
node test/e2e.mjs                            # headless Chrome e2e (needs the gateway running), screenshots in verify/
```

## Live deployment (play.xpilot.org/join)
- Repo: `xpilot-org/xpilot-webapp`, checked out on the droplet at `/opt/xpilot/webapp`. `deploy/compose.yaml` runs the
  image (`Dockerfile`: client built with esbuild, gateway on node:24-alpine, non-root, 96 MiB / 0.5 CPU) as the compose project
  `xpilot-webapp`, attached to xpilot-play's `xpilot-play_front` network as `native-gw` (172.31.0.20). It publishes no ports.
- xpilot-play's Caddy routes `/join` and `/join/*` (static + `servers.json`) and `/native-ws` (WebSocket) to it (`deploy/Caddyfile.snippet`). `/native/` 308s to `/join`, preserving the query string. COEP/COOP are not applied on `/join` (they stay on the unkernel client at `/`).
- `https://play.xpilot.org/join?host=…&port=…` joins immediately (pilot name comes from the shared `xpilot` cookie / `xpilot.prefs` localStorage). play.xpilot.org's `Join ▾` menu links here
  for classic 4.x servers.
- Update: `cd /opt/xpilot/webapp && git pull && cd deploy && docker compose up -d --build`. Remove: `docker compose down`
  plus the Caddy snippet.
