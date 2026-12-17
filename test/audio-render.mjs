// Render the game mixer and pack assets in headless Chrome. Run with node test/audio-render.mjs.
import { spawn, execFileSync } from "node:child_process"; import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), ".."), sleep = ms => new Promise(r => setTimeout(r, ms));
execFileSync("npm", ["run", "build"], { cwd: root });
execFileSync(path.join(root, "node_modules/.bin/esbuild"), ["test/render-harness.ts", "--bundle", "--format=esm", "--outfile=test/.render-harness.js", "--log-level=warning"], { cwd: root });
const types = { ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".html": "text/html" };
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
let id = 0; const pend = new Map(), requests = [];
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === "Network.requestWillBeSent") requests.push(new URL(m.params.request.url).pathname); pend.get(m.id)?.(m); pend.delete(m.id); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function evaluate(expression) {
  const { result, error } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}
async function settle(expression, ms = 5000) {   // like waitFor, but a timeout is a failed check, not an abort
  for (let t = 0; t < ms; t += 50) { if (await evaluate(expression)) return true; await sleep(50); }
  return false;
}
async function waitFor(expression, label) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate(expression)) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
const origin = `http://127.0.0.1:${srv.address().port}`;
let m, spring, page = {}, board = {};
const audioRequests = () => requests.filter(p => p.includes("/audio/"));
try {
  // The game page in a fresh profile: sound off, no audio/ requests; then the Audio pane's Pack select.
  await send("Network.enable"); await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin + "/join/index.html?hudpreview=1" });
  await waitFor(`document.readyState === "complete" && !!document.getElementById("aenable")`, "the game page");
  await sleep(1500);
  page.freshAudio = audioRequests(); page.freshOff = await evaluate(`!document.getElementById("aenable").checked`);
  await evaluate(`document.getElementById("helpbox").classList.remove("hidden"); document.getElementById("aenable").click()`);
  page.selectShown = await settle(`document.getElementById("apack").options.length >= 4 && !document.getElementById("apackrow").classList.contains("hidden")`);
  page.options = await evaluate(`[...document.getElementById("apack").options].map(o => o.textContent)`);
  page.manifests = audioRequests().filter(p => p.endsWith("pack.json"));
  const size = `(() => { const r = document.querySelector("#helpbox .keyscard").getBoundingClientRect(), a = document.getElementById("audioctl").getBoundingClientRect(); return [r.width, r.height, a.width, a.height].map(Math.round).join("x"); })()`;
  page.sizes = [];
  for (const width of [1280, 1024, 800, 600]) {   // the Pack row may not add a line to the Audio pane at any of these widths
    await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(100);
    const shown = await evaluate(`(document.getElementById("apackrow").classList.remove("hidden"), ${size})`);
    page.sizes.push({ width, shown, hidden: await evaluate(`(document.getElementById("apackrow").classList.add("hidden"), ${size})`) });
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.getElementById("apackrow").classList.toggle("hidden", document.getElementById("apack").options.length < 3)`);
  const before = requests.length;
  await evaluate(`(() => { const s = document.getElementById("apack"); s.value = "classic"; s.dispatchEvent(new Event("change")); })()`);
  await sleep(1500);
  page.classicLoads = requests.slice(before).filter(p => /\/audio\/classic\/[^/]+\.(ogg|mp3)$/.test(p)).length;
  page.saved = await evaluate(`JSON.parse(localStorage.getItem("xpilot.prefs") || "{}").audioPack`);
  await send("Page.reload");
  await waitFor(`document.readyState === "complete" && !!document.getElementById("apack")`, "the reloaded game page");
  page.restored = await settle(`document.getElementById("apack").value === "classic"`);
  const reloaded = requests.length;
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Shift", code: "ShiftLeft" }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft" });
  await sleep(1500);
  page.restoredLoads = requests.slice(reloaded).filter(p => /\/audio\/classic\/[^/]+\.(ogg|mp3)$/.test(p)).length;
  const beforeEl = requests.length;
  await evaluate(`(() => { const s = document.getElementById("apack"); s.value = "elevenlabs"; s.dispatchEvent(new Event("change")); })()`);
  await sleep(1500);
  page.elLoads = requests.slice(beforeEl).filter(p => /\/audio\/elevenlabs\/[^/]+\.(ogg|mp3)$/.test(p));
  page.elSaved = await evaluate(`JSON.parse(localStorage.getItem("xpilot.prefs") || "{}").audioPack`);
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
  board.picker = await evaluate(`[...(document.getElementById("pack")?.options ?? [])].map(o => o.value)`);
  if (board.picker.includes("classic")) {
    await evaluate(`(() => { const s = document.getElementById("pack"); s.value = "classic"; s.dispatchEvent(new Event("change")); })()`);
    board.switched = await settle(`(document.getElementById("ver").textContent || "").includes("Classic") && [...document.querySelectorAll("#tokens button")].some(b => b.textContent === "item.pickup:tank")`);
    const fire = `[...document.querySelectorAll("#tokens button")].find(b => b.textContent === "weapon.fire")`;
    const at = await evaluate(`(() => { const b = ${fire}; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); globalThis.auditions = []; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await send("Input.dispatchMouseEvent", { ...at, type: "mousePressed", button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { ...at, type: "mouseReleased", button: "left", clickCount: 1 });
    await settle("globalThis.auditions.length > 0");
    board.fire = await evaluate("globalThis.auditions[0]");
  }
  if (board.picker.includes("elevenlabs")) {   // three clicks on weapon.fire: the three ElevenLabs shots in turn
    await evaluate(`(() => { const s = document.getElementById("pack"); s.value = "elevenlabs"; s.dispatchEvent(new Event("change")); })()`);
    board.elSwitched = await settle(`(document.getElementById("ver").textContent || "").includes("ElevenLabs") && [...document.querySelectorAll("#tokens button")].find(b => b.textContent === "weapon.fire")?.title.includes("shot-3-low.ogg")`);
    const fire = `[...document.querySelectorAll("#tokens button")].find(b => b.textContent === "weapon.fire")`;
    board.elFire = [];
    for (let i = 0; i < 3; i++) {
      const at = await evaluate(`(() => { const b = ${fire}; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); globalThis.auditions = []; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await send("Input.dispatchMouseEvent", { ...at, type: "mousePressed", button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { ...at, type: "mouseReleased", button: "left", clickCount: 1 });
      await settle("globalThis.auditions.length > 0"); board.elFire.push(await evaluate("globalThis.auditions[0]")); await sleep(300);
    }
  }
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
check(page.freshOff && page.freshAudio.length === 0, `fresh profile: sound off, ${page.freshAudio.length} audio/ requests ${page.freshAudio.join(" ")}`);
check(["vector-arcade", "classic", "elevenlabs"].every(id => page.manifests.includes(`/join/audio/${id}/pack.json`)), "enabling sound loads the three pack manifests: " + page.manifests.join(" "));
check(page.selectShown && page.options.join("|") === "Auto (by map)|Vector Arcade|Classic|ElevenLabs", "Pack select appears with " + page.options.join(" / "));
check(page.sizes.every(s => s.shown === s.hidden), "Audio pane size unchanged by the Pack row (card w x h, pane w x h): " + page.sizes.map(s => `${s.width}px ${s.shown}${s.shown === s.hidden ? "" : " vs " + s.hidden}`).join(", "));
check(page.classicLoads > 0 && page.saved === "classic", `choosing Classic outside a map applies at once (${page.classicLoads} classic samples requested) and saves audioPack=${page.saved}`);
check(page.restored && page.restoredLoads > 0, `Classic restored after reload (select ${page.restored ? "shows" : "lost"} it, ${page.restoredLoads} classic samples after the first key)`);
check(board.switched && board.fire?.source === "sample" && board.fire.duration < 0.15, `soundboard switches to Classic (picker ${(board.picker ?? []).join("/")}): weapon.fire plays ${board.fire?.source ?? "nothing"}${board.fire?.duration ? `, ${f(board.fire.duration * 1000)} ms` : ""}`);
check(page.elLoads?.length > 0 && page.elSaved === "elevenlabs", `choosing ElevenLabs applies at once (${page.elLoads?.length} ElevenLabs samples requested: ${(page.elLoads ?? []).map(p => p.split("/").pop()).join(" ")}) and saves audioPack=${page.elSaved}`);
const shotLens = [0.36, 0.32, 0.40], near = (d, want) => d > want - 0.05 && d <= want + 0.01;   // source lengths; the leading-silence trim may shorten them
const elFire = board.elFire ?? [];
check(board.elSwitched && elFire.length === 3 && elFire.every(a => a?.source === "sample") && new Set(elFire.map(a => a.duration.toFixed(3))).size === 3 && elFire.every(a => shotLens.some(w => near(a.duration, w))),
  `soundboard switches to ElevenLabs: three weapon.fire clicks play three different shot files (${elFire.map(a => a?.duration ? f(a.duration * 1000) + " ms" : a?.source ?? "nothing").join(", ")})`);
const cl = m.classic ?? {};
check(!cl.error && cl.decoded?.opus?.failed.length === 0 && cl.decoded?.mp3?.failed.length === 0 && cl.decoded.opus.own === 46 && cl.decoded.mp3.own === 46,
  `Classic: every resolved sample decodes, 46 Classic files in each codec (${cl.error ?? `opus ${cl.decoded?.opus?.own} own + ${cl.decoded?.opus?.total - cl.decoded?.opus?.own} inherited / mp3 ${cl.decoded?.mp3?.own} + ${cl.decoded?.mp3?.total - cl.decoded?.mp3?.own}, failed ${[...(cl.decoded?.opus?.failed ?? []), ...(cl.decoded?.mp3?.failed ?? [])].join(" ")}`})`);
check(!cl.error && cl.silent?.length === 0 && cl.events > 70, `Classic: every server event Vector Arcade plays starts a decoded sample (${cl.events} events, silent: ${(cl.silent ?? []).join(" ")})`);
for (const codec of ["opus", "mp3"]) {
  const t = cl[`thrust.${codec}`];
  const b = cl[`tractor.${codec}`];
  // beep_robotic.au has its own amplitude pattern (2.2 dB std in 50 ms windows on its own), so this checks for gaps, not flatness
  check(b && b.levelDb > -45 && b.steadyStdDb < 3 && b.dipDb < 10 && b.after < -50 && b.sample, `Classic ${codec} tractor beam: beep_robotic.au loop without gaps, level ${f(b?.levelDb)} dB, std ${f(b?.steadyStdDb)} dB, peak-to-dip ${f(b?.dipDb)} dB, after the beam ${f(b?.after)} dB`);
  check(t && t.levelDb > -40 && t.steadyStdDb < 1.5 && t.after < -50 && t.sample, `Classic ${codec} thrust: thrust.au loop, level ${f(t?.levelDb)} dB, std ${f(t?.steadyStdDb)} dB, after release ${f(t?.after)} dB`);
}
const el = m.elevenlabs ?? {};
check(!el.error && ["opus", "mp3"].every(c => el.decoded?.[c]?.failed.length === 0 && el.decoded[c].own === 6 && el.decoded[c].channels.join() === "1"),
  `ElevenLabs: every resolved sample decodes, its 6 files mono in each codec (${el.error ?? ["opus", "mp3"].map(c => `${c} ${el.decoded?.[c]?.own} own + ${el.decoded?.[c]?.total - el.decoded?.[c]?.own} inherited, channels ${el.decoded?.[c]?.channels}, failed ${(el.decoded?.[c]?.failed ?? []).join(" ") || "none"}`).join(" / ")})`);
check(!el.error && el.silent?.length === 0 && el.events > 70, `ElevenLabs: every server event Vector Arcade plays starts a decoded sample (${el.events} events, silent: ${(el.silent ?? []).join(" ")})`);
for (const codec of ["opus", "mp3"]) {
  const d = el[`shots.${codec}`]?.durations ?? [];
  check(d.length === 4 && !el[`shots.${codec}`].oscillators && d.slice(0, 3).every((x, i) => near(x, shotLens[i])) && d[3] === d[0],
    `ElevenLabs ${codec}: four shots play shot-1, shot-2-high, shot-3-low, shot-1 in turn (${d.map(x => f(x * 1000) + " ms").join(", ")})`);
}
process.exit(fails ? 1 : 0);
