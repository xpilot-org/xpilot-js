// Game datagram transports: direct WebTransport (serverCertificateHashes), direct WSS, or the play.xpilot.org gateway.
// Specs: xpilot-web protocols/HTTPS-API.md (meta failover + transports) and protocols/TRANSPORT-PROTOCOL.md (framing + fallback).
// XPilot Infinity servers with a WebSocket listener are joined natively over xpilot-infinity-v1 (./infinity.ts).
import {
  defaultInfinityScheme, infinityFromTransports, infinityUrl, InfinityError, INFINITY_WS_PORT, openInfinitySession,
  type GameRequest, type WebSocketCtor,
} from "./infinity";

export const METAS = ["https://meta.xpilot.org", "https://meta2.xpilot.org"] as const;
export const WT_TIMEOUT_MS = 3000;
export const META_TIMEOUT_MS = 2000;

export type TransportKind = "wt" | "wss" | "iws" | "relay";
export type TransportLabel = "WebTransport" | "WebSocket" | "WebSocket (Infinity)" | "UDP-Relay";
export const TRANSPORT_LABEL: Record<TransportKind, TransportLabel> = { wt: "WebTransport", wss: "WebSocket", iws: "WebSocket (Infinity)", relay: "UDP-Relay" };

export interface DatagramTransport {
  readonly kind: TransportKind;
  readonly label: TransportLabel;
  /** Resolves once the edge/gateway has sent `hello`. */
  readonly sessionReady: Promise<void>;
  onDatagram: (port: number, data: Uint8Array) => void;
  onReady: (info: { ip?: string; port?: number; host?: string }) => void;
  onClose: (reason: string) => void;
  bytesIn: number;
  bytesOut: number;
  send(port: number, data: Uint8Array): void;
  sendCtrl(obj: unknown): void;
  rebind(): void;
  close(): void;
}

export type ServerTransports = {
  webtransport?: string;
  certHashSha256?: string;
  websocket?: string;
  tls?: string;   // from /info; only "operator-pem" enables automatic direct WSS
  /** XPilot Infinity WebSocket endpoint (ws[s]://host:15347/xpilot). A `websocket` URL ending in /xpilot, or `protocol:
   *  "xpilot-infinity-v1"`, means the same thing: such a `websocket` is never treated as an xpilot-edge. */
  infinity?: string;
  protocol?: string;
};

export type MetaServer = {
  host: string;
  port: number;
  ip?: string;
  map?: string;
  transports?: ServerTransports;
};

export type Directory = { meta?: string; servers: MetaServer[] };

export function encodeDatagram(port: number, payload: Uint8Array): Uint8Array {
  const b = new Uint8Array(payload.length + 2);
  b[0] = (port >> 8) & 255; b[1] = port & 255; b.set(payload, 2);
  return b;
}

/** `[u16be port][payload]`. Returns null if the frame is shorter than a port + 1 payload byte. */
export function decodeDatagram(b: Uint8Array): { port: number; payload: Uint8Array } | null {
  if (b.length < 3) return null;
  return { port: (b[0] << 8) | b[1], payload: b.subarray(2) };
}

/** Control JSON on WebTransport: first non-space byte is `{`. */
export function isControlJson(data: Uint8Array): boolean {
  let i = 0;
  while (i < data.length && (data[i] === 0x20 || data[i] === 0x09 || data[i] === 0x0a || data[i] === 0x0d)) i++;
  return i < data.length && data[i] === 0x7b;
}

/** Normalize a WebTransport datagram chunk to bytes. */
export function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

/** Max bytes accepted on one WebTransport unidirectional stream (2-byte port + 64 KiB payload). */
export const UNI_STREAM_MAX = 65538;

/** Read a unidirectional stream to completion and concatenate its chunks. Returns null if it exceeds `cap` or errors. */
export async function readUniStreamBytes(stream: ReadableStream<Uint8Array>, cap = UNI_STREAM_MAX): Promise<Uint8Array | null> {
  const r = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await r.read();
      if (done) break;
      const b = asBytes(value);
      if (!b || !b.length) continue;
      if (total + b.length > cap) return null;
      chunks.push(b);
      total += b.length;
    }
  } catch {
    return null;
  } finally {
    try { r.releaseLock(); } catch {}
  }
  if (!total) return new Uint8Array();
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** Standard Base64 (RFC 4648, with padding) → 32-byte SHA-256 digest of the leaf certificate DER. */
export function decodeCertHash(b64: string): Uint8Array {
  const raw = atob(String(b64).trim());
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  if (out.length !== 32) throw new Error("certHashSha256 must decode to 32 bytes");
  return out;
}

/** Append or replace `?port=` on a transports base URL. */
export function withPortQuery(base: string, port: number): string {
  const u = new URL(base);
  u.searchParams.set("port", String(port));
  return u.href;
}

export type TransportPath =
  | { kind: "wt"; url: string; hash: Uint8Array }
  | { kind: "wss"; url: string }
  | { kind: "iws"; url: string }
  | { kind: "relay" };

/** Pick the preferred path. Direct WSS is used automatically only when the sidecar advertises a trusted certificate. */
export function choosePath(opts: {
  transports?: ServerTransports | null;
  webTransportSupported: boolean;
  contactPort: number;
  force?: TransportKind;
}): TransportPath {
  const t = opts.transports;
  const iws = infinityFromTransports(t);
  const edgeWs = !!t?.websocket && t.websocket !== iws;   // an Infinity /xpilot URL is not an xpilot-edge
  const wt = !!(opts.webTransportSupported && t?.webtransport && t.certHashSha256);
  const wss = !!(edgeWs && t!.tls === "operator-pem");
  const mkWt = (): TransportPath => ({ kind: "wt", url: withPortQuery(t!.webtransport!, opts.contactPort), hash: decodeCertHash(t!.certHashSha256!) });
  const mkWss = (): TransportPath => ({ kind: "wss", url: withPortQuery(t!.websocket!, opts.contactPort) });
  if (opts.force === "relay") return { kind: "relay" };
  if (opts.force === "wt" && wt) return mkWt();
  if (opts.force === "wss" && edgeWs) return mkWss();   // forced: allow testing even without operator-pem
  if (opts.force === "iws" && iws) return { kind: "iws", url: iws };
  if (wt) return mkWt();
  if (wss) return mkWss();
  if (iws) return { kind: "iws", url: iws };
  return { kind: "relay" };
}

export function findServer(dir: Directory, host: string, port: number): MetaServer | undefined {
  const h = host.toLowerCase();
  return dir.servers.find(s => s.port === port && (String(s.host || "").toLowerCase() === h || s.ip === host));
}

/** Where a join target stands on the meta directory: listed (use its metadata), unlisted (direct only), or unknown (directory unreachable). */
export type Listing = { state: "listed" | "unlisted" | "unknown"; transports: ServerTransports | null };

function timeoutSignal(ms: number, parent?: AbortSignal): AbortSignal {
  const t = AbortSignal.timeout(ms);
  return parent && typeof AbortSignal.any === "function" ? AbortSignal.any([t, parent]) : t;
}

export async function fetchDirectory(signal?: AbortSignal): Promise<Directory> {
  let last: unknown;
  for (const base of METAS) {
    try {
      const res = await fetch(`${base}/v1/servers.json`, { headers: { Accept: "application/json" }, signal: timeoutSignal(META_TIMEOUT_MS, signal) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !Array.isArray(data.servers)) throw new Error("not a directory envelope");
      return data as Directory;
    } catch (err) { last = err; }
  }
  throw last instanceof Error ? last : new Error("meta directory unavailable");
}

export async function lookupTransports(host: string, port: number, signal?: AbortSignal): Promise<ServerTransports | null> {
  try { return findServer(await fetchDirectory(signal), host, port)?.transports || null; }
  catch { return null; }
}

export async function lookupListing(host: string, port: number, signal?: AbortSignal): Promise<Listing> {
  try {
    const s = findServer(await fetchDirectory(signal), host, port);
    return { state: s ? "listed" : "unlisted", transports: s?.transports || null };
  } catch { return { state: "unknown", transports: null }; }
}

// ---- direct connect: a host that is not on the meta list ----
// Such a target can only be reached through its own xpilot-edge (WebTransport / WSS). It must never go through the shared
// play.xpilot.org UDP gateway, which stays limited to meta-listed, probe-verified servers (so it can't become an open UDP proxy).
export const EDGE_PORT = 4433;
export const INFO_TIMEOUT_MS = 3000;
/** Where to find the edge: `host:port` of its HTTPS/WebTransport listener, plus an optional pinned certificate hash. */
export type EdgeTarget = { host: string; port: number; hash?: Uint8Array };
export type EdgeInfo = { service?: string; certHashSha256: string; tls?: string; gamePorts?: number[] };

/** `host:port` for URLs: bare IPv6 gets brackets. */
export const authority = (host: string, port: number) => `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}`;

/** An error whose text is meant for the player. */
export class DirectConnectError extends Error {}

/** GET https://edge/info (CORS is open on the edge; only works when the edge's HTTPS certificate is publicly trusted). */
export async function fetchEdgeInfo(edge: { host: string; port: number }, signal?: AbortSignal): Promise<EdgeInfo> {
  const res = await fetch(`https://${authority(edge.host, edge.port)}/info`, {
    headers: { Accept: "application/json" }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    signal: timeoutSignal(INFO_TIMEOUT_MS, signal),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  if (!j || j.service !== "xpilot-edge" || typeof j.certHashSha256 !== "string") throw new Error("not an xpilot-edge /info response");
  return j as EdgeInfo;
}

const enc = new TextEncoder(), dec = new TextDecoder();

function applyControl(t: DatagramTransport, text: string, ready: { v: boolean; ok: () => void }) {
  try {
    const m = JSON.parse(text);
    if (m?.op === "hello" && !ready.v) { ready.v = true; ready.ok(); t.onReady(m); }
    else if (m?.op === "ping") t.sendCtrl({ op: "pong", t: m.t ?? null });
  } catch {}
}

function withTimeout<T>(p: Promise<T>, ms: number, msg: string, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", onAbort); fn(); };
    const onAbort = () => finish(() => reject(new Error(signal?.reason instanceof Error ? signal.reason.message : "cancelled")));
    const timer = setTimeout(() => finish(() => reject(new Error(msg))), ms);
    if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener("abort", onAbort, { once: true }); }
    p.then(v => finish(() => resolve(v)), e => finish(() => reject(e)));
  });
}

/** Direct WebTransport session to xpilot-edge. */
export class WebTransportTransport implements DatagramTransport {
  readonly kind = "wt" as const;
  readonly label = TRANSPORT_LABEL.wt;
  readonly sessionReady: Promise<void>;
  onDatagram: (port: number, data: Uint8Array) => void = () => {};
  onReady: (info: { ip?: string; port?: number; host?: string }) => void = () => {};
  onClose: (reason: string) => void = () => {};
  bytesIn = 0; bytesOut = 0;
  private wt: WebTransport;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private closed = false;
  private ready = { v: false, ok: () => {} };
  constructor(wt: WebTransport) {
    this.wt = wt;
    this.writer = wt.datagrams.writable.getWriter();
    this.sessionReady = new Promise<void>((res, rej) => {
      this.ready.ok = res;
      wt.closed.then(() => { if (!this.ready.v) rej(new Error("WebTransport closed.")); }, () => { if (!this.ready.v) rej(new Error("WebTransport closed.")); });
    });
    this.sessionReady.catch(() => {});
    this.readLoop();
    this.readIncomingUni();
    wt.closed.then(info => this.fail(info?.reason || "WebTransport closed."), () => this.fail("WebTransport closed."));
  }
  sendCtrl(obj: unknown) { this.writeBytes(enc.encode(JSON.stringify(obj))); }
  send(port: number, data: Uint8Array) { this.writeBytes(encodeDatagram(port, data)); }
  rebind() { this.sendCtrl({ op: "rebind" }); }
  /** Resolve sessionReady without a hello (hello is an unreliable datagram and can be dropped). */
  markReady() { if (!this.ready.v) { this.ready.v = true; this.ready.ok(); this.onReady({}); } }
  close() { if (this.closed) return; this.closed = true; try { this.writer.releaseLock(); } catch {} try { this.wt.close(); } catch {} }
  private writeBytes(b: Uint8Array) {
    if (this.closed) return;
    this.bytesOut += b.length; this.writer.write(b).catch(() => {});
  }
  private fail(reason: string) { if (this.closed) return; this.closed = true; try { this.writer.releaseLock(); } catch {} this.onClose(reason); }
  /** Datagram or finished uni-stream: same [u16be port][payload] / JSON-control handler. */
  ingest(bytes: Uint8Array) {
    if (!bytes.length || this.closed) return;
    this.bytesIn += bytes.length;
    if (isControlJson(bytes)) applyControl(this, dec.decode(bytes), this.ready);
    else { const d = decodeDatagram(bytes); if (d) this.onDatagram(d.port, d.payload); }
  }
  private async readLoop() {
    const r = this.wt.datagrams.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await r.read();
        if (done || this.closed) break;
        const bytes = asBytes(value); if (bytes) this.ingest(bytes);
      }
    } catch { /* closed */ }
    this.fail(this.ready.v ? "WebTransport connection closed." : "Cannot reach the game over WebTransport.");
  }
  private async readIncomingUni() {
    const incoming = this.wt.incomingUnidirectionalStreams;
    if (!incoming) return;
    const r = incoming.getReader();
    try {
      for (;;) {
        const { value: stream, done } = await r.read();
        if (done || this.closed) break;
        if (stream) this.readOneUni(stream);
      }
    } catch { /* closed */ }
  }
  private async readOneUni(stream: ReadableStream<Uint8Array>) {
    const bytes = await readUniStreamBytes(stream);
    if (bytes) this.ingest(bytes);
  }
}

export type OpenRelay = (url: string, kind: "wss" | "relay") => DatagramTransport;

export type ConnectOpts = {
  host: string;
  port: number;
  relayUrl: string;
  force?: TransportKind;
  timeoutMs?: number;
  signal?: AbortSignal;
  lookup?: typeof lookupTransports;
  openRelay: OpenRelay;
  openWt?: (url: string, hash: Uint8Array, timeoutMs: number, signal?: AbortSignal) => Promise<DatagramTransport>;
  wtSupported?: boolean;
  /** Meta-directory status of the target. Without it the legacy behaviour applies (unknown hosts fall back to the gateway). */
  listing?: (host: string, port: number, signal?: AbortSignal) => Promise<Listing>;
  /** The player asked for a direct connection (Direct connect on the lobby): a target that is not listed (or whose listing can't be checked) never touches the gateway. */
  direct?: boolean;
  /** Edge location for a direct connection (default: `host`, port 4433). */
  edge?: EdgeTarget;
  fetchInfo?: typeof fetchEdgeInfo;
  /** Admission request for XPilot Infinity WebSocket servers. Without it no xpilot-infinity-v1 path is ever tried. */
  infinity?: GameRequest;
  /** The target is an XPilot Infinity WebSocket listener (/join?…&proto=infinity, or a pasted ws[s]://…/xpilot URL). */
  proto?: "infinity";
  /** Exact Infinity endpoint (default ws[s]://host:port/xpilot, wss from an https page). */
  infinityUrl?: string;
  openInfinity?: (url: string, q: GameRequest, timeoutMs: number, signal?: AbortSignal) => Promise<DatagramTransport>;
  WebSocketImpl?: WebSocketCtor;
};

/** Open + admit an xpilot-infinity-v1 session (see ./infinity.ts). */
function openIws(opts: ConnectOpts, url: string, timeoutMs: number): Promise<DatagramTransport> {
  if (opts.openInfinity) return opts.openInfinity(url, opts.infinity!, timeoutMs, opts.signal);
  return openInfinitySession(url, opts.infinity!, { timeoutMs: Math.max(timeoutMs, 4000), signal: opts.signal, port: opts.port, WebSocketImpl: opts.WebSocketImpl });
}

async function openWebTransport(url: string, hash: Uint8Array, timeoutMs: number, signal?: AbortSignal): Promise<WebTransportTransport> {
  if (typeof WebTransport === "undefined") throw new Error("WebTransport is not supported");
  const wt = new WebTransport(url, { serverCertificateHashes: [{ algorithm: "sha-256", value: hash.slice() }] });
  // Start the datagram reader immediately so the unreliable `hello` is not dropped
  // in the gap between `ready` and the first `getReader()` (a 3s miss was falling
  // back to the play.xpilot.org gateway even after a successful WT handshake).
  const t = new WebTransportTransport(wt);
  const abort = () => t.close();
  if (signal) {
    if (signal.aborted) { abort(); throw new Error("cancelled"); }
    signal.addEventListener("abort", abort, { once: true });
  }
  try {
    await withTimeout(wt.ready, timeoutMs, "WebTransport ready timed out", signal);
  } catch (e) { abort(); throw e; }
  try { await withTimeout(t.sessionReady, 400, "no hello yet", signal); return t; } catch {}
  t.sendCtrl({ op: "rebind" });   // asks the edge to emit a fresh hello
  try { await withTimeout(t.sessionReady, 800, "no hello yet", signal); }
  catch { t.markReady(); }        // session is up even if the hello datagram was lost
  return t;
}

async function openAndWait(t: DatagramTransport, timeoutMs: number, signal?: AbortSignal): Promise<DatagramTransport> {
  try { await withTimeout(t.sessionReady, timeoutMs, "Timed out opening the transport.", signal); return t; }
  catch (e) { t.close(); throw e; }
}

/** Open the best available transport, falling back automatically (WT → trusted WSS → legacy gateway). */
export async function connectTransport(opts: ConnectOpts): Promise<DatagramTransport> {
  const timeoutMs = opts.timeoutMs ?? WT_TIMEOUT_MS;
  const supported = opts.wtSupported ?? typeof WebTransport !== "undefined";
  const relay = () => openAndWait(opts.openRelay(opts.relayUrl, "relay"), timeoutMs * 2, opts.signal);

  // An explicit XPilot Infinity WebSocket target: that endpoint only (it is the player's own choice; never the gateway).
  if (opts.proto === "infinity" || opts.infinityUrl) {
    if (!opts.infinity) throw new DirectConnectError("XPilot Infinity WebSocket servers need an admission request.");
    const url = opts.infinityUrl || infinityUrl(opts.host, opts.port, defaultInfinityScheme(opts.host));
    try { return await openIws(opts, url, timeoutMs); }
    catch (e) {
      if (opts.signal?.aborted) throw new Error("cancelled");
      const why = String(e instanceof Error ? e.message : e).replace(/[.\s]+$/, "");
      // mixed content already says what to do; anything else gets the operator checklist (Origin, TLS)
      throw new DirectConnectError(`Could not join the XPilot Infinity server at ${url}: ${why}.${e instanceof InfinityError && e.mixed ? "" : ` ${iwsHelp()}`}`);
    }
  }

  const lookup = opts.lookup || lookupTransports;
  let transports: ServerTransports | null, state: Listing["state"] = "unknown";
  if (opts.listing) { const l = await opts.listing(opts.host, opts.port, opts.signal); transports = l.transports; state = l.state; }
  else transports = opts.force === "relay" ? null : await lookup(opts.host, opts.port, opts.signal);

  // Not on the meta list (or a direct connect whose listing can't be checked): only the target's own edge, never the gateway.
  if (state === "unlisted" || (state === "unknown" && opts.direct)) return connectDirect(opts, supported, timeoutMs);
  if (opts.force === "relay") return relay();
  const tryPath = async (p: TransportPath, allowRefresh: boolean): Promise<DatagramTransport | null> => {
    if (p.kind === "relay") return null;
    if (p.kind === "iws" && !opts.infinity) return null;
    try {
      if (p.kind === "wt") return await (opts.openWt || openWebTransport)(p.url, p.hash, timeoutMs, opts.signal);
      if (p.kind === "iws") return await openIws(opts, p.url, timeoutMs);
      return await openAndWait(opts.openRelay(p.url, "wss"), timeoutMs, opts.signal);
    } catch (e) {
      if (opts.signal?.aborted) throw new Error("cancelled");
      if (e instanceof InfinityError && e.refused) throw new DirectConnectError(sentenceOf(e.message));   // the game itself said no: the relay would hear the same
      if (p.kind === "wt" && allowRefresh) {
        const fresh = await lookup(opts.host, opts.port, opts.signal);
        if (fresh?.certHashSha256 && fresh.certHashSha256 !== transports?.certHashSha256) {
          transports = fresh;
          const again = choosePath({ transports, webTransportSupported: supported, contactPort: opts.port });
          if (again.kind === "wt") return tryPath(again, false);
        }
      }
      return null;
    }
  };

  const first = choosePath({ transports, webTransportSupported: supported, contactPort: opts.port, force: opts.force });
  if (first.kind !== "relay") {
    const t = await tryPath(first, first.kind === "wt");
    if (t) return t;
    if (first.kind === "wt") {
      const wss = choosePath({ transports, webTransportSupported: false, contactPort: opts.port });
      if (wss.kind === "wss") { const t2 = await tryPath(wss, false); if (t2) return t2; }
    }
    const iws = infinityFromTransports(transports);
    if (first.kind !== "iws" && iws) { const t3 = await tryPath({ kind: "iws", url: iws }, false); if (t3) return t3; }
  }
  return relay();
}

/** Direct WebTransport / WebSocket to the target's own xpilot-edge. Never opens the play.xpilot.org gateway. */
async function connectDirect(opts: ConnectOpts, supported: boolean, timeoutMs: number): Promise<DatagramTransport> {
  const where = authority(opts.host, opts.port);
  const edge = opts.edge || { host: opts.host, port: EDGE_PORT };
  const base = authority(edge.host, edge.port);
  const why = "Direct browser connect needs the server's xpilot-edge (WebTransport or WebSocket) or an XPilot Infinity WebSocket listener; play.xpilot.org only relays servers on the public meta list, so an unlisted server can't be reached through it.";
  const fail = (m: string) => new DirectConnectError(`Could not connect to ${where} directly: ${m} ${why}`);
  if (opts.force === "relay") throw fail("the UDP relay is not available for servers that are not on the meta list.");

  let hash = edge.hash, trusted = false;
  const reasons: string[] = [];
  // No edge? It may be an XPilot Infinity server with a WebSocket listener (default 15347, path /xpilot). A port of 15347 is
  // tried as Infinity first; anything else after the edge, on 15347 when the UDP default 15345 was given.
  const iwsPort = opts.port === GAME_PORT_UDP ? INFINITY_WS_PORT : opts.port;
  const iwsUrl = opts.infinity && opts.force !== "wt" && opts.force !== "wss" && !opts.edge ? infinityUrl(opts.host, iwsPort, defaultInfinityScheme(opts.host)) : null;
  let iwsTried = false;
  const tryInfinity = async (): Promise<DatagramTransport | null> => {
    iwsTried = true;
    try { return await openIws(opts, iwsUrl!, timeoutMs); }
    catch (e) {
      if (opts.signal?.aborted) throw new Error("cancelled");
      if (e instanceof InfinityError && e.refused) throw new DirectConnectError(sentenceOf(e.message));
      reasons.push(`no XPilot Infinity WebSocket at ${iwsUrl} (${e instanceof Error ? e.message : e})`);
      return null;
    }
  };
  if (iwsUrl && opts.port === INFINITY_WS_PORT) { const t = await tryInfinity(); if (t) return t; }
  try {
    const info = await (opts.fetchInfo || fetchEdgeInfo)(edge, opts.signal);
    trusted = true;   // the browser fetched it over HTTPS with a publicly trusted certificate, so direct WSS will verify too
    if (Array.isArray(info.gamePorts) && info.gamePorts.length && !info.gamePorts.includes(opts.port))
      throw new DirectConnectError(`The xpilot-edge at ${base} only serves game port${info.gamePorts.length > 1 ? "s" : ""} ${info.gamePorts.join(", ")}, not ${opts.port}.`);
    hash = hash || decodeCertHash(info.certHashSha256);
  } catch (e) {
    if (e instanceof DirectConnectError) throw e;
    if (opts.signal?.aborted) throw new Error("cancelled");
    const why2 = e instanceof Error && (e.name === "TimeoutError" || /timed? ?out/i.test(e.message)) ? "timed out" : e instanceof Error ? e.message : "failed";
    if (!hash) reasons.push(`no xpilot-edge answered at https://${base}/info (${why2}; a self-signed edge needs its certificate hash as &hash=… in the URL)`);
  }

  const paths: TransportPath[] = [];
  if (hash && opts.force !== "wss") {
    if (supported) paths.push({ kind: "wt", url: withPortQuery(`https://${base}/udp`, opts.port), hash });
    else reasons.push("this browser has no WebTransport");
  }
  if ((trusted || opts.force === "wss") && opts.force !== "wt") paths.push({ kind: "wss", url: withPortQuery(`wss://${base}/udp`, opts.port) });
  for (const p of paths) {
    try {
      if (p.kind === "wt") return await (opts.openWt || openWebTransport)(p.url, p.hash, timeoutMs, opts.signal);
      if (p.kind === "wss") return await openAndWait(opts.openRelay(p.url, "wss"), timeoutMs, opts.signal);
    } catch (e) {
      if (opts.signal?.aborted) throw new Error("cancelled");
      reasons.push(`${p.kind === "wt" ? "WebTransport" : "WebSocket"} to ${base} failed`);
    }
  }
  if (iwsUrl && !iwsTried) {
    const t = await tryInfinity();
    if (t) return t;
  }
  throw fail(reasons.length ? `${reasons.join("; ")}.` : `nothing to try at ${base}.`);
}

const GAME_PORT_UDP = 15345;
const sentenceOf = (m: string) => { m = m.trim(); m = m ? m[0].toUpperCase() + m.slice(1) : m; return /[.!?]$/.test(m) ? m : m + "."; };
/** What an Infinity operator has to do for play.xpilot.org to reach the server. */
const pageOrigin = () => (typeof location !== "undefined" && location?.origin && location.origin !== "null" ? location.origin : "https://play.xpilot.org");
export const iwsHelp = (origin = pageOrigin()) =>
  `The server must be XPilot Infinity with a WebSocket listener that allows this page (-webOrigin ${origin}; without it only its own page may connect)` +
  (origin.startsWith("https:") ? ", reached over wss:// through a TLS frontend (see its doc/BROWSER.md)." : ".");
