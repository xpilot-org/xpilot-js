# XPilot native web client

Native browser XPilot: a TypeScript + Canvas2D client that speaks the classic 4.5.x protocol, plus a WS→UDP gateway
with a strict allowlist. See [ARCHITECTURE.md](ARCHITECTURE.md).

```
npm i && npm run build && npm test
PORT=8095 node gateway/server.mjs
# http://localhost:8095/?server=game1.xpilot.org&autojoin=1
node test/e2e.mjs   # headless Chrome e2e → verify/*.png
```

Live: https://play.xpilot.org/native/ (deploy: `deploy/`, see ARCHITECTURE.md). License: GPL-2.0 (protocol code ported from XPilot 4.5.5).
