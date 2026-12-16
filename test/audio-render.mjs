// Render the game mixer and pack assets in headless Chrome. Run with node test/audio-render.mjs.
import { spawn, execFileSync } from "node:child_process"; import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), ".."), sleep = ms => new Promise(r => setTimeout(r, ms));
execFileSync("npm", ["run", "build"], { cwd: root });
execFileSync(path.join(root, "node_modules/.bin/esbuild"), ["test/render-harness.ts", "--bundle", "--format=esm", "--outfile=test/.render-harness.js", "--log-level=warning"], { cwd: root });
const types = { ".js": "text/javascript", ".json": "application/json", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".html": "text/html" };
const srv = http.createServer((q, s) => {
  const u = new URL(q.url, "http://x").pathname, relative = u.replace(/^\/join\//, "/");
  const f = u === "/" ? null : u === "/h.js" ? path.join(root, "test/.render-harness.js") : path.join(root, "client/public", path.normalize(relative));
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
async function evaluate(expression) {
  const { result, error } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}
async function waitFor(expression, label) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate(expression)) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
const origin = `http://127.0.0.1:${srv.address().port}`;
let m, spring;
try {
  await send("Page.navigate", { url: origin + "/" });
  await waitFor(`typeof globalThis.scenarios === "function"`, "the offline render harness");
  m = await evaluate("scenarios()");
  await send("Page.navigate", { url: origin + "/join/soundboard.html" });
  const springButton = `Array.from(document.querySelectorAll("#tokens button")).find(button => button.textContent === "ship.bounce")`;
  await waitFor(`Boolean(${springButton})`, "the soundboard's spring button");
  await evaluate(`(() => {
    globalThis.auditions = [];
    const startSample = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      globalThis.auditions.push({ source: "sample", duration: this.buffer?.duration });
      return startSample.apply(this, args);
    };
    const startFallback = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      globalThis.auditions.push({ source: "oscillator" });
      return startFallback.apply(this, args);
    };
  })()`);
  const point = await evaluate(`(() => {
    const button = ${springButton};
    button.scrollIntoView({ block: "center" });
    const rect = button.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  await send("Input.dispatchMouseEvent", { ...point, type: "mousePressed", button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { ...point, type: "mouseReleased", button: "left", clickCount: 1 });
  try {
    await waitFor("globalThis.auditions.length > 0", "soundboard playback after the first click");
  } catch (error) {
    const statusText = await evaluate(`document.getElementById("ver")?.textContent`);
    throw new Error(`${error.message}. Soundboard status: ${statusText}`);
  }
  spring = await evaluate("globalThis.auditions[0]");
} finally {
  ws.close(); ch.kill(); srv.close();
}
const f = x => Math.round(x * 100) / 100;
console.log(JSON.stringify(m, (k, v) => typeof v === "number" ? f(v) : v, 1));
let fails = 0; const check = (ok, msg) => { console.log((ok ? "ok   " : "FAIL ") + msg); if (!ok) fails++; };
check(m.idle.voices === 0 && m.idle.peakDb < -100, `idle for 20 s: ${m.idle.voices} voices, ${f(m.idle.peakDb)} dBFS peak`);
check(m.resting.voices === 0 && m.resting.peakDb < -100,
  `100 full-volume contacts while resting: ${m.resting.voices} voices, ${f(m.resting.peakDb)} dBFS peak`);
check(m.thrust.levelDb > -40 && m.thrust.steadyStdDb < 1.5, "thrust: audible and steady (no waves): std " + f(m.thrust.steadyStdDb) + " dB");
check(m.thrust.after < -50, "thrust: stops after release");
check(m["death.ship"].tailEnd >= 4 && m["death.ship"].tailEnd <= 7, "ship death lingers 4-7 s: " + f(m["death.ship"].tailEnd));
check(m["death.cannon"].tailEnd < m["death.ship"].tailEnd, "cannon tail shorter than a ship's: " + f(m["death.cannon"].tailEnd));
check(m["death.small"].tailEnd > 0 && m["death.small"].tailEnd <= 0.25, "small explosion is a short audible pop: " + f(m["death.small"].tailEnd));
for (const k of ["death.ship", "death.cannon", "death.small"]) check(m[k].peakDb <= 0.1, k + ": no clipping (" + f(m[k].peakDb) + " dBFS)");
for (const codec of ["opus", "mp3"]) {
  for (const variant of [1, 2]) {
    const k = `cannon.${codec}.${variant}`, { centroidHz, lowPeakShare, tailSec, peakDb, voices, oscillators } = m[k];
    check(voices === 2 && oscillators === 0, `${k}: decoded crack and one debris tail`);
    check(centroidHz > 1500 && lowPeakShare <= 0.3,
      `${k}: centroid ${f(centroidHz)} Hz, strongest low decay bin ${f(lowPeakShare * 100)}%`);
    check(tailSec >= 2 && tailSec <= 3 && peakDb <= -1, `${k}: tail ${f(tailSec)} s, peak ${f(peakDb)} dBFS`);
  }
  for (const order of ["server-first", "derived-first"]) {
    const k = `spring.${codec}.${order}`, { dominantHz, pitchHz, flatness, durationSec, voices, oscillators } = m[k];
    check(voices === 1 && oscillators === 0, `${k}: one decoded voice per impact`);
    check(durationSec >= 0.08 && durationSec <= 0.2 && dominantHz >= 120 && dominantHz <= 350 &&
      pitchHz.every((hz, i) => hz >= 120 && hz <= 350 && (i === 0 || hz <= pitchHz[i - 1])),
      `${k}: ${f(durationSec * 1000)} ms, strongest bin ${f(dominantHz)} Hz, onset pitch ${pitchHz.map(f).join(" / ")} Hz`);
    check(flatness < 0.04, `${k}: quiet pitched onset, flatness ${f(flatness)}`);
  }
}
for (const [cue, stats] of Object.entries(m.drumAudit)) {
  if (cue.startsWith("ship.explode.")) continue;
  const { lowShare, flatness, drumLike, peakDb } = stats;
  check(!drumLike && peakDb > -50 && peakDb <= -1,
    `${cue}: bass body ${f(lowShare * 100)}%, onset flatness ${f(flatness)}, peak ${f(peakDb)} dBFS`);
}
for (const extension of ["ogg", "mp3"]) {
  const stats = cue => m.drumAudit[`${cue}.${extension}`];
  const cannon = stats("weapon.cannon"), shots = [stats("weapon.fire.1"), stats("weapon.fire.2")];
  const falls = ({ pitchHz: [a, b, c] }) => a > b && b > c;
  check(falls(cannon) && shots.every(shot => falls(shot) && cannon.pitchHz[0] < shot.pitchHz[0] && cannon.durationMs > shot.durationMs),
    `${extension}: all shots fall in pitch, and the cannon starts lower and lasts longer`);
  const lost = stats("ball.lost"), pickup = stats("ball.enemy_pickup");
  check(falls(lost) && pickup.pitchHz.every((hz, i) => Math.abs(hz - lost.pitchHz[2 - i]) <= 25),
    `${extension}: ball pickup mirrors the lost notes (${pickup.pitchHz.map(f).join(" / ")} Hz)`);
}
check(m.pickup.tailEnd < 0.6 && Math.abs(m.pickup.energyDb - m.pickup.aloneEnergyDb) < 1, "pickup plays only the chime (energy equals the chime alone)");
check(m.tractor.levelDb > -45 && m.tractor.steadyStdDb < 2, "tractor: continuous loop: std " + f(m.tractor.steadyStdDb) + " dB");
check(m.tractor.after < -50, "tractor: stops when the beam ends");
check(spring.source === "sample" && spring.duration >= 0.08 && spring.duration <= 0.2,
  `soundboard first spring click: ${spring.source}${spring.duration ? `, ${f(spring.duration * 1000)} ms` : ""}`);
process.exit(fails ? 1 : 0);
