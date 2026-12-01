// XPilot Infinity WebSocket gameplay (`xpilot-infinity-v1`), for xpilots-infinity servers started with `-listen …,websocket:15347`.
// Spec: kekyo/xpilot-infinity src/common/session_protocol.{h,c} (SESSION_PROTOCOL_VERSION 2), game_transport.h, websocket_transport.c,
// server/web_front.c (HTTP upgrade on GET /xpilot) and client/client_session.c + netclient.c (Net_verify's fixed-endpoint branch).
//
//   ws[s]://host:15347/xpilot   Sec-WebSocket-Protocol: xpilot-infinity-v1
//   one RFC 6455 *binary* message = one logical record (1..65535 bytes); a text message makes the server close the socket.
//
//   client → OPEN        [F4 ED][02][01][purpose] …
//            GAME (1)    [u16 polygon 0x4F1B][u16 legacy 0x4507][user\0][nick\0][display\0][host\0][u16 team | 0xFFFF]
//            CONTROL (2) [u16 polygon][u16 legacy][user\0][u8 command (pack.h)][argument\0]
//            RESUME (3)  [u32 token[0..3]]
//   server → GAME_REPLY    [F4 ED][02][02][u8 status][u16 selected version][reason\0]
//            CONTROL_REPLY [F4 ED][02][03][u8 command][u8 status][u8 more][payload\0]
//            RESUME_REPLY  [F4 ED][02][04][u8 status][reason\0]
//
// After a successful GAME_REPLY the socket carries the ordinary XPilot gameplay stream (the records are exactly what UDP
// datagrams to the login port would carry), with three differences: there is no contact/queue/PKT_VERIFY exchange; the
// first reliable data is PKT_MAGIC %u followed by PKT_SESSION_TOKEN (64) %u%u%u%u; and the protocol version is the
// session one (0x4F1B for polygon maps = NG 0x4F15 features, 0x4507 for block maps = classic 4.5 features). If the socket
// drops, a new one may present the token with RESUME within GAME_RECONNECT_GRACE_SECONDS (30 s) and carry on.
//
// The server checks the Origin header: by default only `http://<Host>` (its own page) is allowed, so a browser on
// https://play.xpilot.org can only join servers started with `-webOrigin https://play.xpilot.org`. Browsers also refuse
// ws:// from an https:// page (mixed content), except to loopback hosts, so public servers need a TLS frontend (wss://).
import type { DatagramTransport } from "./transport";

export const INFINITY_SUBPROTOCOL = "xpilot-infinity-v1";
export const INFINITY_PATH = "/xpilot";
export const INFINITY_WS_PORT = 15347;
export const SESSION_PROTOCOL_VERSION = 2;
export const SESSION_MAGIC_WORD = 0xf4ed;
export const SessionMessage = { OPEN: 1, GAME_REPLY: 2, CONTROL_REPLY: 3, RESUME_REPLY: 4 } as const;
export const SessionPurpose = { GAME: 1, CONTROL: 2, RESUME: 3 } as const;
/** GAME_PROTOCOL_WEBSOCKET_SESSION_{POLYGON,LEGACY}_VERSION: the only versions a WebSocket listener admits. */
export const IWS_POLYGON_VERSION = 0x4f1b, IWS_LEGACY_VERSION = 0x4507;
/** Session versions whose confirmation carries PKT_SESSION_TOKEN (Game_transport_protocol_supports_reconnect). */
export const RECONNECT_VERSIONS: readonly number[] = [0x4f17, 0x4503, 0x4f1a, 0x4506, IWS_POLYGON_VERSION, IWS_LEGACY_VERSION];
export const PKT_SESSION_TOKEN = 64;
export const SESSION_TOKEN_WORDS = 4;
export const RECONNECT_GRACE_MS = 30_000;
export const MAX_RECORD = 65535;
const MAX_CHARS = 80, MSG_LEN = 256, TEAM_NOT_SET = 0xffff;
export const SESSION_SUCCESS = 0, E_IN_USE = 0x08;

export type SessionToken = [number, number, number, number];
export type GameRequest = { user: string; nick: string; display: string; host: string; team?: number; polygonVersion?: number; legacyVersion?: number };
export type ControlRequest = { user: string; command: number; argument: string; polygonVersion?: number; legacyVersion?: number };
export type SessionOpen =
  | ({ purpose: "game" } & Required<GameRequest>)
  | ({ purpose: "control" } & Required<ControlRequest>)
  | { purpose: "resume"; token: SessionToken };
export type GameReply = { status: number; selectedVersion: number; reason: string };
export type ControlReply = { command: number; status: number; more: boolean; payload: string };
export type ResumeReply = { status: number; reason: string };

// ---- record codec (big-endian, NUL-terminated UTF-8 strings, every record must be consumed exactly) ----
const te = new TextEncoder(), td = new TextDecoder();
class RecordWriter {
  private a: number[] = [];
  constructor(message: number) { this.u16(SESSION_MAGIC_WORD).u8(SESSION_PROTOCOL_VERSION).u8(message); }
  u8(v: number) { this.a.push(v & 255); return this; }
  u16(v: number) { if (!(v >= 0 && v <= 0xffff)) throw new RangeError(`u16 out of range: ${v}`); this.a.push((v >> 8) & 255, v & 255); return this; }
  u32(v: number) { this.a.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); return this; }
  str(s: string, cap: number) {
    const b = te.encode(String(s ?? ""));
    if (b.includes(0) || b.length + 1 > cap) throw new RangeError(`string too long for a ${cap}-byte field`);
    for (const c of b) this.a.push(c); this.a.push(0); return this;
  }
  take() { if (this.a.length > MAX_RECORD) throw new RangeError("record too large"); return Uint8Array.from(this.a); }
}
class RecordReader {
  private p = 4;
  constructor(private b: Uint8Array) {}
  private need(n: number) { if (this.p + n > this.b.length) throw new Error("short record"); }
  u8() { this.need(1); return this.b[this.p++]; }
  u16() { this.need(2); const v = (this.b[this.p] << 8) | this.b[this.p + 1]; this.p += 2; return v; }
  u32() { this.need(4); const b = this.b, p = this.p; this.p += 4; return ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3]; }
  str(cap: number) {
    const end = this.b.indexOf(0, this.p);
    if (end < 0 || end + 1 - this.p > cap) throw new Error("bad string");
    const s = td.decode(this.b.subarray(this.p, end)); this.p = end + 1; return s;
  }
  done() { if (this.p !== this.b.length) throw new Error("trailing bytes"); }
}
/** The record's session message type, or 0 when it is not a SESSION_PROTOCOL_VERSION 2 control record. */
export function sessionMessageType(b: Uint8Array): number {
  return b.length >= 4 && b[0] === 0xf4 && b[1] === 0xed && b[2] === SESSION_PROTOCOL_VERSION ? b[3] : 0;
}
function reader(b: Uint8Array, message: number) {
  if (!b.length || b.length > MAX_RECORD || sessionMessageType(b) !== message) throw new Error("not a session record");
  return new RecordReader(b);
}
const attempt = <T>(fn: () => T): T | null => { try { return fn(); } catch { return null; } };

export function encodeGameOpen(q: GameRequest): Uint8Array {
  const team = q.team === undefined || q.team < 0 ? TEAM_NOT_SET : q.team;
  return new RecordWriter(SessionMessage.OPEN).u8(SessionPurpose.GAME)
    .u16(q.polygonVersion ?? IWS_POLYGON_VERSION).u16(q.legacyVersion ?? IWS_LEGACY_VERSION)
    .str(q.user, MAX_CHARS).str(q.nick, MAX_CHARS).str(q.display, MAX_CHARS).str(q.host, MAX_CHARS).u16(team).take();
}
export function encodeControlOpen(q: ControlRequest): Uint8Array {
  return new RecordWriter(SessionMessage.OPEN).u8(SessionPurpose.CONTROL)
    .u16(q.polygonVersion ?? IWS_POLYGON_VERSION).u16(q.legacyVersion ?? IWS_LEGACY_VERSION)
    .str(q.user, MAX_CHARS).u8(q.command).str(q.argument, MSG_LEN).take();
}
export function encodeResumeOpen(token: SessionToken): Uint8Array {
  const w = new RecordWriter(SessionMessage.OPEN).u8(SessionPurpose.RESUME);
  for (let i = 0; i < SESSION_TOKEN_WORDS; i++) w.u32(token[i] >>> 0);
  return w.take();
}
/** Session_protocol_decode_open (what the server sees). Null for a malformed record. */
export function decodeOpen(b: Uint8Array): SessionOpen | null {
  return attempt(() => {
    const r = reader(b, SessionMessage.OPEN), purpose = r.u8();
    let o: SessionOpen;
    if (purpose === SessionPurpose.GAME) {
      const polygonVersion = r.u16(), legacyVersion = r.u16();
      o = { purpose: "game", polygonVersion, legacyVersion, user: r.str(MAX_CHARS), nick: r.str(MAX_CHARS), display: r.str(MAX_CHARS), host: r.str(MAX_CHARS), team: r.u16() };
      if (!polygonVersion || !legacyVersion) throw new Error("zero version");
    } else if (purpose === SessionPurpose.CONTROL) {
      const polygonVersion = r.u16(), legacyVersion = r.u16();
      o = { purpose: "control", polygonVersion, legacyVersion, user: r.str(MAX_CHARS), command: r.u8(), argument: r.str(MSG_LEN) };
      if (!polygonVersion || !legacyVersion) throw new Error("zero version");
    } else if (purpose === SessionPurpose.RESUME) {
      o = { purpose: "resume", token: [r.u32(), r.u32(), r.u32(), r.u32()] };
    } else throw new Error("bad purpose");
    r.done(); return o;
  });
}
export function encodeGameReply(m: GameReply): Uint8Array {
  return new RecordWriter(SessionMessage.GAME_REPLY).u8(m.status).u16(m.selectedVersion).str(m.reason, MSG_LEN).take();
}
export function decodeGameReply(b: Uint8Array): GameReply | null {
  return attempt(() => { const r = reader(b, SessionMessage.GAME_REPLY); const m = { status: r.u8(), selectedVersion: r.u16(), reason: r.str(MSG_LEN) }; r.done(); return m; });
}
export function encodeControlReply(m: ControlReply): Uint8Array {
  return new RecordWriter(SessionMessage.CONTROL_REPLY).u8(m.command).u8(m.status).u8(m.more ? 1 : 0).str(m.payload, MSG_LEN).take();
}
export function decodeControlReply(b: Uint8Array): ControlReply | null {
  return attempt(() => { const r = reader(b, SessionMessage.CONTROL_REPLY); const m = { command: r.u8(), status: r.u8(), more: r.u8() !== 0, payload: r.str(MSG_LEN) }; r.done(); return m; });
}
export function encodeResumeReply(m: ResumeReply): Uint8Array {
  return new RecordWriter(SessionMessage.RESUME_REPLY).u8(m.status).str(m.reason, MSG_LEN).take();
}
export function decodeResumeReply(b: Uint8Array): ResumeReply | null {
  return attempt(() => { const r = reader(b, SessionMessage.RESUME_REPLY); const m = { status: r.u8(), reason: r.str(MSG_LEN) }; r.done(); return m; });
}

// ---- endpoints ----
const authority = (host: string, port: number) => `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}`;
export const isLoopbackHost = (h: string) => /^(localhost|.*\.localhost|127(\.\d{1,3}){3}|::1|\[::1\])$/i.test(h);
/** ws(s)://host:port/xpilot */
export function infinityUrl(host: string, port = INFINITY_WS_PORT, scheme: "ws" | "wss" = "wss"): string {
  return `${scheme}://${authority(host, port)}${INFINITY_PATH}`;
}
/** Scheme to use when none was given: wss from an https page (browsers block ws:// there) unless the host is loopback. */
export function defaultInfinityScheme(host: string, pageProtocol = currentPageProtocol()): "ws" | "wss" {
  return pageProtocol === "https:" && !isLoopbackHost(host) ? "wss" : "ws";
}
const currentPageProtocol = () => (typeof location !== "undefined" && location?.protocol) || "";
/** A ws:// or wss:// URL whose path is /xpilot (what xpilots-infinity upgrades). */
export function isInfinityUrl(u: unknown): boolean {
  if (typeof u !== "string") return false;
  try { const x = new URL(u); return (x.protocol === "ws:" || x.protocol === "wss:") && x.pathname.replace(/\/+$/, "") === INFINITY_PATH; } catch { return false; }
}
/** The Infinity endpoint a meta `transports` object advertises: `infinity`, or `websocket` when it is an /xpilot URL or
 *  `protocol` names xpilot-infinity-v1. Null when the server only has an xpilot-edge (or nothing). */
export function infinityFromTransports(t: { infinity?: string; websocket?: string; protocol?: string } | null | undefined): string | null {
  if (!t) return null;
  if (typeof t.infinity === "string" && /^wss?:\/\//i.test(t.infinity)) return t.infinity;
  if (typeof t.websocket === "string" && /^wss?:\/\//i.test(t.websocket) && (t.protocol === INFINITY_SUBPROTOCOL || isInfinityUrl(t.websocket))) return t.websocket;
  return null;
}
/** Why a browser on `pageProtocol` cannot open `url` (mixed content), or null. */
export function mixedContentProblem(url: string, pageProtocol = currentPageProtocol()): string | null {
  let u: URL; try { u = new URL(url); } catch { return `${url} is not a WebSocket URL.`; }
  if (u.protocol === "ws:" && pageProtocol === "https:" && !isLoopbackHost(u.hostname))
    return `browsers do not allow an unencrypted ws:// connection from an https:// page. The server needs a TLS frontend for wss://${u.host}${u.pathname} ` +
      `(see XPilot Infinity doc/BROWSER.md, "HTTPS and WSS"), or open the server's own page at http://${u.host}/ instead`;
  return null;
}

/** An error whose text is meant for the player (the game was reached but said no, or the socket could not be opened). */
export class InfinityError extends Error {
  constructor(message: string, readonly refused = false, readonly mixed = false) { super(message); }
}

// ---- transport ----
type WsLike = {
  readonly readyState: number; readonly protocol: string; binaryType: string; bufferedAmount: number;
  onopen: ((e: unknown) => void) | null; onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code?: number; reason?: string }) => void) | null; onerror: ((e: unknown) => void) | null;
  send(b: Uint8Array): void; close(code?: number, reason?: string): void;
};
export type WebSocketCtor = new (url: string, protocols?: string | string[]) => WsLike;
const defaultCtor = (): WebSocketCtor => {
  const W = (globalThis as any).WebSocket;
  if (!W) throw new InfinityError("this browser has no WebSocket");
  return W as WebSocketCtor;
};
const asBytes = (d: unknown): Uint8Array | null =>
  d instanceof Uint8Array ? d : d instanceof ArrayBuffer ? new Uint8Array(d) : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : null;
const MAX_BACKLOG = 256, MAX_BUFFERED = 1 << 20;

/** One xpilot-infinity-v1 socket, presented as a datagram transport: after admission every record is a "datagram" from `port`. */
export class InfinityWebSocketTransport implements DatagramTransport {
  readonly kind = "iws" as const;
  readonly label = "WebSocket (Infinity)" as const;
  readonly sessionReady: Promise<void>;
  /** Set once the GAME_REPLY accepted us. */
  admitted: { version: number; nick: string } | null = null;
  onReady: (info: { ip?: string; port?: number; host?: string }) => void = () => {};
  onClose: (reason: string) => void = () => {};
  /** Progress the player should see (connection lost / resumed). */
  onNotice: (msg: string) => void = () => {};
  /** The session was resumed on a new socket: the game client should resend its state (keyboard). */
  onResumed: () => void = () => {};
  bytesIn = 0; bytesOut = 0;
  private ws!: WsLike;
  private connecting: WsLike | null = null;
  private Ctor: WebSocketCtor;
  private closed = false;
  private resuming = false;
  private token: SessionToken | null = null;
  private handler: ((port: number, data: Uint8Array) => void) | null = null;
  private backlog: Uint8Array[] = [];
  /** Records that arrived while admission/resumption was still being decided (they can share one TCP read with the reply). */
  private inbox: Uint8Array[] = [];
  private waiter: ((b: Uint8Array | null, why?: string) => void) | null = null;
  private settle!: () => void; private failReady!: (e: Error) => void;
  /** Resolves when the socket is open with the xpilot-infinity-v1 subprotocol. */
  readonly opened: Promise<void>;

  constructor(readonly url: string, readonly port: number, Ctor?: WebSocketCtor) {
    this.Ctor = Ctor || defaultCtor();
    this.sessionReady = new Promise<void>((res, rej) => { this.settle = res; this.failReady = rej; });
    this.sessionReady.catch(() => {});
    this.opened = this.attach(this.url);
    this.opened.catch(() => {});
  }
  get onDatagram() { return this.handler || (() => {}); }
  set onDatagram(fn: (port: number, data: Uint8Array) => void) {
    this.handler = fn;
    const b = this.backlog; this.backlog = [];
    for (const r of b) fn(this.port, r);   // records that arrived between admission and the game client attaching
  }
  setResumeToken(t: SessionToken) { this.token = [t[0] >>> 0, t[1] >>> 0, t[2] >>> 0, t[3] >>> 0]; }

  /** Open a socket on `url` and route its records; resolves on open (with the right subprotocol). */
  private attach(url: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let ws: WsLike;
      if (this.closed) { reject(new InfinityError("closed")); return; }
      try { ws = this.connecting = new this.Ctor(url, INFINITY_SUBPROTOCOL); }
      catch (e) { reject(new InfinityError(`cannot open ${url}: ${e instanceof Error ? e.message : e}`)); return; }
      ws.binaryType = "arraybuffer";
      let open = false;
      ws.onopen = () => {
        if (ws.protocol !== INFINITY_SUBPROTOCOL) { try { ws.close(1002, "subprotocol"); } catch {} reject(new InfinityError(`${url} did not accept the ${INFINITY_SUBPROTOCOL} subprotocol (not an XPilot Infinity server?)`)); return; }
        if (this.connecting === ws) this.connecting = null;
        if (this.closed) { try { ws.close(1000, "bye"); } catch {} reject(new InfinityError("closed")); return; }
        open = true; this.ws = ws; resolve();
      };
      ws.onmessage = e => {
        if (ws !== this.ws) return;
        const b = asBytes(e.data);
        if (!b || !b.length || b.length > MAX_RECORD) { this.drop(ws, "The server sent a malformed record."); return; }
        this.bytesIn += b.length;
        if (this.waiter) { const w = this.waiter; this.waiter = null; w(b); return; }
        if (!this.admitted || this.resuming) { if (this.inbox.length < MAX_BACKLOG) this.inbox.push(b); return; }
        this.deliver(b);
      };
      ws.onerror = () => {};
      ws.onclose = e => {
        if (this.connecting === ws) this.connecting = null;
        if (!open) { reject(new InfinityError(`the WebSocket to ${url} was refused or failed${e?.code ? ` (code ${e.code})` : ""}`)); return; }
        if (ws !== this.ws) return;
        const why = e?.reason || (e?.code && e.code !== 1000 && e.code !== 1005 ? `code ${e.code}` : "");
        if (this.waiter) { const w = this.waiter; this.waiter = null; w(null, why); }
        this.lost(why);
      };
    });
  }
  private deliver(b: Uint8Array) {
    if (this.handler) this.handler(this.port, b);
    else if (this.backlog.length < MAX_BACKLOG) this.backlog.push(b);
  }
  /** Admission or resumption decided: hand over what queued up behind the reply. */
  private drain() { const q = this.inbox; this.inbox = []; for (const b of q) this.deliver(b); }
  private drop(ws: WsLike, reason: string) { try { ws.close(1002, "protocol"); } catch {} if (ws === this.ws) this.finish(reason); }
  /** Wait for the next record on the current socket (during admission/resume). */
  private next(timeoutMs: number): Promise<Uint8Array> {
    const queued = this.inbox.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiter = null; reject(new InfinityError("the server did not answer the session request")); }, timeoutMs);
      this.waiter = (b, why) => { clearTimeout(timer); b ? resolve(b) : reject(new InfinityError(`the server closed the connection${why ? ` (${why})` : ""}`)); };
    });
  }
  private raw(b: Uint8Array) { if (this.ws?.readyState === 1) { this.bytesOut += b.length; this.ws.send(b); } }

  /** Send the GAME open record and wait for GAME_REPLY. Accepted → `admitted` is set and sessionReady resolves. */
  async admit(q: GameRequest, timeoutMs = 5000): Promise<GameReply> {
    await this.opened;
    const reply = this.next(timeoutMs);
    this.raw(encodeGameOpen(q));
    const b = await reply, m = decodeGameReply(b);
    if (!m) throw new InfinityError("the server's session reply was malformed (incompatible XPilot Infinity version?)");
    if (m.status === SESSION_SUCCESS) {
      if (m.selectedVersion !== (q.polygonVersion ?? IWS_POLYGON_VERSION) && m.selectedVersion !== (q.legacyVersion ?? IWS_LEGACY_VERSION))
        throw new InfinityError(`the server selected unsupported protocol ${m.selectedVersion.toString(16)}`);
      this.admitted = { version: m.selectedVersion, nick: q.nick };
      this.settle(); this.onReady({}); this.drain();
    }
    return m;
  }

  send(_port: number, data: Uint8Array) {
    if (this.closed || this.resuming || !this.admitted || !data.length || data.length > MAX_RECORD) return;
    if (this.ws.readyState !== 1 || this.ws.bufferedAmount > MAX_BUFFERED) return;   // like a dropped datagram; the game resends
    this.bytesOut += data.length; this.ws.send(data.slice());
  }
  /** Text frames are a protocol error on xpilot-infinity-v1: control JSON (edge/gateway `rebind`, `pong`) is never sent. */
  sendCtrl(_obj: unknown) {}
  rebind() {}
  close() {
    if (this.closed) return;
    this.closed = true;
    if (!this.admitted) this.failReady(new Error("closed"));
    try { this.ws?.close(1000, "bye"); } catch {}
    try { this.connecting?.close(1000, "bye"); } catch {}
    if (this.waiter) { const w = this.waiter; this.waiter = null; w(null, "closed"); }
  }
  private finish(reason: string) {
    if (this.closed) return;
    this.closed = true;
    if (!this.admitted) this.failReady(new Error(reason));
    this.onClose(reason);
  }

  /** The socket dropped: resume the session on a new socket within the grace period, else report the close. */
  private async lost(why: string) {
    if (this.closed || this.resuming) return;   // a socket that fails while resuming is retried by the loop below
    if (!this.admitted || !this.token) return this.finish(why ? `Connection closed (${why}).` : "Connection closed.");
    this.resuming = true;
    this.onNotice("Connection lost; resuming the session…");
    const deadline = Date.now() + RECONNECT_GRACE_MS;
    while (!this.closed && Date.now() < deadline) {
      try {
        await this.attach(this.url);
        if (this.closed) { try { this.ws.close(1000, "bye"); } catch {} return; }
        const reply = this.next(5000);
        this.raw(encodeResumeOpen(this.token));
        const m = decodeResumeReply(await reply);
        if (m && m.status === SESSION_SUCCESS) {
          this.resuming = false; this.onNotice("Session resumed."); this.onResumed(); this.drain(); return;
        }
        if (m) { this.resuming = false; return this.finish(`Could not resume the session: ${m.reason || "rejected"}.`); }
      } catch { /* not reachable yet */ }
      await new Promise(r => setTimeout(r, 1000));
    }
    this.resuming = false;
    this.finish("Connection lost and the session could not be resumed in time.");
  }
}

export type OpenInfinityOpts = {
  timeoutMs?: number; signal?: AbortSignal; WebSocketImpl?: WebSocketCtor; pageProtocol?: string;
  /** contact port the game client feeds records as (it ignores the value beyond matching). */
  port: number;
  /** "name in use" retries with a digit suffix, like the UDP join. */
  nickRetries?: number;
};

/** Open + admit, retrying a taken nick. Throws InfinityError with a player-facing reason. */
export async function openInfinitySession(url: string, q: GameRequest, o: OpenInfinityOpts): Promise<InfinityWebSocketTransport> {
  const mixed = mixedContentProblem(url, o.pageProtocol);
  if (mixed) throw new InfinityError(mixed, false, true);
  const timeoutMs = o.timeoutMs ?? 5000, retries = o.nickRetries ?? 4;
  let nick = q.nick;
  for (let i = 0; ; i++) {
    if (o.signal?.aborted) throw new Error("cancelled");
    const t = new InfinityWebSocketTransport(url, o.port, o.WebSocketImpl);
    const abort = () => t.close();
    o.signal?.addEventListener("abort", abort, { once: true });
    try {
      let tm: ReturnType<typeof setTimeout> | undefined;
      const timer = new Promise<never>((_, rej) => { tm = setTimeout(() => rej(new InfinityError(`timed out opening ${url}`)), timeoutMs); });
      try { await Promise.race([t.opened, timer]); } finally { clearTimeout(tm); }
      const m = await t.admit({ ...q, nick }, timeoutMs);
      if (m.status === SESSION_SUCCESS) return t;
      t.close();
      if (m.status === E_IN_USE && i < retries) { nick = q.nick.replace(/\d*$/, "").slice(0, 13) + (i + 2); continue; }
      throw new InfinityError(`the server refused the join: ${m.reason || `status ${m.status}`}`, true);
    } catch (e) {
      t.close();
      if (o.signal?.aborted) throw new Error("cancelled");
      throw e instanceof InfinityError ? e : new InfinityError(e instanceof Error ? e.message : String(e));
    } finally { o.signal?.removeEventListener("abort", abort); }
  }
}
