// XPilot native web client: UI shell, input, main loop.
import { ClassicClient, Frame } from "./net/classic";
import { GatewayTransport } from "./net/ws";
import { authority, connectTransport, lookupListing, type DatagramTransport, type TransportKind } from "./net/transport";
import { parseJoinTarget, type JoinTarget } from "./net/target";
import type { InfinityWebSocketTransport } from "./net/infinity";
import { Renderer, Hud } from "./render";
import { BINDINGS, STARTER, applyBindings, blocksHelpShortcut, helpGesture, helpHTML, helpOpenAfter, keycaps, tuneKey } from "./input";
import { getPref, setPref, callsign, prefBindings } from "./prefs";
import { KEY } from "./net/proto";
import { clamp } from "./util";
import { PlayoutClock } from "./clock";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const qs = new URLSearchParams(location.search);
const canvas = $<HTMLCanvasElement>("c");
const R = new Renderer(canvas);
{ const w = qs.get("walls"); if (w === "outline" || w === "filled" || w === "grid") R.wallStyle = w; }   // default: classic boxed grid
{ const off = (k: string) => { const v = qs.get(k); return v === "0" || v === "false"; };   // debug / taste: ?predict=0 ?lights=0 ?stars=0
  R.predictTurns = !off("predict"); R.navLights = !off("lights"); R.starfield = !off("stars"); }
{ const z = Number(getPref("zoom")); R.zoom = R.zoomTarget = z > 0 ? R.clampZoom(z) : 1; }
let view = R.resize();
(window as any).__xpR = R;   // debug / e2e: camera and smoothed ship state
// ---------------------------------------------------------------- look toggles: Neon (bloom + light) and Scenery (stars, nebula, wall texture)
for (const [id, key] of [["neon", "neon"], ["scenery", "scenery"]] as const) {
  const q = new URLSearchParams(location.search).get(key);
  let on = q !== null ? q !== "0" && q !== "false" : getPref(key) !== false;   // on unless the pilot turned it off
  const btn = $(id) as HTMLButtonElement;
  const set = (v: boolean, save: boolean) => { on = v; R.fx[key] = v; btn.setAttribute("aria-pressed", String(v)); btn.classList.toggle("on", v);
    if (save) setPref(key, v ? undefined : false); };
  set(on, false);
  btn.onclick = () => { set(!on, true); btn.blur(); canvas.focus({ preventScroll: true }); };
}

let client: ClassicClient | null = null, transport: DatagramTransport | null = null;
let frame: Frame | null = null, prev: Frame | null = null;
// ---------------------------------------------------------------- playout buffer
// Frames are placed on the server's own clock (its `loops` tick counter), not on packet arrival times; arrivals only
// steer the timeline's offset slowly and size the jitter headroom. We render at now − (1 frame + headroom),
// interpolating between the frames around that time, and briefly extrapolate (≤ 1.25 frames, saturating) when the next
// one is late, so minor network jitter never freezes and then surges motion. See clock.ts.
const clock = new PlayoutClock<Frame>();
(window as any).__xpClock = clock;   // debug / e2e
const nominalMs = () => 1000 / Math.max(1, client?.setup?.fps || 14);
function playout(f: Frame) { clock.push(f, nominalMs()); }
function pickFrames(now: number): [Frame | null, Frame | null, number] {
  if (!clock.hist.length) return [frame, prev, 1];
  return clock.pick(now);
}
const hud: Hud = { fps: 0, serverFps: 0, ping: 0, kbps: 0, server: "", thrusting: false, messages: [], talk: null, hint: null }; (window as any).__xpHud = hud;   // tests
let joinedAt = 0, hintShown = false;
const held = new Set<string>();
const heldBits = new Map<string, number[]>();
const stats = { rafFrames: 0, errors: 0, serverFrames: 0 };
const dbg = (window as any).__xp = { phase: "idle", fps: 0, serverFps: 0, ping: 0, frames: 0, self: null as any, map: "", players: 0, status: "", errors: 0, kbps: 0, drawMs: 0, selfId: -1, selfName: "", nick: "", selfFlagged: false, transport: "", transportUrl: "" };
window.addEventListener("error", () => { dbg.errors = ++stats.errors; });

// ---------------------------------------------------------------- what to join
// No server picker here: play.xpilot.org's list is the only one. It links to
//   /join?host=…&port=…   (also accepted: ?server=host[:port]; ?name=/ ?nick= honored if present, then stripped)
//   /join?host=…&port=…&direct=1[&edge=host:port][&hash=…]   Direct connect: a host that may not be on the meta list. If it is
//   listed, its published transports are used as usual; if not, only its own xpilot-edge is tried (WebTransport / WSS), never the gateway,
//   then an XPilot Infinity WebSocket listener (wss://host:15347/xpilot).
//   /join?host=…&port=15347&direct=1&proto=infinity[&scheme=ws|wss]  or  ?host=wss://H:P/xpilot   XPilot Infinity over xpilot-infinity-v1.
// and anything else (no server, Leave, disconnect) goes back to "/" when served under /join (or legacy /native/).
const underLobby = /^\/(join|native)(\/|$)/.test(location.pathname);
const gwBase = qs.get("gw") || `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${underLobby ? "/native-ws" : "/udp"}`;
const LOBBY = "/";
const parsed = parseJoinTarget(qs);
const target = parsed || (underLobby ? null : { host: "game1.xpilot.org", port: 15345, direct: false } as JoinTarget);   // local dev: no lobby, default to game1
const hostPort = target ? authority(target.host, target.port) : "";
// pilot name: explicit ?name=/?nick= > saved override (cookie + localStorage `xpilot.prefs`, shared with play.xpilot.org) > a fresh callsign
const cleanNick = (v: unknown) => String(v || "").replace(/[^\x20-\x7e]/g, "").trim().slice(0, 15);
const nick = cleanNick(qs.get("name") || qs.get("nick")) || cleanNick(getPref("name")) || callsign();
if (nick !== getPref("name")) setPref("name", nick);
// Keep the address bar shareable: drop name/nick once we've read them.
if (qs.has("name") || qs.has("nick")) {
  const u = new URL(location.href); u.searchParams.delete("name"); u.searchParams.delete("nick");
  history.replaceState(null, "", u.pathname + u.search + u.hash);
}
const toLobby = () => { if (underLobby) location.replace(LOBBY); };
const statusEl = $("status");

// ship handling: ?turnspeed=&power= or last used (=/− turn speed, Shift = / Shift − power; numpad +/− and */÷ too)

// default turn speed 40 with turnresistance 0.22 (classic 0.12 lets the spin coast after A/S is released, which is what
// overshot at 52; 30 felt slow). Only values the pilot chose with +/− are saved (older builds' xp.tuning is ignored).
const DEF_TURN = 40, DEF_POWER = 45;
const tuning = { turnspeed: +(qs.get("turnspeed") || Number(getPref("turnspeed")) || DEF_TURN), power: +(qs.get("power") || Number(getPref("power")) || DEF_POWER) };
function tune(dt: number, dp: number) {
  tuning.turnspeed = clamp(tuning.turnspeed + dt, 4, 64); tuning.power = clamp(tuning.power + dp, 5, 55);
  if (dt) setPref("turnspeed", tuning.turnspeed === DEF_TURN ? undefined : tuning.turnspeed); else setPref("power", tuning.power === DEF_POWER ? undefined : tuning.power);
  client?.setTuning(dt ? { turnspeed: tuning.turnspeed } : { power: tuning.power });
  hud.messages.push({ text: dt ? `Turn speed ${tuning.turnspeed}` : `Power ${tuning.power}`, t: performance.now() });
}

/** Sentence case for everything shown (server QUIT reasons arrive lower-case too); finished errors end with a full stop. */
function sentence(s: string, stop = false) {
  s = s.trim(); if (!s) return s; s = s[0].toUpperCase() + s.slice(1);
  return stop && !/[.!?…)]$/.test(s) ? s + "." : s;
}
/** Connection log: one line per step. Progress of the same step (queue position, map size) updates its line in place;
 *  a new step ticks the previous one off; an error is appended as a final ✕ line. The box never changes size. */
const stepKey = (s: string) => s.replace(/[\d"“”].*$/, "").split(/[\s;:(]+/).slice(0, 2).join(" ").toLowerCase();
function setStatus(s: string, stop = false, error = false) {
  s = sentence(s, stop); dbg.status = s;
  const last = statusEl.lastElementChild as HTMLLIElement | null;
  if (last && last.classList.contains("cur") && !error && stepKey(last.textContent || "") === stepKey(s)) { last.textContent = s; return; }
  if (last && last.classList.contains("cur")) { last.classList.remove("cur"); last.classList.add(error ? "stop" : "done"); }
  const li = document.createElement("li"); li.textContent = s; li.className = error ? "err" : "cur"; statusEl.appendChild(li);
  while (statusEl.children.length > 60) statusEl.firstElementChild!.remove();
  statusEl.scrollTop = statusEl.scrollHeight;   // only actually scrolls once the log is full
}
function clearLog() { statusEl.textContent = ""; }
const forceTransport = (["wt", "wss", "iws", "relay"] as const).find(k => k === (qs.get("transport") || "").toLowerCase()) as TransportKind | undefined;
let joinAbort: AbortController | null = null;
async function join() {
  if (!target) return toLobby();
  leave();
  const ac = joinAbort = new AbortController();
  clearLog();
  overlay("connecting", `Connecting to ${hostPort}…`);
  hud.server = hostPort; $("srv").textContent = hud.server;
  const relayUrl = `${gwBase}?host=${encodeURIComponent(target.host)}&port=${target.port}`;
  let t: DatagramTransport;
  try {
    t = await connectTransport({
      host: target.host, port: target.port, relayUrl, force: forceTransport, signal: ac.signal,
      listing: lookupListing, direct: target.direct, edge: target.edge,
      openRelay: (url, kind) => new GatewayTransport(url, kind),
      infinity: { user: "web", nick, display: "web:0", host: "xpilot.org" }, proto: target.proto, infinityUrl: target.infinityUrl,
    });
  } catch (e) {
    if (joinAbort !== ac) return;
    ended(e instanceof Error ? e.message : "Could not connect.");
    return;
  }
  if (joinAbort !== ac) { t.close(); return; }
  transport = t;
  const iws = t.kind === "iws" ? t as InfinityWebSocketTransport : null;
  dbg.transport = t.label; dbg.transportUrl = t.kind === "relay" ? relayUrl : iws ? iws.url : t.kind;
  t.onClose = r => { if (transport === t) ended(r); };
  const c = client = new ClassicClient((p, d) => t.send(p, d), { nick, contactPort: target.port, view: { w: view.viewW, h: view.viewH } });
  c.rebind = () => t.rebind();
  c.setTuning(tuning);
  c.onStatus = st => { setStatus(st); dbg.phase = c.phase; if (c.phase === "playing") { overlay(null); joinedAt = performance.now(); canvas.focus({ preventScroll: true }); } };
  c.onMap = m => { R.setMap(m); dbg.map = m.setup.name; };
  c.onFrame = f => { prev = frame; frame = f; stats.serverFrames++; (window as any).__xpFrame = f; playout(f); };
  c.onMessage = m => { hud.messages.push({ text: m, t: performance.now() }); if (hud.messages.length > 50) hud.messages.shift(); };
  (window as any).__xpC = c;   // e2e
  c.onPlayers = () => { dbg.players = c.players.size; dbg.selfId = c.selfId; dbg.selfName = c.players.get(c.selfId)?.name || ""; dbg.nick = c.nick; dbg.selfFlagged = c.selfFlagged; };
  c.onPickup = (item, n) => { if (performance.now() - joinedAt > 1500) R.pickup(item, n); };
  c.onClose = r => { if (client === c) { hud.messages.push({ text: `*** ${sentence(r, true)}`, t: performance.now() }); ended(r); } };
  if (iws?.admitted) {   // XPilot Infinity: admitted by the transport already; no contact/verify, and the session can resume
    c.onSessionToken = tok => iws.setResumeToken(tok);
    iws.onResumed = () => c.resumed();
    iws.onNotice = m => { hud.messages.push({ text: `*** ${m}`, t: performance.now() }); if (c.phase !== "playing") setStatus(m); };
    c.startSession(iws.admitted.version, iws.admitted.nick);
  } else c.start();
  t.onDatagram = (p, d) => c.input(p, d);   // after start: an Infinity transport hands over records that arrived since admission
}
/** The game ended or never started. After playing: back to the server list. Before: say why, offer Retry / Back. */
function ended(reason: string) {
  const played = joinedAt > 0;   // (the client is already "closed" when it reports why)
  leave();
  if (played && underLobby) { overlay("connecting", `${sentence(reason).replace(/[.!]$/, "")} — back to the server list…`); setTimeout(toLobby, 1200); }
  else overlay("error", reason || "Could not connect.");
}
function leave() {
  const ac = joinAbort; joinAbort = null; ac?.abort();
  const c = client, t = transport; client = null; transport = null;   // detach first: their close callbacks must not re-enter
  c?.close(); t?.close(); frame = prev = null; clock.reset(); dbg.phase = "idle"; dbg.transport = ""; dbg.transportUrl = "";
  R.reset(); held.clear(); heldBits.clear(); hud.talk = null; joinedAt = 0;
}
/** Minimal overlay: null = hidden; "connecting" = message only; "error" = message + Retry + Back to servers. */
function overlay(mode: "connecting" | "error" | null, msg = "") {
  $("join").classList.toggle("hidden", !mode); $("join").dataset.mode = mode || "";
  if (mode) { if (msg) setStatus(msg, mode === "error", mode === "error"); }
  statusEl.scrollTop = statusEl.scrollHeight;
  $("retry").hidden = $("back").hidden = mode !== "error";
}
$("retry").onclick = () => join();
$("back").onclick = () => { if (underLobby) location.href = LOBBY; else join(); };
$("leave").onclick = () => { leave(); if (underLobby) location.href = LOBBY; else overlay("error", "You left the game."); };
$("help").onclick = () => toggleHelp();
$("helpbox").onclick = () => closeOverlays();
function liveBindings() { return applyBindings(BINDINGS, prefBindings(getPref("bindings"))); }
function renderHelp() { $("keys").innerHTML = helpHTML(liveBindings()); }
renderHelp();
// bottom-right starter-key card. "?" (header, HUD, or the key) toggles the full Controls overlay;
// Esc / Close / a click outside dismisses it. The first open retires the starter card.
$("hintkeys").innerHTML = STARTER.map(([k, v]) => `<li>${keycaps(k)}<span>${v}</span></li>`).join("");
let hintMode: "starter" | "mini" = getPref("hint") === false ? "mini" : "starter";
function collapseHint() { hintMode = "mini"; setPref("hint", false); syncHint(); }
function helpIsOpen() { return !$("helpbox").classList.contains("hidden"); }
function toggleHelp() {
  const open = helpOpenAfter(helpIsOpen(), "toggle");
  if (open && hintMode === "starter") { hintMode = "mini"; setPref("hint", false); }
  if (open) renderHelp();
  $("helpbox").classList.toggle("hidden", !open);
  syncHint();
  (document.activeElement as HTMLElement | null)?.blur?.();
  canvas.focus({ preventScroll: true });
}
function syncHint() {
  const playing = client?.phase === "playing";
  const open = helpIsOpen();
  $("keyhint").classList.toggle("hidden", !playing || hintMode !== "starter");
  $("hintq").classList.toggle("hidden", !playing);
  $("hintq").classList.toggle("open", open);
  $("help").classList.toggle("on", open);
  $("help").setAttribute("aria-expanded", String(open));
}
$("hintq").onclick = e => { e.stopPropagation(); toggleHelp(); };
$("helpbox").querySelector(".card")!.addEventListener("click", e => { if ((e.target as HTMLElement).id !== "keysclose") e.stopPropagation(); });
$("keysclose").onclick = () => closeOverlays();

// ---------------------------------------------------------------- full screen
async function toggleFullscreen() {
  if (!document.fullscreenElement) {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    try { await (navigator as any).keyboard?.lock?.(); } catch {}     // keep Esc/Tab etc. for the game
  } else { (navigator as any).keyboard?.unlock?.(); await document.exitFullscreen().catch(() => {}); }
}
$("fs").onclick = toggleFullscreen;

// ---------------------------------------------------------------- input
/** Esc closes whatever overlay is open (help, the starter hint) and gives the keyboard back to the game. */
function closeOverlays(): boolean {
  let closed = false;
  if (helpIsOpen()) { $("helpbox").classList.add("hidden"); closed = true; }
  else if (hintMode === "starter" && client?.phase === "playing") { collapseHint(); closed = true; }
  syncHint();

  if (closed) { (document.activeElement as HTMLElement | null)?.blur?.(); canvas.focus({ preventScroll: true }); }
  return closed;
}
addEventListener("keydown", e => {
  if (e.code === "F11") { e.preventDefault(); toggleFullscreen(); return; }
  const domTyping = blocksHelpShortcut(e.target as HTMLElement) || blocksHelpShortcut(document.activeElement as HTMLElement);
  const gesture = helpGesture(e, domTyping || hud.talk !== null);
  if (gesture === "toggle") { e.preventDefault(); toggleHelp(); return; }
  if (gesture === "ignore") { e.preventDefault(); return; }
  if (gesture === "dismiss" && closeOverlays()) { e.preventDefault(); e.stopPropagation(); return; }
  if (domTyping) return;   // a text field owns the key — never the help shortcut, and never the ship
  if (!client || client.phase !== "playing" || !$("join").classList.contains("hidden")) return;
  if (hud.talk !== null) {
    e.preventDefault();
    if (e.key === "Enter") { if (hud.talk.trim()) client.talk(hud.talk.trim()); hud.talk = null; }
    else if (e.key === "Escape") hud.talk = null;
    else if (e.key === "Backspace") hud.talk = hud.talk.slice(0, -1);
    else if (e.key.length === 1 && hud.talk.length < 79) hud.talk += e.key;
    return;
  }
  if (e.code === "KeyM" && !e.repeat) { e.preventDefault(); client.clearKeys(); held.clear(); heldBits.clear(); hud.talk = ""; return; }
  const adj = tuneKey(e);
  if (adj) { e.preventDefault(); tune(adj[0], adj[1]); return; }
  if (!e.ctrlKey && !e.metaKey && (e.code === "Digit9" || e.code === "Digit0" || e.code === "Digit8")) {
    e.preventDefault(); if (e.code === "Digit8") { R.setZoom(1); showZoom(); } else zoomBy(e.code === "Digit0" ? 1.2 : 1 / 1.2); return; }
  const map = liveBindings();
  const b = map[e.code]; if (!b || e.metaKey) return;
  e.preventDefault(); if (e.repeat) return;
  held.add(e.code); heldBits.set(e.code, b.slice()); for (const k of b) client.setKey(k, true);
});
/** Release the bits this code asserted when it went down (and any bit no other held key still asks for). */
function release(code: string) {
  if (!held.delete(code) || !client) return;
  const bits = heldBits.get(code) || [];
  heldBits.delete(code);
  for (const k of bits) if (![...heldBits.values()].some(h => h.includes(k))) client.setKey(k, false);
}
const SHIFTS = ["ShiftLeft", "ShiftRight"];
addEventListener("keyup", e => {
  // Shift: release BOTH sides whatever e.code says (one side's keyup can be lost or reported as the other, e.g. after
  // focus left the window mid-press), so a Shift tap always stops thrusting.
  if (e.key === "Shift" || SHIFTS.includes(e.code)) { e.preventDefault(); SHIFTS.forEach(release); return; }
  if (!client || (!held.has(e.code) && !liveBindings()[e.code])) return;
  e.preventDefault(); release(e.code);
}, true);
/** Focus/visibility loss: no keyup will come for keys held now, so drop every key bit and tell the server at once. */
function releaseAll() { held.clear(); heldBits.clear(); client?.clearKeys(true); }
addEventListener("blur", releaseAll);
document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });
addEventListener("pagehide", releaseAll);
// belt and braces: any input event that says Shift is up while we still think it is held releases it
const syncShift = (e: KeyboardEvent | MouseEvent | PointerEvent) => { if (!e.shiftKey && SHIFTS.some(c => held.has(c))) SHIFTS.forEach(release); };
addEventListener("pointermove", syncShift, true); addEventListener("pointerdown", syncShift, true);
document.addEventListener("mouseenter", syncShift as any); document.documentElement.addEventListener("mouseleave", syncShift);
addEventListener("keydown", e => { if (!SHIFTS.includes(e.code) && e.key !== "Shift") syncShift(e); }, true);
// ---------------------------------------------------------------- top bar: hidden while playing, revealed from the top edge
let barTimer = 0;
const openBar = () => { clearTimeout(barTimer); $("bar").classList.add("open"); };
const closeBar = (delay = 350) => { clearTimeout(barTimer); barTimer = setTimeout(() => {
  $("bar").classList.remove("open"); const f = document.activeElement as HTMLElement | null; if (f && $("bar").contains(f)) f.blur(); }, delay) as unknown as number; };
$("barzone").addEventListener("mouseenter", openBar); $("bartab").addEventListener("mouseenter", openBar);
$("bartab").onclick = e => { e.stopPropagation(); openBar(); };
$("bar").addEventListener("mouseenter", () => clearTimeout(barTimer)); $("bar").addEventListener("mouseleave", () => closeBar());
addEventListener("resize", () => { view = R.resize(); client?.setView(view.viewW, view.viewH); });
// ---------------------------------------------------------------- zoom: wheel / trackpad pinch (ctrl+wheel), 9 out · 0 in · 8 reset
const zoomBy = (f: number) => { R.setZoom(R.zoomTarget * f); showZoom(); };
canvas.addEventListener("wheel", e => {
  e.preventDefault();
  const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
  zoomBy(Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015)));     // pinch gestures arrive as ctrl+wheel with small deltas
}, { passive: false });
canvas.addEventListener("dblclick", () => { R.setZoom(1); showZoom(); });
$("zin").onclick = () => zoomBy(1.25); $("zout").onclick = () => zoomBy(0.8); $("zval").onclick = () => { R.setZoom(1); showZoom(); };
function showZoom() { $("zval").textContent = Math.round(R.zoomTarget * 100) + "%"; }
showZoom();
let viewSentAt = 0;   // the server view follows the zoom, at most ~6×/s while it changes
function syncView(now: number) {
  if (!client || (R.viewW === client.viewW && R.viewH === client.viewH) || now - viewSentAt < 160) return;
  viewSentAt = now; client.setView(R.viewW, R.viewH);
}

// ---------------------------------------------------------------- main loop
let fpsT = performance.now(), fpsN = 0, lastBytes = 0, lastFrames = 0, drawMs = 0;
function loop(now: number) {
  requestAnimationFrame(loop);
  fpsN++;
  if (now - fpsT >= 1000) {
    const dt = (now - fpsT) / 1000;
    hud.fps = fpsN / dt; fpsN = 0; fpsT = now;
    const bytes = transport ? transport.bytesIn + transport.bytesOut : 0;
    hud.kbps = (bytes - lastBytes) / 1024 / dt; lastBytes = bytes;
    hud.serverFps = (stats.serverFrames - lastFrames) / dt; lastFrames = stats.serverFrames;
    hud.ping = client?.stats.keyRtt || 0;
    $("stats").textContent = client?.phase === "playing"
      ? `${hud.fps.toFixed(0)} fps · ${hud.serverFps.toFixed(0)} Hz · ${hud.ping ? hud.ping.toFixed(0) + " ms" : "– ms"} · ${hud.kbps.toFixed(1)} KB/s${transport ? " · " + transport.label : ""}`
      : "";
    Object.assign(dbg, { fps: hud.fps, serverFps: hud.serverFps, ping: hud.ping, kbps: hud.kbps, frames: stats.serverFrames, self: frame?.self ?? null, transport: transport?.label || "" });
  }
  hud.thrusting = !!client && client.keyDown(KEY.THRUST) && !!frame?.self && frame.self.fuelSum > 0;
  hud.hint = null;
  const playing = client?.phase === "playing";
  if (playing !== hintShown) { hintShown = playing; syncHint(); document.body.classList.toggle("playing", playing); if (!playing) $("bar").classList.remove("open"); }
  const [fB, fA, al] = pickFrames(now);
  // local turn prediction input: +1 left (counter-clockwise), −1 right; lag = key round trip + playout delay
  R.turnInput = playing && client ? (client.keyDown(KEY.TURN_LEFT) ? 1 : 0) - (client.keyDown(KEY.TURN_RIGHT) ? 1 : 0) : 0;
  R.inputLagMs = (client?.stats.keyRtt || 0) + clock.delay;
  Object.assign(dbg, { delay: clock.delay, jitter: clock.jitter, msPerLoop: clock.msPerLoop, alpha: clock.lastAlpha, resyncs: clock.resyncs });
  const t0 = performance.now(); R.draw(client, client ? fB : null, fA, now, hud, al, clock.msPerLoop);
  syncView(now);
  drawMs = drawMs * 0.95 + (performance.now() - t0) * 0.05; dbg.drawMs = drawMs;
}
requestAnimationFrame(loop);
if (target) join(); else toLobby();
