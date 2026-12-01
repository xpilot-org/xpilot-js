// xpilot-infinity-v1 (XPilot Infinity WebSocket gameplay): record codec, admission, session confirmation, resume, path choice.
// Byte fixtures marked "real" were captured from xpilot-infinity 5.4.0 (npm, 8f6b23c) on 2026-12-01.
// Set IWS_LIVE=ws://127.0.0.1:15347/xpilot to also join a running xpilots-infinity server to the playing state.
import test from "node:test"; import assert from "node:assert/strict";
import { WebSocket, WebSocketServer } from "ws";
import {
  decodeControlReply, decodeGameReply, decodeOpen, decodeResumeReply, defaultInfinityScheme, encodeControlOpen, encodeControlReply,
  encodeGameOpen, encodeGameReply, encodeResumeOpen, encodeResumeReply, infinityFromTransports, infinityUrl, InfinityError,
  InfinityWebSocketTransport, isInfinityUrl, mixedContentProblem, openInfinitySession, sessionMessageType, INFINITY_SUBPROTOCOL,
  IWS_LEGACY_VERSION, IWS_POLYGON_VERSION, type WebSocketCtor,
} from "../client/src/net/infinity";
import { choosePath, connectTransport, DirectConnectError, TRANSPORT_LABEL, type DatagramTransport, type TransportKind } from "../client/src/net/transport";
import { parseJoinTarget } from "../client/src/net/target";
import { ClassicClient } from "../client/src/net/classic";
import { PKT } from "../client/src/net/proto";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unhex = (h: string) => new Uint8Array(Buffer.from(h.replace(/\s+/g, ""), "hex"));
const WS = WebSocket as unknown as WebSocketCtor;
const REQ = { user: "web", nick: "probe", display: "web:0", host: "xpilot.org" };

test("iws codec: GAME open is byte-exact (accepted by a real xpilots-infinity)", () => {
  const b = encodeGameOpen(REQ);
  assert.equal(hex(b), "f4ed0201" + "01" + "4f1b" + "4507" + hex(Buffer.from("web\0probe\0web:0\0xpilot.org\0") as any) + "ffff");
  assert.equal(sessionMessageType(b), 1);
  assert.deepEqual(decodeOpen(b), { purpose: "game", polygonVersion: 0x4f1b, legacyVersion: 0x4507, ...REQ, team: 0xffff });
  assert.equal(decodeOpen(encodeGameOpen({ ...REQ, team: 3 }))!.purpose, "game");
  assert.equal((decodeOpen(encodeGameOpen({ ...REQ, team: 3 })) as any).team, 3);
  // UTF-8 names (the server checks them with Check_utf8_*), and the 80-byte MAX_CHARS limit including the NUL
  assert.equal((decodeOpen(encodeGameOpen({ ...REQ, nick: "Bjørn" })) as any).nick, "Bjørn");
  assert.throws(() => encodeGameOpen({ ...REQ, user: "x".repeat(80) }), RangeError);
  encodeGameOpen({ ...REQ, user: "x".repeat(79) });
});

test("iws codec: GAME_REPLY decodes the real 'accepted' record; refusals and malformed records", () => {
  assert.deepEqual(decodeGameReply(unhex("f4ed0202004f1b616363657074656400")), { status: 0, selectedVersion: 0x4f1b, reason: "accepted" });
  const r = { status: 0x08, selectedVersion: IWS_POLYGON_VERSION, reason: "name is already in use" };
  assert.deepEqual(decodeGameReply(encodeGameReply(r)), r);
  assert.equal(decodeGameReply(unhex("f4ed0202004f1b61636365707465640000")), null);   // trailing byte
  assert.equal(decodeGameReply(unhex("f4ed0102004f1b00")), null);                     // session protocol v1
  assert.equal(decodeGameReply(unhex("f4ee0202004f1b00")), null);                     // magic
  assert.equal(decodeGameReply(unhex("f4ed0203004f1b00")), null);                     // a CONTROL_REPLY
  assert.equal(decodeGameReply(unhex("f4ed0202004f1b6163")), null);                   // unterminated reason
  assert.equal(decodeGameReply(new Uint8Array()), null);
});

test("iws codec: CONTROL and RESUME open/reply round-trips; bad purpose and zero versions are rejected", () => {
  const c = encodeControlOpen({ user: "web", command: 0x21, argument: "" });
  assert.equal(hex(c), "f4ed0201" + "02" + "4f1b4507" + "77656200" + "21" + "00");
  assert.deepEqual(decodeOpen(c), { purpose: "control", polygonVersion: 0x4f1b, legacyVersion: 0x4507, user: "web", command: 0x21, argument: "" });
  const cr = { command: 0x21, status: 0, more: true, payload: "server status…" };
  assert.deepEqual(decodeControlReply(encodeControlReply(cr)), cr);
  const tok: [number, number, number, number] = [0x665b40a7, 0x045992c3, 0x31ef50c0, 0xf48db98c];
  const ro = encodeResumeOpen(tok);
  assert.equal(hex(ro), "f4ed020103665b40a7045992c331ef50c0f48db98c");
  assert.deepEqual(decodeOpen(ro), { purpose: "resume", token: tok });
  assert.deepEqual(decodeResumeReply(encodeResumeReply({ status: 0, reason: "accepted" })), { status: 0, reason: "accepted" });
  assert.equal(decodeOpen(unhex("f4ed020104")), null);                        // purpose 4
  assert.equal(decodeOpen(unhex("f4ed02010100004507" + "00000000" + "ffff")), null);   // polygon version 0
  assert.equal(decodeOpen(ro.subarray(0, ro.length - 1)), null);
});

test("iws URLs: /xpilot detection, meta transports, default scheme and mixed-content rules", () => {
  assert.equal(infinityUrl("88.90.223.79"), "wss://88.90.223.79:15347/xpilot");
  assert.equal(infinityUrl("::1", 15347, "ws"), "ws://[::1]:15347/xpilot");
  assert.ok(isInfinityUrl("wss://h:15347/xpilot")); assert.ok(!isInfinityUrl("wss://game1.xpilot.org:4433/udp")); assert.ok(!isInfinityUrl("https://h/xpilot"));
  assert.equal(infinityFromTransports({ websocket: "wss://h:15347/xpilot" }), "wss://h:15347/xpilot");
  assert.equal(infinityFromTransports({ websocket: "wss://h/game", protocol: INFINITY_SUBPROTOCOL }), "wss://h/game");
  assert.equal(infinityFromTransports({ infinity: "wss://h:443/xpilot", websocket: "wss://h:4433/udp" }), "wss://h:443/xpilot");
  assert.equal(infinityFromTransports({ websocket: "wss://game1.xpilot.org:4433/udp" }), null);
  assert.equal(defaultInfinityScheme("88.90.223.79", "https:"), "wss");
  assert.equal(defaultInfinityScheme("127.0.0.1", "https:"), "ws");
  assert.equal(defaultInfinityScheme("88.90.223.79", "http:"), "ws");
  assert.match(mixedContentProblem("ws://88.90.223.79:15347/xpilot", "https:")!, /ws:\/\/.*https:\/\/ page.*wss:\/\/88\.90\.223\.79:15347\/xpilot/);
  assert.equal(mixedContentProblem("ws://localhost:15347/xpilot", "https:"), null);
  assert.equal(mixedContentProblem("ws://[::1]:15347/xpilot", "https:"), null);
  assert.equal(mixedContentProblem("wss://88.90.223.79:15347/xpilot", "https:"), null);
  assert.equal(mixedContentProblem("ws://88.90.223.79:15347/xpilot", "http:"), null);
  assert.equal(TRANSPORT_LABEL.iws, "WebSocket (Infinity)");
});

test("iws: an /xpilot websocket is never used as an xpilot-edge; Infinity comes after edge paths, before the relay", () => {
  const p = choosePath({ transports: { websocket: "wss://h:15347/xpilot", tls: "operator-pem" }, webTransportSupported: true, contactPort: 15345 });
  assert.deepEqual(p, { kind: "iws", url: "wss://h:15347/xpilot" });
  assert.equal(choosePath({ transports: { websocket: "wss://h:15347/xpilot" }, webTransportSupported: true, contactPort: 15345, force: "wss" }).kind, "iws");
  const both = { webtransport: "https://h:4433/udp", certHashSha256: Buffer.from(new Uint8Array(32).fill(1)).toString("base64"), infinity: "wss://h:15347/xpilot" };
  assert.equal(choosePath({ transports: both, webTransportSupported: true, contactPort: 15345 }).kind, "wt");
  assert.equal(choosePath({ transports: both, webTransportSupported: false, contactPort: 15345 }).kind, "iws");
  assert.equal(choosePath({ transports: both, webTransportSupported: true, contactPort: 15345, force: "iws" }).kind, "iws");
});

test("parseJoinTarget: proto=infinity, scheme, pasted ws(s)://…/xpilot", () => {
  const q = (s: string) => parseJoinTarget(new URLSearchParams(s));
  assert.deepEqual(q("host=88.90.223.79&port=15347&direct=1&proto=infinity"), { host: "88.90.223.79", port: 15347, direct: true, proto: "infinity" });
  assert.deepEqual(q("host=h.example&proto=infinity"), { host: "h.example", port: 15347, direct: true, proto: "infinity" });
  assert.deepEqual(q("host=h.example&proto=infinity&scheme=ws"), { host: "h.example", port: 15347, direct: true, proto: "infinity", infinityUrl: "ws://h.example:15347/xpilot" });
  assert.deepEqual(q("host=" + encodeURIComponent("wss://Play.Example:443/xpilot")), { host: "play.example", port: 443, direct: true, proto: "infinity", infinityUrl: "wss://play.example:443/xpilot" });
  assert.deepEqual(q("host=" + encodeURIComponent("ws://[::1]:15347/xpilot/")), { host: "::1", port: 15347, direct: true, proto: "infinity", infinityUrl: "ws://[::1]:15347/xpilot" });
  assert.equal(q("host=" + encodeURIComponent("wss://h:4433/udp"))!.proto, undefined);   // an edge URL is not Infinity
  assert.deepEqual(q("host=a.b&port=15346&direct=1"), { host: "a.b", port: 15346, direct: true });   // unchanged
});

// ---- a mock xpilots-infinity WebSocket endpoint ----
type Mock = { url: string; opens: any[]; texts: number; sockets: any[]; close(): Promise<void>; server: WebSocketServer };
async function mockServer(behave: (ws: any, open: ReturnType<typeof decodeOpen>, n: number) => void, proto = INFINITY_SUBPROTOCOL): Promise<Mock> {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1", path: "/xpilot", handleProtocols: (ps: Set<string>) => (ps.has(INFINITY_SUBPROTOCOL) ? proto : false) });
  await new Promise<void>(r => server.on("listening", () => r()));
  const m: Mock = { url: `ws://127.0.0.1:${(server.address() as any).port}/xpilot`, opens: [], texts: 0, sockets: [], server,
    close: () => new Promise<void>(r => { for (const s of m.sockets) s.terminate(); server.close(() => r()); }) };
  server.on("connection", ws => {
    m.sockets.push(ws); let first = true;
    ws.on("message", (d: Buffer, isBinary: boolean) => {
      if (!isBinary) { m.texts++; ws.close(1003); return; }
      if (first) { first = false; const o = decodeOpen(new Uint8Array(d)); m.opens.push(o); behave(ws, o, m.opens.length); }
    });
  });
  return m;
}
/** The real session confirmation record: PKT_RELIABLE(len 22, off 0, loops 0x359) [PKT_MAGIC 0x0001665b][PKT_SESSION_TOKEN ×4]. */
const CONFIRM = unhex("2a0016000000000000035929" + "0001665b" + "40" + "a7045992c331ef50c0f48db98c9e84b3");

test("iws transport: admission, records both ways as binary only, no text frames", async () => {
  const got: Uint8Array[] = [];
  const m = await mockServer((ws, o) => {
    ws.send(encodeGameReply({ status: 0, selectedVersion: (o as any).polygonVersion, reason: "accepted" }));
    ws.send(CONFIRM);
    ws.on("message", (d: Buffer) => got.push(new Uint8Array(d)));
  });
  try {
    const t = await openInfinitySession(m.url, REQ, { port: 15347, WebSocketImpl: WS });
    assert.equal(t.kind, "iws"); assert.equal(t.label, "WebSocket (Infinity)");
    assert.deepEqual(t.admitted, { version: 0x4f1b, nick: "probe" });
    await t.sessionReady;
    await new Promise(r => setTimeout(r, 50));            // CONFIRM arrives before anyone listens: it is kept
    const seen: [number, string][] = [];
    t.onDatagram = (p, d) => seen.push([p, hex(d)]);
    assert.deepEqual(seen, [[15347, hex(CONFIRM)]]);
    t.sendCtrl({ op: "rebind" }); t.rebind();             // xpilot-infinity-v1 closes on text: these are no-ops
    t.send(15347, Uint8Array.of(PKT.KEYBOARD, 1, 2, 3));
    await new Promise(r => setTimeout(r, 50));
    assert.deepEqual(got.map(hex), ["18010203"]);
    assert.equal(m.texts, 0);
    assert.deepEqual(m.opens[0], { purpose: "game", polygonVersion: IWS_POLYGON_VERSION, legacyVersion: IWS_LEGACY_VERSION, ...REQ, team: 0xffff });
    t.close();
  } finally { await m.close(); }
});

test("iws transport: 'name in use' retries with a digit like the UDP join; other refusals are final and player-facing", async () => {
  const m = await mockServer((ws, o: any) => {
    if (o.nick === "probe") { ws.send(encodeGameReply({ status: 0x08, selectedVersion: 0x4f1b, reason: "name is already in use" })); ws.close(); }
    else ws.send(encodeGameReply({ status: 0, selectedVersion: 0x4507, reason: "accepted" }));
  });
  try {
    const t = await openInfinitySession(m.url, REQ, { port: 15347, WebSocketImpl: WS });
    assert.deepEqual(t.admitted, { version: 0x4507, nick: "probe2" }); t.close();
  } finally { await m.close(); }
  const full = await mockServer(ws => ws.send(encodeGameReply({ status: 0x02, selectedVersion: 0x4f1b, reason: "game is full" })));
  try {
    await assert.rejects(openInfinitySession(full.url, REQ, { port: 15347, WebSocketImpl: WS }), (e: Error) => e instanceof InfinityError && e.refused && /game is full/.test(e.message));
  } finally { await full.close(); }
  const odd = await mockServer(ws => ws.send(encodeGameReply({ status: 0, selectedVersion: 0x4f15, reason: "accepted" })));
  try {
    await assert.rejects(openInfinitySession(odd.url, REQ, { port: 15347, WebSocketImpl: WS }), /unsupported protocol 4f15/);
  } finally { await odd.close(); }
});

test("iws transport: wrong subprotocol, refused socket and mixed content are clear errors", async () => {
  const m = await mockServer(() => {}, "something-else");
  try {
    await assert.rejects(openInfinitySession(m.url, REQ, { port: 15347, WebSocketImpl: WS }), /subprotocol|refused or failed/);
  } finally { await m.close(); }
  await assert.rejects(openInfinitySession("ws://127.0.0.1:1/xpilot", REQ, { port: 15347, WebSocketImpl: WS, timeoutMs: 2000 }), /refused or failed|timed out/);
  await assert.rejects(openInfinitySession("ws://203.0.113.9:15347/xpilot", REQ, { port: 15347, WebSocketImpl: WS, pageProtocol: "https:" }), /ws:\/\/ connection from an https:\/\/ page/);
});

test("iws transport: a dropped socket is resumed with the session token (RESUME), then records flow again", async () => {
  const tok: [number, number, number, number] = [0x665b40a7, 0x045992c3, 0x31ef50c0, 0xf48db98c];
  let firstWs: any = null; const after: string[] = [];
  const m = await mockServer((ws, o: any) => {
    if (o.purpose === "game") { firstWs = ws; ws.send(encodeGameReply({ status: 0, selectedVersion: 0x4f1b, reason: "accepted" })); return; }
    assert.deepEqual(o, { purpose: "resume", token: tok });
    ws.send(encodeResumeReply({ status: 0, reason: "accepted" }));
    ws.on("message", (d: Buffer) => after.push(hex(new Uint8Array(d))));
    ws.send(Uint8Array.of(PKT.START, 0, 0, 0, 9, 0, 0, 0, 0));
  });
  try {
    const t = await openInfinitySession(m.url, REQ, { port: 15347, WebSocketImpl: WS });
    t.setResumeToken(tok);
    const notices: string[] = []; let resumed = 0; const recs: string[] = [];
    t.onNotice = n => notices.push(n); t.onResumed = () => { resumed++; t.send(1, Uint8Array.of(PKT.KEYBOARD)); };
    t.onDatagram = (_p, d) => recs.push(hex(d));
    let closed = ""; t.onClose = r => { closed = r; };
    firstWs.terminate();
    for (let i = 0; i < 50 && !resumed; i++) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 100));
    assert.equal(resumed, 1); assert.equal(closed, "");
    assert.deepEqual(notices, ["Connection lost; resuming the session…", "Session resumed."]);
    assert.deepEqual(recs, ["060000000900000000"]);
    assert.deepEqual(after, ["18"]);
    t.close();
  } finally { await m.close(); }
});

test("iws: without a token a drop is reported as a close", async () => {
  let s: any = null;
  const m = await mockServer(ws => { s = ws; ws.send(encodeGameReply({ status: 0, selectedVersion: 0x4f1b, reason: "accepted" })); });
  try {
    const t = await openInfinitySession(m.url, REQ, { port: 15347, WebSocketImpl: WS });
    const closed = new Promise<string>(r => { t.onClose = r; });
    s.close(1000, "server shutdown");
    assert.match(await closed, /server shutdown/);
  } finally { await m.close(); }
});

test("ClassicClient session mode: PKT_MAGIC + PKT_SESSION_TOKEN confirmation, ACK, then the normal setup", () => {
  const sent: Uint8Array[] = [];
  const c = new ClassicClient((_p, d) => sent.push(d), { nick: "probe", contactPort: 15347 });
  let tok: number[] | null = null; c.onSessionToken = t => { tok = t; };
  c.startSession(0x4f1b, "probe2");
  assert.equal(c.phase, "confirm"); assert.equal(c.nick, "probe2"); assert.ok(c.isPoly);
  c.input(15347, CONFIRM);
  assert.equal(c.phase, "setup");
  assert.deepEqual(tok, [0xa7045992, 0xc331ef50, 0xc0f48db9, 0x8c9e84b3]);
  // the reliable chunk is acknowledged: PKT_ACK, offset 22, loops 0x359
  assert.deepEqual(sent.map(hex), ["2b" + "00000016" + "00000359"]);
  assert.equal(sent.some(d => d[0] === PKT.VERIFY), false);
  c.close();
  // a classic (block-map) session: 0x4507 also carries the token; the parser stays on the classic paths
  const k = new ClassicClient(() => {}, { nick: "x", contactPort: 15347 });
  k.startSession(0x4507); assert.equal(k.isPoly, false); k.input(15347, CONFIRM); assert.equal(k.phase, "setup"); k.close();
});

function fake(kind: TransportKind): DatagramTransport {
  return { kind, label: TRANSPORT_LABEL[kind], sessionReady: Promise.resolve(), onDatagram() {}, onReady() {}, onClose() {}, bytesIn: 0, bytesOut: 0,
    send() {}, sendCtrl() {}, rebind() {}, close() {} };
}
const base = { host: "88.90.223.79", port: 15345, relayUrl: "wss://play.xpilot.org/native-ws?host=88.90.223.79&port=15345", wtSupported: true, infinity: REQ };

test("connectTransport: explicit Infinity target opens only that endpoint (no meta, no edge, no gateway)", async () => {
  const opened: string[] = [];
  const t = await connectTransport({ ...base, port: 15347, proto: "infinity",
    listing: async () => { throw new Error("no directory lookup"); }, fetchInfo: async () => { throw new Error("no edge probe"); },
    openRelay: () => { throw new Error("no gateway"); }, openInfinity: async url => { opened.push(url); return fake("iws"); } });
  assert.equal(t.kind, "iws");
  assert.equal(opened[0], "ws://88.90.223.79:15347/xpilot");   // Node has no page: no https, so ws (a browser on https gets wss)
  const t2 = await connectTransport({ ...base, infinityUrl: "wss://xp.example:443/xpilot", openRelay: () => { throw new Error("no"); },
    openInfinity: async url => { opened.push(url); return fake("iws"); } });
  assert.equal(t2.kind, "iws"); assert.equal(opened[1], "wss://xp.example:443/xpilot");
  await assert.rejects(connectTransport({ ...base, proto: "infinity", openRelay: () => { throw new Error("no"); },
    openInfinity: async () => { throw new InfinityError("the WebSocket to wss://… was refused or failed"); } }),
    (e: Error) => e instanceof DirectConnectError && /-webOrigin https:\/\/play\.xpilot\.org/.test(e.message) && /wss:\/\//.test(e.message));
});

test("connectTransport: mixed content is explained once, without the operator checklist", async () => {
  await assert.rejects(connectTransport({ ...base, port: 15347, infinityUrl: "ws://88.90.223.79:15347/xpilot", openRelay: () => { throw new Error("no"); },
    openInfinity: (url, q, ms) => openInfinitySession(url, q, { port: 15347, timeoutMs: ms, pageProtocol: "https:", WebSocketImpl: WS }) }),
    (e: Error) => /ws:\/\/ connection from an https:\/\/ page/.test(e.message) && /instead\.$/.test(e.message) && !/-webOrigin/.test(e.message));
});

test("connectTransport: a listed server advertising Infinity WS uses it; failure falls back to the relay; refusal does not", async () => {
  const listing = async () => ({ state: "listed" as const, transports: { websocket: "wss://ken.example:15347/xpilot" } });
  const opened: string[] = [];
  const t = await connectTransport({ ...base, listing, openRelay: () => { throw new Error("no gateway"); }, openInfinity: async u => { opened.push(u); return fake("iws"); } });
  assert.equal(t.kind, "iws"); assert.deepEqual(opened, ["wss://ken.example:15347/xpilot"]);
  const r = await connectTransport({ ...base, listing, openRelay: (_u, k) => fake(k), openInfinity: async () => { throw new InfinityError("refused or failed"); } });
  assert.equal(r.kind, "relay");
  await assert.rejects(connectTransport({ ...base, listing, openRelay: (_u, k) => fake(k), openInfinity: async () => { throw new InfinityError("the server refused the join: game is full", true); } }),
    /Game is full|game is full/);
  // without an admission request (old callers) the Infinity URL is ignored and the relay is used
  const old = await connectTransport({ ...base, infinity: undefined, listing, openRelay: (_u, k) => fake(k) });
  assert.equal(old.kind, "relay");
});

test("connectTransport: unlisted direct host falls back to wss://host:15347/xpilot after the edge; :15347 tries Infinity first", async () => {
  const order: string[] = [];
  const t = await connectTransport({ ...base, direct: true, listing: async () => ({ state: "unlisted", transports: null }),
    fetchInfo: async () => { order.push("info"); throw new TypeError("Failed to fetch"); }, openWt: async () => { throw new Error("no"); },
    openRelay: () => { throw new Error("no gateway"); }, openInfinity: async u => { order.push(u); return fake("iws"); } });
  assert.equal(t.kind, "iws"); assert.deepEqual(order, ["info", "ws://88.90.223.79:15347/xpilot"]);
  order.length = 0;
  await connectTransport({ ...base, port: 15347, direct: true, listing: async () => ({ state: "unlisted", transports: null }),
    fetchInfo: async () => { order.push("info"); throw new Error("x"); }, openRelay: () => { throw new Error("no"); },
    openInfinity: async u => { order.push(u); return fake("iws"); } });
  assert.deepEqual(order, ["ws://88.90.223.79:15347/xpilot"]);
  await assert.rejects(connectTransport({ ...base, direct: true, listing: async () => ({ state: "unlisted", transports: null }),
    fetchInfo: async () => { throw new TypeError("Failed to fetch"); }, openWt: async () => { throw new Error("no"); }, openRelay: () => { throw new Error("no"); },
    openInfinity: async () => { throw new InfinityError("the WebSocket to ws://88.90.223.79:15347/xpilot was refused or failed"); } }),
    (e: Error) => e instanceof DirectConnectError && /xpilot-edge/.test(e.message) && /no XPilot Infinity WebSocket at ws:\/\/88\.90\.223\.79:15347\/xpilot/.test(e.message));
});

test("iws live: join a real xpilots-infinity over WebSocket to the playing state", { skip: !process.env.IWS_LIVE }, async () => {
  const url = process.env.IWS_LIVE!;
  const t = await connectTransport({ host: new URL(url).hostname, port: +new URL(url).port || 15347, relayUrl: "", infinityUrl: url,
    infinity: { ...REQ, nick: "unit" }, WebSocketImpl: WS, openRelay: () => { throw new Error("no gateway"); } }) as InfinityWebSocketTransport;
  const c = new ClassicClient((p, d) => t.send(p, d), { nick: "unit", contactPort: t.port });
  const log: string[] = []; let frames = 0, selfSeen = false;
  c.onStatus = s => log.push(s); c.onFrame = f => { frames++; if (f.self) selfSeen = true; };
  c.onSessionToken = tok => t.setResumeToken(tok); t.onResumed = () => c.resumed();
  c.startSession(t.admitted!.version, t.admitted!.nick);
  t.onDatagram = (p, d) => c.input(p, d);
  for (let i = 0; i < 100 && !(c.phase === "playing" && frames > 30); i++) await new Promise(r => setTimeout(r, 100));
  console.log(`  live: ${t.admitted!.version.toString(16)} ${c.map?.setup.name} phase=${c.phase} frames=${frames} self=${selfSeen} token=${!!c.sessionToken} in=${t.bytesIn}B`);
  assert.equal(c.phase, "playing"); assert.ok(frames > 30); assert.ok(c.sessionToken); assert.ok(c.map);
  c.close(); t.close();
});
