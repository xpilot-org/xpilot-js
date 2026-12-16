// Offline-render regression tests (0.5.27): bundles test/render-harness.ts, serves it with the pack assets, renders thrust / death /
// pickup / tractor scenarios in headless Chrome's OfflineAudioContext and checks the levels.  usage: node test/audio-render.mjs
import { spawn, execFileSync } from "node:child_process"; import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import assert from "node:assert/strict";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), ".."), sleep = ms => new Promise(r => setTimeout(r, ms));
execFileSync(path.join(root, "node_modules/.bin/esbuild"), ["test/render-harness.ts", "--bundle", "--format=esm", "--outfile=test/.render-harness.js", "--log-level=warning"], { cwd: root });
const types = { ".js": "text/javascript", ".json": "application/json", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".html": "text/html" };
const srv = http.createServer((q, s) => {
  const u = new URL(q.url, "http://x").pathname, f = u === "/" ? null : u === "/h.js" ? path.join(root, "test/.render-harness.js") : path.join(root, "client/public", path.normalize(u));
  if (!f) { s.writeHead(200, { "content-type": "text/html" }); return s.end('<!doctype html><script type="module" src="/h.js"><\/script>'); }
  fs.readFile(f, (err, b) => { if (err) { s.writeHead(404); return s.end(); } s.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" }); s.end(b); });
}).listen(0, "127.0.0.1");
await new Promise(r => srv.once("listening", r));
const port = 9700 + Math.floor(Math.random() * 200);
const chrome = process.env.CHROME || "google-chrome";
const ch = spawn(chrome, ["--headless=new", "--remote-debugging-port=" + port, "--no-sandbox", "--user-data-dir=/tmp/xp-render-" + Date.now(), "--autoplay-policy=no-user-gesture-required", "about:blank"], { stdio: "ignore" });
let t; for (let i = 0; i < 60 && !t; i++) { try { t = await (await fetch("http://127.0.0.1:" + port + "/json")).json(); } catch { await sleep(250); } }
const ws = new WebSocket(t.find(x => x.type === "page").webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); pend.delete(m.id); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Page.navigate", { url: "http://127.0.0.1:" + srv.address().port + "/" }); await sleep(1500);
const r = await send("Runtime.evaluate", { expression: "scenarios().then(x => JSON.stringify(x))", awaitPromise: true, returnByValue: true });
ws.close(); ch.kill(); srv.close();
if (r.result.exceptionDetails) { console.error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails); process.exit(1); }
const m = JSON.parse(r.result.result.value), f = x => Math.round(x * 100) / 100;
console.log(JSON.stringify(m, (k, v) => typeof v === "number" ? f(v) : v, 1));
let fails = 0; const check = (ok, msg) => { console.log((ok ? "ok   " : "FAIL ") + msg); if (!ok) fails++; };
check(m.thrust.levelDb > -40 && m.thrust.steadyStdDb < 1.5, "thrust: audible and steady (no waves): std " + f(m.thrust.steadyStdDb) + " dB");
check(m.thrust.after < -50, "thrust: stops after release");
check(m["death.ship"].tailEnd >= 4 && m["death.ship"].tailEnd <= 7, "ship death lingers 4-7 s: " + f(m["death.ship"].tailEnd));
check(m["death.cannon"].tailEnd >= 1.5 && m["death.cannon"].tailEnd < m["death.ship"].tailEnd, "cannon tail shorter than a ship's: " + f(m["death.cannon"].tailEnd));
check(m["death.small"].tailEnd <= 1.6 && m["death.small"].tailEnd < m["death.cannon"].tailEnd, "small explosion is the shortest: " + f(m["death.small"].tailEnd));
for (const k of ["death.ship", "death.cannon", "death.small"]) check(m[k].peakDb <= 0.1, k + ": no clipping (" + f(m[k].peakDb) + " dBFS)");
check(m.pickup.tailEnd < 0.6 && Math.abs(m.pickup.energyDb - m.pickup.aloneEnergyDb) < 1, "pickup plays only the chime (energy equals the chime alone)");
check(m.tractor.levelDb > -45 && m.tractor.steadyStdDb < 2, "tractor: continuous loop: std " + f(m.tractor.steadyStdDb) + " dB");
check(m.tractor.after < -50, "tractor: stops when the beam ends");
process.exit(fails ? 1 : 0);
