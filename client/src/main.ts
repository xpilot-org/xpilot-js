// XPilot native web client: UI shell, input, main loop.
import { ClassicClient, Frame } from "./net/classic";
import { GatewayTransport } from "./net/ws";
import { Renderer, Hud } from "./render";
import { BINDINGS, HELP } from "./input";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const qs = new URLSearchParams(location.search);
const canvas = $<HTMLCanvasElement>("c");
const R = new Renderer(canvas);
let view = R.resize();

let client: ClassicClient | null = null, transport: GatewayTransport | null = null;
let frame: Frame | null = null, prev: Frame | null = null;
const hud: Hud = { fps: 0, serverFps: 0, ping: 0, kbps: 0, server: "", thrusting: false, messages: [], talk: null, hint: null };
let joinedAt = 0;
const held = new Set<string>();
const stats = { rafFrames: 0, errors: 0, serverFrames: 0 };
const dbg = (window as any).__xp = { phase: "idle", fps: 0, serverFps: 0, ping: 0, frames: 0, self: null as any, map: "", players: 0, status: "", errors: 0, kbps: 0, drawMs: 0 };
window.addEventListener("error", () => { dbg.errors = ++stats.errors; });

// ---------------------------------------------------------------- server list / join dialog
const gwBase = qs.get("gw") || `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${location.pathname.startsWith("/native") ? "/native-ws" : "/udp"}`;
const serversUrl = qs.get("servers") || "servers.json";
const nameEl = $<HTMLInputElement>("name"), listEl = $("servers"), statusEl = $("status");
nameEl.value = qs.get("name") || localStorage.getItem("xp.name") || "Pilot" + Math.floor(Math.random() * 900 + 100);
// ?server=host[:port]&name=... joins immediately (play.xpilot.org's Join ▾ links here); ?autojoin=0 opts out
const srvParam = (qs.get("server") || "").trim(), srvMatch = /^([A-Za-z0-9.-]+)(?::(\d{2,5}))?$/.exec(srvParam);
let chosen = { host: srvMatch ? srvMatch[1].toLowerCase() : "game1.xpilot.org", port: +(srvMatch?.[2] || qs.get("port") || 15345) };

function setStatus(s: string) { statusEl.textContent = s; dbg.status = s; }
async function loadServers() {
  try {
    const j = await (await fetch(serversUrl, { cache: "no-store" })).json();
    const rows = (j.servers || []).filter((s: any) => s.reachable !== false)
      .sort((a: any, b: any) => (b.compatible - a.compatible) || (b.users - a.users) || (a.host === "game1.xpilot.org" ? -1 : 1));
    listEl.innerHTML = "";
    for (const s of rows) {
      const ok = s.compatible !== false && /^4\.[0-5]/.test(s.version);
      const row = document.createElement("button");
      row.className = "srv" + (s.host === chosen.host && s.port === chosen.port ? " sel" : "") + (ok ? "" : " off");
      row.innerHTML = `<b></b><span class="m"></span><span class="u"></span><span class="v"></span>`;
      (row.children[0] as HTMLElement).textContent = s.map || "?";
      (row.children[1] as HTMLElement).textContent = `${s.host}:${s.port}${s.city ? " · " + s.city : ""}`;
      (row.children[2] as HTMLElement).textContent = `${s.users} ${s.users === 1 ? "pilot" : "pilots"}`;
      (row.children[3] as HTMLElement).textContent = ok ? s.version : `${s.version} (NG — soon)`;
      row.disabled = !ok;
      row.onclick = () => { chosen = { host: s.host, port: s.port }; listEl.querySelectorAll(".sel").forEach(e => e.classList.remove("sel")); row.classList.add("sel"); };
      row.ondblclick = () => { chosen = { host: s.host, port: s.port }; join(); };
      listEl.appendChild(row);
    }
    if (!rows.length) listEl.innerHTML = `<div class="empty">Meta server list unavailable — joining ${chosen.host}:${chosen.port}</div>`;
  } catch { listEl.innerHTML = `<div class="empty">No server list here — joining ${chosen.host}:${chosen.port}</div>`; }
}

function join() {
  leave(false);
  const name = (nameEl.value.trim() || "Pilot").replace(/[^\x20-\x7e]/g, "").slice(0, 15);
  localStorage.setItem("xp.name", name);
  setStatus(`connecting to gateway…`);
  const t = transport = new GatewayTransport(`${gwBase}?host=${encodeURIComponent(chosen.host)}&port=${chosen.port}`);
  hud.server = `${chosen.host}:${chosen.port}`; $("srv").textContent = hud.server;
  t.onClose = r => { if (transport === t) { setStatus(r); showJoin(true); } };
  t.onReady = () => {
    const c = client = new ClassicClient((p, d) => t.send(p, d), { nick: name, contactPort: chosen.port, view: { w: view.viewW, h: view.viewH } });
    c.rebind = () => t.rebind();
    t.onDatagram = (p, d) => c.input(p, d);
    c.onStatus = s => { setStatus(s); dbg.phase = c.phase; if (c.phase === "playing") { showJoin(false); joinedAt = performance.now(); } };
    c.onMap = m => { R.setMap(m); dbg.map = m.setup.name; };
    c.onFrame = f => { prev = frame; frame = f; stats.serverFrames++; };
    c.onMessage = m => { hud.messages.push({ text: m, t: performance.now() }); if (hud.messages.length > 50) hud.messages.shift(); };
    c.onPlayers = () => { dbg.players = c.players.size; };
    c.onClose = r => { if (client === c) { setStatus(r); hud.messages.push({ text: `*** ${r}`, t: performance.now() }); showJoin(true); } };
    c.start();
  };
  showJoin(true);
}
function leave(show = true) {
  client?.close(); transport?.close(); client = null; transport = null; frame = prev = null; dbg.phase = "idle";
  if (show) { setStatus("left the game"); showJoin(true); }
}
function showJoin(on: boolean) { $("join").classList.toggle("hidden", !on); if (on) $("bar").classList.remove("auto"); }
$("joinbtn").onclick = join;
nameEl.onkeydown = e => { if (e.key === "Enter") join(); e.stopPropagation(); };
$("leave").onclick = () => leave();
$("help").onclick = () => $("helpbox").classList.toggle("hidden");
$("helpbox").onclick = () => $("helpbox").classList.add("hidden");
$("keys").innerHTML = HELP.map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join("");

// ---------------------------------------------------------------- full screen
async function toggleFullscreen() {
  if (!document.fullscreenElement) {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    try { await (navigator as any).keyboard?.lock?.(); } catch {}     // keep Esc/Tab etc. for the game
  } else { (navigator as any).keyboard?.unlock?.(); await document.exitFullscreen().catch(() => {}); }
}
$("fs").onclick = toggleFullscreen;

// ---------------------------------------------------------------- input
addEventListener("keydown", e => {
  if (e.code === "F11") { e.preventDefault(); toggleFullscreen(); return; }
  if (!client || client.phase !== "playing" || !$("join").classList.contains("hidden")) return;
  if (hud.talk !== null) {
    e.preventDefault();
    if (e.key === "Enter") { if (hud.talk.trim()) client.talk(hud.talk.trim()); hud.talk = null; }
    else if (e.key === "Escape") hud.talk = null;
    else if (e.key === "Backspace") hud.talk = hud.talk.slice(0, -1);
    else if (e.key.length === 1 && hud.talk.length < 79) hud.talk += e.key;
    return;
  }
  if (e.code === "KeyM" && !e.repeat) { e.preventDefault(); client.clearKeys(); held.clear(); hud.talk = ""; return; }
  if (e.code === "Slash" && e.shiftKey) { $("helpbox").classList.toggle("hidden"); return; }
  const b = BINDINGS[e.code]; if (!b || e.metaKey) return;
  e.preventDefault(); if (e.repeat) return;
  held.add(e.code); for (const k of b) client.setKey(k, true);
});
addEventListener("keyup", e => {
  const b = BINDINGS[e.code]; if (!b || !client) return;
  e.preventDefault(); held.delete(e.code);
  for (const k of b) if (![...held].some(h => BINDINGS[h].includes(k))) client.setKey(k, false);
});
addEventListener("blur", () => { held.clear(); client?.clearKeys(); });
let barTimer = 0;
addEventListener("mousemove", () => { $("bar").classList.remove("auto"); clearTimeout(barTimer);
  barTimer = setTimeout(() => { if (client?.phase === "playing") $("bar").classList.add("auto"); }, 2500) as unknown as number; });
addEventListener("resize", () => { view = R.resize(); client?.setView(view.viewW, view.viewH); });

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
    Object.assign(dbg, { fps: hud.fps, serverFps: hud.serverFps, ping: hud.ping, kbps: hud.kbps, frames: stats.serverFrames, self: frame?.self ?? null });
  }
  hud.thrusting = !!client && (client.keyv[30 >> 3] & (1 << (30 & 7))) !== 0 && !!frame?.self && frame.self.fuelSum > 0;
  hud.hint = client?.phase === "playing" && now - joinedAt < 14000 ? "Shift thrust · A/S turn · Enter fire · Space shield · F refuel · M talk · ? keys" : null;
  const t0 = performance.now(); R.draw(client, client ? frame : null, prev, now, hud);
  drawMs = drawMs * 0.95 + (performance.now() - t0) * 0.05; dbg.drawMs = drawMs;
}
requestAnimationFrame(loop);
loadServers();
if (qs.get("autojoin") === "1" || (srvMatch && qs.get("autojoin") !== "0")) join(); else showJoin(true);
