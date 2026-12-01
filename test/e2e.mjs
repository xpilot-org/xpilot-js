// End-to-end: headless Chrome -> native client -> local gateway -> live XPilot server.
// usage: node test/e2e.mjs [url] [outdir]
//   default url: http://localhost:8095/?server=game1.xpilot.org&port=15345&name=NativeE2E&autojoin=1
import { spawn } from "node:child_process"; import { writeFileSync, mkdirSync } from "node:fs";
const URL_ = process.argv[2] || "http://localhost:8095/?server=game1.xpilot.org&port=15345&name=NativeE2E&autojoin=1";
const OUT = process.argv[3] || "verify"; mkdirSync(OUT, { recursive: true });
const W = +(process.env.W || 1280), H = +(process.env.H || 800);
const port = 9655; const sleep = ms => new Promise(r => setTimeout(r, ms));
const ch = spawn("google-chrome", ["--headless=new", `--remote-debugging-port=${port}`, "--no-sandbox", "--user-data-dir=/tmp/xp-nw-" + Date.now(),
  "--no-proxy-server", `--window-size=${W},${H}`, "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
  "--enable-gpu-rasterization", "about:blank"], { stdio: "ignore" });
let t; for (let i = 0; i < 50; i++) { try { t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(200); } }
const ws = new WebSocket(t.find(x => x.type === "page").webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); const EXC = []; let bytes = 0; const sizes = {};
ws.onmessage = e => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  if (m.method === "Network.responseReceived") sizes[m.params.requestId] = m.params.response.url;
  if (m.method === "Network.loadingFinished") { bytes += m.params.encodedDataLength; const u = sizes[m.params.requestId]; if (u && !u.includes("servers.json")) console.log("  loaded", u.replace(/^https?:\/\/[^/]+/, ""), m.params.encodedDataLength, "B"); }
  if (m.method === "Runtime.consoleAPICalled") console.log("  page:", m.params.args.map(a => a.value ?? a.description).join(" ").slice(0, 300));
  if (m.method === "Runtime.exceptionThrown") { EXC.push(m.params.exceptionDetails); console.log("  EXC:", JSON.stringify(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails).slice(0, 600)); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async e => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true })).result.result?.value;
const shot = async n => { const r = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(`${OUT}/${n}.png`, Buffer.from(r.result.data, "base64")); console.log("  shot", `${OUT}/${n}.png`); };
const KEYS = { End: ["End", 35], Shift: ["ShiftLeft", 16], a: ["KeyA", 65], s: ["KeyS", 83], Enter: ["Enter", 13], " ": ["Space", 32], f: ["KeyF", 70] };
const key = (type, k) => send("Input.dispatchKeyEvent", { type, key: k, code: KEYS[k][0], windowsVirtualKeyCode: KEYS[k][1], nativeVirtualKeyCode: KEYS[k][1] });
await send("Page.enable"); await send("Network.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: +(process.env.DPR || 1), mobile: false });
const t0 = Date.now(); await send("Page.navigate", { url: URL_ });
let st;
for (let i = 0; i < 240; i++) { st = await ev("JSON.stringify(window.__xp||{})"); const x = JSON.parse(st || "{}"); if (x.phase === "playing" && x.frames > 20) break; if (i % 10 === 0) console.log("  …", x.status); await sleep(500); }
const s0 = JSON.parse(st); console.log(`playing after ${((Date.now() - t0) / 1000).toFixed(1)}s: map=${s0.map} players=${s0.players} serverFps=${s0.serverFps?.toFixed(1)} status=${s0.status}`);
await sleep(2500); await shot("01-spawned");
const before = JSON.parse(await ev("JSON.stringify(window.__xp.self)"));
// fly: thrust + turn + fire
await key("keyDown", "Shift");
for (let i = 0; i < 10; i++) { await key("keyDown", "a"); await sleep(70); await key("keyUp", "a"); await key("keyDown", "Enter"); await sleep(60); await key("keyUp", "Enter"); }
await shot("02-thrust-fire");
for (let i = 0; i < 8; i++) { await key("keyDown", "Enter"); await sleep(60); await key("keyUp", "Enter"); await sleep(60); }
await key("keyUp", "Shift");
const mid = JSON.parse(await ev("JSON.stringify(window.__xp.self)"));
await shot("03-flying");
await key("keyDown", " "); await sleep(500); await shot("04-shield"); await key("keyUp", " ");
await sleep(3000);
const x = JSON.parse(await ev("JSON.stringify(window.__xp)"));
await shot("05-after");
console.log("self before:", JSON.stringify(before)); console.log("self after: ", JSON.stringify(mid));
const moved = before && mid ? Math.hypot(mid.x - before.x, mid.y - before.y) : -1;
console.log(`RESULT fps=${x.fps.toFixed(1)} serverFps=${x.serverFps.toFixed(1)} ping=${x.ping.toFixed(0)}ms kbps=${x.kbps.toFixed(2)} frames=${x.frames} players=${x.players} moved=${moved.toFixed(0)}px headingΔ=${before && mid ? mid.heading - before.heading : "?"} fuelΔ=${before && mid ? mid.fuelSum - before.fuelSum : "?"} jsErrors=${EXC.length + x.errors} pageBytes=${bytes}`);
if (process.env.EXPLODE) {   // self-destruct and capture the explosion (wreckage + debris)
  await key("keyDown", "End"); await sleep(80); await key("keyUp", "End");
  let shotN = 0; const tEnd = Date.now() + 12000;
  while (Date.now() < tEnd && shotN < 6) {
    const n = await ev("(() => { const f = window.__xpFrame; return f ? f.wreckage.length * 1000 + f.debris.reduce((a, d) => a + d.pts.length / 2, 0) : 0; })()");
    if (n >= 1000) { await shot(`06-explosion-${++shotN}`); console.log("  explosion frame: wreckage*1000+sparks =", n); await sleep(250); } else await sleep(40);
  }
}
await ev("document.getElementById('leave').click()"); await sleep(600);
ch.kill(); process.exit(0);
