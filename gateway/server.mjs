// xpilot native-web gateway: static files for the native client + a tiny WebSocket <-> UDP bridge.
//
//   GET  /                 native client (client/public)
//   GET  /servers.json     meta server list (parsed, probed, geolocated) — same data play.xpilot.org shows
//   WS   /udp?host=H&port=P   one CONNECTED UDP socket per destination port per WebSocket, only to
//                             allowlisted game servers
//
// Wire format (binary WebSocket messages, both directions):  [u16 port, big-endian][UDP payload]
//   client -> gateway : port = destination UDP port on H (the contact port P, or a login port the server handed out)
//   gateway -> client : port = destination port the datagram came back on
// Text messages are control: {"op":"rebind"} -> fresh connected sockets (new NAT flow); gateway sends
// {"op":"hello", ip, port} once the contact socket has connected. The same framing maps 1:1 onto
// WebTransport datagrams.
//
// Safety: never an open relay. Destination host must be on the allowlist (meta-listed + answering, or
// STATIC_HOSTS); destination port must be the requested contact port or a login port the server itself
// announced in an ENTER_GAME reply. At most MAX_PORTS destination ports (and so connected sockets) per
// session, whatever the WebSocket admission caps say. Datagrams from anyone but H are dropped.
// Per-session token buckets (packets + bytes), per-IP and global session caps, idle timeout, Origin check.
//
// env: PORT=8095 HOST=0.0.0.0 META=meta.xpilot.org:4401 STATIC_HOSTS=game1.xpilot.org DNS_OVERRIDE=name=ip,...
//      ALLOWED_ORIGINS=https://play.xpilot.org,... (default: same host only)  MAX_PER_IP=4 MAX_SESSIONS=400 MAX_PORTS=8
//      PPS=120 BPS=65536 IDLE_SECS=120 STATIC_DIR=../client/public
import http from "node:http";
import dgram from "node:dgram";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { createAllowlist, resolveA } from "./allowlist.mjs";

const env = process.env;
const here = path.dirname(fileURLToPath(import.meta.url));
const STATIC = path.resolve(here, env.STATIC_DIR || "../client/public");
const PORT = +(env.PORT || 8095), PPS = +(env.PPS || 120), BPS = +(env.BPS || 65536);
const MAX_PER_IP = +(env.MAX_PER_IP || 4), MAX_SESSIONS = +(env.MAX_SESSIONS || 400), IDLE_MS = +(env.IDLE_SECS || 120) * 1000;
const MAX_PORTS = env.MAX_PORTS === undefined || env.MAX_PORTS === "" ? 8 : Number(env.MAX_PORTS);   // destination ports (connected sockets) one session may hold
if (!Number.isSafeInteger(MAX_PORTS) || MAX_PORTS < 1) throw new RangeError(`MAX_PORTS must be a positive integer, got ${env.MAX_PORTS}`);
const MAX_DGRAM = 2048;
const pins = Object.fromEntries((env.DNS_OVERRIDE || "").split(",").filter(Boolean).map(p => p.split("=")));
const origins = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
const log = (...a) => console.log(new Date().toISOString(), ...a);

const allow = env.NO_ALLOWLIST_REFRESH ? null : createAllowlist({
  meta: env.META || "meta.xpilot.org:4401", pins, log,
  staticHosts: (env.STATIC_HOSTS ?? "game1.xpilot.org").split(",").filter(Boolean),
  refreshSecs: +(env.REFRESH_SECS || 60),
});

// ---------------------------------------------------------------- version
// /version.json (served at play.xpilot.org/join/version.json): the lobby reads the live client version from here
// instead of a hardcoded label (xpilot-org/xpilot-js#35). version: package.json. commit and built: baked into the
// image at build time (Dockerfile writes build-info.json from the GIT_COMMIT build arg and the build clock), else
// GIT_COMMIT / BUILD_TIME from the environment, else null (running from source).
const PKG = JSON.parse(fs.readFileSync(path.resolve(here, "../package.json"), "utf8"));
const BUILD = (() => { try { return JSON.parse(fs.readFileSync(path.resolve(here, "../build-info.json"), "utf8")); } catch { return {}; } })();
const VERSION_BODY = JSON.stringify({ name: "XPilot JS", version: PKG.version,
  commit: (BUILD.commit || env.GIT_COMMIT || "").slice(0, 12) || null,
  built: BUILD.built || env.BUILD_TIME || null });

// ---------------------------------------------------------------- static files
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".map": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/servers.json") {
    const { servers, listedAt } = allow ? allow.servers : { servers: [], listedAt: 0 };
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
    return res.end(JSON.stringify({ listedAt, servers }));
  }
  if (u.pathname === "/version.json") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-cache", "x-content-type-options": "nosniff",
      "access-control-allow-origin": "https://play.xpilot.org", "vary": "origin" });
    return res.end(VERSION_BODY);
  }
  if (u.pathname === "/healthz") { res.writeHead(200); return res.end("ok " + sessions.size); }
  let rel; try { rel = decodeURIComponent(u.pathname); } catch { res.writeHead(400); return res.end(); }   // malformed %-escape
  let f = path.join(STATIC, rel);
  if (f !== STATIC && !f.startsWith(STATIC + path.sep)) { res.writeHead(403); return res.end(); }
  if (f.endsWith("/")) f += "index.html";
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end("not found"); }
    if (f.endsWith(".html")) {   // stamp asset URLs with their mtime so a deploy never mixes a new page with a cached old app.js
      let html = fs.readFileSync(f, "utf8");
      const base = String(req.headers["x-base-path"] || env.BASE_PATH || "").replace(/\/+$/, "");   // Caddy sets X-Base-Path: /join
      html = html.replace(/(src|href)="(\/?(?:join\/)?)(app\.(?:js|css))"/g, (m, a, _p, n) => {
        try { const href = `${base}/${n}`.replace(/\/\/+/g, "/"); return `${a}="${href}?v=${Math.floor(fs.statSync(path.join(STATIC, n)).mtimeMs).toString(36)}"`; } catch { return m; }
      });
      const body = Buffer.from(html);
      res.writeHead(200, { "content-type": TYPES[".html"], "content-length": body.length, "cache-control": "no-cache", "x-content-type-options": "nosniff" });
      return res.end(body);
    }
    if (u.searchParams.has("v")) { res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "content-length": st.size,
      "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" }); return fs.createReadStream(f).pipe(res); }
    res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "content-length": st.size,
      "cache-control": f.endsWith(".html") ? "no-cache" : "public, max-age=300", "x-content-type-options": "nosniff" });
    fs.createReadStream(f).pipe(res);
  });
});

// ---------------------------------------------------------------- UDP bridge
const sessions = new Set(); const perIp = new Map();
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_DGRAM + 2, perMessageDeflate: false });

server.on("upgrade", (req, sock, head) => { upgrade(req, sock, head).catch(e => { log(`upgrade error ${e.message}`); sock.destroy(); }); });
async function upgrade(req, sock, head) {
  sock.on("error", () => {});
  const u = new URL(req.url, "http://x");
  const deny = (code, msg) => { sock.end(`HTTP/1.1 ${code} ${msg}\r\ncontent-length: 0\r\n\r\n`); };
  if (u.pathname !== "/udp" && u.pathname !== "/native-ws") return deny(404, "Not Found");
  const origin = req.headers.origin || "";
  let originHost = ""; try { originHost = origin ? new URL(origin).host : ""; } catch { return deny(403, "Origin"); }
  const sameHost = origin && originHost === req.headers.host;
  if (origin && !sameHost && !origins.includes(origin)) return deny(403, "Origin");
  const viaProxy = env.TRUST_PROXY && (env.TRUST_PROXY === "1" || req.socket.remoteAddress.replace(/^::ffff:/, "") === env.TRUST_PROXY);
  const ip = (viaProxy && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress;
  if (sessions.size >= MAX_SESSIONS || (perIp.get(ip) || 0) >= MAX_PER_IP) return deny(429, "Too Many Sessions");
  const host = String(u.searchParams.get("host") || "").toLowerCase(), port = +(u.searchParams.get("port") || 15345);
  if (!host || !Number.isInteger(port) || port < 1024 || port > 65535) return deny(400, "Bad Destination");
  let addr;
  try { addr = pins[host] ?? (net.isIPv4(host) ? host : await resolveA(host)); } catch { return deny(502, "Unresolvable"); }
  if (allow) { const r = allow.check(2, addr, port); if (r && allow.check(2, host, port)) return deny(403, "Not An Allowlisted Server"); }
  wss.handleUpgrade(req, sock, head, ws => session(ws, ip, host, addr, port));
}

function bucket(rate) { let tokens = rate, t = Date.now(); return n => { const now = Date.now(); tokens = Math.min(rate * 2, tokens + (now - t) * rate / 1000); t = now; if (tokens < n) return false; tokens -= n; return true; }; }

function session(ws, ip, host, addr, contactPort) {
  const id = Math.random().toString(36).slice(2, 8);
  sessions.add(ws); perIp.set(ip, (perIp.get(ip) || 0) + 1);
  const ports = new Set([contactPort]);            // destination ports this session may use
  const pps = bucket(PPS), bps = bucket(BPS);
  // One CONNECTED socket per destination port, never a destination-bearing sendto on an unconnected
  // one: a sandboxed host's UDP broker (OpenShell) refuses the latter, and connecting also pins each
  // socket's replies to the peer instead of trusting a source address.
  let sockets = new Map(), ready = new Set(), last = Date.now(), up = 0, down = 0, dropped = 0;
  const closeAll = () => { for (const s of sockets.values()) try { s.close(); } catch {} sockets = new Map(); ready = new Set(); };
  const openPort = port => {
    if (sockets.has(port)) return sockets.get(port);
    const s = dgram.createSocket("udp4");
    sockets.set(port, s);
    // A socket that never connected cannot be used and would block a retry through the `sockets.has`
    // guard: close it (no leaked fd) and forget it, and its learned port, so a repeated ENTER_GAME reply opens a fresh one.
    const dropFailed = () => {
      if (ready.has(s) || sockets.get(port) !== s) return;
      sockets.delete(port); if (port !== contactPort) ports.delete(port);
      try { s.close(); } catch {}
    };
    s.on("error", e => { log(`[${id}] udp ${port} error ${e.message}`); dropFailed(); });
    s.on("message", (m, r) => {
      if (sockets.get(port) !== s || r.address !== addr || m.length > 65000) return;
      // Learn the login port from the server's ENTER_GAME reply on the contact port (magic, 0x00, SUCCESS, port).
      if (port === contactPort && m.length >= 8 && m.readUInt16BE(2) === 0xf4ed && m[4] === 0x00 && m[5] === 0x00) {
        const lp = m.readUInt16BE(6);
        if (lp >= 1024 && !ports.has(lp)) {
          // Bound socket ownership per session, independently of the WebSocket admission caps: one
          // admitted peer must not be able to hold a process-wide set of sockets by announcing ports.
          // Past the cap, don't forward a successful ENTER_GAME for a login port the client can't use.
          if (ports.size >= MAX_PORTS) { dropped++; return; }
          ports.add(lp); openPort(lp);
        }
      }
      if (ws.bufferedAmount > 512 * 1024) { dropped++; return; }   // slow consumer: drop, it's UDP anyway
      const out = Buffer.allocUnsafe(m.length + 2); out.writeUInt16BE(port, 0); m.copy(out, 2);
      down += m.length; ws.send(out, { binary: true });
    });
    s.connect(port, addr, err => {
      if (err) { log(`[${id}] udp ${port} connect error ${err.message}`); dropFailed(); return; }
      if (sockets.get(port) !== s) { try { s.close(); } catch {} return; }
      ready.add(s);
      if (port !== contactPort) return;
      try { ws.send(JSON.stringify({ op: "hello", host, ip: addr, port: contactPort, local: s.address().port })); } catch {}
    });
    return s;
  };
  const open = () => { closeAll(); ports.clear(); ports.add(contactPort); openPort(contactPort); };
  ws.on("error", e => { log(`[${id}] ws error ${e.message}`); });   // e.g. a frame over maxPayload: ws closes it; never crash
  ws.on("message", (data, isBinary) => {
    last = Date.now();
    if (!isBinary) {
      let msg; try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg.op === "rebind") open();
      else if (msg.op === "ping") ws.send(JSON.stringify({ op: "pong", t: msg.t }));
      return;
    }
    if (data.length < 3 || data.length > MAX_DGRAM + 2) return;
    const port = data.readUInt16BE(0);
    if (!ports.has(port)) { dropped++; return; }
    if (!pps(1) || !bps(data.length - 2)) { dropped++; return; }
    up += data.length - 2;
    // Only a socket whose connect() has completed can send: an unconnected one has no destination and
    // Node throws ERR_SOCKET_BAD_PORT synchronously, which would escape this listener and stop the
    // gateway for every session. Datagrams in that window are dropped, as UDP allows.
    const s = sockets.get(port); if (!s || !ready.has(s)) { dropped++; return; }
    try { s.send(data.subarray(2), err => { if (err) dropped++; }); } catch { dropped++; }
  });
  const idle = setInterval(() => { if (Date.now() - last > IDLE_MS) ws.close(4408, "Disconnected after being idle."); }, 5000);
  ws.on("close", () => {
    clearInterval(idle); closeAll();
    sessions.delete(ws); const n = (perIp.get(ip) || 1) - 1; n ? perIp.set(ip, n) : perIp.delete(ip);
    log(`[${id}] close up=${up}B down=${down}B dropped=${dropped}`);
  });
  // Handlers first, then set up: a synchronous setup failure closes the socket, and the close handler
  // still returns this session's admission slot instead of stranding it until restart.
  try { open(); } catch (e) { log(`[${id}] setup failed ${e.message}`); ws.close(1011, "setup failed"); return; }
  log(`[${id}] open ${ip} -> ${host} (${addr}):${contactPort}`);
}

server.listen(PORT, env.HOST || "0.0.0.0", () => log(`native-web gateway on :${PORT}, static ${STATIC}`));
