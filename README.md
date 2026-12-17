# xpilot-js

> Part of [XPilot Web](https://github.com/xpilot-org/xpilot-web), bringing XPilot to the web era. See that repo for the architecture, protocols, and roadmap.

**XPilot JS**: a native TypeScript + Canvas2D browser client for XPilot (Classic 4.5.5, NG/TNG and Infinity), plus a
WS→UDP gateway with a strict allowlist. It connects over WebTransport, WebSocket or the UDP relay, and powers the default
*Join* on [play.xpilot.org](https://play.xpilot.org).

Related: [xpilot-play](https://github.com/xpilot-org/xpilot-play) (the lobby) ·
[xpilot-meta](https://github.com/xpilot-org/xpilot-meta) (HTTPS meta server) ·
[xpilot-classic](https://github.com/xpilot-org/xpilot-classic). Formerly named `xpilot-web`.
Design and internals: [ARCHITECTURE.md](ARCHITECTURE.md).

```
npm i && npm run build && npm test
PORT=8095 node gateway/server.mjs
# http://localhost:8095/?server=game1.xpilot.org&autojoin=1
node test/e2e.mjs   # headless Chrome e2e → verify/*.png
```

Live: https://play.xpilot.org/join (deploy: `deploy/`, see ARCHITECTURE.md). License: GPL-2.0 (protocol code ported from XPilot 4.5.5). Exception: the sound effects in `client/public/audio/vector-arcade/` (`.ogg`/`.mp3`) are from [Soundza](https://soundza.com) and are **Soundza-licensed, not GPL** (see `CREDITS.md` there). The Classic pack in `client/public/audio/classic/` comes from the original 1993 XPilot sound archive and a third-party copy of further classic files at fun-lover.com; neither states a license (**not GPL**; see `CREDITS.md` there). The ElevenLabs pack in `client/public/audio/elevenlabs/` was made by Bjørn with [ElevenLabs](https://elevenlabs.io); the ElevenLabs plan and license terms are still to be confirmed, so treat it as **not GPL** until they are (see `CREDITS.md` there).

Servers: [XPilot Infinity](https://github.com/kekyo/xpilot-infinity) over its WebSocket endpoint; classic 4.x (block maps, protocol 0x4501), XPilot NG 4.7.x and TNG 5.x (polygon maps, protocol 0x4F15, negotiated at contact with a fallback to 0x4501).
