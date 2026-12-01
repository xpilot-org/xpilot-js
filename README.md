# xpilot-js

**XPilot JS**: a native TypeScript + Canvas2D browser client for XPilot (Classic 4.5.5, NG/TNG and Infinity), plus a
WS→UDP gateway with a strict allowlist. It connects over WebTransport, WebSocket or the UDP relay, and powers the default
*Join* on [play.xpilot.org](https://play.xpilot.org).

Part of bringing XPilot to the web era ([www.xpilot.org/modern/](https://www.xpilot.org/modern/)):
[xpilot-web](https://github.com/xpilot-org/xpilot-web) (umbrella: protocol specs, the xpilot-edge sidecar, server patches) ·
[xpilot-play](https://github.com/xpilot-org/xpilot-play) (the play.xpilot.org lobby) ·
[xpilot-meta](https://github.com/xpilot-org/xpilot-meta) (HTTPS meta server) · [xpilot-classic](https://github.com/xpilot-org/xpilot-classic).
This repo was called `xpilot-web` until December 2026.

See [ARCHITECTURE.md](ARCHITECTURE.md).

```
npm i && npm run build && npm test
PORT=8095 node gateway/server.mjs
# http://localhost:8095/?server=game1.xpilot.org&autojoin=1
node test/e2e.mjs   # headless Chrome e2e → verify/*.png
```

Live: https://play.xpilot.org/join (deploy: `deploy/`, see ARCHITECTURE.md). License: GPL-2.0 (protocol code ported from XPilot 4.5.5).

Servers: [XPilot Infinity](https://github.com/kekyo/xpilot-infinity) over its WebSocket endpoint; classic 4.x (block maps, protocol 0x4501), XPilot NG 4.7.x and TNG 5.x (polygon maps, protocol 0x4F15, negotiated at contact with a fallback to 0x4501).
