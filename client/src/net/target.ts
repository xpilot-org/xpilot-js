// Parsing of what a player typed or pasted as a server address, and of the /join query that carries it.
import { EDGE_PORT, type EdgeTarget } from "./transport";
import { INFINITY_PATH, INFINITY_WS_PORT, infinityUrl } from "./infinity";

export const GAME_PORT = 15345;
export type HostPort = { host: string; port?: number; scheme?: string };

const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const port16 = (s: string | undefined) => { const n = s && /^\d{1,5}$/.test(s) ? +s : NaN; return n >= 1 && n <= 65535 ? n : undefined; };

const v6ok = (h: string) => (/^[0-9A-Fa-f:]+$/.test(h) || /^[0-9A-Fa-f:]+(\.\d{1,3}){3}$/.test(h)) && (h.match(/:/g) || []).length >= 2 && (h.match(/:/g) || []).length <= 7 && !/:::/.test(h) && (h.match(/::/g) || []).length <= 1;

/** `host`, `host:port`, `[v6]`, `[v6]:port`, bare `v6`, or a pasted `scheme://[user@]host[:port][/path][?q][#f]`. Whitespace is dropped; null when it isn't an address. */
export function parseHostPort(input: string): HostPort | null {
  let s = String(input ?? "").replace(/\s+/g, "");
  const sm = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(s);
  const scheme = sm ? sm[1].toLowerCase() : undefined;
  if (sm) s = s.slice(sm[0].length);
  s = s.replace(/[/?#].*$/, "").replace(/^[^@]*@/, "");
  if (!s) return null;
  let host: string, rest = "";
  if (s[0] === "[") {
    const m = /^\[([0-9A-Fa-f:.]+)\](?::(\d+))?$/.exec(s);
    if (!m || !v6ok(m[1])) return null;
    host = m[1].toLowerCase(); rest = m[2] ?? "";
  } else if ((s.match(/:/g) || []).length > 1) {
    if (!v6ok(s)) return null;   // bare IPv6: no port possible
    host = s.toLowerCase();
  } else {
    const i = s.indexOf(":"), h = i < 0 ? s : s.slice(0, i); rest = i < 0 ? "" : s.slice(i + 1);
    if (!HOST.test(h) || h.length > 253) return null;
    host = h.toLowerCase();
  }
  if (s[0] !== "[" && s.includes(":") && host.includes(":")) rest = "";
  if (rest !== "" || /:$/.test(s)) { const p = port16(rest); if (p === undefined) return null; return { host, port: p, ...(scheme ? { scheme } : {}) }; }
  return { host, ...(scheme ? { scheme } : {}) };
}

/** A SHA-256 certificate hash as standard/URL-safe base64 (a `+` turned into a space by a URL is repaired) or 64 hex digits (colons allowed). */
export function parseCertHash(input: string): Uint8Array | null {
  const raw0 = String(input ?? "").replace(/[\r\n\t]/g, "");
  // a "+" at either end of a hash in a URL arrives as a space: try it as "+" first, then as stray whitespace
  return decodeHash(raw0.replace(/ /g, "+")) || decodeHash(raw0.trim().replace(/ /g, "+"));
}
function decodeHash(s: string): Uint8Array | null {
  const hex = s.replace(/:/g, "");
  if (/^[0-9A-Fa-f]{64}$/.test(hex)) return Uint8Array.from(hex.match(/../g)!, h => parseInt(h, 16));
  if (!/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) return null;
  try {
    const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/") + (s.endsWith("=") ? "" : "="));
    return raw.length === 32 ? Uint8Array.from(raw, c => c.charCodeAt(0)) : null;
  } catch { return null; }
}

export type JoinTarget = {
  host: string; port: number; direct: boolean; edge?: EdgeTarget;
  /** XPilot Infinity WebSocket listener (xpilot-infinity-v1 on /xpilot); `infinityUrl` when the scheme was given. */
  proto?: "infinity"; infinityUrl?: string;
};

/** A pasted ws:// / wss:// URL whose path is /xpilot: an XPilot Infinity WebSocket endpoint. */
const infinityPaste = (raw: string) => /^\s*wss?:\/\//i.test(raw) && new RegExp(`^\\s*wss?://[^/?#]+${INFINITY_PATH}/?(?:[?#]|\\s*$)`, "i").test(raw);

/** /join?host=H[&port=P][&direct=1][&edge=H:P][&hash=…][&proto=infinity[&scheme=ws|wss]]  (also ?server=host[:port], or
 *  host=ws[s]://H:P/xpilot). Null when there is no usable host. */
export function parseJoinTarget(qs: URLSearchParams): JoinTarget | null {
  const raw = qs.get("server") || qs.get("host") || "";
  const hp = parseHostPort(raw);
  if (!hp || hp.host.length > 253) return null;
  const pasted = infinityPaste(raw), pq = (qs.get("proto") || "").toLowerCase();
  if (pasted || pq === "infinity" || pq === "xpilot-infinity-v1") {
    const port = hp.port ?? port16(qs.get("port") ?? undefined) ?? INFINITY_WS_PORT;
    const sq = (qs.get("scheme") || "").toLowerCase();
    const scheme = pasted && (hp.scheme === "ws" || hp.scheme === "wss") ? hp.scheme : sq === "ws" || sq === "wss" ? sq : undefined;
    return { host: hp.host, port, direct: true, proto: "infinity", ...(scheme ? { infinityUrl: infinityUrl(hp.host, port, scheme as "ws" | "wss") } : {}) };
  }
  const port = hp.port ?? port16(qs.get("port") ?? undefined) ?? GAME_PORT;
  const dq = (qs.get("direct") || "").toLowerCase(), direct = qs.has("direct") && dq !== "0" && dq !== "false";
  const e = qs.get("edge") ? parseHostPort(qs.get("edge")!) : null, hash = qs.get("hash") ? parseCertHash(qs.get("hash")!) : null;
  const edge: EdgeTarget | undefined = e || hash ? { host: e?.host || hp.host, port: e?.port ?? EDGE_PORT, ...(hash ? { hash } : {}) } : undefined;
  return { host: hp.host, port, direct, ...(edge ? { edge } : {}) };
}
