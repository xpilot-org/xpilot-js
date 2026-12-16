// XPilot Classic 4.5.5 client protocol engine (port of client/netclient.c + client/textinterface.c join flow).
// Transport-agnostic: give it a function that sends a UDP payload to (serverHost, port) and feed it
// every datagram the server sends back (with its source port). Works in browsers (via the WS gateway)
// and in Node (direct dgram), which is how the protocol tests run.
import { Reader, Writer, Incomplete } from "./buf";
import { PKT, MAGIC, NG_VERSION, versionMagic, E_VERSION, magicVersion, CONTACT_pack, ENTER_QUEUE_pack, ENTER_GAME_pack, CONTACT_STATUS, KEYBOARD_SIZE,
  DEBRIS_TYPES, DEFAULT_SHIP, MIN_VIEW_SIZE, MAX_VIEW_SIZE } from "./proto";
import { GameMap, Setup, uncompressMap } from "./map";
import { PolyMap } from "./polymap";
export type AnyMap = GameMap | PolyMap;

export interface Self {
  x: number; y: number; vx: number; vy: number; heading: number; power: number; turnspeed: number; turnresistance: number;
  lockId: number; lockDist: number; lockDir: number; nextCheckPoint: number; currentTank: number; fuelSum: number; fuelMax: number;
  viewW: number; viewH: number; debrisColors: number; stat: number; autopilot: number;
}
export interface ShipObj { x: number; y: number; id: number; dir: number; shield: boolean; cloak: boolean; eshield: boolean; phased: boolean; deflector: boolean }
export interface Frame {
  loops: number; recvAt: number;
  /** playout timestamp: arrival time with network jitter smoothed out (set by the app) */
  ts?: number;
  self: Self | null;
  ships: ShipObj[];
  fastshots: { type: number; pts: Uint8Array }[];
  debris: { type: number; pts: Uint8Array }[];
  radar: { x: number; y: number; size: number }[];   // x, y normalised 0..1 (world space, y up)
  refuel: number[][]; connector: number[][]; lasers: { color: number; x: number; y: number; len: number; dir: number }[];
  missiles: { x: number; y: number; len: number; dir: number }[]; balls: { x: number; y: number; id: number; style: number }[];
  appearing: { x: number; y: number; id: number; count: number }[];   // NG: ship about to (re)appear at its base
  mines: { x: number; y: number; team: number; id: number }[]; items: { x: number; y: number; type: number }[];
  ecm: { x: number; y: number; size: number }[]; trans: number[][]; paused: { x: number; y: number; count: number }[];
  wreckage: { x: number; y: number; type: number; size: number; rot: number }[];
  asteroids: { x: number; y: number; type: number; size: number; rot: number }[]; wormholes: { x: number; y: number }[];
  damaged: number; destruct: number; shutdown: { count: number; delay: number } | null;
  thrustTime: number[] | null; shieldTime: number[] | null; phasingTime: number[] | null; roundDelay: number[] | null;
  timeLeft: number; eyes: number; modifiers: string;
}
export interface Player { id: number; team: number; char: string; name: string; real: string; host: string; shape: string;
  score: number; life: number; alliance: string;
  /** a server robot. Sticky: classic/NG robots are 'R', TNG smart bots 'S', and while dead/paused any player shows
   *  'D'/'P'/'W', so the type is remembered from any packet that revealed it (or the default robot user name). */
  robot: boolean; }
/** player-type char (PKT_PLAYER / PKT_SCORE mychar) that means "robot": 'R' (classic, NG), 'S' (TNG smart robot) */
export const isRobotChar = (ch: string) => ch === "R" || ch === "S";

export interface ClassicOptions {
  nick: string; real?: string; host?: string; display?: string; team?: number; contactPort?: number;
  view?: { w: number; h: number }; fps?: number;
  /** ms to wait for the verify reply before resending / re-joining; how many re-joins to try. */
  verifyTimeoutMs?: number; maxRejoins?: number;
}
export type Send = (port: number, data: Uint8Array) => void;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const emptyFrame = (loops: number): Frame => ({ loops, recvAt: now(), self: null, ships: [], fastshots: [], debris: [], radar: [],
  refuel: [], connector: [], lasers: [], missiles: [], balls: [], mines: [], items: [], ecm: [], trans: [], paused: [], wreckage: [], appearing: [],
  asteroids: [], wormholes: [], damaged: 0, destruct: 0, shutdown: null, thrustTime: null, shieldTime: null, phasingTime: null,
  roundDelay: null, timeLeft: -1, eyes: -1, modifiers: "" });

type Phase = "contact" | "queue" | "verify" | "confirm" | "setup" | "play" | "playing" | "closed";
/** PKT_SESSION_TOKEN (XPilot Infinity session_token.h): 4 × u32 after PKT_MAGIC in a reconnect-capable session confirmation. */
const PKT_SESSION_TOKEN = 64;
/** Session protocol versions that send PKT_SESSION_TOKEN (Game_transport_protocol_supports_reconnect). */
const TOKEN_VERSIONS = new Set([0x4f17, 0x4503, 0x4f1a, 0x4506, 0x4f1b, 0x4507]);

/** PKT_SELF_ITEMS body after the type byte: a u32 bitmask of the item types you own, then one count byte per set bit
 *  (Receive_self_items). Types without a bit are 0: the packet always carries the whole inventory. */
export function decodeSelfItems(r: Reader): number[] {
  let mask = r.u32() >>> 0; const nv = new Array<number>(32).fill(0);
  for (let i = 0; mask && i < 32; i++) if (mask & (1 << i)) { mask = (mask & ~(1 << i)) >>> 0; if (r.left) nv[i] = r.u8(); }
  return nv;
}
/** Pickups between two inventories: [item, +n] for each count that went up. A respawn kit (several types at once, all
 *  from an empty inventory) is not a pickup. */
export function itemPickups(prev: readonly number[], next: readonly number[]): [number, number][] {
  const ups: [number, number][] = [];
  for (let i = 0; i < next.length; i++) if (next[i] > (prev[i] || 0)) ups.push([i, next[i] - (prev[i] || 0)]);
  return ups.length > 1 && prev.every(n => !n) ? [] : ups;
}
/** Hard caps on what a server may make us buffer (a malformed or hostile stream must not exhaust memory). */
const MAX_MAP_BYTES = 8 << 20, MAX_RELIABLE_BUF = 16 << 20, MAX_KEY_PENDING = 256;

const kb = (n: number) => n < 1024 ? `${n} bytes` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
export class ClassicClient {
  phase: Phase = "contact";
  version = 0x4501;               // negotiated protocol version (min of ours and the server's)
  serverVersion = 0;
  loginPort = 0; queuePos = -1;
  map: AnyMap | null = null; setup: Setup | null = null;
  players = new Map<number, Player>(); teamScores = new Map<number, number>();
  selfId = -1; selfFlagged = false; nick: string; private baseNick: string; rejoins = 0;
  frame: Frame | null = null;      // frame being received
  lastFrame: Frame | null = null;  // last complete frame
  stats = { frames: 0, dropped: 0, bytesIn: 0, bytesOut: 0, pktsIn: 0, pktsOut: 0, lagMs: 0, keyRtt: 0 };
  // reliable stream
  private cbuf = new Uint8Array(0); private relOffset = 0;
  private w = new Writer();
  private lastLoops = 0;
  // keyboard
  keyv = new Uint8Array(KEYBOARD_SIZE);
  private keyChange = 0; private keyAck = 0; private keyUpdateLoops = 0; private keySentAt = new Map<number, number>();
  private lastSendAt = 0;
  // talk
  private talkPending = 0; private talkSeq = 0; private talkStr = ""; private talkLast = -99;
  private timer: ReturnType<typeof setInterval> | null = null; private tries = 0; private lastTry = 0;
  private opts: Required<ClassicOptions>;
  viewW = 1024; viewH = 768;

  onStatus: (s: string) => void = () => {};
  onFrame: (f: Frame) => void = () => {};
  onMessage: (m: string) => void = () => {};
  onPlayers: () => void = () => {};
  /** an item count went up during play (item index per item.h, delta) */
  onPickup: (item: number, n: number) => void = () => {};
  /** carried item counts (item.h order). Servers send PKT_SELF_ITEMS only while you own something, so a frame with
   *  PKT_SELF and no PKT_SELF_ITEMS means an empty inventory (after a death, or the last item used or lost). */
  items: number[] = new Array(32).fill(0); private itemsSeen = false; private frameItems = false;
  onMap: (m: AnyMap) => void = () => {};
  /** classic PKT_AUDIO: server sound id + volume (0..100) */
  onAudio?: (soundType: number, volume: number) => void;
  onClose: (reason: string) => void = () => {};

  /** Optional: ask the transport for a new local UDP socket (new NAT flows) before a re-join. */
  rebind: (() => void) | null = null;

  constructor(private send: Send, opts: ClassicOptions) {
    this.opts = { real: "web", host: "xpilot.org", display: "web:0", team: -1, contactPort: 15345, view: { w: 1024, h: 768 }, fps: 0, verifyTimeoutMs: 900, maxRejoins: 12, ...opts } as Required<ClassicOptions>;
    this.nick = this.baseNick = this.opts.nick.slice(0, 15);
    this.setView(this.opts.view.w, this.opts.view.h, false);
  }

  /** XPilot Infinity fixed-endpoint session (xpilot-infinity-v1): the transport already did the admission (GAME_REPLY
   *  selected `version`), so there is no contact, queue or PKT_VERIFY. The server's first reliable data is PKT_MAGIC
   *  (+ PKT_SESSION_TOKEN); the rest of the stream is the ordinary game protocol, on the contact port as far as we care. */
  startSession(version: number, nick = this.nick, label = "XPilot Infinity") {
    this.version = this.clientVersion = this.serverVersion = version;
    this.nick = nick; this.loginPort = this.opts.contactPort; this.phase = "confirm"; this.session = true; this.tries = 0; this.lastTry = now();
    this.status(`${label} ${this.isPoly ? "NG" : "classic"} session (protocol ${version.toString(16)}) as ${nick}; waiting for the server…`);
    this.timer = setInterval(() => this.tick(), 250);
  }
  /** Resumption token from the session confirmation (hand it to the transport so it can reattach after a drop). */
  sessionToken: [number, number, number, number] | null = null;
  onSessionToken: (t: [number, number, number, number]) => void = () => {};
  /** The transport reattached the session on a new socket: like netclient.c, drop partial frames and resend the keyboard. */
  resumed() {
    this.frame = null;
    if (this.phase === "playing") { this.keyChange++; this.sendKeyboard(); } else this.flush();
  }

  start() {
    this.phase = "contact"; this.tries = 0;
    this.status(`Contacting server…`);
    this.sendContact();
    this.timer = setInterval(() => this.tick(), 250);
  }
  close(reason = "client quit") {
    if (this.phase === "closed") return;
    if (this.loginPort) { const q = new Uint8Array([PKT.QUIT]); this.out(q); this.out(q); }
    this.finish(reason);
  }
  private finish(reason: string) {
    this.phase = "closed"; if (this.timer) clearInterval(this.timer); this.timer = null; this.onClose(reason);
  }
  private status(s: string) { this.onStatus(s); }
  private out(d: Uint8Array) { this.stats.bytesOut += d.length; this.stats.pktsOut++; this.lastSendAt = now(); this.send(this.loginPort, d); }

  // ---- contact port (UDP 15345): CONTACT_pack, then ENTER_QUEUE_pack -> ENTER_GAME_pack(login port) ----
  /** Protocol we offer: NG polygon (0x4F15) first, unless told otherwise; a server that cannot speak it (classic 4.5.x,
   *  or an NG server running a block map) answers E_VERSION and we fall back to the classic 0x4501 protocol. */
  clientVersion = NG_VERSION;
  get isPoly() { return this.version >= 0x4f00; }
  private contactHeader(w: Writer) { return w.l(versionMagic(this.clientVersion)).s(this.opts.real).h(0); }
  private sendContact() { const w = new Writer(); this.contactHeader(w).c(CONTACT_pack); this.send(this.opts.contactPort, w.take()); }
  private sendEnter() {
    const w = new Writer();
    const type = this.version < 0x3430 ? ENTER_GAME_pack : ENTER_QUEUE_pack;
    this.contactHeader(w).c(type).s(this.nick).s(this.opts.display).s(this.opts.host).l(this.opts.team < 0 ? 0xffff : this.opts.team);
    this.send(this.opts.contactPort, w.take());
  }

  private tick() {
    const t = now();
    if (this.phase === "contact" || this.phase === "queue") {
      const every = this.phase === "queue" && this.queuePos > 0 ? 10000 : 1000;
      if (t - this.lastTry > every) {
        if (++this.tries > 15 && this.phase === "contact") return this.finish("No answer from server.");
        this.lastTry = t; this.phase === "contact" ? this.sendContact() : this.sendEnter();
      }
    } else if (this.phase === "verify") {
      // No verify reply. Either it was lost (resend), or our NAT gave the login-port flow a different public
      // IP than the contact flow (seen on multi-egress cloud NATs): the server then answers an address that
      // never reaches us. Re-join under a fresh nick suffix so a new flow is tried (stale slot expires in 15 s).
      if (t - this.lastTry > this.opts.verifyTimeoutMs) {
        if (this.rejoins < this.opts.maxRejoins && this.tries >= 1) {
          this.rejoins++; this.loginPort = 0; this.queuePos = -1; this.tries = 0; this.lastTry = t;
          this.nick = this.baseNick.slice(0, 13) + (this.rejoins + 1);
          this.status(`No verify reply; retrying with a fresh socket as ${this.nick} (${this.rejoins}/${this.opts.maxRejoins})…`);
          if (this.rebind) { this.rebind(); this.phase = "contact"; this.sendContact(); }
          else { this.phase = "queue"; this.sendEnter(); }
          return;
        }
        if (++this.tries > 6) return this.finish("Server did not verify us."); this.lastTry = t; this.sendVerify();
      }
    } else if (this.phase === "confirm") {
      if (t - this.lastTry > 10000) return this.finish("Server did not confirm the session.");
    } else if (this.phase === "play") {
      if (t - this.lastTry > 1500) { if (++this.tries > 10) return this.finish("Server did not start play."); this.lastTry = t; this.sendPlay(); }
    } else if (this.phase === "playing") {
      // keep-alive / resend unacked keyboard (server drops idle clients; netclient.c resends every frame)
      if (this.keyAck < this.keyChange && t - this.lastSendAt > 120) this.sendKeyboard();
      else if (t - this.lastSendAt > 1000) this.sendKeyboard();
      else if (this.talkPending && t - this.lastSendAt > 200) this.flush();
    }
  }

  /** Feed one datagram from the server (srcPort = the UDP source port). */
  input(srcPort: number, data: Uint8Array) {
    this.stats.bytesIn += data.length; this.stats.pktsIn++;
    if (srcPort === this.opts.contactPort && (this.phase === "contact" || this.phase === "queue" || !this.loginPort)) return this.contactReply(data);
    if (srcPort !== this.loginPort || this.phase === "closed") return;
    try { this.gamePacket(data); }
    catch (e) { if (!(e instanceof Incomplete)) { console.error(e); this.finish("Protocol error: " + (e as Error).message); } }
  }

  private contactReply(data: Uint8Array) {
    const r = new Reader(data);
    if (r.left < 6) return;
    const magic = r.u32(); if ((magic & 0xffff) !== (MAGIC & 0xffff)) return;
    const replyTo = r.u8(), status = r.u8();
    if (replyTo === CONTACT_pack) {
      if (this.phase !== "contact") return;
      if (status === E_VERSION && this.clientVersion !== 0x4501) {   // speak classic instead
        this.clientVersion = 0x4501; this.tries = 0; this.lastTry = now(); this.sendContact(); return;
      }
      if (status !== 0) return this.finish(`Server refused contact: ${CONTACT_STATUS[status] || status}`);
      this.serverVersion = magicVersion(magic);
      this.version = Math.min(this.clientVersion, this.serverVersion);   // the server talks to us in our version
      this.clientVersion = this.version;   // and every later packet (enter, verify) must carry that same magic
      // (a classic 4.5.x server answers our 0x4F15 contact with its own 0x4501 magic instead of E_VERSION)
      this.phase = "queue"; this.tries = 0; this.lastTry = now();
      this.status(`${this.isPoly ? "NG" : "Classic"} server (protocol ${this.version.toString(16)}); joining as ${this.nick}…`);
      this.sendEnter();
    } else if (replyTo === ENTER_QUEUE_pack || replyTo === ENTER_GAME_pack) {
      if (status === 0x08 && this.phase === "queue" && this.tries < 5) {   // name in use: add a digit and retry
        this.nick = this.nick.replace(/\d*$/, "").slice(0, 13) + (this.tries + 2); this.tries++; this.sendEnter(); return;
      }
      if (status === E_VERSION && this.clientVersion !== 0x4501 && this.phase === "queue") {   // start over speaking classic
        this.clientVersion = this.version = 0x4501; this.phase = "contact"; this.tries = 0; this.lastTry = now(); this.sendContact(); return;
      }
      if (status !== 0) return this.finish(`Server refused join: ${CONTACT_STATUS[status] || status}`);
      const v = r.left >= 2 ? r.u16() : 0;
      if (replyTo === ENTER_QUEUE_pack) {
        if (this.queuePos !== v) this.status(v > 0 ? `Queued at position ${v}…` : "Entering game…");
        this.queuePos = v; return;
      }
      if (this.phase !== "queue" || !v) return;
      this.loginPort = v; this.phase = "verify"; this.tries = 0; this.lastTry = now();
      this.status(`Login port ${v}; verifying…`);
      this.sendVerify();
    }
  }

  /** Map received: ask to play. On a fixed-endpoint session the map's last ACK and the PLAY would share one record, and the
   *  server (still draining reliable data) discards SHAPE/PLAY there, so PLAY goes out from the next tick instead. */
  private beginPlay() {
    this.phase = "play"; this.tries = 0; this.status("Starting play…");
    if (this.session) { this.lastTry = now() - 1300; return; }
    this.lastTry = now(); this.sendPlay();
  }
  private session = false;
  /** Ask the server for PKT_AUDIO sound events (classic >= 3.2.5). Sent with PLAY and again whenever effects are switched on or off. */
  wantAudio = false;
  setAudio(on: boolean) {
    if (on === this.wantAudio) return; this.wantAudio = on;
    // REQUEST_AUDIO has no ack: send it now and twice more (the server ignores repeats), so one lost datagram can't leave it stale
    const send = () => { if (this.wantAudio === on && this.phase === "playing" && this.version >= 0x3250) { this.w.c(PKT.REQUEST_AUDIO).c(on ? 1 : 0); this.flush(); } };
    send(); for (const ms of [700, 2000]) setTimeout(send, ms);
  }
  private sendVerify() { this.w.c(PKT.VERIFY).s(this.opts.real).s(this.nick).s(this.opts.display); this.flush(); }
  private sendPlay() {
    const w = this.w;
    if (this.tries < 5) { w.c(PKT.SHAPE).S(DEFAULT_SHIP); if (this.version > 0x3200) w.S(""); }
    w.c(PKT.PLAY);
    // Client_power(): power/turnspeed/turnresistance (+alt bank) * 256, display, modifier banks
    const T = this.tuning;
    for (const [t, v] of [[PKT.POWER, T.power], [PKT.POWER_S, T.powerS], [PKT.TURNSPEED, T.turnspeed], [PKT.TURNSPEED_S, T.turnspeedS],
      [PKT.TURNRESISTANCE, T.turnresistance], [PKT.TURNRESISTANCE_S, T.turnresistanceS]] as const) w.c(t).h(Math.trunc(v * 256));
    this.writeDisplay();
    for (let b = 0; b < 4; b++) w.c(PKT.MODIFIERBANK).c(b).s("");
    if (this.version >= 0x3250) w.c(PKT.REQUEST_AUDIO).c(this.wantAudio ? 1 : 0);   // server sound events (PKT_AUDIO) only while effects are on
    if (this.version >= 0x3280) w.c(PKT.ASYNC_FPS).c(this.opts.fps || this.setup?.fps || 20);
    this.flush();
  }
  /** Ship handling sent on PLAY and whenever it changes (Client_power / Send_power etc. in the C client). Classic
   *  defaults are power 45 / turnSpeed 35; on a 14 fps 4.5.x server (turning is per server tick) 35 feels sluggish,
   *  so the native client defaults to turn speed 40 with turn resistance 0.22 and lets you change it (keys or the HUD bars). */
  tuning = { power: 45, powerS: 35, turnspeed: 40, turnspeedS: 35, turnresistance: 0.22, turnresistanceS: 0.22 };
  /** Copy bank values without telling the server (a SELF echo, or after both sides have already swapped). */
  adoptTuning(t: Partial<ClassicClient["tuning"]>) { Object.assign(this.tuning, t); this.#clampTuning(); }
  /** Exchange the active bank with the saved one. The server does the same on KEY_SWAP_SETTINGS, so this sends nothing. */
  swapTuning() {
    const T = this.tuning;
    [T.power, T.powerS] = [T.powerS, T.power];
    [T.turnspeed, T.turnspeedS] = [T.turnspeedS, T.turnspeed];
    [T.turnresistance, T.turnresistanceS] = [T.turnresistanceS, T.turnresistance];
  }
  #clampTuning() {
    const T = this.tuning, lim = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    T.power = lim(T.power, 5, 55); T.powerS = lim(T.powerS, 5, 55);
    T.turnspeed = lim(T.turnspeed, 4, 64); T.turnspeedS = lim(T.turnspeedS, 4, 64);
    T.turnresistance = lim(T.turnresistance, 0, 1); T.turnresistanceS = lim(T.turnresistanceS, 0, 1);
  }
  setTuning(t: Partial<ClassicClient["tuning"]>) {
    const T = this.tuning; Object.assign(T, t); this.#clampTuning();
    if (this.phase !== "playing") return;
    const w = this.w, send = (type: number, v: number) => w.c(type).h(Math.trunc(v * 256));
    if (t.power !== undefined) send(PKT.POWER, T.power);
    if (t.powerS !== undefined) send(PKT.POWER_S, T.powerS);
    if (t.turnspeed !== undefined) send(PKT.TURNSPEED, T.turnspeed);
    if (t.turnspeedS !== undefined) send(PKT.TURNSPEED_S, T.turnspeedS);
    if (t.turnresistance !== undefined) send(PKT.TURNRESISTANCE, T.turnresistance);
    if (t.turnresistanceS !== undefined) send(PKT.TURNRESISTANCE_S, T.turnresistanceS);
    this.flush();
  }
  // 4 debris colours (temperature), spark_rand 128 = MAX_SPARK_RAND: every spark every frame (classic default 0.5 → 64)
  private writeDisplay() { this.w.c(PKT.DISPLAY).h(this.viewW).h(this.viewH).c(4).c(128); }
  /** Ask the server for a new view size (pixels of world shown; the server clamps to 384..1024). */
  setView(w: number, h: number, send = true) {
    const cw = Math.max(MIN_VIEW_SIZE, Math.min(MAX_VIEW_SIZE, Math.round(w))), ch = Math.max(MIN_VIEW_SIZE, Math.min(MAX_VIEW_SIZE, Math.round(h)));
    if (cw === this.viewW && ch === this.viewH) return;
    this.viewW = cw; this.viewH = ch;
    if (send && this.phase === "playing") { this.writeDisplay(); this.flush(); }
  }
  private flush() {
    if (this.talkPending && this.lastLoops - this.talkLast >= 2) { this.w.c(PKT.TALK).l(this.talkPending).s(this.talkStr); this.talkLast = this.lastLoops; }
    if (this.w.length) this.out(this.w.take());
  }

  // ---- keyboard / talk ----
  setKey(bit: number, down: boolean) {
    const i = bit >> 3, m = 1 << (bit & 7), old = this.keyv[i];
    this.keyv[i] = down ? old | m : old & ~m;
    if (this.keyv[i] !== old) { this.keyChange++; if (this.phase === "playing") this.sendKeyboard(); }
  }
  keyDown(bit: number) { return (this.keyv[bit >> 3] & (1 << (bit & 7))) !== 0; }
  /** Clear every key bit; force = send an all-up keyboard packet even if we think nothing is held. */
  clearKeys(force = false) { if (force || this.keyv.some(b => b)) { this.keyv.fill(0); this.keyChange++; if (this.phase === "playing") this.sendKeyboard(); } }
  private sendKeyboard() {
    const size = this.version < 0x3800 ? KEYBOARD_SIZE - 1 : KEYBOARD_SIZE;
    this.w.c(PKT.KEYBOARD).l(this.keyChange).raw(this.keyv.subarray(0, size));   // at most ONE per datagram ("no macros")
    if (!this.keySentAt.has(this.keyChange)) {
      this.keySentAt.set(this.keyChange, now());
      if (this.keySentAt.size > MAX_KEY_PENDING) this.keySentAt.delete(this.keySentAt.keys().next().value!);   // never acked: forget the oldest
    }
    this.keyUpdateLoops = this.lastLoops;
    this.flush();
  }
  talk(msg: string) { this.talkStr = msg.slice(0, 79); this.talkPending = ++this.talkSeq; this.talkLast = this.lastLoops - 2; this.flush(); }

  // ---- game port ----
  private gamePacket(data: Uint8Array) {
    const r = new Reader(data);
    let dropRest = false;
    while (r.left > 0 && !dropRest) {
      const type = data[r.p];
      const start = r.p;
      try {
        dropRest = !this.receive(type, r);
      } catch (e) {
        if (e instanceof Incomplete) { r.p = start; break; }
        throw e;
      }
    }
    this.processReliable();
    if (this.phase === "playing") {
      if (this.keyAck < this.keyChange && this.keyUpdateLoops < this.lastLoops) this.sendKeyboard();
      else this.flush();
    } else this.flush();
  }

  /** the frame being received (objects sent outside START…END still land in one) */
  private cur = () => this.frame ?? (this.frame = emptyFrame(this.lastLoops));
  /** returns false to drop the rest of the datagram (unknown packet / stale frame) */
  private receive(type: number, r: Reader): boolean {
    const f = this.frame, F = this.cur;
    if (type >= PKT.DEBRIS) { r.u8(); const n = r.u8(); F().debris.push({ type: type - PKT.DEBRIS, pts: r.bytes(n * 2).slice() }); return true; }
    switch (type) {
      case PKT.RELIABLE: {
        r.u8(); const len = r.i16(), rel = r.i32(), relLoops = r.i32();
        if (len <= 0) throw new Error("bad reliable length " + len);
        const payload = r.bytes(Math.min(len, r.left));
        if (payload.length < len) throw new Error("truncated reliable data");
        if (rel <= this.relOffset && rel + len > this.relOffset) {
          const fresh = payload.subarray(this.relOffset - rel);
          if (this.cbuf.length + fresh.length > MAX_RELIABLE_BUF) throw new Error("reliable stream overflow");
          const nb = new Uint8Array(this.cbuf.length + fresh.length); nb.set(this.cbuf); nb.set(fresh, this.cbuf.length);
          this.cbuf = nb; this.relOffset += fresh.length;
        }
        this.w.c(PKT.ACK).l(this.relOffset).l(relLoops);
        return true;
      }
      case PKT.START: {
        r.u8(); const loops = r.i32(), keyAck = r.i32();
        if (loops <= this.lastLoops) { this.stats.dropped++; return false; }
        this.lastLoops = loops;
        if (keyAck > this.keyAck && keyAck <= this.keyChange) {
          this.keyAck = keyAck;
          const t0 = this.keySentAt.get(keyAck); if (t0 !== undefined) this.stats.keyRtt = now() - t0;
          for (const k of this.keySentAt.keys()) if (k <= keyAck) this.keySentAt.delete(k);
        }
        this.frame = emptyFrame(loops); this.frameItems = false;
        return true;
      }
      case PKT.END: {
        r.u8(); r.i32();
        if (f) {
          if (f.self && !this.frameItems && this.version >= 0x4203) this.setItems(new Array<number>(32).fill(0));   // see `items`
          f.recvAt = now(); this.lastFrame = f; this.stats.frames++; this.frame = null; if (this.map) this.onFrame(f);
        }
        return true;
      }
      case PKT.SELF: {
        r.u8();
        const s: Self = { x: r.i16(), y: r.i16(), vx: r.i16(), vy: r.i16(), heading: r.u8(), power: r.u8(), turnspeed: r.u8(),
          turnresistance: r.u8() / 255, lockId: r.i16(), lockDist: r.i16(), lockDir: r.u8(), nextCheckPoint: r.u8(),
          currentTank: 0, fuelSum: 0, fuelMax: 0, viewW: 0, viewH: 0, debrisColors: 0, stat: 0, autopilot: 0 };
        if (this.version < 0x4203) r.bytes(14);
        s.currentTank = r.u8(); s.fuelSum = r.i16(); s.fuelMax = r.i16(); s.viewW = r.i16(); s.viewH = r.i16();
        s.debrisColors = r.u8(); s.stat = r.u8(); s.autopilot = r.u8();
        if (this.version < 0x4203) { if (this.version >= 0x3720) { r.bytes(4); if (this.version >= 0x4100) { r.u8(); if (this.version >= 0x4201) r.u8(); } } else if (this.version >= 0x3200) r.u8(); }
        F().self = s; return true;
      }
      case PKT.SELF_ITEMS: r.u8(); this.setItems(decodeSelfItems(r)); this.frameItems = true; return true;
      case PKT.SHIP: { r.u8(); const x = r.i16(), y = r.i16(), id = r.i16(), dir = r.u8(), fl = r.u8();
        F().ships.push({ x, y, id, dir, shield: !!(fl & 1), cloak: !!(fl & 2), eshield: !!(fl & 4), phased: !!(fl & 8), deflector: !!(fl & 16) }); return true; }
      case PKT.FASTSHOT: { r.u8(); const t = r.u8(), n = r.u8(); F().fastshots.push({ type: t, pts: r.bytes(n * 2).slice() }); return true; }
      case PKT.RADAR: { r.u8(); const x = r.i16(), y = r.i16(), size = r.u8(); const s = this.setup;
        if (s) F().radar.push({ x: x / s.width, y: y / s.height, size }); return true; }
      case PKT.FASTRADAR: {
        r.u8(); const n = r.u8(); const b = r.bytes(n * 3); const s = this.setup; if (!s) return true;
        const rh = Math.max(1, this.isPoly ? Math.floor((256 * s.height) / s.width) : Math.floor((256 * s.y) / s.x));
        for (let i = 0; i < n; i++) { const x = b[i * 3], c = b[i * 3 + 2], y = b[i * 3 + 1] | ((c & 0xc0) << 2);
          let size = c & 7; if (c & 0x20) size |= 0x80; F().radar.push({ x: x / 256, y: y / rh, size }); }
        return true;
      }
      case PKT.DAMAGED: r.u8(); F().damaged = r.u8(); return true;
      case PKT.REFUEL: r.u8(); F().refuel.push([r.i16(), r.i16(), r.i16(), r.i16()]); return true;
      case PKT.CONNECTOR: r.u8(); F().connector.push([r.i16(), r.i16(), r.i16(), r.i16(), r.u8()]); return true;
      case PKT.LASER: { r.u8(); const color = r.u8(); F().lasers.push({ color, x: r.i16(), y: r.i16(), len: r.i16(), dir: r.u8() }); return true; }
      case PKT.MISSILE: { r.u8(); const x = r.i16(), y = r.i16(), len = r.u8(), dir = r.u8(); F().missiles.push({ x, y, len, dir }); return true; }
      case PKT.BALL: { r.u8(); const x = r.i16(), y = r.i16(), id = r.i16(); const style = this.version >= 0x4f14 ? r.u8() : 0xff;
        F().balls.push({ x, y, id, style }); return true; }
      case PKT.APPEARING: { r.u8(); const x = r.i16(), y = r.i16(), id = r.i16(), count = r.i16(); F().appearing.push({ x, y, id, count }); return true; }
      case PKT.POLYSTYLE: { r.u8(); const num = r.u16(), style = r.u16(); const m = this.map;
        if (m instanceof PolyMap && m.polys[num] && style < m.pstyles.length) { m.polys[num].style = style; m.version++; }
        if (this.w.length < 500) this.w.c(PKT.ACK_POLYSTYLE).l(this.lastLoops).h(num); return true; }
      case PKT.MINE: { r.u8(); const x = r.i16(), y = r.i16(), team = r.u8(), id = r.i16(); F().mines.push({ x, y, team, id }); return true; }
      case PKT.ITEM: r.u8(); F().items.push({ x: r.i16(), y: r.i16(), type: r.u8() }); return true;
      case PKT.ECM: r.u8(); F().ecm.push({ x: r.i16(), y: r.i16(), size: r.i16() }); return true;
      case PKT.TRANS: r.u8(); F().trans.push([r.i16(), r.i16(), r.i16(), r.i16()]); return true;
      case PKT.PAUSED: r.u8(); F().paused.push({ x: r.i16(), y: r.i16(), count: r.i16() }); return true;
      case PKT.WRECKAGE: { r.u8(); const x = r.i16(), y = r.i16(); let t = r.u8(); const size = r.u8(), rot = r.u8(); if (this.version < 0x4202) t &= 0x7f;
        F().wreckage.push({ x, y, type: t, size, rot }); return true; }
      case PKT.ASTEROID: { r.u8(); const x = r.i16(), y = r.i16(), ts = r.u8(), rot = r.u8(); F().asteroids.push({ x, y, type: ts >> 4, size: ts & 15, rot }); return true; }
      case PKT.WORMHOLE: r.u8(); F().wormholes.push({ x: r.i16(), y: r.i16() }); return true;
      case PKT.DESTRUCT: r.u8(); F().destruct = r.i16(); return true;
      case PKT.SHUTDOWN: { r.u8(); const count = r.i16(), delay = r.i16(); F().shutdown = { count, delay }; return true; }
      case PKT.THRUSTTIME: r.u8(); F().thrustTime = [r.i16(), r.i16()]; return true;
      case PKT.SHIELDTIME: r.u8(); F().shieldTime = [r.i16(), r.i16()]; return true;
      case PKT.PHASINGTIME: r.u8(); F().phasingTime = [r.i16(), r.i16()]; return true;
      case PKT.ROUNDDELAY: r.u8(); F().roundDelay = [r.i16(), r.i16()]; return true;
      case PKT.TIME_LEFT: r.u8(); F().timeLeft = r.i32(); return true;
      case PKT.EYES: r.u8(); F().eyes = r.i16(); return true;
      case PKT.MODIFIERS: r.u8(); F().modifiers = r.str(); return true;
      case PKT.LOSEITEM: r.u8(); r.u8(); return true;
      case PKT.AUDIO: { r.u8(); const type = r.u8(), vol = r.u8(); this.onAudio?.(type, vol); return true; }
      case PKT.TARGET: { r.u8(); const num = r.u16(), dead = r.u16(), dmg = r.u16(); const t = this.map?.targets[num];
        if (t) { t.deadTime = dead; t.damage = dmg; } if (this.w.length < 500) this.w.c(PKT.ACK_TARGET).l(this.lastLoops).h(num); return true; }
      case PKT.FUEL: { r.u8(); const num = r.u16(), fuel = r.u16(); const fs = this.map?.fuels[num];
        if (fs) fs.fuel = fuel << 8; if (this.w.length < 500) this.w.c(PKT.ACK_FUEL).l(this.lastLoops).h(num); return true; }
      case PKT.CANNON: { r.u8(); const num = r.u16(), dead = r.u16(); const c = this.map?.cannons[num];
        if (c) c.deadTime = dead; if (this.w.length < 500) this.w.c(PKT.ACK_CANNON).l(this.lastLoops).h(num); return true; }
      case PKT.QUIT: return this.quit(r);
      default:
        this.stats.dropped++; return false;   // unknown packet: drop rest of datagram, like Net_packet()
    }
  }

  private setItems(nv: number[]) {
    if (this.itemsSeen && this.phase === "playing") for (const [i, d] of itemPickups(this.items, nv)) this.onPickup(i, d);
    this.items = nv; this.itemsSeen = true;
  }
  private quit(r: Reader): false {
    r.u8(); let reason = "Server closed the connection."; try { reason = r.str(); } catch { /* reason optional */ }
    this.finish(reason); return false;
  }

  // ---- reliable stream (cbuf) ----
  private processReliable() {
    let r = new Reader(this.cbuf);
    for (;;) {
      if (r.left <= 0) break;
      const start = r.p;
      try {
        if (!this.reliable(r)) { r.p = start; break; }
      } catch (e) { if (e instanceof Incomplete) { r.p = start; break; } throw e; }
    }
    if (r.p > 0) this.cbuf = this.cbuf.slice(r.p);
  }

  private setupHdr: Setup | null = null;

  private reliable(r: Reader): boolean {
    if (this.phase === "confirm") {   // fixed-endpoint session: PKT_MAGIC %u [PKT_SESSION_TOKEN %u%u%u%u] (Net_verify, gameplay_session branch)
      if (r.u8() !== PKT.MAGIC) throw new Error("expected magic");
      r.u32();
      if (TOKEN_VERSIONS.has(this.version)) {
        if (r.u8() !== PKT_SESSION_TOKEN) throw new Error("expected session token");
        const tok: [number, number, number, number] = [r.u32(), r.u32(), r.u32(), r.u32()];
        this.sessionToken = tok; this.onSessionToken(tok);
      }
      this.phase = "setup"; this.status("Receiving map…");
      return true;
    }
    if (this.phase === "verify") {
      if (r.u8() !== PKT.REPLY) throw new Error("expected verify reply");
      const replyTo = r.u8(), result = r.u8();
      if (replyTo !== PKT.VERIFY || result !== PKT.SUCCESS) { this.finish(`Verification failed (${result})`); return false; }
      if (r.u8() !== PKT.MAGIC) throw new Error("expected magic");
      r.u32();
      this.phase = "setup"; this.status("Receiving map…");
      return true;
    }
    if (this.phase === "setup") {
      if (!this.setupHdr && this.isPoly) {   // NG: %ld%ld%hd %hd%hd (width, height in pixels) %hd fps %s%s%S (name, author, data URL)
        const s: Setup = { mapDataLen: r.i32(), mode: r.i32(), lives: r.i16(), x: 0, y: 0, width: r.i16(), height: r.i16(), fps: r.i16(),
          mapOrder: 0, name: r.str(), author: r.str() };
        s.dataUrl = r.str(4096);
        if (s.mapDataLen <= 0 || s.mapDataLen > MAX_MAP_BYTES || s.width <= 0 || s.height <= 0) throw new Error("bad map specs");
        s.x = Math.ceil(s.width / 35); s.y = Math.ceil(s.height / 35); this.setupHdr = s;
        this.status(`Receiving map "${s.name}" (${s.width}×${s.height} px, ${kb(s.mapDataLen)})…`);
        return true;
      }
      if (!this.setupHdr) {
        const s: Setup = { mapDataLen: r.i32(), mode: r.i32(), lives: r.i16(), x: r.i16(), y: r.i16(), fps: r.i16(), mapOrder: r.i16(),
          name: r.str(), author: r.str(), width: 0, height: 0 };
        if (s.mapDataLen <= 0 || s.x <= 0 || s.y <= 0 || s.mapDataLen > s.x * s.y || s.x * s.y > MAX_MAP_BYTES) throw new Error("bad map specs");
        s.width = s.x * 35; s.height = s.y * 35; this.setupHdr = s;
        this.status(`Receiving map "${s.name}" (${s.x}×${s.y}, ${kb(s.mapDataLen)})…`);
        return true;   // commit the header; the map bytes may arrive in later reliable chunks
      }
      const s = this.setupHdr;
      if (r.left < s.mapDataLen) throw new Incomplete();
      const raw = r.bytes(s.mapDataLen);
      if (this.isPoly) {
        this.setup = s; this.map = new PolyMap(s, raw.slice()); this.onMap(this.map);
        this.beginPlay();
        return true;
      }
      if (s.mapOrder !== 1 && s.mapOrder !== 3) throw new Error("unknown map order " + s.mapOrder);
      // order 3 is uncompressed; pad a short blob with space so every block index is defined
      const data = s.mapOrder === 3 ? (() => { const d = new Uint8Array(s.x * s.y); d.set(raw); return d; })() : uncompressMap(raw, s.mapDataLen, s.x * s.y);
      this.setup = s; this.map = new GameMap(s, data); this.onMap(this.map);
      this.beginPlay();
      return true;
    }
    const type = r.p < r.end ? r.b[r.p] : -1;
    switch (type) {
      case PKT.REPLY: {
        r.u8(); const replyTo = r.u8(), result = r.u8();
        if (replyTo === PKT.PLAY && this.phase === "play") {
          if (result !== PKT.SUCCESS) { this.finish(`Start play not allowed (${result})`); return false; }
          this.phase = "playing"; this.status("Playing"); this.sendKeyboard();
        }
        return true;
      }
      case PKT.MOTD: { r.u8(); r.i32(); const len = r.i16(); r.i32(); r.bytes(len); return true; }
      case PKT.MESSAGE: r.u8(); this.onMessage(r.str(256)); return true;
      case PKT.TEAM_SCORE: { r.u8(); const team = r.i16(), sc = r.i32(); this.teamScores.set(team, sc / 100); this.onPlayers(); return true; }
      case PKT.PLAYER: {
        r.u8(); const id = r.i16(), team = r.u8(), ch = r.u8(); const name = r.str(), real = r.str(), host = r.str(); let shape = r.str(256);
        if (this.version > 0x3200) shape += r.str(256);
        // NG: explicit "this is you" flag; servers that leave it 0 (and classic) are matched by our nick
        const isMe = this.version >= 0x4f10 ? r.u8() !== 0 : false;
        if (isMe) this.selfFlagged = true;
        if (isMe || (name === this.nick && (this.selfId < 0 || !this.players.has(this.selfId)))) this.selfId = id;
        const old = this.players.get(id);
        const c = String.fromCharCode(ch);
        this.players.set(id, { id, team, char: c, name, real, host, shape, score: old?.score ?? 0, life: old?.life ?? 0, alliance: " ",
          robot: isRobotChar(c) || (!!old?.robot && old.name === name) || (real === "robot" && id !== this.selfId) });
        this.onPlayers(); return true;
      }
      case PKT.SCORE: {
        r.u8(); const id = r.i16(); let score: number, life: number, ch: number, al = 32;
        if (this.version < 0x4500) { score = r.i16(); life = r.i16(); ch = r.u8(); } else { score = r.i32() / 100; life = r.i16(); ch = r.u8(); al = r.u8(); }
        const p = this.players.get(id); if (p) { p.score = score; p.life = life; p.char = String.fromCharCode(ch); p.alliance = String.fromCharCode(al);
          if (isRobotChar(p.char)) p.robot = score !== -6666; }   // (TNG spectators are 'S' with score −6666)
        this.onPlayers(); return true;
      }
      case PKT.TIMING: r.u8(); r.i16(); r.u16(); return true;
      case PKT.TEAM: { r.u8(); const id = r.i16(), team = r.u8(); const p = this.players.get(id); if (p) p.team = team; this.onPlayers(); return true; }
      case PKT.LEAVE: { r.u8(); const id = r.i16(); this.players.delete(id); this.onPlayers(); return true; }
      case PKT.WAR: r.u8(); r.i16(); r.i16(); return true;
      case PKT.SEEK: r.u8(); r.i16(); r.i16(); r.i16(); return true;
      case PKT.BASE: { r.u8(); const id = r.i16(), num = r.u16(); const m = this.map; if (m && m.bases[num]) { for (const b of m.bases) if (b.id === id) b.id = -1; m.bases[num].id = id; } return true; }
      case PKT.QUIT: return this.quit(r);
      case PKT.STRING: r.u8(); r.u8(); r.u16(); r.u16(); return true;
      case PKT.SCORE_OBJECT: { r.u8(); if (this.version < 0x4500) r.i16(); else r.i32(); r.u16(); r.u16(); r.str(); return true; }
      case PKT.TALK_ACK: { r.u8(); const ack = r.i32(); if (ack >= this.talkPending) this.talkPending = 0; return true; }
      default:
        throw new Error(`unknown reliable packet type ${type}`);
    }
  }
  get serverLoops() { return this.lastLoops; }
  get debrisTypes() { return DEBRIS_TYPES; }
}
