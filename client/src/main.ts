// XPilot native web client: UI shell, input, main loop.
import { ClassicClient, Frame, type Self } from "./net/classic";
import { GatewayTransport } from "./net/ws";
import { authority, connectTransport, lookupListing, type DatagramTransport, type TransportKind } from "./net/transport";
import { parseJoinTarget, type JoinTarget } from "./net/target";
import type { InfinityWebSocketTransport } from "./net/infinity";
import { Canvas2DRenderer } from "./render";
import { runHeavyCombatBench } from "./bench";
import type { Renderer as WorldRenderer, Hud } from "./renderer";
import { gamepadBits, gamepadStep, activePad, heldByOther, padConnectedHint, padDisconnectedHint } from "./gamepad";
import { BINDINGS, STARTER, applyBindings, chatKey, helpGesture, helpHTML, helpOpenAfter, keyFocus, keycaps, shouldIgnoreGameKey, tuneKey, tuneKeycaps } from "./input";
import { getPref, setPref, callsign, prefBindings } from "./prefs";
import { KEY, SETUP } from "./net/proto";
import { GameMap, solidSides } from "./net/map";
import { PlayoutClock } from "./clock";
import { AudioEngine, AUDIO_IDLE, combatGate, createCombatSfxState, deriveCombatSignals, audioControls, isMuteShortcut, type AudioPrefs, AUDIO_PACKS, activeAudioPack, audioBaseUrl, deriveAudioSignals, legacyAudioScale, serverShipContact, serverSoundToken, SERVER_SOUND_NAMES, sparkWallHits, serverEventPan, clampMix, type AudioMix, readAudioPrefs, beamLevel, BounceTracker, AUDIO_ASSET_VERSION, lazyOnce, type AudioPackManifest } from "./audio";
import { backAction, joinButtons, type JoinMode } from "./overlay";
import {
  TUNE_SPECS, SwapPulse, TuneVisibility, pickBank, activeValue, applyTuneDelta, defaultTuning, formatTune, reconcileTuning,
  setActive, stepTuning, swapHoldMs, swapTuning, tuneFraction, tuneFromFraction, type ShipTuning, type TuneChange, type TuneId,
} from "./tuning";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const qs = new URLSearchParams(location.search);
const previewing = qs.get("hudpreview") === "1";   // paints the HUD without joining, for layout checks
const canvas = $<HTMLCanvasElement>("c");
const R: WorldRenderer = new Canvas2DRenderer(canvas);
{ const w = qs.get("walls"); if (w === "outline" || w === "filled" || w === "grid") R.wallStyle = w; }   // default: classic boxed grid
{ const off = (k: string) => { const v = qs.get(k); return v === "0" || v === "false"; };   // debug / taste: ?predict=0 ?lights=0 ?stars=0
  R.predictTurns = !off("predict"); R.navLights = !off("lights"); R.starfield = !off("stars"); }
{ const z = Number(getPref("zoom")); R.zoom = R.zoomTarget = z > 0 ? R.clampZoom(z) : 1; }
let view = R.resize();
(window as any).__xpR = R;   // debug / e2e: camera and smoothed ship state
(window as any).__xpBench = runHeavyCombatBench;   // perf: __xpBench({ canvas: document.getElementById("c"), frames: 120, neon: true })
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
/** Key bits the gamepad asked for on the last poll (OR'd with the keyboard: a bit stays down while either still holds it). */
let gpBits = new Set<number>();
let gpSuppress: Set<number> | null = null;   // bits held when polling resumed: ignored until let go once (null = capture on the next poll)
function resetPad() { gpBits.clear(); gpSuppress = null; }   // drop pad state; the next poll treats held buttons as already down
let padHintPending: string | null = null;   // connect hint waiting for a game to be playing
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

// ship handling: ?turnspeed=&power=&turnresistance= or last used. =/− steps turn speed, Shift = / Shift − steps power
// (numpad +/− and */÷ too). The bars between the player box and the radar show the same values and step them too.
// default turn speed 40 with turnresistance 0.22 (classic 0.12 lets the spin coast after A/S is released, which is what
// overshot at 52; 30 felt slow). Only values the pilot moved off the default are saved.
const readNum = (key: string, d: number) => {
  const q = qs.get(key);
  if (q != null && q !== "" && Number.isFinite(+q)) return +q;
  const p = getPref(key);
  return typeof p === "number" && Number.isFinite(p) ? p : d;
};
const tuneOver: Partial<ShipTuning> = { alt: getPref("tuneAlt") === true };
for (const s of TUNE_SPECS) {
  tuneOver[s.id] = readNum(s.id, s.def);
  const sk = `${s.id}S` as "powerS" | "turnspeedS" | "turnresistanceS";
  const alt = getPref(sk);
  if (typeof alt === "number" && Number.isFinite(alt)) tuneOver[sk] = alt;
}
let tuning = defaultTuning(tuneOver);
const bankOf = (t: ShipTuning) => ({
  power: t.power, powerS: t.powerS, turnspeed: t.turnspeed, turnspeedS: t.turnspeedS,
  turnresistance: t.turnresistance, turnresistanceS: t.turnresistanceS,
});
let tuneQuietUntil = 0, tuneEditedAt = 0;
const quietTune = (ms = 1200) => { tuneQuietUntil = Math.max(tuneQuietUntil, performance.now() + ms); };
/** A local edit. Frames already in hand (`recvAt` before this) must not be reconciled back over it. */
const noteTuneEdit = () => { tuneEditedAt = performance.now(); quietTune(); };
function saveTuningPrefs() {
  if (previewing) return;
  for (const s of TUNE_SPECS) {
    setPref(s.id, tuning[s.id] === s.def ? undefined : tuning[s.id]);
    const sk = `${s.id}S` as "powerS" | "turnspeedS" | "turnresistanceS";
    setPref(sk, tuning[sk] === s.altDef ? undefined : tuning[sk]);
  }
  setPref("tuneAlt", tuning.alt ? true : undefined);
}
function paintTune() {
  for (const s of TUNE_SPECS) {
    const v = activeValue(tuning, s.id), row = document.querySelector(`#tune [data-id="${s.id}"]`);
    if (!row) continue;
    const val = row.querySelector(".tval"); if (val) val.textContent = formatTune(s.id, v);
    const fill = row.querySelector(".tfill") as HTMLElement | null; if (fill) fill.style.width = (tuneFraction(s.id, v) * 100) + "%";
    const bar = row.querySelector(".tbar");
    if (bar) { bar.setAttribute("aria-valuenow", String(v)); bar.setAttribute("aria-valuetext", `${s.name} ${formatTune(s.id, v)}`); }
  }
  for (const [id, on] of [["bank1", !tuning.alt], ["bank2", tuning.alt]] as const) {
    $(id).classList.toggle("on", on); $(id).setAttribute("aria-pressed", String(on));
  }
}
/** Keycaps from the live bindings: the swap key in the bank strip, decrease / increase keys beside each bar. */
function paintTuneKeys() {
  const kc = tuneKeycaps(liveBindings());
  $("swapkc").innerHTML = keycaps(kc.swap);
  for (const s of TUNE_SPECS) document.querySelectorAll(`#tune [data-id="${s.id}"] .tkc`).forEach((el, i) => { el.innerHTML = keycaps(kc[s.id][i]); });
}
const hotTimers = new Map<string, number>();
function flashTune(id?: TuneId) {
  const ids = id ? [id] : TUNE_SPECS.map(s => s.id);
  for (const k of ids) {
    const row = document.querySelector(`#tune [data-id="${k}"]`); if (!row) continue;
    row.classList.add("hot"); clearTimeout(hotTimers.get(k));
    hotTimers.set(k, window.setTimeout(() => row.classList.remove("hot"), 700));
  }
}
const tuneVis = new TuneVisibility(on => $("tune").classList.toggle("peek", on), (fn, ms) => { const t = window.setTimeout(fn, ms); return () => clearTimeout(t); });
const peekTune = () => tuneVis.poke();
/** Apply a tuning change. `messages` is always empty — the bars are the feedback, so nothing is written to the log. */
function applyChange(ch: TuneChange, id?: TuneId) {
  if (ch.tuning === tuning && !Object.keys(ch.patch).length) return;
  const changed = Object.keys(ch.patch).length > 0;
  tuning = ch.tuning;
  if (client && changed) client.setTuning(ch.patch);
  for (const text of ch.messages) hud.messages.push({ text, t: performance.now() });
  noteTuneEdit(); saveTuningPrefs(); paintTune(); peekTune();
  if (changed) flashTune(id);
}
/** A held key bound (live, so rebinds count) to SWAP_SETTINGS. */
const swapHeld = () => gpBits.has(KEY.SWAP_SETTINGS) || [...heldBits.values()].some(b => b.includes(KEY.SWAP_SETTINGS));
function turning() { return !!client && (client.keyDown(KEY.TURN_LEFT) || client.keyDown(KEY.TURN_RIGHT)); }
const swapPulse = new SwapPulse();
let swapTimer = 0;
function stopSwapPulse() { clearTimeout(swapTimer); swapTimer = 0; swapPulse.reset(); }
/** Hold SWAP_SETTINGS across a server tick. Releasing it in this same turn is invisible: the server keeps the latest bitmap. */
function serverSwap() {
  if (!client || client.phase !== "playing" || !swapPulse.press()) return;
  const c = client;
  c.setKey(KEY.SWAP_SETTINGS, true);
  swapTimer = window.setTimeout(() => {
    swapTimer = 0;
    swapPulse.release();
    if (!swapHeld()) c.setKey(KEY.SWAP_SETTINGS, false);
  }, swapHoldMs(c.setup?.fps ?? 14));
}
/** Local half of the swap key / the bank button. Skipped while turning: the server ignores SWAP_SETTINGS then too. */
function localSwap() {
  if (turning()) return;
  client?.swapTuning();
  const ch = swapTuning(tuning);
  tuning = ch.tuning;
  for (const text of ch.messages) hud.messages.push({ text, t: performance.now() });
  noteTuneEdit(); saveTuningPrefs(); paintTune(); peekTune(); flashTune();
}
function syncReported(self: Pick<Self, "power" | "turnspeed" | "turnresistance">) {
  if (performance.now() < tuneQuietUntil) return;
  const ch = reconcileTuning(tuning, self);
  if (ch.tuning === tuning) return;
  if (ch.tuning.alt !== tuning.alt) client?.swapTuning();
  client?.adoptTuning(bankOf(ch.tuning));
  tuning = ch.tuning;
  for (const text of ch.messages) hud.messages.push({ text, t: performance.now() });
  saveTuningPrefs(); paintTune();
}
let tuneShown = getPref("tunehud") !== false;
function setTuneShown(on: boolean, save: boolean) {
  tuneShown = on; const el = $("tune"), b = $("tunetog") as HTMLButtonElement;
  el.classList.toggle("on", on); if (!on) tuneVis.poke();
  b.setAttribute("aria-pressed", String(on)); b.classList.toggle("on", on);
  if (save) setPref("tunehud", on ? undefined : false);
  b.blur(); canvas.focus({ preventScroll: true });
}
function mountTune() {
  const rows = $("tunerows"), keep = (e: Event) => { e.preventDefault(); canvas.focus({ preventScroll: true }); };
  const retake = (el: HTMLElement) => el.addEventListener("focus", () => { el.blur(); canvas.focus({ preventScroll: true }); });
  for (const s of TUNE_SPECS) {
    const row = document.createElement("div"); row.className = "trow"; row.dataset.id = s.id;
    const mk = (dir: number) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "tstep"; b.tabIndex = -1;
      b.textContent = dir < 0 ? "<" : ">"; b.setAttribute("aria-label", `${dir < 0 ? "Decrease" : "Increase"} ${s.name}`);
      let timer = 0, iv = 0; const stop = () => { clearTimeout(timer); clearInterval(iv); timer = iv = 0; };
      const go = () => applyChange(stepTuning(tuning, s.id, dir), s.id);
      b.addEventListener("pointerdown", e => {
        if (e.button !== 0) return;
        keep(e); b.setPointerCapture(e.pointerId); go(); stop();
        timer = window.setTimeout(() => { iv = window.setInterval(go, 60); }, 260);
      });
      b.addEventListener("pointerup", stop); b.addEventListener("pointercancel", stop); retake(b);
      return b;
    };
    const bar = document.createElement("div"); bar.className = "tbar"; bar.tabIndex = -1; bar.setAttribute("role", "slider");
    bar.setAttribute("aria-label", s.name); bar.setAttribute("aria-valuemin", String(s.min)); bar.setAttribute("aria-valuemax", String(s.max));
    const fill = document.createElement("div"); fill.className = "tfill"; bar.appendChild(fill);
    const fromEvent = (e: PointerEvent) => {
      const r = bar.getBoundingClientRect(), f = r.width > 0 ? (e.clientX - r.left) / r.width : 0;
      applyChange(setActive(tuning, s.id, tuneFromFraction(s.id, f)), s.id);
    };
    bar.addEventListener("pointerdown", e => { if (e.button !== 0) return; keep(e); bar.setPointerCapture(e.pointerId); tuneVis.setDrag(true); fromEvent(e); });
    bar.addEventListener("lostpointercapture", () => tuneVis.setDrag(false));
    bar.addEventListener("pointermove", e => { if (bar.hasPointerCapture(e.pointerId)) fromEvent(e); });
    retake(bar);
    const lbl = document.createElement("span"); lbl.className = "tlbl"; lbl.textContent = s.label;
    const val = document.createElement("span"); val.className = "tval";
    const kc = (cls: string) => { const k = document.createElement("span"); k.className = cls; return k; };
    row.append(kc("tkc r"), mk(-1), lbl, bar, val, mk(1), kc("tkc")); rows.appendChild(row);
  }
  for (const [id, alt] of [["bank1", false], ["bank2", true], ["tuneswap", null]] as const) {
    const b = $(id) as HTMLButtonElement; b.tabIndex = -1; retake(b);
    b.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      keep(e);
      if (turning() || swapHeld() || swapPulse.down) return;
      if (alt !== null && pickBank(tuning, alt).tuning === tuning) return;
      localSwap();
      serverSwap();
    });
  }
  const el = $("tune");
  el.addEventListener("mouseenter", () => tuneVis.setHover(true)); el.addEventListener("mouseleave", () => tuneVis.setHover(false));
  setTuneShown(tuneShown, false); paintTune(); paintTuneKeys();
}
mountTune();
$("tunetog").onclick = () => setTuneShown(!tuneShown, true);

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
  c.setTuning(bankOf(tuning)); quietTune(1800);
  c.onStatus = st => { setStatus(st); dbg.phase = c.phase; if (c.phase === "playing") { overlay(null); joinedAt = performance.now(); tuneVis.poke(); canvas.focus({ preventScroll: true }); } };
  c.onMap = m => { audioMap = m instanceof GameMap ? m : null; roundEndAt = -1e9;
    audioCannons = audioMap ? audioMap.cannons.map(k => ({ x: (k.bx + 0.5) * GameMap.BLOCK, y: (k.by + 0.5) * GameMap.BLOCK })) : []; audioMapW = audioMap?.wrap ? audioMap.X * GameMap.BLOCK : 0; audioMapH = audioMap?.wrap ? audioMap.Y * GameMap.BLOCK : 0; R.setMap(m); dbg.map = m.setup.name; audioCtl.setup = m.setup; audio.setPack(activeAudioPack(m.setup, audioPacks, audio.prefs.pack)); combatSfx = createCombatSfxState(); bounceTracker.reset(); audio.setBeam({ active: false, own: false, level: 0 }); audio.resetCrackle(); };
  c.onFrame = f => {
    prev = frame; frame = f; stats.serverFrames++; (window as any).__xpFrame = f; playout(f);
    const sig = deriveAudioSignals(f, c.players, audioState, c.selfId); audioState = sig.state;
    sig.tokens.forEach(t => audio.play(t === "ship.respawn" && performance.now() - roundEndAt < 20000 ? (roundEndAt = -1e9, "round.start") : t));   // first spawn after a round end = round start
    const cs = deriveCombatSignals(prev, f, c.selfId, combatSfx, performance.now()); combatSfx = cs.state; cs.tokens.forEach(t => audio.play(t.token, t.scale));
    if (!prev) bounceTracker.reset();
    audio.setCrackle(audioMap ? sparkWallHits(f, solidAt, hud.thrusting) : 0);   // aggregated spark sizzle (not our own exhaust)
    audio.setBeam(beamLevel(f));   // tractor/pressor beams: PKT_CONNECTOR lines with the tractor flag
    for (const b of bounceTracker.update(f, performance.now())) audio.playBounce(b.scale, f.self ? Math.max(-1, Math.min(1, (b.x - f.self.x) / ((f.self.viewW || 1024) / 2))) * 0.85 : 0);
    if (sig.snapshot !== audio.snapshot) audio.setSnapshot(sig.snapshot);
  };
  c.onAudio = (type, vol) => {   // server sound events: the pack's server map picks the token; volume carries distance (and explosion size)
    const name = SERVER_SOUND_NAMES[type] ?? "id" + type; audioEvents[name] = (audioEvents[name] ?? 0) + 1;
    const t = serverSoundToken(type, audio.pack), now = performance.now();
    if (t === "round.win" || t === "round.draw") roundEndAt = now;
    const contact = serverShipContact(combatSfx, name, vol, t, prev, frame, now);
    if (contact !== undefined) {
      if (contact) audio.play(contact.token, contact.scale);
      return;
    }
    if (combatGate(combatSfx, t, now, "server")) audio.play(t, legacyAudioScale(vol), serverEventPan(name, vol, frame, prev, audioCannons, audioMapW, audioMapH));
  };
  c.setAudio(audio.prefs.enabled);
  c.onMessage = m => { hud.messages.push({ text: m, t: performance.now() }); if (hud.messages.length > 50) hud.messages.shift(); };
  (window as any).__xpC = c;   // e2e
  c.onPlayers = () => { dbg.players = c.players.size; dbg.selfId = c.selfId; dbg.selfName = c.players.get(c.selfId)?.name || ""; dbg.nick = c.nick; dbg.selfFlagged = c.selfFlagged; };
  c.onPickup = (item, n) => { if (performance.now() - joinedAt > 1500) R.pickup(item, n); combatSfx.pickup = true; combatSfx.pickupPending = true; };   // pending: server cues arriving before the next frame are quieted too   // played by the next onFrame, capped + priority-ordered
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
// Sound: an AudioContext may only start after a user gesture.
const audioBase = audioBaseUrl(import.meta.url);   // beside app.js, so /join deployments resolve under /join/
const audio = new AudioEngine(readAudioPrefs(k => getPref(k as never)), audioBase);
const bounceTracker = new BounceTracker();
const audioPacks: Record<string, AudioPackManifest> = {};
let audioState = AUDIO_IDLE, combatSfx = createCombatSfxState();
/** Server sound events seen this session, by classic name (debug / scripted tests: window.__xpAudioEvents). */
let audioWasEnabled = false, audioMap: GameMap | null = null, audioCannons: { x: number; y: number }[] = [], audioMapW = 0, audioMapH = 0, roundEndAt = -1e9;
const solidAt = (x: number, y: number) => !!audioMap && solidSides(audioMap.type(Math.floor(x / GameMap.BLOCK), Math.floor(y / GameMap.BLOCK))) !== 0;
/** Which bus the one Volume slider edits: master, or a category (Effects / UI / Engine-ambient); keeps the Audio pane its old size. */
let volCat: "master" | keyof AudioMix = "master";
const audioEvents: Record<string, number> = {}; (globalThis as any).__xpAudioEvents = audioEvents;
function renderAudio(p: AudioPrefs) {
  client?.setAudio(p.enabled);   // server sound events only while effects are on
  if (p.enabled !== audioWasEnabled) { audioWasEnabled = p.enabled; combatSfx.serverAudio = undefined; }   // re-learn: frame-diff cues cover until the server sends again   // the #bar toggle and the Controls overlay mirror the same prefs
  const b = $("mute"), pct = Math.round(p.volume * 100), sel = $("apack") as HTMLSelectElement;
  b.classList.toggle("hidden", !p.enabled); $("audioopts").classList.toggle("hidden", !p.enabled); ($("aenable") as HTMLInputElement).checked = p.enabled;
  b.textContent = p.muted ? "🔇" : "🔊"; b.classList.toggle("on", p.muted); b.setAttribute("aria-pressed", String(p.muted)); b.title = `${p.muted ? "Unmute" : "Mute"} sound (F9)`;
  const vpct = volCat === "master" ? pct : Math.round(clampMix(p.mix)[volCat] * 100);
  ($("avol") as HTMLInputElement).value = String(vpct); $("avolv").textContent = `${vpct}%`; ($("avolcat") as HTMLSelectElement).value = volCat; $("aenlabel").textContent = `Sound effects: ${p.enabled ? "on" : "off"}`;
  sel.replaceChildren(new Option("Auto (by map)", ""), ...AUDIO_PACKS.filter(id => audioPacks[id]).map(id => new Option(audioPacks[id].name, id)));   // AUDIO_PACKS order, not load order
  sel.value = p.pack && audioPacks[p.pack] ? p.pack : "";
  $("apackrow").classList.toggle("hidden", !p.enabled || Object.keys(audioPacks).length < 2);   // beside the switch (keeps the pane's size); one real pack: nothing to choose
  const hint = $("amutehint"); hint.classList.toggle("on", p.muted); ($("atest") as HTMLButtonElement).disabled = p.muted;
  hint.innerHTML = p.muted ? "Muted: press <kbd>F9</kbd> or the 🔇 button to unmute" : "Mute: <kbd>F9</kbd> or the 🔊 button in the top bar";
}
const audioCtl = audioControls(audio, audioPacks, (k, v) => setPref(k as never, v as never), renderAudio);
// Pack manifests are fetched only once sound is enabled (fresh profiles make no audio/ requests). The saved pack applies as soon as
// they load, in a map or not. A pack that fails to load is left out of the Pack select and retried the next time sound is enabled.
const loadPacks = lazyOnce(async () => {
  const failed: string[] = [];
  await Promise.all(AUDIO_PACKS.map(async id => {
    const url = new URL(`${id}/pack.json?v=${AUDIO_ASSET_VERSION}`, audioBase);
    try { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); const p = await r.json() as AudioPackManifest; audioPacks[p.id] = p; }
    catch (e) { failed.push(`${url.pathname}: ${e instanceof Error ? e.message : e}`); }
  }));
  const pack = activeAudioPack(audioCtl.setup, audioPacks, audio.prefs.pack); if (pack) audio.setPack(pack);
  renderAudio(audio.prefs);
  if (failed.length) throw new Error(`audio packs not loaded: ${failed.join("; ")}`);
});
const loadAudioPacks = () => loadPacks().catch(e => console.warn(e instanceof Error ? e.message : e));
$("aenable").onchange = e => { const on = (e.target as HTMLInputElement).checked; audioCtl.update({ enabled: on }); if (on) void loadAudioPacks(); };
$("mute").onclick = () => audioCtl.toggleMute();
$("atest").onclick = () => { audio.preview(); };
$("avol").oninput = e => { const v = Number((e.target as HTMLInputElement).value) / 100;
  audioCtl.update(volCat === "master" ? { volume: v } : { mix: { ...clampMix(audio.prefs.mix), [volCat]: v } }); };
$("avolcat").onchange = e => { const v = (e.target as HTMLSelectElement).value; volCat = v === "effects" || v === "ui" || v === "engine" ? v : "master"; renderAudio(audio.prefs); };
$("apack").onchange = e => audioCtl.update({ pack: (e.target as HTMLSelectElement).value });
renderAudio(audio.prefs);
if (audio.prefs.enabled) void loadAudioPacks();
for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, () => audio.unlock(), { capture: true });
function leave() {
  const ac = joinAbort; joinAbort = null; ac?.abort();
  const c = client, t = transport; client = null; transport = null;   // detach first: their close callbacks must not re-enter
  c?.close(); t?.close(); frame = prev = null; clock.reset(); dbg.phase = "idle"; dbg.transport = ""; dbg.transportUrl = "";
  R.reset(); audio.stopStems(); audio.setThrust(false); audioState = AUDIO_IDLE; combatSfx = createCombatSfxState(); bounceTracker.reset(); audio.setBeam({ active: false, own: false, level: 0 }); audio.resetCrackle(); audioCtl.setup = null; held.clear(); heldBits.clear(); resetPad(); stopSwapPulse(); hud.talk = null; joinedAt = 0;
}
/** Minimal overlay: null = hidden; "connecting" = message + Cancel; "error" = message + Retry + Back to servers. */
function overlay(mode: JoinMode, msg = "") {
  $("join").classList.toggle("hidden", !mode); $("join").dataset.mode = mode || "";
  if (mode) { if (msg) setStatus(msg, mode === "error", mode === "error"); }
  statusEl.scrollTop = statusEl.scrollHeight;
  const b = joinButtons(mode);
  $("retry").hidden = b.retryHidden; $("back").hidden = b.backHidden; $("back").textContent = b.backLabel;
}
$("retry").onclick = () => { if (!previewing) join(); };
$("back").onclick = () => {
  if (previewing) return;
  const act = backAction($("join").dataset.mode === "connecting" ? "connecting" : "error", underLobby);
  leave();
  if (act === "lobby") location.href = LOBBY; else if (act === "cancel") overlay("error", "Connection cancelled."); else join();
};
$("leave").onclick = () => { if (previewing) return; leave(); if (underLobby) location.href = LOBBY; else overlay("error", "You left the game."); };
$("help").onclick = () => toggleHelp();
$("helpbox").onclick = () => closeOverlays();
function liveBindings() { return applyBindings(BINDINGS, prefBindings(getPref("bindings"))); }
function renderHelp() { $("keys").innerHTML = helpHTML(liveBindings()); paintTuneKeys(); }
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
  const focus = keyFocus([e.target as HTMLElement, document.activeElement as HTMLElement]);
  const domTyping = focus === "typing";
  const gesture = helpGesture(e, domTyping || hud.talk !== null);
  if (gesture === "toggle") { e.preventDefault(); toggleHelp(); return; }
  if (gesture === "ignore") { e.preventDefault(); return; }
  if (gesture === "dismiss" && closeOverlays()) { e.preventDefault(); e.stopPropagation(); return; }
  const chat = chatKey(focus, hud.talk !== null, e.key, hud.talk?.length);
  if (chat && hud.talk !== null) {   // active chat beats a focused button/slider/checkbox/select
    e.preventDefault();
    if (chat === "submit") { if (hud.talk.trim()) client?.talk(hud.talk.trim()); hud.talk = null; }
    else if (chat === "cancel") hud.talk = null;
    else if (chat === "erase") hud.talk = hud.talk.slice(0, -1);
    else if (chat === "type") hud.talk += e.key;
    return;
  }
  if (domTyping) return;   // a text field owns the key — never the help shortcut, and never the ship
  if (isMuteShortcut(e, hud.talk !== null, audio.prefs.enabled)) { e.preventDefault(); audioCtl.toggleMute(); return; }
  if (shouldIgnoreGameKey(focus, "keydown") === "ignore") return;   // a native control (slider, checkbox, select, button) owns it
  // the HUD preview has no connection; the bars still follow the same keys
  if (previewing && $("join").classList.contains("hidden") && hud.talk === null) {
    const adj = tuneKey(e);
    if (adj) {
      e.preventDefault();
      const id: TuneId | undefined = adj[1] ? "power" : adj[0] ? "turnspeed" : undefined;
      applyChange(applyTuneDelta(tuning, adj[0], adj[1]), id);
      return;
    }
    if (liveBindings()[e.code]?.includes(KEY.SWAP_SETTINGS) && !e.repeat) { e.preventDefault(); localSwap(); return; }
  }
  if (!client || client.phase !== "playing" || !$("join").classList.contains("hidden")) return;
  if (e.code === "KeyM" && !e.repeat) { e.preventDefault(); client.clearKeys(); held.clear(); heldBits.clear(); resetPad(); stopSwapPulse(); hud.talk = ""; return; }
  const adj = tuneKey(e);
  if (adj) {
    e.preventDefault();
    const id: TuneId | undefined = adj[1] ? "power" : adj[0] ? "turnspeed" : undefined;
    applyChange(applyTuneDelta(tuning, adj[0], adj[1]), id);
    return;
  }
  if (!e.ctrlKey && !e.metaKey && (e.code === "Digit9" || e.code === "Digit0" || e.code === "Digit8")) {
    e.preventDefault(); if (e.code === "Digit8") { R.setZoom(1); showZoom(); } else zoomBy(e.code === "Digit0" ? 1.2 : 1 / 1.2); return; }
  const map = liveBindings();
  const b = map[e.code]; if (!b || e.metaKey) return;
  e.preventDefault(); if (e.repeat) return;
  held.add(e.code); heldBits.set(e.code, b.slice()); for (const k of b) client.setKey(k, true);
  if (b.includes(KEY.SWAP_SETTINGS) && !swapPulse.down && !gpBits.has(KEY.SWAP_SETTINGS)) localSwap();
});
/** Release the bits this code asserted when it went down (and any bit no other held key still asks for). */
function release(code: string) {
  if (!held.delete(code) || !client) return;
  const bits = heldBits.get(code) || [];
  heldBits.delete(code);
  for (const k of bits) {
    if (k === KEY.SWAP_SETTINGS && swapPulse.down) continue;
    if (!gpBits.has(k) && !heldByOther(k, heldBits.values())) client.setKey(k, false);
  }
}
const SHIFTS = ["ShiftLeft", "ShiftRight"];
addEventListener("keyup", e => {
  if (shouldIgnoreGameKey(keyFocus([e.target as HTMLElement, document.activeElement as HTMLElement]), "keyup") === "release") {
    if (e.key === "Shift" || SHIFTS.includes(e.code)) SHIFTS.forEach(release); else release(e.code);
    return;   // drop what this key held, but leave the native control's keyup alone
  }
  // Shift: release BOTH sides whatever e.code says (one side's keyup can be lost or reported as the other, e.g. after
  // focus left the window mid-press), so a Shift tap always stops thrusting.
  if (e.key === "Shift" || SHIFTS.includes(e.code)) { e.preventDefault(); SHIFTS.forEach(release); return; }
  if (!client || (!held.has(e.code) && !liveBindings()[e.code])) return;
  e.preventDefault(); release(e.code);
}, true);
/** Focus/visibility loss: no keyup will come for keys held now, so drop every key bit and tell the server at once.
 *  The thrust voice is stopped here too: requestAnimationFrame stops on hidden tabs, so the loop cannot do it. */
function releaseAll() { held.clear(); heldBits.clear(); resetPad(); client?.clearKeys(true); stopSwapPulse(); audio.setThrust(false); }
addEventListener("blur", releaseAll);
document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });
addEventListener("pagehide", releaseAll);
// ---------------------------------------------------------------- gamepad: polled once per frame, OR'd with the keyboard bits
function pollGamepad() {
  const c = client;
  const playing = !!c && c.phase === "playing" && $("join").classList.contains("hidden");
  if (padHintPending && playing) { hud.messages.push({ text: padHintPending, t: performance.now() }); padHintPending = null; }
  // blur / hidden / chat already released every bit (releaseAll, the talk key): do not let a still-held pad reassert it
  if (!c || !playing || document.hidden || !document.hasFocus() || hud.talk !== null) { resetPad(); return; }
  const pad = activePad(typeof navigator.getGamepads === "function" ? navigator.getGamepads() : null);
  if (!gpSuppress) gpSuppress = new Set(gamepadBits(pad));   // resuming: buttons already held are not new presses
  const step = gamepadStep(gpBits, pad, heldBits.values(), gpSuppress);
  // releases first: a turn that ends in the same poll as a Start press must not block the local swap (turning() reads the live bits)
  for (const k of step.release) { if (k === KEY.SWAP_SETTINGS && swapPulse.down) continue; c.setKey(k, false); }
  const kbSwap = [...heldBits.values()].some(b => b.includes(KEY.SWAP_SETTINGS));   // Esc already down: the server saw that rising edge, so Start adds no second swap
  for (const k of step.press) { c.setKey(k, true); if (k === KEY.SWAP_SETTINGS && !swapPulse.down && !kbSwap) localSwap(); }   // Start = Esc: same local + server swap as the key
  gpBits = step.next; gpSuppress = step.suppressed;
}
/** Only the pad that drives the ship (first connected standard-mapping one) gets hints; others would announce controls that do nothing. */
const drivesShip = (g: Gamepad) => activePad(typeof navigator.getGamepads === "function" ? navigator.getGamepads() : null)?.index === g.index;
addEventListener("gamepadconnected", e => {
  if (!drivesShip(e.gamepad)) return;
  const text = padConnectedHint(e.gamepad.id);
  if (client?.phase === "playing") hud.messages.push({ text, t: performance.now() }); else padHintPending = text;
});
addEventListener("gamepaddisconnected", e => {
  if (e.gamepad.mapping !== "standard") return;
  padHintPending = null;
  // pollGamepad releases its bits on the next frame; only announce it when no other standard pad takes over
  if (client?.phase === "playing" && !activePad(typeof navigator.getGamepads === "function" ? navigator.getGamepads() : null)) hud.messages.push({ text: padDisconnectedHint(e.gamepad.id), t: performance.now() });
});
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
  pollGamepad();
  hud.thrusting = !!client && client.keyDown(KEY.THRUST) && !!frame?.self && frame.self.fuelSum > 0;
  audio.setThrust(hud.thrusting);   // continuous engine voice from local thrusting state (not the capped combat tokens)
  hud.hint = null;
  const playing = previewing || client?.phase === "playing";
  if (playing !== hintShown) { hintShown = playing; syncHint(); document.body.classList.toggle("playing", playing); if (!playing) $("bar").classList.remove("open"); }
  const [fB, fA, al] = pickFrames(now);
  // local turn prediction input: +1 left (counter-clockwise), −1 right; lag = key round trip + playout delay
  R.turnInput = playing && client ? (client.keyDown(KEY.TURN_LEFT) ? 1 : 0) - (client.keyDown(KEY.TURN_RIGHT) ? 1 : 0) : 0;
  R.inputLagMs = (client?.stats.keyRtt || 0) + clock.delay;
  Object.assign(dbg, { delay: clock.delay, jitter: clock.jitter, msPerLoop: clock.msPerLoop, alpha: clock.lastAlpha, resyncs: clock.resyncs });
  if (!previewing && frame?.self && client?.phase === "playing" && frame.recvAt > tuneEditedAt) syncReported(frame.self);
  const t0 = performance.now();
  if (previewing && preview) R.draw(preview.client, preview.frame, null, now, hud, 1, 70);
  else R.draw(client, client ? fB : null, fA, now, hud, al, clock.msPerLoop);
  syncView(now);
  drawMs = drawMs * 0.95 + (performance.now() - t0) * 0.05; dbg.drawMs = drawMs;
}
// ?hudpreview=1 paints the live HUD (player box, tuning bars, radar) without joining a server.
let preview: { client: ClassicClient; frame: Frame } | null = null;
function startHudPreview() {
  hintMode = "mini"; overlay(null); document.body.classList.add("playing"); syncHint(); setTuneShown(true, false);
  const X = 60, Y = 40, raw = new Uint8Array(X * Y);
  for (let x = 0; x < X; x++) for (let y = 0; y < Y; y++) if (x === 0 || y === 0 || x === X - 1 || y === Y - 1 || (x % 14 === 7 && y > 8 && y < 30)) raw[x * Y + y] = SETUP.FILLED;
  const setup = { mapDataLen: 0, mode: 0, lives: 0, x: X, y: Y, width: X * 35, height: Y * 35, fps: 14, mapOrder: 0, name: "Arena", author: "" };
  R.setMap(new GameMap(setup, raw));
  const me = nick || "Pilot";
  const players = new Map([
    [1, { id: 1, team: 0, char: " ", name: me, real: "", host: "", shape: "", score: 12, life: 0, alliance: " ", robot: false }],
    [2, { id: 2, team: 0, char: " ", name: "Nova", real: "", host: "", shape: "", score: 9, life: 0, alliance: " ", robot: false }],
  ]);
  const self: Self = {
    x: setup.width / 2, y: setup.height / 2, vx: 8, vy: -4, heading: 20,
    power: tuning.power, turnspeed: tuning.turnspeed, turnresistance: tuning.turnresistance,
    lockId: -1, lockDist: 0, lockDir: 0, nextCheckPoint: 0, currentTank: 0, fuelSum: 860, fuelMax: 1000,
    viewW: 1024, viewH: 768, debrisColors: 4, stat: 0, autopilot: 0,
  };
  const frame: Frame = {
    loops: 1, recvAt: performance.now(), self,
    ships: [{ x: self.x, y: self.y, id: 1, dir: 20, shield: false, cloak: false, eshield: false, phased: false, deflector: false }],
    fastshots: [], debris: [], radar: [{ x: 0.62, y: 0.4, size: 2 }, { x: 0.3, y: 0.7, size: 3 | 0x80 }],
    refuel: [], connector: [], lasers: [], missiles: [], balls: [], mines: [], items: [], ecm: [], trans: [], paused: [],
    wreckage: [], appearing: [], asteroids: [], wormholes: [], damaged: 0, destruct: 0, shutdown: null,
    thrustTime: null, shieldTime: null, phasingTime: null, roundDelay: null, timeLeft: -1, eyes: -1, modifiers: "",
  };
  preview = { client: { selfId: 1, nick: me, players, items: new Array(32).fill(0), setup, phase: "playing" } as unknown as ClassicClient, frame };
  canvas.focus({ preventScroll: true });
}
requestAnimationFrame(loop);
if (previewing) startHudPreview(); else if (target) join(); else toLobby();
