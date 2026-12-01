// Destination policy for the native-web WebSocket->UDP gateway (vendored from browser/phase2/gateway/allowlist.mjs,
// the Wisp gateway behind play.xpilot.org, so both gateways share one policy). Changes: resolver with DoH fallback.
//   TCP: only the meta server(s), ports 4400-4402 (server list).
//   UDP: only hosts the meta server currently lists AND that answer a contact probe (+ STATIC_HOSTS), ports 1024-65535
//        (servers hand each client an ephemeral UDP port after the 15345 contact).
// The list is refreshed from the meta server every REFRESH_SECS; entries live for 2 refreshes.
import net from "node:net";
import dns from "node:dns/promises";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The 4.5.5 client's first datagram (CONTACT_pack): magic 0x4501F4ED, real name, port, packet type.
// The server answers magic, reply_to, status: 0 = SUCCESS (accepts this client), 0x0C = E_VERSION.
// Ported from the server's Contact() in xpilot src/server/contact.c (same idea as the meta's --probe).
export const CONTACT_PACKET = Buffer.from([0x45, 0x01, 0xf4, 0xed, ...Buffer.from("probe\0"), 0, 0, 0x31]);
export function contactProbe(host, port, timeoutMs = 2000, tries = 2) {
  return new Promise(res => {
    const s = dgram.createSocket("udp4"); const t0 = Date.now(); let n = 0, done = false;
    const end = r => { if (done) return; done = true; clearInterval(iv); clearTimeout(to); try { s.close(); } catch {} res(r); };
    s.on("message", m => { if (m.length >= 6 && m.readUInt16BE(2) === 0xf4ed) end({ status: m[5], rtt: Date.now() - t0, version: m.readUInt16BE(0).toString(16) }); });
    s.on("error", () => end(null));
    const send = () => { if (n++ < tries) s.send(CONTACT_PACKET, port, host, () => {}); };
    s.bind(0, () => { send(); }); const iv = setInterval(send, timeoutMs / tries); const to = setTimeout(() => end(null), timeoutMs);
  });
}

// meta: the list source "host:port"; metaAliases: other meta names the client may also try
// (the 4.5.5 client falls back to meta2.xpilot.org) -- TCP to them is allowed too.
export function createAllowlist({ meta = "meta.xpilot.org:4401", metaAliases = ["meta2.xpilot.org"], staticHosts = [], pins = {}, refreshSecs = 60, log = console.log,
  probe = contactProbe, probeEverySecs = 60, probeTimeoutMs = 2000, locate } = {}) {
  const [metaHost, metaPort] = meta.split(":");
  const metaNames = new Set([metaHost, ...metaAliases].map(h => h.toLowerCase()));
  const metaIPs = new Set();
  let udp = new Map();                       // host or IP (lower case) -> expiry ms
  let servers = [], listedAt = 0;            // last parsed meta list, for /servers.json
  const resolve = async (name) => pins[name] ?? (net.isIP(name) ? name : await resolveA(name));
  const add = (h, exp) => { if (h) udp.set(h.toLowerCase(), exp); };

  function fetchList() {
    return new Promise(async (res, rej) => {
      let addr; try { addr = await resolve(metaHost); } catch (e) { return rej(e); }
      metaIPs.add(addr);
      const s = net.connect(+metaPort || 4401, addr); let buf = "";
      s.setTimeout(10000, () => s.destroy(new Error("meta timeout")));
      s.on("data", d => buf += d); s.on("error", rej); s.on("close", () => res(buf));
    });
  }
  // Reachability + compatibility: every listed server gets the same UDP contact packet the 4.5.5 client
  // sends first; its reply status says whether it accepts this client version. Servers that never answered
  // in the last LIVE_MS are hidden from /servers.json and not allowlisted.
  const probes = new Map();                  // "ip:port" -> { at, lastOk, status, rtt, version }
  const LIVE_MS = 5 * 60 * 1000;
  async function probeAll(list) {
    const now = Date.now();
    await Promise.all(list.map(async v => {
      const k = `${v.join}:${v.port}`; let p = probes.get(k);
      if (!p || now - p.at > probeEverySecs * 1000) {
        const r = await probe(v.join, v.port, probeTimeoutMs);
        p = { ...(p || {}), at: now, ...(r ? { lastOk: now, status: r.status, rtt: r.rtt, version: r.version } : {}) };
        probes.set(k, p);
      }
      v.reachable = !!p.lastOk && now - p.lastOk < LIVE_MS;
      v.compatible = v.reachable && p.status === 0;
      v.rtt = v.reachable ? p.rtt : null;
      v.reason = !v.reachable ? "no reply from server" : p.status === 0 ? "" : p.status === 0x0C ? "rejects the 4.5.5 client (version)" : `refused (status ${p.status})`;
    }));
    for (const [k, p] of probes) if (now - p.at > LIVE_MS * 2) probes.delete(k);
  }
  async function refresh() {
    try {
      const text = await fetchList(); const exp = Date.now() + Math.max(2 * refreshSecs, 180) * 1000; const list = [];
      for (const line of text.split("\n")) {
        const f = line.trim().split(":"); if (f.length >= 18) list.push(parseServer(f));
      }
      // join target: the address the client should contact. Resolved here so the guest needs no DNS and
      // a name that only resolves privately (e.g. "gombert.local") falls back to the address the meta saw.
      await Promise.all(list.map(async v => { try { v.join = await resolve(v.host); if (!isPublic(v.join)) throw 0; } catch { v.join = net.isIPv4(v.ip) ? v.ip : v.host; } }));
      await probeAll(list);
      try { await (locate || lookupCities)(list); } catch (e) { log(`[allowlist] geo lookup failed: ${e.message}`); }
      for (const v of list) if (v.reachable) { add(v.join, exp); add(v.host, exp); }   // only servers that answer
      for (const [h, e] of udp) if (e < Date.now()) udp.delete(h);
      servers = list; listedAt = Date.now();
      log(`[allowlist] ${list.length} servers from ${meta}: ${list.filter(v => v.reachable).length} reachable, ${list.filter(v => v.compatible).length} accept 4.5.5; ${udp.size} UDP destinations`);
    } catch (e) { log(`[allowlist] meta refresh failed: ${e.message} (keeping ${udp.size})`); }
  }
  const forever = Number.MAX_SAFE_INTEGER;
  for (const h of metaNames) resolve(h).then(ip => metaIPs.add(ip)).catch(() => {});
  for (const h of staticHosts) { add(h, forever); resolve(h).then(ip => add(ip, forever)).catch(() => {}); }
  refresh(); const timer = setInterval(refresh, refreshSecs * 1000); timer.unref();

  return {
    refresh,
    /** 0 = allowed, else a reason string. type: 1 = TCP, 2 = UDP. Synchronous on purpose (no race with setup). */
    check(type, hostname, port) {
      const h = String(hostname).toLowerCase();
      if (type === 1) return (metaNames.has(h) || metaIPs.has(h)) && port >= 4400 && port <= 4402 ? 0 : "tcp only to the meta server";
      if (type === 2) return udp.has(h) && port >= 1024 ? 0 : "udp only to listed game servers";
      return "unknown stream type";
    },
    get size() { return udp.size; },
    /** The meta's current server list (parsed), and when it was fetched (0 = never). */
    get servers() { return { servers, listedAt }; },
  };
}

/** A record lookup; falls back to DNS-over-HTTPS when the system resolver answers with a non-public
 *  (e.g. sandbox fake-IP 198.18.x) address. Cached for 5 minutes. */
const dnsCache = new Map();
export async function resolveA(name) {
  const hit = dnsCache.get(name); if (hit && hit.until > Date.now()) return hit.ip;
  let ip = null;
  try { ip = (await dns.lookup(name, { family: 4 })).address; } catch {}
  if (!ip || !isPublic(ip)) {
    try {
      const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=A`, { signal: AbortSignal.timeout(4000) });
      const j = await r.json(); const a = (j.Answer || []).filter(x => x.type === 1).pop(); if (a) ip = a.data;
    } catch {}
  }
  if (!ip) throw new Error("cannot resolve " + name);
  dnsCache.set(name, { ip, until: Date.now() + 300000 }); return ip;
}

const isPublic = ip => net.isIPv4(ip) && !/^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^198\.1[89]\.|^2(2[4-9]|[3-5]\d)\./.test(ip);

const GEO_FILE = process.env.GEO_CACHE || path.join(os.tmpdir(), "xpilot-geo-cache.json");
const GEO_TTL = 30 * 24 * 3600 * 1000;   // city rarely moves; cache 30 days
let geoCache;
function loadGeo() {
  if (geoCache) return geoCache;
  geoCache = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(GEO_FILE, "utf8"));
    for (const [ip, v] of Object.entries(raw)) {
      if (v && typeof v === "object" && typeof v.at === "number") geoCache.set(ip, v);
    }
  } catch {}
  return geoCache;
}
function saveGeo() {
  try { fs.writeFileSync(GEO_FILE, JSON.stringify(Object.fromEntries(loadGeo()))); } catch {}
}
function formatCity(r) {
  const city = String(r.city || "").trim();
  const cc = String(r.countryCode || "").trim().toUpperCase();
  if (city && cc) return `${city}, ${cc}`;
  if (city) return city;
  if (r.country) return String(r.country).trim();
  return "";
}

/** Attach a "City, CC" string to each server from a cached ip-api lookup of its public IP. */
export async function lookupCities(list) {
  const cache = loadGeo();
  const now = Date.now();
  const ips = [...new Set(list.flatMap(v => [v.join, v.ip].filter(ip => ip && isPublic(ip))))];
  const need = ips.filter(ip => {
    const hit = cache.get(ip);
    return !hit || now - hit.at > GEO_TTL;
  });
  for (let i = 0; i < need.length; i += 100) {
    const batch = need.slice(i, i + 100);
    try {
      const r = await fetch("http://ip-api.com/batch?fields=status,query,city,countryCode,country", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error("geo " + r.status);
      const rows = await r.json();
      for (const row of rows || []) {
        if (row && row.query) cache.set(row.query, { at: now, city: row.status === "success" ? formatCity(row) : "" });
      }
    } catch {
      // Retry in six hours rather than every 20s refresh.
      for (const ip of batch) {
        if (!cache.has(ip)) cache.set(ip, { at: now - GEO_TTL + 6 * 3600 * 1000, city: "" });
      }
    }
  }
  if (need.length) saveGeo();
  for (const v of list) {
    const a = cache.get(v.join), b = cache.get(v.ip);
    v.city = (a && a.city) || (b && b.city) || "";
  }
}


// One line of the 4.5.5 meta list (port 4401). The map name may itself contain ':', so the fixed
// fields are taken from both ends: version:host:port:users:map...:size:author:status:bases:fps:
// players:sound:uptime:teambases:timing:ip:freebases:queue
export function parseServer(f) {
  const n = f.length, tail = f.slice(n - 11), head = f.slice(0, 4), mid = f.slice(4, n - 11);
  const [version, host, port, users] = head;
  const author = mid.pop(), size = mid.pop(), map = mid.join(":");
  const [status, bases, fps, players, sound, uptime, teambases, timing, ip, freebases, queue] = tail;
  const txt = s => String(s).replace(/[\u0000-\u001f\ufffd]/g, "").trim().slice(0, 60);
  return { version: txt(version), host: txt(host).toLowerCase(), port: +port || 15345, users: +users || 0, map: txt(map),
    size: txt(size).replace(/\s+/g, ""), author: txt(author), status: txt(status), bases: +bases || 0, fps: +fps || 0,
    players: players ? players.split(",").map(p => txt(p.split("=")[0])).filter(Boolean) : [], uptime: +uptime || 0,
    ip: txt(ip), queue: +queue || 0 };
}
