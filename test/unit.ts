// Offline unit tests: buffers, map RLE (vs the C reference), and the gateway's relay policy.
import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import crypto from "node:crypto"; import dgram from "node:dgram";
import { spawn } from "node:child_process"; import { WebSocket } from "ws";
import { Incomplete, Reader, Writer } from "../client/src/net/buf";
import { uncompressMap, GameMap } from "../client/src/net/map";
import { PolyMap, encodePolyMap, STYLE } from "../client/src/net/polymap";
import { ClassicClient, decodeSelfItems, itemPickups, type Frame } from "../client/src/net/classic";
import {
  choosePath, connectTransport, decodeCertHash, decodeDatagram, encodeDatagram, fetchDirectory,
  findServer, isControlJson, readUniStreamBytes, withPortQuery, TRANSPORT_LABEL, WebTransportTransport,
  DirectConnectError, type DatagramTransport, type Directory, type Listing, type ServerTransports, type TransportKind,
} from "../client/src/net/transport";
import { parseHostPort, parseCertHash, parseJoinTarget } from "../client/src/net/target";
import { clamp, mod, wrapDelta, rng, hashStr, tileNoise } from "../client/src/util";
import { PKT } from "../client/src/net/proto";
import { TileCache } from "../client/src/tiles";
import { ballTethers, Canvas2DRenderer, Renderer as LegacyRenderer } from "../client/src/render";
import type { Renderer } from "../client/src/renderer";
import { runHeavyCombatBench, summarizeFrameTimes } from "../client/src/bench";
import { BINDINGS, HELP, applyBindings, blocksHelpShortcut, buildHelp, codeLabel, helpGesture, helpHTML, helpOpenAfter, chatKey, isControlTarget, isTypingTarget, keyFocus, keycaps, shouldIgnoreGameKey, tuneKey, tuneKeycaps, wantsHelpToggle } from "../client/src/input";
import { prefBindings } from "../client/src/prefs";
import { DEAD_ZONE, GAMEPAD_HELP, PAD_ACTIONS, activePad, gamepadBits, gamepadStep, heldByOther, padConnectedHint, padName } from "../client/src/gamepad";
import { KEY } from "../client/src/net/proto";
import {
  applyTuneDelta, defaultTuning, quantizeTune, reconcileTuning, stepTuning, swapHoldMs, swapTuning, SwapPulse, tuneFromFraction, TUNE_BY_ID,
  pickBank, TuneVisibility, TUNE_AUTO_HIDE_MS, TUNE_SPECS,
} from "../client/src/tuning";
import { backAction, joinButtons } from "../client/src/overlay";
import { audioControls, roarNoise, isMuteShortcut, lazyOnce, assetName, opusSupported, deriveAudioSignals, audioBaseUrl, legacyAudioScale, serverShipContact, legacyAudioToken, serverSoundToken, SERVER_SOUND_NAMES, DEFAULT_SERVER_MAP, SERVER_COVERED_TOKENS, DEDUP_KEY, explosionSize, chooseVoice, tokenPriority, sparkWallHits, crackleLevel, crackleGrains, clampMix, DUCK_LEVEL, CRACKLE_FULL, serverEventPan, readAudioPrefs, resolveAudioPack, saveAudioPrefs, selectAudioPack, AUDIO_IDLE, AudioEngine, type AudioPackManifest,
  COMBAT_TOKENS, MAX_COMBAT_TOKENS_PER_FRAME, PKT_AUDIO_DEDUP_MS, combatGate, createCombatSfxState, deriveCombatSignals, beamLevel, BounceTracker, AUDIO_ASSET_VERSION, AUDIO_PACKS } from "../client/src/audio";
import "./infinity";

test("buf round-trip", () => {
  const w = new Writer(); w.c(7); w.h(-2); w.l(0x4501f4ed); w.s("pilot");
  const r = new Reader(w.take()); assert.equal(r.u8(), 7); assert.equal(r.i16(), -2); assert.equal(r.u32(), 0x4501f4ed); assert.equal(r.str(80), "pilot");
});

test("map RLE matches C Uncompress_map byte-for-byte (Tournament @ game1)", () => {
  const raw = new Uint8Array(fs.readFileSync("test/fixtures/tournament.raw"));
  const out = uncompressMap(raw, raw.length, 80 * 80);
  const sha = crypto.createHash("sha256").update(out.subarray(0, 6400)).digest("hex");
  assert.equal(sha, fs.readFileSync("test/fixtures/tournament.c-uncompressed.sha256", "utf8").trim());
  const m = new GameMap(JSON.parse(fs.readFileSync("test/fixtures/tournament.setup.json", "utf8")), out.subarray(0, 6400));
  assert.equal(m.bases.length, 9);
  // classic boxed/grid look: every wall block draws its right+up sides; outline mode draws a subset
  let grid = 0, outline = 0; for (let i = 0; i < 6400; i++) { grid += m.grid[i] ? 1 : 0; outline += m.edges[i] ? 1 : 0; }
  assert.ok(grid > outline, `grid ${grid} > outline ${outline}`);
});

test("gateway: never an open relay", async t => {
  const fake = dgram.createSocket("udp4"); const seen: number[] = [];
  await new Promise<void>(r => fake.bind(0, "127.0.0.1", () => r()));
  const contact = (fake.address() as any).port;
  const login = dgram.createSocket("udp4"); await new Promise<void>(r => login.bind(0, "127.0.0.1", () => r()));
  const loginPort = (login.address() as any).port; login.on("message", () => seen.push(loginPort));
  fake.on("message", (m, rinfo) => { seen.push(contact);  // reply like a server: ENTER_GAME SUCCESS + login port
    const b = Buffer.alloc(10); b.writeUInt32BE(0x4501f4ed, 0); b[4] = 0x00; b[5] = 0; b.writeUInt16BE(loginPort, 6);
    // Reply from the same bound port, on a CONNECTED socket: a sandboxed host's UDP broker refuses a
    // destination-bearing sendto on an unconnected one (the real server sits outside the sandbox).
    fake.connect(rinfo.port, rinfo.address, () => fake.send(b.subarray(0, 8))); });
  const gw = spawn(process.execPath, ["gateway/server.mjs"], { env: { ...process.env, PORT: "8197", STATIC_HOSTS: "127.0.0.1", META: "127.0.0.1:9", REFRESH_SECS: "3600" }, stdio: "ignore" });
  t.after(() => { gw.kill(); fake.close(); login.close(); });
  await new Promise(r => setTimeout(r, 700));
  const status = (host: string) => new Promise<number>(res => { const ws = new WebSocket(`ws://127.0.0.1:8197/udp?host=${host}&port=${contact}`);
    ws.on("unexpected-response", (_q, rs) => res(rs.statusCode!)); ws.on("open", () => { ws.close(); res(101); }); ws.on("error", () => res(0)); });
  assert.equal(await status("8.8.8.8"), 403, "non-allowlisted destination must be refused");
  assert.equal(await status("127.0.0.1"), 101);
  const ws = new WebSocket(`ws://127.0.0.1:8197/udp?host=127.0.0.1&port=${contact}`);
  await new Promise(r => ws.on("message", (d, bin) => { if (!bin) r(0); }));
  const send = (port: number) => { const b = Buffer.alloc(6); b.writeUInt16BE(port, 0); b.write("ping", 2); ws.send(b); };
  send(loginPort); await new Promise(r => setTimeout(r, 200));
  assert.ok(!seen.includes(loginPort), "unlearned port must be dropped");
  send(contact); await new Promise(r => setTimeout(r, 300));          // server reply teaches the login port
  send(loginPort); await new Promise(r => setTimeout(r, 300));
  assert.ok(seen.includes(contact) && seen.includes(loginPort), "learned login port is relayed");
  send(1234); ws.close();
});

test("gateway: rebind never crashes on a pending socket, ports are capped", async t => {
  const fake = dgram.createSocket("udp4"); const seen: string[] = [];
  await new Promise<void>(r => fake.bind(0, "127.0.0.1", () => r()));
  const contact = (fake.address() as any).port;
  const loginA = dgram.createSocket("udp4"), loginB = dgram.createSocket("udp4");
  await new Promise<void>(r => loginA.bind(0, "127.0.0.1", () => r()));
  await new Promise<void>(r => loginB.bind(0, "127.0.0.1", () => r()));
  const portA = (loginA.address() as any).port, portB = (loginB.address() as any).port;
  loginA.on("message", () => seen.push("a")); loginB.on("message", () => seen.push("b"));
  fake.on("error", e => { if (e.code !== "ECONNREFUSED") throw e; });   // the rebound session closed its old socket
  let reply = 0, connectedPort = 0; const announced: number[] = [];
  // The first datagram only arrives after rebind settles, so `fake` connects once and keeps `contact`:
  // disconnect() on Linux would reset its bound port.
  fake.on("message", (_m, rinfo) => { seen.push("contact");   // announce a fresh login port on each reply
    if (connectedPort && rinfo.port !== connectedPort) return;
    const lp = reply++ === 0 ? portA : portB;
    const b = Buffer.alloc(10); b.writeUInt32BE(0x4501f4ed, 0); b[4] = 0; b[5] = 0; b.writeUInt16BE(lp, 6);
    const reply8 = () => { announced.push(lp); fake.send(b.subarray(0, 8)); };
    if (connectedPort) reply8(); else { connectedPort = rinfo.port; fake.connect(rinfo.port, rinfo.address, reply8); } });
  // MAX_PORTS=2: the contact port plus one learned login port; a second announcement must be dropped.
  const gw = spawn(process.execPath, ["gateway/server.mjs"], { env: { ...process.env, PORT: "8198", STATIC_HOSTS: "127.0.0.1", META: "127.0.0.1:9", REFRESH_SECS: "3600", MAX_PORTS: "2" }, stdio: "ignore" });
  t.after(() => { gw.kill(); fake.close(); loginA.close(); loginB.close(); });
  await new Promise(r => setTimeout(r, 700));
  const status = (qs: string) => new Promise<number>(res => { const ws = new WebSocket(`ws://127.0.0.1:8198/udp?host=127.0.0.1&${qs}`);
    ws.on("unexpected-response", (_q, rs) => res(rs.statusCode!)); ws.on("open", () => { ws.close(); res(101); }); ws.on("error", () => res(0)); });
  assert.equal(await status(`port=${contact}.5`), 400, "a non-integer contact port must be refused before any socket is made");
  const ws = new WebSocket(`ws://127.0.0.1:8198/udp?host=127.0.0.1&port=${contact}`);
  await new Promise(r => ws.on("message", (d, bin) => { if (!bin) r(0); }));
  const send = (port: number) => { const b = Buffer.alloc(6); b.writeUInt16BE(port, 0); b.write("ping", 2); ws.send(b); };
  ws.send(JSON.stringify({ op: "rebind" })); send(contact);   // binary frame in the connect window: must be dropped, not thrown
  await new Promise(r => setTimeout(r, 400));
  send(contact); await new Promise(r => setTimeout(r, 300));   // reply announces portA
  assert.ok(seen.filter(s => s === "contact").length >= 1, "a later send on the fresh contact socket is relayed");
  send(portA); await new Promise(r => setTimeout(r, 300));     // the one learned port works
  assert.ok(seen.includes("a"), "the first learned port is relayed");
  send(contact); await new Promise(r => setTimeout(r, 300));   // this reply announces portB, over the cap
  send(portB); await new Promise(r => setTimeout(r, 300));
  assert.ok(announced.includes(portB), "portB announcement received before asserting blocked");
  assert.ok(!seen.includes("b"), "a port announced past MAX_PORTS is dropped");
  const hz = await new Promise<string>(res => { const r = new WebSocket("ws://127.0.0.1:8198/udp?host=127.0.0.1&port=" + contact); r.on("open", () => { r.close(); res("alive"); }); r.on("error", () => res("dead")); });
  assert.equal(hz, "alive", "the gateway survived the rebind window");
});

test("gateway: an invalid MAX_PORTS exits non-zero at startup", async () => {
  for (const v of ["0", "abc", "-1", "1.5", "Infinity"]) {
    const gw = spawn(process.execPath, ["gateway/server.mjs"], { env: { ...process.env, PORT: "8199", NO_ALLOWLIST_REFRESH: "1", MAX_PORTS: v }, stdio: "ignore" });
    const code = await new Promise<number | null>(r => gw.on("exit", c => r(c)));
    assert.notEqual(code, 0, `MAX_PORTS=${v} must be rejected`);
  }
});

// ---- XPilot NG / TNG polygon protocol ----
const sampleMap = () => encodePolyMap({
  pstyles: [{ rgb: 0x203060, texture: 0, defEdge: 1, flags: STYLE.FILLED }, { rgb: 0x112233, texture: 0, defEdge: 0, flags: STYLE.INVISIBLE }],
  estyles: [{ width: -1, rgb: 0, style: 0 }, { width: 2, rgb: 0x4e7cff, style: 0 }, { width: 1, rgb: 0xff0000, style: 1 }],
  polys: [
    { style: 0, pts: [100, 100, 300, 100, 300, 250, 100, 250] },                        // default edges
    { style: 0, pts: [1000, 50, 1200, 60, 1100, 400], changes: [0, 2, 2, 0] },          // edge 0,1 dashed red; edge 2 internal
    { style: 1, pts: [5, 5, 30, 5, 30, 30] },
  ],
  bases: [{ team: 2, x: 717, y: 52, dir: 32 }, { team: 3, x: 1872, y: 1662, dir: 96 }],
  fuels: [{ x: 437, y: 437 }], checks: [{ x: 52, y: 52 }, { x: 1000, y: 1000 }],
});

test("NG polygon setup decodes (styles, delta points, edge-style runs, bases, fuels, checks)", () => {
  const setup = { mapDataLen: 0, mode: 1 << 9, lives: 0, x: 0, y: 0, width: 2100, height: 1750, fps: 50, mapOrder: 0, name: "t", author: "a" };
  const m = new PolyMap(setup, sampleMap());
  assert.equal(m.pstyles.length, 2); assert.equal(m.estyles[0].width, -1); assert.equal(m.estyles[2].style, 1);
  assert.equal(m.polys.length, 3);
  assert.deepEqual([...m.polys[0].pts], [100, 100, 300, 100, 300, 250, 100, 250]);
  assert.equal(m.polys[0].edgeStyles, null);
  assert.deepEqual([...m.polys[1].edgeStyles!], [2, 2, 0]);
  assert.deepEqual([m.polys[1].minX, m.polys[1].minY, m.polys[1].maxX, m.polys[1].maxY], [1000, 50, 1200, 400]);
  assert.deepEqual(m.bases.map(b => [b.team, b.x, b.y, b.dir]), [[2, 717, 52, 32], [3, 1872, 1662, 96]]);
  assert.deepEqual(m.fuels.map(f => [f.x, f.y]), [[437, 437]]); assert.equal(m.checks.length, 2);
  assert.equal(m.wrap, true); assert.equal(m.X, 60); assert.equal(m.Y, 50);
  assert.throws(() => new PolyMap(setup, sampleMap().subarray(0, 40)), /truncated/);
});

/** Drive a ClassicClient against a scripted fake server: contact → queue → verify → (poly or block) setup. */
function fakeSession(serverVersion: number, opts: { refuseNg?: boolean } = {}) {
  const sent: { port: number; data: Uint8Array }[] = [];
  const c = new ClassicClient((port, data) => sent.push({ port, data: data.slice() }), { nick: "tester", contactPort: 15345 });
  let map: any = null; c.onMap = m => { map = m; };
  c.start(); clearInterval((c as any).timer);
  const magicOf = (d: Uint8Array) => new Reader(d).u32();
  const reply = (magic: number, to: number, status: number, extra?: number) => { const w = new Writer(); w.l(magic).c(to).c(status); if (extra !== undefined) w.h(extra); return w.take(); };
  return { c, sent, magicOf, reply, get map() { return map; } };
}

test("NG handshake: offers 0x4F15, falls back to classic 0x4501 on E_VERSION", () => {
  const s = fakeSession(0x4501);
  assert.equal(s.magicOf(s.sent[0].data) >>> 0, 0x4f15f4ed);
  s.c.input(15345, s.reply(0x4501f4ed, 0x31, 0x0c));             // classic server: incompatible version
  assert.equal(s.magicOf(s.sent[1].data) >>> 0, 0x4501f4ed);
  s.c.input(15345, s.reply(0x4501f4ed, 0x31, 0));
  assert.equal(s.c.version, 0x4501); assert.equal(s.c.isPoly, false);
});

test("classic 4.5.x server accepting our 0x4F15 contact: we continue (enter/verify) with its 0x4501 magic", () => {
  const s = fakeSession(0x4501);
  s.c.input(15345, s.reply(0x4501f4ed, 0x31, 0));                // replies success, in its own version
  assert.equal(s.c.version, 0x4501);
  assert.equal(s.magicOf(s.sent[s.sent.length - 1].data) >>> 0, 0x4501f4ed, "ENTER carries the classic magic");
});

test("NG handshake + polygon setup over the reliable stream; POLYSTYLE is acked", () => {
  const s = fakeSession(0x4f15);
  s.c.input(15345, s.reply(0x4f15f4ed, 0x31, 0));
  assert.equal(s.c.version, 0x4f15); assert.equal(s.c.isPoly, true);
  const enter = s.sent[s.sent.length - 1]; assert.equal(s.magicOf(enter.data) >>> 0, 0x4f15f4ed);
  s.c.input(15345, s.reply(0x4f15f4ed, 0x00, 0, 40000));          // ENTER_GAME → login port
  const mapBytes = sampleMap();
  const w = new Writer();
  w.c(PKT.REPLY).c(PKT.VERIFY).c(PKT.SUCCESS).c(PKT.MAGIC).l(0x4f15f4ed);
  w.l(mapBytes.length).l(1 << 9).h(0).h(2100).h(1750).h(50).s("Poly Test").s("Someone").s("");
  w.raw(mapBytes);
  const stream = w.take();
  const pkt = new Writer(); pkt.c(PKT.RELIABLE).h(stream.length).l(0).l(1).raw(stream);
  s.c.input(40000, pkt.take());
  assert.ok(s.map instanceof PolyMap, "poly map delivered");
  assert.equal(s.map.setup.name, "Poly Test"); assert.equal(s.map.setup.width, 2100); assert.equal(s.map.polys.length, 3);
  // a frame with a polygon style change and an NG ball
  const f = new Writer(); f.c(PKT.START).l(5).l(0).c(PKT.POLYSTYLE).h(1).h(1).c(PKT.BALL).h(10).h(20).h(3).c(7).c(PKT.END).l(5);
  const before = s.sent.length; s.c.input(40000, f.take()); (s.c as any).flush?.();
  assert.equal(s.map.polys[1].style, 1); assert.equal(s.map.version, 1);
  const out = s.sent.slice(before).map(x => [...x.data]).flat();
  assert.ok(out.includes(PKT.ACK_POLYSTYLE), "ACK_POLYSTYLE sent");
});

// ---------------------------------------------------------------- inventory (PKT_SELF_ITEMS) and pickups
/** NG session driven all the way to "playing" (setup + REPLY(PLAY)); returns helpers to feed frames. */
function playingSession() {
  const s = fakeSession(0x4f15);
  s.c.input(15345, s.reply(0x4f15f4ed, 0x31, 0)); s.c.input(15345, s.reply(0x4f15f4ed, 0x00, 0, 40000));
  const mapBytes = sampleMap(), w = new Writer();
  w.c(PKT.REPLY).c(PKT.VERIFY).c(PKT.SUCCESS).c(PKT.MAGIC).l(0x4f15f4ed);
  w.l(mapBytes.length).l(1 << 9).h(0).h(2100).h(1750).h(50).s("Poly Test").s("Someone").s(""); w.raw(mapBytes);
  w.c(PKT.REPLY).c(PKT.PLAY).c(PKT.SUCCESS);
  const stream = w.take(), pkt = new Writer(); pkt.c(PKT.RELIABLE).h(stream.length).l(0).l(1).raw(stream);
  s.c.input(40000, pkt.take());
  assert.equal(s.c.phase, "playing");
  const pickups: [number, number][] = []; s.c.onPickup = (i, n) => pickups.push([i, n]);
  let loops = 10;
  /** one frame: PKT_SELF, plus PKT_SELF_ITEMS when items is given (item index → count) */
  const frame = (items?: Record<number, number>, self = true) => {
    const f = new Writer(); f.c(PKT.START).l(++loops).l(0);
    if (self) f.c(PKT.SELF).h(500).h(600).h(0).h(0).c(0).c(45).c(40).c(56).h(-1).h(0).c(0).c(0).c(0).h(1000).h(2000).h(1024).h(768).c(4).c(0).c(0);
    if (items) { let mask = 0; const ks = Object.keys(items).map(Number).sort((a, b) => a - b); for (const k of ks) mask |= 1 << k;
      f.c(PKT.SELF_ITEMS).l(mask >>> 0); for (const k of ks) f.c(items[k]); }
    f.c(PKT.END).l(loops); s.c.input(40000, f.take());
  };
  let relOff = stream.length;
  /** more reliable-stream data (PKT_PLAYER, PKT_SCORE, …) */
  const reliable = (data: Uint8Array) => { const p = new Writer(); p.c(PKT.RELIABLE).h(data.length).l(relOff).l(loops).raw(data); relOff += data.length; s.c.input(40000, p.take()); };
  return { c: s.c, frame, pickups, reliable, sent: s.sent };
}

test("robots get the 🤖 flag: 'R' (classic/NG) and TNG smart bots 'S', sticky while dead; spectators are not robots", () => {
  const { c, reliable } = playingSession();
  const player = (id: number, ch: string, name: string, real = "pilot") => { const w = new Writer();
    w.c(PKT.PLAYER).h(id).c(0).c(ch.charCodeAt(0)).s(name).s(real).s("host").s("").s("").c(0); reliable(w.take()); };
  const score = (id: number, sc: number, ch: string) => { const w = new Writer(); w.c(PKT.SCORE).h(id).l(sc * 100).h(0).c(ch.charCodeAt(0)).c(32); reliable(w.take()); };
  player(1, "R", "Boson"); player(2, "S", "AlphaPilot"); player(3, " ", "Human"); player(4, "D", "LateBot", "robot");
  assert.ok(c.players.get(1).robot, "R"); assert.ok(c.players.get(2).robot, "TNG smart robot S"); assert.ok(!c.players.get(3).robot);
  assert.ok(c.players.get(4).robot, "dead at join, but the robot user name gives it away");
  score(2, 5, "D"); assert.ok(c.players.get(2).robot, "still a robot while dead ('D')");
  score(3, 2, "S"); score(3, -6666, "S"); assert.ok(!c.players.get(3).robot, "TNG spectator ('S', score −6666) is not a robot");
});

test("SELF_ITEMS: mask + counts decode; unset types are 0", () => {
  const w = new Writer(); w.l((1 << 4) | (1 << 17)).c(2).c(1);
  const v = decodeSelfItems(new Reader(w.take()));
  assert.equal(v[4], 2); assert.equal(v[17], 1); assert.equal(v.filter(Boolean).length, 2);
  // truncated counts: what is there is used, the rest stays 0 (like Receive_self_items)
  const t = new Writer(); t.l((1 << 1) | (1 << 2)).c(3); const tv = decodeSelfItems(new Reader(t.take()));
  assert.equal(tv[1], 3); assert.equal(tv[2], 0);
});

test("itemPickups: increases only; a respawn kit (several from empty) is not a pickup", () => {
  const z = new Array(32).fill(0), a = [...z]; a[17] = 1;
  assert.deepEqual(itemPickups(z, a), [[17, 1]]);                       // first item from empty: shown
  const b = [...a]; b[17] = 2; b[9] = 3; assert.deepEqual(itemPickups(a, b), [[9, 3], [17, 1]]);
  const kit = [...z]; kit[8] = 2; kit[9] = 2; assert.deepEqual(itemPickups(z, kit), []);
  assert.deepEqual(itemPickups(b, a), []);                               // losing items is not a pickup
});

test("inventory clears when a frame has PKT_SELF but no PKT_SELF_ITEMS (death / last item used)", () => {
  const { c, frame, pickups } = playingSession();
  frame({ 4: 1, 17: 1 });                         // first inventory seen: baseline, no callouts
  assert.equal(c.items[4], 1); assert.equal(c.items[17], 1); assert.deepEqual(pickups, []);
  frame();                                        // died: the server stops sending SELF_ITEMS
  assert.equal(c.items.filter(Boolean).length, 0, "stale items cleared");
  frame(undefined, false);                        // a frame without PKT_SELF (e.g. dead, no self) changes nothing
  assert.equal(c.items.filter(Boolean).length, 0);
  frame({ 17: 1 });                               // picks up a Hyperjump again: a callout, not hidden by the stale count
  assert.deepEqual(pickups, [[17, 1]]);
  frame({ 17: 2 }); assert.deepEqual(pickups, [[17, 1], [17, 1]]);
  frame({ 17: 2 }); assert.equal(pickups.length, 2, "same counts: no callout");
});

test("PKT_CONNECTOR and attached-ball strings: NG decode + owner-id tether (the string while pulling)", () => {
  const { c } = playingSession();
  const got: any[] = []; c.onFrame = (f: any) => got.push(f);
  const w = new Writer(); w.c(PKT.START).l(42).l(0);
  w.c(PKT.SELF).h(500).h(600).h(0).h(0).c(0).c(45).c(40).c(56).h(-1).h(0).c(0).c(0).c(0).h(1000).h(2000).h(1024).h(768).c(4).c(0).c(0);
  w.c(PKT.SHIP).h(500).h(600).h(7).c(32).c(0);             // us, id 7
  w.c(PKT.SHIP).h(800).h(620).h(3).c(10).c(0);             // other
  w.c(PKT.BALL).h(560).h(610).h(7).c(0xff);                // our attached ball (owner id 7) + NG style byte
  w.c(PKT.BALL).h(100).h(100).h(-1).c(0xff);               // loose ball (NO_ID)
  w.c(PKT.CONNECTOR).h(520).h(600).h(500).h(600).c(0);      // reaching string (pre-attach)
  w.c(PKT.CONNECTOR).h(790).h(610).h(800).h(620).c(1);      // tractor/pressor
  w.c(PKT.END).l(42);
  c.input(40000, w.take());
  assert.equal(got.length, 1);
  const f = got[0];
  assert.equal(f.balls.length, 2);
  assert.deepEqual(f.balls[0], { x: 560, y: 610, id: 7, style: 0xff });
  assert.equal(f.balls[1].id, -1);
  assert.equal(f.connector.length, 2);
  assert.deepEqual(f.connector[0], [520, 600, 500, 600, 0]);
  assert.deepEqual(f.connector[1], [790, 610, 800, 620, 1]);
  // while pulling, the visible string is inferred from the ball's owner, not from PKT_CONNECTOR
  const tethers = ballTethers(f.balls, f.ships, { id: 7, x: 500, y: 600 });
  assert.equal(tethers.length, 1, "loose balls (id −1) have no string");
  assert.deepEqual(tethers[0], { x0: 560, y0: 610, x1: 500, y1: 600 });
  assert.deepEqual(ballTethers([{ x: 1, y: 2, id: -1 }], [{ id: 7, x: 0, y: 0 }]), [], "NO_ID: no tether");
  assert.deepEqual(ballTethers([{ x: 1, y: 2, id: 9 }], [{ id: 7, x: 0, y: 0 }]), [], "owner not in view: no tether");
  // a later frame with no CONNECTOR still keeps the attached-ball string (state is per-frame, inferred each time)
  const w2 = new Writer(); w2.c(PKT.START).l(43).l(0);
  w2.c(PKT.SELF).h(510).h(600).h(0).h(0).c(0).c(45).c(40).c(56).h(-1).h(0).c(0).c(0).c(0).h(1000).h(2000).h(1024).h(768).c(4).c(0).c(0);
  w2.c(PKT.SHIP).h(510).h(600).h(7).c(32).c(0);
  w2.c(PKT.BALL).h(570).h(610).h(7).c(0xff);
  w2.c(PKT.END).l(43);
  c.input(40000, w2.take());
  const f2 = got[1];
  assert.equal(f2.connector.length, 0, "attached-ball frames have no PKT_CONNECTOR");
  assert.deepEqual(ballTethers(f2.balls, f2.ships, { id: 7, x: 510, y: 600 }), [{ x0: 570, y0: 610, x1: 510, y1: 600 }]);
});

test("util: clamp, mod, wrapDelta, rng, hashStr, tileNoise", () => {
  assert.equal(clamp(5, 0, 3), 3); assert.equal(clamp(-1, 0, 3), 0); assert.equal(clamp(2, 0, 3), 2);
  assert.equal(mod(-1, 10), 9); assert.equal(mod(23, 10), 3);
  assert.equal(wrapDelta(5940, 6000), -60); assert.equal(wrapDelta(-5990, 6000), 10); assert.equal(wrapDelta(5940, 0), 5940);
  const a = rng(42), b = rng(42); for (let i = 0; i < 5; i++) { const x = a(); assert.equal(x, b()); assert.ok(x >= 0 && x < 1); }
  assert.equal(hashStr("The Globe"), hashStr("The Globe")); assert.notEqual(hashStr("a"), hashStr("b"));
  const vn = tileNoise(rng(7));
  for (const u of [0, 0.3, 0.77]) for (let gi = 0; gi < 5; gi++) assert.ok(Math.abs(vn(u, 0, gi) - vn(u, 1, gi)) < 1e-6, "tiles seamlessly");
});

test("wall tile cache: paints once, remembers empty tiles, LRU-bounded, cleared on a new key", () => {
  let allocs = 0, paints = 0;
  const tc = new TileCache<{ n: number }>(() => ({ n: allocs++ }), 3, 2);
  const full = () => { paints++; return true; }, empty = () => { paints++; return false; };
  tc.setKey("map1|k1");
  const a = tc.get(0, 0, full); assert.ok(a); assert.equal(tc.get(0, 0, full), a); assert.equal(paints, 1);   // cached
  assert.equal(tc.get(5, -7, empty), null); assert.equal(tc.peek(5, -7), null); assert.equal(tc.size, 1);    // empty: no canvas kept
  assert.equal(tc.peek(9, 9), undefined);
  tc.get(1, 0, full); tc.get(2, 0, full); tc.peek(0, 0);   // (0,0) refreshed: (1,0) is now the oldest
  tc.get(3, 0, full); assert.equal(tc.size, 3);            // over budget: (1,0) evicted, its canvas reused later
  assert.equal(tc.peek(1, 0), undefined); assert.ok(tc.peek(0, 0)); assert.ok(tc.peek(3, 0));
  assert.equal(tc.setKey("map1|k1"), false); assert.ok(tc.peek(0, 0));
  assert.equal(tc.setKey("map1|k2"), true); assert.equal(tc.size, 0); assert.equal(tc.peek(0, 0), undefined);   // zoom change
  const before = allocs; tc.get(0, 0, full); tc.get(0, 1, full); assert.equal(allocs, before);   // pooled canvases reused
  assert.equal(tc.get(-(2 ** 19), 2 ** 19, full) !== null, true);                                   // far tile indices are exact
});

test("malformed reliable stream: oversized map header is refused, not buffered", () => {
  const s = fakeSession(0x4f15); let closed = "";
  s.c.onClose = r => { closed = r; };
  s.c.input(15345, s.reply(0x4f15f4ed, 0x31, 0)); s.c.input(15345, s.reply(0x4f15f4ed, 0x00, 0, 40000));
  const w = new Writer(); w.c(PKT.REPLY).c(PKT.VERIFY).c(PKT.SUCCESS).c(PKT.MAGIC).l(0x4f15f4ed);
  w.l(0x7fffffff).l(0).h(0).h(2100).h(1750).h(50).s("Huge").s("x").s("");
  const st = w.take(), pkt = new Writer(); pkt.c(PKT.RELIABLE).h(st.length).l(0).l(1).raw(st);
  const orig = console.error; console.error = () => {}; try { s.c.input(40000, pkt.take()); } finally { console.error = orig; }
  assert.match(closed, /bad map specs/);
});

test("gateway survives hostile input: bad %-escapes, malformed Origin, oversized frames", async t => {
  const gw = spawn(process.execPath, ["gateway/server.mjs"], { env: { ...process.env, PORT: "8198", STATIC_HOSTS: "127.0.0.1", META: "127.0.0.1:9", REFRESH_SECS: "3600" }, stdio: "ignore" });
  let exited = false; gw.on("exit", () => { exited = true; });
  t.after(() => gw.kill());
  await new Promise(r => setTimeout(r, 700));
  const http = await import("node:http");
  const get = (path: string, headers: Record<string, string> = {}) => new Promise<number>(res => {
    const q = http.request({ host: "127.0.0.1", port: 8198, path, headers }, rs => { rs.resume(); res(rs.statusCode!); }); q.on("error", () => res(0)); q.end(); });
  assert.equal(await get("/%E0%A4%A"), 400, "malformed escape → 400, not a crash");
  assert.equal(await get("/../../etc/passwd"), 404);
  // a malformed Origin on the WebSocket upgrade
  await new Promise<void>(res => { const ws = new WebSocket("ws://127.0.0.1:8198/udp?host=127.0.0.1&port=15345", { headers: { Origin: "::not a url::" } });
    ws.on("unexpected-response", () => res()); ws.on("error", () => res()); ws.on("open", () => { ws.close(); res(); }); });
  // a frame over maxPayload on an open session
  await new Promise<void>(res => { const ws = new WebSocket("ws://127.0.0.1:8198/udp?host=127.0.0.1&port=15345");
    ws.on("open", () => ws.send(Buffer.alloc(70000))); ws.on("close", () => res()); ws.on("error", () => res()); setTimeout(res, 1500); });
  await new Promise(r => setTimeout(r, 300));
  assert.equal(exited, false, "gateway still running");
  assert.equal(await get("/healthz"), 200);
});


// ---- WebTransport / meta transports ----
const SAMPLE_HASH = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 255);
const SAMPLE_B64 = Buffer.from(SAMPLE_HASH).toString("base64");
const T_WT: ServerTransports = {
  webtransport: "https://game1.xpilot.org:4433/udp",
  certHashSha256: SAMPLE_B64,
  websocket: "wss://game1.xpilot.org:4433/udp",
};

test("certHash Base64 decodes to 32 bytes and rejects bad input", () => {
  assert.deepEqual(decodeCertHash(SAMPLE_B64), SAMPLE_HASH);
  assert.deepEqual(decodeCertHash("  " + SAMPLE_B64 + "\n"), SAMPLE_HASH);
  const live = decodeCertHash("dxnbiRhNzVwk42szpZaBXis1RXwlcv3jheRibcxuONA=");
  assert.equal(live.length, 32);
  assert.throws(() => decodeCertHash("not-valid-base64!!!"), /Invalid character|invalid/i);
  assert.throws(() => decodeCertHash(Buffer.from("short").toString("base64")), /32 bytes/);
  assert.throws(() => decodeCertHash(""), /32 bytes|Invalid/);
});

test("WebTransport datagram framing is [u16be port][payload]", () => {
  const payload = new Uint8Array([0x45, 0x01, 0xf4, 0xed, 0x00]);
  const frame = encodeDatagram(15346, payload);
  assert.equal(frame.length, 7);
  assert.equal((frame[0] << 8) | frame[1], 15346);
  assert.deepEqual(frame.subarray(2), payload);
  assert.deepEqual(decodeDatagram(frame), { port: 15346, payload });
  assert.equal(decodeDatagram(new Uint8Array([0x00])), null, "1-byte frame");
  assert.equal(decodeDatagram(new Uint8Array([0x3b, 0xc2])), null, "port only, no payload");
  const d = decodeDatagram(new Uint8Array([0x3b, 0xf1, 0xaa]));   // 15345
  assert.equal(d?.port, 15345); assert.deepEqual(d?.payload, new Uint8Array([0xaa]));
});

test("control JSON is a datagram whose first non-space byte is {", () => {
  const enc = new TextEncoder();
  assert.equal(isControlJson(enc.encode('{"op":"hello"}')), true);
  assert.equal(isControlJson(enc.encode("  \n\t{\"op\":\"ping\"}")), true);
  assert.equal(isControlJson(enc.encode("not json")), false);
  assert.equal(isControlJson(encodeDatagram(15346, new Uint8Array([0x45, 0x01]))), false);
  assert.equal(isControlJson(new Uint8Array()), false);
  assert.equal(isControlJson(enc.encode("   ")), false);
});

test("withPortQuery appends or replaces the contact port", () => {
  assert.equal(withPortQuery("https://game1.xpilot.org:4433/udp", 15346), "https://game1.xpilot.org:4433/udp?port=15346");
  assert.equal(withPortQuery("https://game1.xpilot.org:4433/udp?port=15345", 15346), "https://game1.xpilot.org:4433/udp?port=15346");
  assert.equal(withPortQuery("wss://game1.xpilot.org:4433/udp", 15345), "wss://game1.xpilot.org:4433/udp?port=15345");
});

test("choosePath prefers WT, then trusted WSS, else the legacy gateway", () => {
  const port = 15346;
  const wt = choosePath({ transports: T_WT, webTransportSupported: true, contactPort: port });
  assert.equal(wt.kind, "wt"); if (wt.kind === "wt") {
    assert.equal(wt.url, "https://game1.xpilot.org:4433/udp?port=15346");
    assert.deepEqual(wt.hash, SAMPLE_HASH);
  }
  // Safari / no WebTransport: do not use self-signed WSS
  assert.equal(choosePath({ transports: T_WT, webTransportSupported: false, contactPort: port }).kind, "relay");
  const trusted = { ...T_WT, tls: "operator-pem" };
  const wss = choosePath({ transports: trusted, webTransportSupported: false, contactPort: port });
  assert.equal(wss.kind, "wss"); if (wss.kind === "wss") assert.equal(wss.url, "wss://game1.xpilot.org:4433/udp?port=15346");
  // trusted WSS is still second to WT when WT is available
  assert.equal(choosePath({ transports: trusted, webTransportSupported: true, contactPort: port }).kind, "wt");
  assert.equal(choosePath({ transports: null, webTransportSupported: true, contactPort: port }).kind, "relay");
  assert.equal(choosePath({ transports: { websocket: T_WT.websocket }, webTransportSupported: true, contactPort: port }).kind, "relay");
  assert.equal(choosePath({ transports: T_WT, webTransportSupported: true, contactPort: port, force: "relay" }).kind, "relay");
  const forced = choosePath({ transports: T_WT, webTransportSupported: false, contactPort: port, force: "wss" });
  assert.equal(forced.kind, "wss");
});

test("findServer matches hostname or IP plus contact port", () => {
  const dir: Directory = { servers: [
    { host: "game1.xpilot.org", port: 15346, ip: "157.230.15.236", map: "The Globe", transports: T_WT },
    { host: "game1.xpilot.org", port: 15345, ip: "157.230.15.236", map: "Tournament" },
    { host: "xpilot.netarbeiter.com", port: 15345, ip: "1.2.3.4" },
  ] };
  assert.equal(findServer(dir, "GAME1.xpilot.org", 15346)?.map, "The Globe");
  assert.equal(findServer(dir, "157.230.15.236", 15346)?.map, "The Globe");
  assert.equal(findServer(dir, "game1.xpilot.org", 15345)?.map, "Tournament");
  assert.equal(findServer(dir, "xpilot.netarbeiter.com", 15345)?.transports, undefined);
  assert.equal(findServer(dir, "game1.xpilot.org", 9), undefined);
});

test("fetchDirectory tries meta.xpilot.org first and fails over to meta2", async () => {
  const seen: string[] = [];
  const real = globalThis.fetch;
  const dir = { meta: "meta2.xpilot.org", servers: [{ host: "game1.xpilot.org", port: 15346, transports: T_WT }] };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input); seen.push(url);
    if (url.startsWith("https://meta.xpilot.org/")) throw new Error("TLS failed");
    if (url === "https://meta2.xpilot.org/v1/servers.json") {
      return new Response(JSON.stringify(dir), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("no", { status: 404 });
  }) as typeof fetch;
  try {
    const got = await fetchDirectory();
    assert.deepEqual(seen, ["https://meta.xpilot.org/v1/servers.json", "https://meta2.xpilot.org/v1/servers.json"]);
    assert.equal(got.servers[0].port, 15346);
  } finally { globalThis.fetch = real; }
});

function fakeTransport(kind: TransportKind, mode: "hello" | "fail" = "hello"): DatagramTransport {
  let ok = () => {}, bad = (_e: Error) => {};
  const t: DatagramTransport = {
    kind, label: TRANSPORT_LABEL[kind],
    sessionReady: new Promise<void>((res, rej) => { ok = res; bad = rej; }),
    onDatagram() {}, onReady() {}, onClose() {},
    bytesIn: 0, bytesOut: 0,
    send() {}, sendCtrl() {}, rebind() {},
    close() { if (mode === "fail") bad(new Error("closed")); },
  };
  t.sessionReady.catch(() => {});
  queueMicrotask(() => {
    if (mode === "hello") { t.onReady({ ip: "157.230.15.236", port: 15346 }); ok(); }
    else { t.onClose("nope"); bad(new Error("nope")); }
  });
  return t;
}

test("connectTransport uses WebTransport when advertised and supported", async () => {
  const opened: string[] = [];
  const t = await connectTransport({
    host: "game1.xpilot.org", port: 15346,
    relayUrl: "wss://play.xpilot.org/native-ws?host=game1.xpilot.org&port=15346",
    lookup: async () => T_WT, wtSupported: true,
    openRelay: () => { throw new Error("relay should not be used"); },
    openWt: async (url, hash) => { opened.push(url); assert.deepEqual(hash, SAMPLE_HASH); return fakeTransport("wt"); },
  });
  assert.equal(t.kind, "wt");
  assert.deepEqual(opened, ["https://game1.xpilot.org:4433/udp?port=15346"]);
});

test("connectTransport falls back to the play.xpilot.org gateway when WT fails or is missing", async () => {
  const relays: string[] = [];
  const relayUrl = "wss://play.xpilot.org/native-ws?host=game1.xpilot.org&port=15346";
  const noWt = await connectTransport({
    host: "game1.xpilot.org", port: 15346, relayUrl, lookup: async () => T_WT, wtSupported: false,
    openRelay: (url, kind) => { relays.push(`${kind}:${url}`); return fakeTransport(kind); },
  });
  assert.equal(noWt.kind, "relay");

  const failed = await connectTransport({
    host: "game1.xpilot.org", port: 15346, relayUrl, lookup: async () => T_WT, wtSupported: true,
    openWt: async () => { throw new Error("handshake failed"); },
    openRelay: (url, kind) => { relays.push(`${kind}:${url}`); return fakeTransport(kind); },
  });
  assert.equal(failed.kind, "relay");

  const none = await connectTransport({
    host: "xpilot.netarbeiter.com", port: 15345,
    relayUrl: "wss://play.xpilot.org/native-ws?host=xpilot.netarbeiter.com&port=15345",
    lookup: async () => null, wtSupported: true,
    openRelay: (url, kind) => { relays.push(`${kind}:${url}`); return fakeTransport(kind); },
  });
  assert.equal(none.kind, "relay");
  assert.ok(relays.every(r => r.startsWith("relay:")));
  assert.equal(relays.length, 3);
});

test("connectTransport retries WT once after a cert-hash refresh, then uses trusted WSS", async () => {
  const hashes: string[] = [];
  let lookups = 0;
  const refreshed = { ...T_WT, certHashSha256: Buffer.from(new Uint8Array(32).fill(9)).toString("base64"), tls: "operator-pem" };
  const t = await connectTransport({
    host: "game1.xpilot.org", port: 15345,
    relayUrl: "wss://play.example/udp",
    lookup: async () => { lookups++; return lookups === 1 ? T_WT : refreshed; },
    wtSupported: true,
    openWt: async (_u, hash) => {
      hashes.push(Buffer.from(hash).toString("hex"));
      throw new Error("old hash");
    },
    openRelay: (_url, kind) => fakeTransport(kind),
  });
  // first WT fails, refresh sees a new hash so WT is retried and fails again, then trusted WSS
  assert.equal(t.kind, "wss");
  assert.equal(hashes.length, 2);
  assert.notEqual(hashes[0], hashes[1]);
  assert.equal(lookups, 2);
});

test("status-line transport labels are spelled out", () => {
  assert.equal(TRANSPORT_LABEL.wt, "WebTransport");
  assert.equal(TRANSPORT_LABEL.wss, "WebSocket");
  assert.equal(TRANSPORT_LABEL.relay, "UDP-Relay");
});

test("readUniStreamBytes concatenates chunks and rejects oversized streams", async () => {
  const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])];
  const stream = new ReadableStream<Uint8Array>({
    start(c) { for (const ch of chunks) c.enqueue(ch); c.close(); },
  });
  const got = await readUniStreamBytes(stream);
  assert.deepEqual(got, new Uint8Array([1, 2, 3, 4, 5]));

  const tooBig = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(new Uint8Array(10)); c.close(); },
  });
  assert.equal(await readUniStreamBytes(tooBig, 4), null);
});

function fakeWebTransport(opts: { datagrams?: Uint8Array[]; uniStreams?: Uint8Array[][] }) {
  let closeOk: (info?: { reason: string }) => void = () => {};
  const closed = new Promise<{ reason: string } | undefined>(res => { closeOk = res; });
  const datagrams = {
    readable: new ReadableStream<Uint8Array>({
      start(c) { for (const d of opts.datagrams || []) c.enqueue(d); },
    }),
    writable: new WritableStream<Uint8Array>({ write() {} }),
  };
  const incomingUnidirectionalStreams = new ReadableStream<ReadableStream<Uint8Array>>({
    start(c) {
      for (const chunks of opts.uniStreams || []) {
        c.enqueue(new ReadableStream<Uint8Array>({
          start(c2) { for (const ch of chunks) c2.enqueue(ch); c2.close(); },
        }));
      }
    },
  });
  return {
    ready: Promise.resolve(),
    closed,
    close() { closeOk({ reason: "closed" }); },
    datagrams,
    incomingUnidirectionalStreams,
  } as unknown as WebTransport;
}

test("WebTransportTransport delivers uni-stream fallback packets into the same handler", async () => {
  const payload = new Uint8Array(1500).fill(0xab);
  const frame = encodeDatagram(15346, payload);
  const mid = 100;
  const wt = fakeWebTransport({ uniStreams: [[frame.subarray(0, mid), frame.subarray(mid)]] });
  const t = new WebTransportTransport(wt);
  const got = await new Promise<{ port: number; data: Uint8Array }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out waiting for uni-stream datagram")), 1000);
    t.onDatagram = (port, data) => { clearTimeout(timer); resolve({ port, data }); };
  });
  assert.equal(got.port, 15346);
  assert.equal(got.data.length, 1500);
  assert.deepEqual(got.data, payload);
  assert.equal(t.bytesIn, frame.length);
  t.close();
});

// ---- direct connect (hosts that may not be on the meta list) ----
test("parseHostPort: host, host:port, [v6], pasted URLs, whitespace", () => {
  assert.deepEqual(parseHostPort("  Game1.XPilot.org \n"), { host: "game1.xpilot.org" });
  assert.deepEqual(parseHostPort("10.0.0.5:15346"), { host: "10.0.0.5", port: 15346 });
  assert.deepEqual(parseHostPort("[2001:db8::1]:15345"), { host: "2001:db8::1", port: 15345 });
  assert.deepEqual(parseHostPort("[::1]"), { host: "::1" });
  assert.deepEqual(parseHostPort("fe80::1"), { host: "fe80::1" });
  assert.deepEqual(parseHostPort("https://Edge.example.org:4433/udp?port=1#x"), { host: "edge.example.org", port: 4433, scheme: "https" });
  assert.deepEqual(parseHostPort("wss://user@h.example:9"), { host: "h.example", port: 9, scheme: "wss" });
  for (const bad of ["", "   ", "host:", "host:0", "host:65536", "host:abc", "a b:c", "-x.org", "ho_st", "[abc]", "[::1", "http://", ":15345", "x:1:2"]) assert.equal(parseHostPort(bad), null, bad);
});

test("parseCertHash: base64, URL-safe, '+' turned into a space, hex with colons", () => {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) => 250 - i * 7);
  const b64 = Buffer.from(bytes).toString("base64");
  assert.ok(b64.includes("+") || b64.includes("/"));
  assert.deepEqual(parseCertHash(b64), bytes);
  assert.deepEqual(parseCertHash(b64.replace(/\+/g, " ")), bytes);
  assert.deepEqual(parseCertHash(b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")), bytes);
  const hex = Buffer.from(bytes).toString("hex");
  assert.deepEqual(parseCertHash(hex.match(/../g)!.join(":").toUpperCase()), bytes);
  assert.equal(parseCertHash("nope"), null);
  assert.equal(parseCertHash(Buffer.from(new Uint8Array(31)).toString("base64")), null);
});

test("parseJoinTarget: direct flag, default port, edge and hash", () => {
  const q = (s: string) => parseJoinTarget(new URLSearchParams(s));
  assert.equal(q(""), null);
  assert.deepEqual(q("host=Play.Example.org"), { host: "play.example.org", port: 15345, direct: false });
  assert.deepEqual(q("host=1.2.3.4&port=15346&direct=1"), { host: "1.2.3.4", port: 15346, direct: true });
  assert.equal(q("host=a.b&direct=0")!.direct, false);
  assert.deepEqual(q("server=a.b:16000"), { host: "a.b", port: 16000, direct: false });
  assert.equal(q("host=a.b&port=99999")!.port, 15345);
  assert.deepEqual(q("host=[::1]&port=15345&direct=1"), { host: "::1", port: 15345, direct: true });
  const e = q("host=a.b&direct=1&edge=edge.b:8443")!;
  assert.deepEqual(e.edge, { host: "edge.b", port: 8443 });
  const h = q("host=192.168.1.9&direct=1&hash=" + encodeURIComponent(Buffer.from(new Uint8Array(32).fill(3)).toString("base64")))!;
  assert.equal(h.edge!.host, "192.168.1.9"); assert.equal(h.edge!.port, 4433); assert.deepEqual(h.edge!.hash, new Uint8Array(32).fill(3));
});

const direct = (over: Partial<Parameters<typeof connectTransport>[0]> & { listing: () => Promise<Listing> }) => ({
  host: "10.0.0.5", port: 15345, relayUrl: "wss://play.xpilot.org/native-ws?host=10.0.0.5&port=15345", wtSupported: true, ...over,
});
const INFO = { service: "xpilot-edge", certHashSha256: Buffer.from(new Uint8Array(32).fill(7)).toString("base64"), tls: "self-signed", gamePorts: [15345, 15346] };

test("direct connect: unlisted host goes to its own edge over WebTransport, never the gateway", async () => {
  const opened: string[] = [], infos: string[] = [];
  const t = await connectTransport(direct({
    listing: async () => ({ state: "unlisted", transports: null }), direct: true,
    fetchInfo: async e => { infos.push(`${e.host}:${e.port}`); return INFO; },
    openWt: async (url, hash) => { opened.push(url); assert.deepEqual(hash, new Uint8Array(32).fill(7)); return fakeTransport("wt"); },
    openRelay: () => { throw new Error("gateway must not be used for an unlisted host"); },
  }));
  assert.equal(t.kind, "wt");
  assert.deepEqual(infos, ["10.0.0.5:4433"]);
  assert.deepEqual(opened, ["https://10.0.0.5:4433/udp?port=15345"]);
});

test("direct connect: unlisted host without ?direct=1 is direct too; WT failure falls to WSS on the edge (trusted /info), not the gateway", async () => {
  const relays: string[] = [];
  const t = await connectTransport(direct({
    host: "pilot.example.org", listing: async () => ({ state: "unlisted", transports: null }),
    fetchInfo: async () => INFO, openWt: async () => { throw new Error("blocked"); },
    openRelay: (url, kind) => { relays.push(`${kind}:${url}`); return fakeTransport(kind); },
  }));
  assert.equal(t.kind, "wss");
  assert.deepEqual(relays, ["wss:wss://pilot.example.org:4433/udp?port=15345"]);
});

test("direct connect: pinned edge + hash skips /info; IPv6 gets brackets; --transport=relay is refused", async () => {
  let fetched = 0; const opened: string[] = [];
  const hash = new Uint8Array(32).fill(5);
  const t = await connectTransport(direct({
    host: "::1", listing: async () => ({ state: "unknown", transports: null }), direct: true, edge: { host: "::1", port: 9443, hash },
    fetchInfo: async () => { fetched++; throw new Error("self-signed"); },
    openWt: async url => { opened.push(url); return fakeTransport("wt"); }, openRelay: () => { throw new Error("no relay"); },
  }));
  assert.equal(t.kind, "wt"); assert.deepEqual(opened, ["https://[::1]:9443/udp?port=15345"]);
  await assert.rejects(connectTransport(direct({
    listing: async () => ({ state: "unlisted", transports: null }), force: "relay", fetchInfo: async () => INFO, openRelay: () => { throw new Error("no relay"); },
  })), DirectConnectError);
  assert.equal(fetched, 1);
});

test("direct connect: nothing reachable gives a clear error and never calls the gateway", async () => {
  await assert.rejects(connectTransport(direct({
    listing: async () => ({ state: "unlisted", transports: null }), direct: true,
    fetchInfo: async () => { throw new TypeError("Failed to fetch"); },
    openRelay: () => { throw new Error("gateway must not be used"); }, openWt: async () => { throw new Error("no"); },
  })), (e: Error) => e instanceof DirectConnectError && /xpilot-edge/.test(e.message) && /&hash=/.test(e.message) && /meta list/.test(e.message) && /10\.0\.0\.5:15345/.test(e.message));
  await assert.rejects(connectTransport(direct({
    listing: async () => ({ state: "unlisted", transports: null }), direct: true,
    fetchInfo: async () => ({ ...INFO, gamePorts: [15346] }), openRelay: () => { throw new Error("no"); },
  })), (e: Error) => /only serves game port 15346, not 15345/.test(e.message));
  // directory unreachable and not asked for direct: legacy behaviour (gateway), listed host: normal metadata path
  const t = await connectTransport(direct({ listing: async () => ({ state: "unknown", transports: null }), openRelay: (_u, k) => fakeTransport(k) }));
  assert.equal(t.kind, "relay");
  const l = await connectTransport(direct({
    host: "game1.xpilot.org", direct: true, listing: async () => ({ state: "listed", transports: T_WT }),
    openWt: async () => fakeTransport("wt"), openRelay: () => { throw new Error("no"); }, fetchInfo: async () => { throw new Error("listed hosts are not probed"); },
  }));
  assert.equal(l.kind, "wt");
  const lr = await connectTransport(direct({ direct: true, listing: async () => ({ state: "listed", transports: null }), openRelay: (_u, k) => fakeTransport(k) }));
  assert.equal(lr.kind, "relay");   // listed without transports: the relay path is fine, the gateway verifies it
});

test("tuneKey: laptop =/− turn, Shift =/− power; numpad */÷; Nordic +; Ctrl = left for detonate", () => {
  const ev = (p: { key?: string; code: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }) =>
    ({ key: "", shiftKey: false, ...p });
  assert.deepEqual(tuneKey(ev({ key: "=", code: "Equal" })), [4, 0]);
  assert.deepEqual(tuneKey(ev({ key: "+", code: "Equal", shiftKey: true })), [0, 5]);
  assert.deepEqual(tuneKey(ev({ key: "-", code: "Minus" })), [-4, 0]);
  assert.deepEqual(tuneKey(ev({ key: "_", code: "Minus", shiftKey: true })), [0, -5]);
  assert.deepEqual(tuneKey(ev({ key: "+", code: "NumpadAdd" })), [4, 0]);
  assert.deepEqual(tuneKey(ev({ key: "+", code: "NumpadAdd", shiftKey: true })), [0, 5]);
  assert.deepEqual(tuneKey(ev({ key: "-", code: "NumpadSubtract" })), [-4, 0]);
  assert.deepEqual(tuneKey(ev({ key: "-", code: "NumpadSubtract", shiftKey: true })), [0, -5]);
  assert.deepEqual(tuneKey(ev({ key: "*", code: "NumpadMultiply" })), [0, 5]);
  assert.deepEqual(tuneKey(ev({ key: "/", code: "NumpadDivide" })), [0, -5]);
  assert.deepEqual(tuneKey(ev({ key: "+", code: "Minus" })), [4, 0]);   // Nordic unshifted +
  assert.equal(tuneKey(ev({ key: "=", code: "Equal", ctrlKey: true })), null);
  assert.equal(tuneKey(ev({ key: "=", code: "Equal", metaKey: true })), null);
  assert.equal(tuneKey(ev({ key: "a", code: "KeyA" })), null);
  assert.ok(BINDINGS.Equal.includes(KEY.DETONATE_MINES));
});

test("ship tuning: clamp, step, drag, swap and server sync, with no message-log lines", () => {
  const log: string[] = [];
  const note = (lines: readonly string[]) => { log.push(...lines); };
  const ev = (p: { key?: string; code: string; shiftKey?: boolean }) => ({ key: "", shiftKey: false, ...p });
  assert.equal(tuneKey(ev({ key: "=", code: "Equal" }))![0], TUNE_BY_ID.turnspeed.step);
  assert.equal(tuneKey(ev({ key: "+", code: "Equal", shiftKey: true }))![1], TUNE_BY_ID.power.step);

  let ch = applyTuneDelta(defaultTuning(), TUNE_BY_ID.turnspeed.step, 0); note(ch.messages);
  assert.equal(ch.tuning.turnspeed, 44); assert.deepEqual(ch.patch, { turnspeed: 44 });
  ch = applyTuneDelta(ch.tuning, -100, 0); note(ch.messages);
  assert.equal(ch.tuning.turnspeed, TUNE_BY_ID.turnspeed.min);
  ch = applyTuneDelta(defaultTuning(), 0, -TUNE_BY_ID.power.step); note(ch.messages);
  assert.equal(ch.tuning.power, 40); assert.deepEqual(ch.patch, { power: 40 });
  ch = applyTuneDelta(ch.tuning, 0, 100); note(ch.messages);
  assert.equal(ch.tuning.power, TUNE_BY_ID.power.max);
  ch = stepTuning(defaultTuning(), "turnresistance", 1); note(ch.messages);
  assert.equal(ch.tuning.turnresistance, 0.24); assert.deepEqual(ch.patch, { turnresistance: 0.24 });
  for (let i = 0; i < 20; i++) { ch = stepTuning(ch.tuning, "turnresistance", -1); note(ch.messages); }
  assert.equal(ch.tuning.turnresistance, 0);
  ch = stepTuning(ch.tuning, "turnresistance", -1); note(ch.messages);
  assert.equal(ch.tuning.turnresistance, 0); assert.deepEqual(ch.patch, {});
  const held = defaultTuning();
  ch = stepTuning(held, "power", 0); note(ch.messages);
  assert.equal(ch.tuning, held); assert.deepEqual(ch.patch, {});

  assert.equal(quantizeTune("power", NaN), 45);
  assert.equal(quantizeTune("power", 4), 5); assert.equal(quantizeTune("power", 56), 55);
  assert.equal(quantizeTune("turnspeed", 0), 4); assert.equal(quantizeTune("turnspeed", 80), 64);
  assert.equal(quantizeTune("turnresistance", -1), 0); assert.equal(quantizeTune("turnresistance", 2), 1);
  assert.equal(tuneFromFraction("power", 0), 5); assert.equal(tuneFromFraction("power", 1), 55);
  assert.equal(tuneFromFraction("power", 0.5), 30);
  assert.equal(tuneFromFraction("turnresistance", 0.22), 0.22);

  const base = defaultTuning();
  const swapped = swapTuning(base); note(swapped.messages);
  assert.equal(swapped.tuning.alt, true); assert.equal(swapped.tuning.power, 35); assert.equal(swapped.tuning.powerS, 45);
  assert.deepEqual(swapped.patch, {});
  ch = stepTuning(swapped.tuning, "power", 1); note(ch.messages);
  assert.equal(ch.tuning.power, 40); assert.equal(ch.tuning.powerS, 45); assert.deepEqual(ch.patch, { power: 40 });

  const echo = reconcileTuning(base, { power: 45, turnspeed: 40, turnresistance: 56 / 255 }); note(echo.messages);
  assert.equal(echo.tuning, base, "server u8 resistance rounding must not drift the bar");
  const flipped = reconcileTuning(base, { power: 35, turnspeed: 35, turnresistance: 0.22 }); note(flipped.messages);
  assert.equal(flipped.tuning.alt, true); assert.equal(flipped.tuning.power, 35); assert.equal(flipped.tuning.powerS, 45);
  assert.deepEqual(flipped.patch, {}, "a server bank swap is not sent back");
  const adopted = reconcileTuning(base, { power: 50, turnspeed: 40, turnresistance: 0.22 }); note(adopted.messages);
  assert.equal(adopted.tuning.power, 50); assert.equal(adopted.tuning.alt, false); assert.deepEqual(adopted.patch, {});

  assert.deepEqual(log, [], "tuning tweaks write no message-log lines");
  for (const c of [ch, swapped, echo, flipped, adopted]) assert.deepEqual([...c.messages], []);
});

test("bank button holds SWAP_SETTINGS across a tick instead of releasing in the same turn", () => {
  assert.equal(swapHoldMs(14), 215);
  assert.equal(swapHoldMs(50), 120);
  assert.equal(swapHoldMs(Number.NaN), swapHoldMs(14));
  const p = new SwapPulse();
  assert.equal(p.press(), true); assert.equal(p.down, true);
  assert.equal(p.press(), false, "a second click during the hold is ignored, not queued");
  assert.equal(p.down, true);
  p.release(); assert.equal(p.down, false);
  assert.equal(p.press(), true, "after the hold, the next click is a new edge");
  p.reset(); assert.equal(p.down, false);
});

test("setTuning clamps, sends only the changed packets, and swapTuning sends nothing", () => {
  const { c, sent } = playingSession();
  const before = sent.length;
  c.setTuning({ power: 999, turnspeed: 1, turnresistance: 2, turnresistanceS: -1 });
  assert.equal(c.tuning.power, 55); assert.equal(c.tuning.turnspeed, 4);
  assert.equal(c.tuning.turnresistance, 1); assert.equal(c.tuning.turnresistanceS, 0);
  const fresh = sent.slice(before);
  assert.equal(fresh.length, 1);
  const bytes = fresh[0].data, pk: [number, number][] = [];
  for (let i = 0; i < bytes.length;) {
    const t = bytes[i++];
    if (t !== PKT.POWER && t !== PKT.POWER_S && t !== PKT.TURNSPEED && t !== PKT.TURNSPEED_S && t !== PKT.TURNRESISTANCE && t !== PKT.TURNRESISTANCE_S) break;
    pk.push([t, (bytes[i] << 8) | bytes[i + 1]]); i += 2;
  }
  const types = pk.map(p => p[0]).sort((a, b) => a - b);
  assert.deepEqual(types, [PKT.POWER, PKT.TURNSPEED, PKT.TURNRESISTANCE, PKT.TURNRESISTANCE_S].sort((a, b) => a - b));
  assert.equal(pk.find(p => p[0] === PKT.POWER)![1], 55 * 256);
  assert.equal(pk.find(p => p[0] === PKT.TURNRESISTANCE)![1], 256);
  assert.equal(pk.find(p => p[0] === PKT.TURNRESISTANCE_S)![1], 0);
  const n = sent.length;
  c.swapTuning();
  assert.equal(sent.length, n, "swapping banks is the server's SWAP_SETTINGS, not a power packet");
  assert.equal(c.tuning.power, 35); assert.equal(c.tuning.powerS, 55);
  c.setTuning({ power: 20 });
  const last = sent[sent.length - 1].data;
  assert.equal(last[0], PKT.POWER); assert.equal((last[1] << 8) | last[2], 20 * 256);
  assert.equal(last.length, 3, "the active bank goes out as PKT_POWER");
});

test("HELP lists both power directions and helpHTML is a sectioned two-column overlay", () => {
  const text = HELP.flatMap(s => s.rows.map(([k, v]) => `${k} ${v}`)).join("\n");
  assert.match(text, /power more \/ less/);
  assert.match(text, /turn speed faster \/ slower/);
  assert.match(text, /step the tuning bars/);
  assert.match(text, /swap the other bank/);
  assert.match(text, /detonate mines/);
  const html = helpHTML();
  for (const title of ["Flight &amp; Combat", "Specials &amp; Items", "Ship Tuning", "View &amp; Game"]) {
    assert.match(html, new RegExp(`<h3>${title}</h3>`));
  }
  assert.match(html, /<kbd>Shift<\/kbd><kbd>=<\/kbd>/);
  assert.match(html, /<kbd>Ctrl<\/kbd><kbd>=<\/kbd>/);
  assert.equal((html.match(/<section>/g) || []).length, 5);
  assert.match(html, /<h3>Gamepad<\/h3>/);
  assert.match(keycaps("/"), /<kbd>\/<\/kbd>/);
  assert.doesNotMatch(keycaps("/"), />or</);
  assert.match(keycaps("0 / 9 / 8"), /ksep">or<\/i>/);
  assert.match(helpHTML(), /<kbd>\/<\/kbd>/);
});

test("legend keycaps are read from BINDINGS and pref overrides, not a stale copy", () => {
  const html = helpHTML();
  for (const code of Object.keys(BINDINGS)) {
    const label = codeLabel(code).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(html, new RegExp(`<kbd>${label}</kbd>`), code);
  }
  const moved = buildHelp(applyBindings(BINDINGS, { KeyA: [KEY.THRUST], KeyQ: [] }));
  const turn = moved.flatMap(s => s.rows).find(([, action]) => action === "turn left");
  const thrust = moved.flatMap(s => s.rows).find(([, action]) => action === "thrust");
  assert.ok(turn && !turn[0].split(" / ").includes("A"));
  assert.match(turn![0], /←/);
  assert.match(thrust![0], /(^| \/ )A( \/ |$)/);
  assert.equal(moved.some(s => s.rows.some(([k]) => k.split(" / ").includes("Q"))), false);
  assert.equal(BINDINGS.KeyA[0], KEY.TURN_LEFT);
  assert.equal(BINDINGS.KeyQ[0], KEY.HYPERJUMP);
  const swapped = buildHelp(applyBindings(BINDINGS, { PageDown: [KEY.LOCK_PREV], PageUp: [KEY.LOCK_NEXT] }));
  const row = (action: string) => swapped.flatMap(s => s.rows).find(([, a]) => a === action)![0];
  assert.equal(row("lock next"), "PgUp");
  assert.equal(row("lock previous"), "PgDn");
  assert.equal(row("lock closest"), "↓");
  const claimed = applyBindings(BINDINGS, { KeyM: [KEY.THRUST], F11: [KEY.THRUST], Digit0: [KEY.THRUST], Equal: [KEY.THRUST], ShiftLeft: [KEY.THRUST] });
  assert.equal(claimed.KeyM, undefined);
  assert.equal(claimed.F11, undefined);
  assert.equal(claimed.Digit0, undefined);
  assert.deepEqual(claimed.Equal, [KEY.THRUST]);
  assert.deepEqual(claimed.ShiftLeft, [KEY.THRUST]);
  assert.deepEqual(claimed.ShiftRight, [KEY.THRUST]);
  const thrustClaimed = buildHelp(claimed).flatMap(s => s.rows).find(([, a]) => a === "thrust")![0];
  assert.doesNotMatch(thrustClaimed, /(^| \/ )M( \/ |$)/);
  assert.match(thrustClaimed, /Ctrl =/);
  assert.equal(prefBindings({ KeyA: [99] }).KeyA, undefined);
  const cloaked = helpHTML(applyBindings(BINDINGS, prefBindings({ KeyZ: [KEY.CLOAK], nope: "x", bad: [1.5], gone: [] })));
  assert.match(cloaked, /<kbd>Z<\/kbd>[^]*cloak|cloak[^]*<kbd>Z<\/kbd>/);
  const zRow = buildHelp(applyBindings(BINDINGS, prefBindings({ KeyZ: [KEY.CLOAK] }))).flatMap(s => s.rows).find(([, a]) => a === "cloak");
  assert.match(zRow![0], /Z/);
  assert.match(helpHTML({ F13: [99] }), /<kbd>F13<\/kbd>/);
  assert.match(helpHTML({ F13: [99] }), /key 99/);
  assert.deepEqual(prefBindings(undefined), {});
  assert.deepEqual(prefBindings({ KeyA: [1, 2], nope: "x", bad: [1, "z"], empty: [] }), { KeyA: [1, 2], empty: [] });
});

test("modal overlay backdrop covers the full viewport, header strip included", () => {
  const css = fs.readFileSync(new URL("../client/public/app.css", import.meta.url), "utf8");
  const rule = (sel: string) => css.match(new RegExp(`^${sel} \\{([^}]*)\\}`, "m"))?.[1] ?? "";
  const z = (sel: string) => Number(rule(sel).match(/z-index:(\d+)/)?.[1]);
  const modal = rule("\\.modal");
  assert.match(modal, /position:fixed/);
  assert.match(modal, /inset:0;/);
  assert.match(modal, /width:100%; height:100%/);
  assert.ok(z("\\.modal") > z("#bar"), "backdrop must dim the header bar");
  assert.ok(z("#helpbox") > z("#bar"));
});

test("#join overlay keeps an unhidden Back escape while connecting; cancelling aborts instead of re-joining", () => {
  const html = fs.readFileSync(new URL("../client/public/index.html", import.meta.url), "utf8");
  const join = html.match(/<section id="join"[^>]*data-mode="connecting"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.match(join, /<button id="back">Cancel<\/button>/, "initial connecting #join must show #back");
  assert.match(join, /<button id="retry"[^>]* hidden>/);
  assert.deepEqual(joinButtons("connecting"), { retryHidden: true, backHidden: false, backLabel: "Cancel" });
  assert.deepEqual(joinButtons("error"), { retryHidden: false, backHidden: false, backLabel: "Back to servers" });
  assert.equal(joinButtons(null).backHidden, true);
  assert.equal(backAction("connecting", false), "cancel");
  assert.equal(backAction("error", false), "join");
  assert.equal(backAction("connecting", true), "lobby");
  assert.equal(backAction("error", true), "lobby");
});

test("#join connecting mode keeps the Cancel button row visible; only #retry is hidden", () => {
  const css = fs.readFileSync(new URL("../client/public/app.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /#join\[data-mode=connecting\][^{]*\.row\s*\{[^}]*display\s*:\s*none/, "connecting #join must not hide its button row");
  assert.match(css, /\.card\.mini \.row button\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
  assert.equal(joinButtons("connecting").retryHidden, true);
  assert.equal(joinButtons("connecting").backHidden, false);
});

test("? toggles the Controls overlay and is ignored while typing or chatting", () => {
  const box = { tagName: "div", getAttribute: (n: string) => n === "role" ? "textbox" : null };
  assert.equal(isTypingTarget(null), false);
  assert.equal(isTypingTarget({ tagName: "input" }), true);
  assert.equal(isTypingTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(isTypingTarget({ tagName: "INPUT", type: "checkbox" }), false);
  assert.equal(isTypingTarget({ tagName: "div", isContentEditable: true }), true);
  assert.equal(isTypingTarget(box), true);
  assert.equal(isTypingTarget({ tagName: "button" }), false);
  assert.equal(blocksHelpShortcut(null, true), true);
  assert.equal(blocksHelpShortcut({ tagName: "canvas" }, false), false);
  assert.equal(wantsHelpToggle({ key: "?" }, false), true);
  assert.equal(wantsHelpToggle({ key: "?", code: "Slash", shiftKey: true }, false), true);
  assert.equal(wantsHelpToggle({ key: "?" }, true), false);
  assert.equal(wantsHelpToggle({ key: "?", repeat: true }, false), false);
  assert.equal(wantsHelpToggle({ key: "?", ctrlKey: true }, false), false);
  assert.equal(wantsHelpToggle({ key: "/" }, false), false);
  assert.equal(wantsHelpToggle({ key: "?", code: "Minus", shiftKey: true }, false), false);
  assert.deepEqual(tuneKey({ key: "?", code: "Minus", shiftKey: true }), [0, -5]);
  assert.equal(helpGesture({ key: "?" }, false), "toggle");
  assert.equal(helpGesture({ key: "?", code: "Slash", shiftKey: true }, false), "toggle");
  assert.equal(helpGesture({ key: "?", code: "Slash", shiftKey: true, repeat: true }, false), "ignore");
  assert.equal(helpGesture({ key: "?", code: "Minus", shiftKey: true }, false), null);
  assert.equal(helpGesture({ key: "?", code: "Minus", shiftKey: true, repeat: true }, false), null);
  assert.equal(helpGesture({ key: "?" }, true), null);
  assert.equal(helpGesture({ key: "Escape" }, false), "dismiss");
  assert.equal(helpGesture({ key: "Escape" }, true), null);
  assert.equal(helpGesture({ key: "a" }, false), null);
  assert.equal(helpOpenAfter(false, "toggle"), true);
  assert.equal(helpOpenAfter(true, "toggle"), false);
  assert.equal(helpOpenAfter(true, "dismiss"), false);
  assert.equal(helpOpenAfter(false, "dismiss"), false);
});

test("buf Reader bounds: negative, non-integer and truncated lengths throw Incomplete", () => {
  const r = new Reader(new Uint8Array([1, 2, 3, 4]), 2);
  for (const n of [-1, -2, 0.5, 1.5, NaN, Infinity, 3]) {
    assert.throws(() => r.need(n), Incomplete); assert.throws(() => r.bytes(n), Incomplete); assert.equal(r.p, 2);
  }
  r.need(0); r.need(2); assert.deepEqual([...r.bytes(2)], [3, 4]); assert.equal(r.left, 0);
  assert.throws(() => r.u8(), Incomplete);
});

test("buf Reader.str: UTF-8 when valid, Latin-1 fallback, max-length truncation", () => {
  const rd = (a: number[], max?: number) => { const r = new Reader(new Uint8Array(a)); return [r.str(max), r.p] as const; };
  assert.deepEqual(rd([0x42, 0x6a, 0xc3, 0xb8, 0x72, 0x6e, 0, 9]), ["Bj\u00f8rn", 7]);
  assert.deepEqual(rd([0x42, 0x6a, 0xf8, 0x72, 0x6e, 0]), ["Bj\u00f8rn", 6]);
  assert.deepEqual(rd([0x61, 0x62, 0x63, 0x64, 0], 3), ["ab", 5]);
  assert.deepEqual(rd([0xc3, 0xb8, 0xc3, 0xb8, 0xc3, 0xb8, 0], 3), ["\u00f8\u00f8", 7]);
  assert.throws(() => new Reader(new Uint8Array([0x61, 0x62])).str(), Incomplete);
});

test("narrow mobile header #bar scrolls horizontally instead of clipping controls", () => {
  const css = fs.readFileSync(new URL("../client/public/app.css", import.meta.url), "utf8");
  const m = css.match(/@media \(max-width:640px\) \{ #bar \{([^}]*)\}(\n.*)/);
  assert.ok(m, "missing max-width:640px #bar rule");
  for (const d of ["overflow-x:auto", "scrollbar-width:none", "-webkit-overflow-scrolling:touch"]) assert.ok(m[1].includes(d), d);
  assert.match(m[2], /#bar::-webkit-scrollbar \{ display:none; \}/);
  assert.match(m[2], /#bar > \*:not\(\.sp\) \{ flex-shrink:0; \}/);
  assert.match(css, /#bar \{ position:fixed; top:0; left:0; right:0; height:40px; display:flex;/);
});

const pad = (axisX = 0, down: number[] = []) => ({ axes: [axisX, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })) });
test("gamepad: standard-mapping buttons map to the same key bits as the keyboard", () => {
  assert.deepEqual(gamepadBits(null), []); assert.deepEqual(gamepadBits(undefined), []);
  assert.deepEqual(gamepadBits(pad()), []);
  const want: Record<number, number[]> = {
    0: [KEY.THRUST], 7: [KEY.THRUST], 2: [KEY.FIRE_SHOT], 5: [KEY.FIRE_SHOT], 1: [KEY.SHIELD], 4: [KEY.SHIELD],
    3: [KEY.REFUEL, KEY.REPAIR, KEY.CONNECTOR], 6: [KEY.FIRE_MISSILE], 11: [KEY.ECM], 8: [KEY.DROP_MINE],
    9: [KEY.SWAP_SETTINGS],
    12: [KEY.LOCK_NEXT_CLOSE], 13: [KEY.CLOAK], 14: [KEY.TURN_LEFT], 15: [KEY.TURN_RIGHT],
  };
  for (const [b, bits] of Object.entries(want)) assert.deepEqual(gamepadBits(pad(0, [+b])), bits.slice().sort((a, c) => a - c), "button " + b);
  for (const b of [10, 16]) assert.deepEqual(gamepadBits(pad(0, [b])), [], "unmapped button " + b);
  // the pad mirrors the keyboard: every bit it can send is one the default bindings also send
  const kb = new Set(Object.values(BINDINGS).flat());
  for (const a of PAD_ACTIONS) for (const k of a.bits) assert.ok(kb.has(k), "bit " + k + " is keyboard-bound");
  assert.deepEqual(gamepadBits(pad(0, [0, 2, 1, 15])), [KEY.SHIELD, KEY.FIRE_SHOT, KEY.TURN_RIGHT, KEY.THRUST].sort((a, c) => a - c));
});

test("gamepad: left stick turns outside the deadzone only; stick and D-pad agree", () => {
  assert.ok(DEAD_ZONE > 0 && DEAD_ZONE < 1);
  assert.deepEqual(gamepadBits(pad(DEAD_ZONE)), [], "exactly at the edge is still centred");
  assert.deepEqual(gamepadBits(pad(-DEAD_ZONE)), []);
  assert.deepEqual(gamepadBits(pad(DEAD_ZONE - 0.01)), []); assert.deepEqual(gamepadBits(pad(-(DEAD_ZONE - 0.01))), []);
  assert.deepEqual(gamepadBits(pad(DEAD_ZONE + 0.01)), [KEY.TURN_RIGHT]);
  assert.deepEqual(gamepadBits(pad(-(DEAD_ZONE + 0.01))), [KEY.TURN_LEFT]);
  assert.deepEqual(gamepadBits(pad(1)), [KEY.TURN_RIGHT]); assert.deepEqual(gamepadBits(pad(-1)), [KEY.TURN_LEFT]);
  assert.deepEqual(gamepadBits(pad(0.9, [15])), [KEY.TURN_RIGHT], "stick + D-pad same way is one bit");
  assert.deepEqual(gamepadBits(pad(0, [14, 15])), [KEY.TURN_LEFT, KEY.TURN_RIGHT].sort((a, c) => a - c));
  assert.deepEqual(gamepadBits(pad(NaN)), []); assert.deepEqual(gamepadBits(pad(Infinity)), [], "non-finite axis reads as centred");
});

test("gamepad: missing axes and buttons are tolerated", () => {
  assert.deepEqual(gamepadBits({ axes: [], buttons: [] }), []);
  assert.deepEqual(gamepadBits({ axes: [], buttons: [{ pressed: true }] }), [KEY.THRUST]);
  assert.deepEqual(gamepadBits({ axes: [-1], buttons: [] }), [KEY.TURN_LEFT]);
});

test("gamepad: a bit stays down while either the pad or a keyboard key holds it", () => {
  assert.equal(heldByOther(KEY.THRUST, [[KEY.FIRE_SHOT], [KEY.THRUST]]), true);
  assert.equal(heldByOther(KEY.THRUST, [[KEY.FIRE_SHOT]]), false);
  assert.equal(heldByOther(KEY.THRUST, []), false);
  let held = new Set<number>();
  let st = gamepadStep(held, pad(0, [0]), []); assert.deepEqual(st.press, [KEY.THRUST]); assert.deepEqual(st.release, []); held = st.next;
  st = gamepadStep(held, pad(0, [0]), []); assert.deepEqual(st.press, [], "held button does not re-press every frame"); assert.deepEqual(st.release, []);
  // keyboard also holds thrust: letting go of the pad button must not release it
  st = gamepadStep(held, pad(), [[KEY.THRUST]]); assert.deepEqual(st.release, []); assert.equal(st.next.size, 0);
  // pad released, nothing else holds it: release once
  st = gamepadStep(held, pad(), []); assert.deepEqual(st.release, [KEY.THRUST]);
  // resuming (after chat / blur) with a button already held: ignored until let go once, then it works again
  let sup = new Set([KEY.CLOAK]);
  st = gamepadStep(new Set(), pad(0, [13, 0]), [], sup); assert.deepEqual(st.press, [KEY.THRUST], "held cloak is not a new press"); assert.deepEqual([...st.suppressed], [KEY.CLOAK]);
  st = gamepadStep(st.next, pad(0, [13, 0]), [], st.suppressed); assert.deepEqual(st.press, []); assert.deepEqual(st.release, []);
  sup = st.suppressed; st = gamepadStep(st.next, pad(0, [0]), [], sup); assert.equal(st.suppressed.size, 0, "let go: no longer suppressed");
  st = gamepadStep(st.next, pad(0, [13, 0]), [], st.suppressed); assert.deepEqual(st.press, [KEY.CLOAK], "pressed again: fires");
  // unplugged mid-hold behaves like all buttons up
  st = gamepadStep(new Set([KEY.TURN_LEFT, KEY.FIRE_SHOT]), null, [[KEY.FIRE_SHOT]]); assert.deepEqual(st.release, [KEY.TURN_LEFT]);
});

test("gamepad: hot-plug picks the first connected standard pad; the connect hint is short", () => {
  const std = { mapping: "standard", connected: true, id: "a" }, odd = { mapping: "", connected: true, id: "b" };
  assert.equal(activePad(null), null); assert.equal(activePad([]), null); assert.equal(activePad([null, odd]), null);
  assert.equal(activePad([null, odd, std]), std); assert.equal(activePad([{ ...std, connected: false }]), null);
  assert.equal(padName("Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)"), "Xbox Wireless Controller");
  assert.equal(padName(""), "controller"); assert.equal(padName(undefined), "controller");
  assert.equal(padName("x".repeat(80)).length, 32);
  assert.match(padConnectedHint("Pro Controller (STANDARD GAMEPAD)"), /^Gamepad connected: Pro Controller — .*thrust.*fire.*shield/);
});

test("Controls overlay has a Gamepad section listing every mapped button", () => {
  const sec = HELP.find(s => s.title === "Gamepad"); assert.ok(sec);
  assert.deepEqual(sec!.rows, GAMEPAD_HELP);
  const text = sec!.rows.map(([k, v]) => k + " " + v).join("\n");
  for (const a of PAD_ACTIONS) assert.ok(text.includes(a.label + " " + a.phrase), a.phrase);
  assert.match(text, /Stick \/ D-pad turn left \/ right/);
});


test("roarNoise: normalised, loopable (no click at the seam), broadband rather than tonal", () => {
  let s = 99; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const sr = 48000, b = roarNoise(new Float32Array(sr * 3), sr, rnd);
  let peak = 0, sq = 0; for (const v of b) { peak = Math.max(peak, Math.abs(v)); sq += v * v; }
  assert.ok(peak <= 1.0001 && peak > 0.9, "normalised to ±1");
  const std = Math.sqrt(sq / b.length), step = Math.abs(b[b.length - 1] - b[0]), typical = Math.abs(b[1001] - b[1000]) + Math.abs(b[2001] - b[2000]) + Math.abs(b[3001] - b[3000]);
  assert.ok(step < 0.25 * std, "last→first jump is as small as neighbouring samples (got " + step.toFixed(4) + ", std " + std.toFixed(3) + ", typical " + typical.toFixed(4) + ")");
  // not a tone: the normalised autocorrelation never returns to a high value at lags of 2-20 ms (a 70-100 Hz buzz would)
  const ac = (lag: number) => { let a = 0; for (let i = 0; i < 20000; i++) a += b[10000 + i] * b[10000 + i + lag]; return a / 20000 / (std * std); };
  for (const lagMs of [2, 5, 10, 14, 20]) assert.ok(ac(Math.round(sr * lagMs / 1000)) < 0.6, "no periodicity at " + lagMs + " ms");
});

test("thrust loop assets: a generated roar replaces the buzzing Soundza sample, with an mp3 twin", () => {
  const dir = "client/public/audio/vector-arcade/";
  for (const ext of ["ogg", "mp3"]) assert.ok(fs.statSync(dir + "ship.thrust.loop." + ext).size > 10_000, ext);
  const src = JSON.parse(fs.readFileSync(dir + "sources.json", "utf8"));
  assert.equal(src["ship.thrust.loop.ogg"].generated, true); assert.equal(src["ship.thrust.loop.ogg"].soundza_id, undefined);
  assert.ok(fs.existsSync("tools/gen-thrust-loop.py"));
});

test("audio engine: preview() plays one sample only when sound is on, unmuted and a pack is loaded", () => {
  const g = globalThis as any, saved = g.AudioContext, started: any[] = [];
  const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = (extra: any = {}) => ({ connect() {}, disconnect() {}, ...extra });
  g.AudioContext = class { currentTime = 0; state = "running"; sampleRate = 48000; destination = node();
    createGain() { return node({ gain: param() }); } createOscillator() { return node({ type: "sine", frequency: param(), start() { started.push(this); }, stop() {} }); }
    createBiquadFilter() { return node({ type: "lowpass", frequency: param(), Q: param() }); }
    createBufferSource() { return node({ playbackRate: param(), loop: false, buffer: null, start() {}, stop() {} }); }
    createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    decodeAudioData(a: any) { return Promise.resolve(a); } close() { return Promise.resolve(); } resume() { return Promise.resolve(); } };
  try {
    const pack = { id: "a", name: "a", tokens: { "weapon.fire": { srcs: [], bus: "world", cooldownMs: 1000, synth: { wave: "square", freq: 300, dur: 0.1 } } } };
    const off = new AudioEngine({ enabled: false, muted: false, volume: 0.7 }, "https://x.org/audio/"); off.setPack(pack as any); assert.equal(off.preview(), false);
    const muted = new AudioEngine({ enabled: true, muted: true, volume: 0.7 }, "https://x.org/audio/"); muted.setPack(pack as any); assert.equal(muted.preview(), false);
    const nopack = new AudioEngine({ enabled: true, muted: false, volume: 0.7 }, "https://x.org/audio/"); assert.equal(nopack.preview(), false);
    const e = new AudioEngine({ enabled: true, muted: false, volume: 0.7 }, "https://x.org/audio/"); e.setPack(pack as any);
    assert.equal(e.preview(), true); assert.equal(started.length, 1, "one sample"); assert.equal(e.preview(), true); assert.equal(started.length, 2, "the token cooldown does not swallow repeated tests");
  } finally { g.AudioContext = saved; }
});

test("saveAudioPrefs stores audioEnabled=false explicitly", () => {
  const store: Record<string, unknown> = {}, set = (k: string, v: unknown) => { if (v === undefined) delete store[k]; else store[k] = v; };
  saveAudioPrefs(set, { enabled: false, muted: false, volume: 0.5 }); assert.equal(store.audioEnabled, false); assert.ok("audioEnabled" in store);
  saveAudioPrefs(set, { enabled: true, muted: false, volume: 0.5 }); assert.equal(store.audioEnabled, true);
});

test("Controls overlay audio section: one labelled switch, volume with percentage and a Test button, pack row hidden by default, no stray mute checkbox", () => {
  const html = fs.readFileSync("client/public/index.html", "utf8");
  assert.match(html, /<label class="sw" for="aenable"><input type="checkbox" id="aenable" role="switch">[\s\S]*?<span id="aenlabel">Sound effects: off<\/span><\/label>/);
  assert.match(html, /id="avol"[^>]*><output id="avolv">70%<\/output>/); assert.match(html, /<button type="button" id="atest"/);
  assert.match(html, /<label id="apackrow" class="hidden">Pack <select id="apack">/);
  assert.doesNotMatch(html, /id="amute"/); assert.match(html, /<kbd>F9<\/kbd>/);
  const css = fs.readFileSync("client/public/app.css", "utf8");
  assert.match(css, /#audioopts\.hidden \{ display:none; \}/); assert.match(css, /#audioctl \.hidden, #audioctl label\.hidden \{ display:none; \}/, "label display:inline-flex must not beat .hidden"); assert.match(css, /#audioctl label\.hidden \{ display:none; \}/, "label display:inline-flex must not beat .hidden");
});


test("thrust onset: smooth 160 ms linear fade-in from silence, and a re-press during the fade-out resumes the same voice instead of restarting the loop", async () => {
  const g = globalThis as any, saved = { AC: g.AudioContext, fetch: g.fetch }, bufSrc: any[] = [], gains: any[] = [];
  const param = () => { const ev: any[] = []; return { value: 1, ev, cancelScheduledValues(t: number) { ev.push(["cancel", t]); }, setValueAtTime(v: number, t: number) { ev.push(["set", v, t]); this.value = v; },
    setTargetAtTime() {}, exponentialRampToValueAtTime(v: number, t: number) { ev.push(["exp", v, t]); }, linearRampToValueAtTime(v: number, t: number) { ev.push(["lin", v, t]); this.value = v; } }; };
  const node = (extra: any = {}) => ({ connect() {}, disconnect() {}, ...extra });
  const source = (extra: any = {}) => node({ start() {}, stop() { (this as any).stopped = true; }, ...extra });
  g.AudioContext = class { currentTime = 0; state = "running"; sampleRate = 48000; destination = node();
    createGain() { const n = node({ gain: param() }); gains.push(n); return n; } createOscillator() { return source({ type: "sine", frequency: param() }); }
    createBiquadFilter() { return node({ type: "lowpass", frequency: param(), Q: param() }); }
    createBufferSource() { const s = source({ playbackRate: param(), loop: false, buffer: null }); bufSrc.push(s); return s; }
    createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    decodeAudioData(a: any) { return Promise.resolve({ decoded: a }); } close() { return Promise.resolve(); } resume() { return Promise.resolve(); } };
  g.fetch = () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/");
    e.setPack({ id: "p", name: "p", tokens: { "ship.thrust": { srcs: ["t.loop.ogg"], bus: "world", gain: 0.3 } } });
    e.unlock(); await new Promise(r => setTimeout(r, 5));
    e.setThrust(true);
    const loop = bufSrc.find(s => s.loop); assert.ok(loop, "looping sample voice");
    const vg = gains.find(n => n.gain.ev.some((x: any[]) => x[0] === "lin" && x[1] === 0.3)); assert.ok(vg, "voice gain ramps linearly to the pack gain");
    const ev = vg.gain.ev; const set = ev.find((x: any[]) => x[0] === "set"), lin = ev.find((x: any[]) => x[0] === "lin");
    assert.equal(set[1], 0, "starts from silence"); assert.ok(!ev.some((x: any[]) => x[0] === "exp"), "no exponential ramp (it stays near zero then jumps)");
    const attack = lin[2] - set[2]; assert.ok(attack >= 0.12 && attack <= 0.2, "attack 120-200 ms, got " + attack);
    const started = bufSrc.length;
    // release, then press again during the fade-out
    e.setThrust(false); assert.equal(e.thrustActive(), false);
    assert.ok(vg.gain.ev.some((x: any[]) => x[0] === "lin" && x[1] === 0), "release fades out");
    e.setThrust(true); assert.equal(e.thrustActive(), true);
    assert.equal(bufSrc.length, started, "no new source: the running loop is resumed");
    assert.ok(!loop.stopped, "the fading source was not stopped");
    const lastLin = vg.gain.ev.filter((x: any[]) => x[0] === "lin").pop(); assert.equal(lastLin[1], 0.3, "resumes by ramping back up to the target");
    // after the fade-out has finished, a new press starts a fresh voice
    e.setThrust(false); await new Promise(r => setTimeout(r, 260));
    assert.ok(loop.stopped, "faded-out voice is stopped");
    e.setThrust(true); assert.equal(bufSrc.length, started + 1, "fresh start after the tail ended");
    e.setThrust(false);
  } finally { g.AudioContext = saved.AC; g.fetch = saved.fetch; }
});

test("thrust does not trigger explosion or whoosh cues: spark burst ignored, high-speed whoosh removed", () => {
  const me = (o: object = {}) => ({ x: 500, y: 500, vx: 0, vy: 0, fuelSum: 100, viewW: 512, viewH: 512, ...o }) as unknown as Frame["self"];
  const fr = (o: Partial<Frame> = {}) => ({ self: me(), ships: [{ id: 7, shield: false, eshield: false }], fastshots: [], debris: [], lasers: [],
    missiles: [], wreckage: [], damaged: 0, thrustTime: null, ...o }) as unknown as Frame;
  // exhaust sparks build up near us over the first frames of thrust: 0 -> 9 -> 19 -> 40 points
  const sparks = (n: number) => fr({ debris: [{ type: 0, pts: new Uint8Array(n * 2).fill(250) }] });
  let st = deriveCombatSignals(null, fr(), 7, createCombatSfxState(), 0).state, prev = fr();
  for (const n of [9, 19, 40, 80]) { const r = deriveCombatSignals(prev, sparks(n), 7, st, 1000 + n); st = r.state; prev = sparks(n); assert.deepEqual(r.tokens, [], "sparks " + n); }
  // real death still explodes
  assert.deepEqual(deriveCombatSignals(prev, fr({ self: null }), 7, st, 2000).tokens.map(x => x.token), ["ship.explode"]);
  // speed rising through 18 plays nothing
  const players = new Map<number, { team: number }>();
  let a = AUDIO_IDLE; const seen: string[] = [];
  for (const v of [0, 5, 10, 15, 18, 22, 30]) { const o = deriveAudioSignals({ self: me({ vx: v }) as any, balls: [] }, players as any, a, 7); a = o.state; seen.push(...o.tokens); }
  assert.deepEqual(seen, []);
});


test("thrust loop 0.5.22: longer (9.5 s) steady roar, generator has no slow cutoff/amplitude modulation", () => {
  const dir = "client/public/audio/vector-arcade/";
  for (const ext of ["ogg", "mp3"]) assert.ok(fs.statSync(dir + "ship.thrust.loop." + ext).size > 60_000, ext + " longer loop");
  const gen = fs.readFileSync("tools/gen-thrust-loop.py", "utf8");
  assert.doesNotMatch(gen, /^w=0\.5|^am=1\+/m, "no breathing cutoff crossfade and no amplitude flutter");
  assert.match(gen, /T=9\.5/);
});

test("explosion samples are big (0.5.23: about 3 s): file sizes grew well past the old 0.6-0.7 s samples", () => {
  const dir = "client/public/audio/vector-arcade/";
  assert.ok(fs.statSync(dir + "ship.explode.1.ogg").size > 9_000);
  assert.ok(fs.statSync(dir + "ship.explode.2.ogg").size > 8_000);
  assert.ok(fs.existsSync("tools/gen-explosion-tails.py"));
});

test("audio engine: explosions are capped at 3 concurrent voices and older ones are ducked", () => {
  const g = globalThis as any, saved = g.AudioContext, srcs: any[] = [];
  const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime() {}, setTargetAtTime(v: number) { this.value = v; }, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = (extra: any = {}) => ({ connect() {}, disconnect() {}, ...extra });
  g.AudioContext = class { currentTime = 0; state = "running"; sampleRate = 48000; destination = node();
    createGain() { return node({ gain: param() }); } createOscillator() { return node({ type: "sine", frequency: param(), start() {}, stop() { (this as any).stopped = true; } }); }
    createBiquadFilter() { return node({ type: "lowpass", frequency: param(), Q: param() }); }
    createBufferSource() { const s = node({ playbackRate: param(), loop: false, buffer: null, start() {}, stop(t?: number) { (this as any).stopped = true; } }); srcs.push(s); return s; }
    createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    decodeAudioData(a: any) { return Promise.resolve({ decoded: a }); } close() { return Promise.resolve(); } resume() { return Promise.resolve(); } };
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/");
    e.setPack({ id: "a", name: "a", tokens: { "ship.explode": { srcs: [], bus: "world", gain: 0.6, explosion: "ship", synth: { wave: "sawtooth", freq: 55, dur: 0.6 } } } });
    e.unlock();
    const live = () => (e as any).explosions as any[];
    const rum = () => (e as any).rumbles as any[];
    for (let i = 0; i < 3; i++) e.play("ship.explode");
    assert.equal(live().length, 3);
    const first = live()[0];
    e.play("ship.explode");
    assert.equal(live().length, 3, "fourth explosion drops the oldest");
    assert.ok(!live().includes(first), "oldest removed");
    assert.ok(first.src.stopped, "oldest stopped");
    const levels = live().map(v => v.duck.gain.value);
    assert.ok(levels[levels.length - 1] === 1, "newest plays at full level");
    assert.ok(levels.slice(0, -1).every(f => f < 1), "older explosions are ducked: " + levels.join(","));
    assert.equal(rum().length, AudioEngine.MAX_RUMBLES, "0.5.24: rumble tails are capped too");
    assert.ok(rum()[0].duck.gain.value < 1 && rum()[rum().length - 1].duck.gain.value === 1, "older tails ducked under the newest");
  } finally { g.AudioContext = saved; }
});

import "./smooth";

test("Renderer: Canvas2DRenderer satisfies the backend-agnostic Renderer contract", () => {
  const g = globalThis as any, saved = ["window", "location", "document", "localStorage"].map(k => [k, Object.getOwnPropertyDescriptor(g, k)] as const);
  // tiny DOM stand-ins: a Proxy context swallows every Canvas2D call; prefs write to a cookie string
  const ctx = new Proxy({}, { get: () => () => {} }), canvas = { width: 0, height: 0, style: {} as Record<string, string>, getContext: () => ctx };
  const def = (k: string, v: unknown) => Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  def("window", { devicePixelRatio: 2, innerWidth: 1280, innerHeight: 720 }); def("location", { hostname: "localhost", protocol: "http:" });
  def("document", { cookie: "" }); def("localStorage", { getItem: () => null, setItem: () => {} });
  try {
    const R: Renderer = new Canvas2DRenderer(canvas as unknown as HTMLCanvasElement);   // compile-time assignability
    assert.equal(LegacyRenderer, Canvas2DRenderer);
    const v = R.resize();
    assert.deepEqual([canvas.width, canvas.height, canvas.style.width], [2560, 1440, "1280px"]);
    assert.deepEqual(v, { viewW: R.viewW, viewH: R.viewH }); assert.ok(v.viewW > 0 && v.viewH > 0);
    R.setZoom(99); assert.equal(R.zoomTarget, 3); assert.equal(R.clampZoom(NaN), 1);
    R.pickup(1, 2); R.pickup(1, 1);
    const c2d = R as Canvas2DRenderer; assert.equal(c2d.toasts.length, 1); assert.equal(c2d.toasts[0].n, 3);
    R.reset(); assert.equal(c2d.toasts.length, 0);
    for (const k of ["fx", "wallStyle", "predictTurns", "navLights", "starfield", "zoom", "turnInput", "inputLagMs"] as const) assert.ok(k in R, k);
    for (const k of ["clampZoom", "setZoom", "resize", "setMap", "reset", "pickup", "draw"] as const) assert.equal(typeof R[k], "function", k);
  } finally { for (const [k, d] of saved) if (d) Object.defineProperty(g, k, d); else delete g[k]; }
});

test("bench: summarizeFrameTimes gives nearest-rank p50/p95/p99, mean and max", () => {
  assert.deepEqual(summarizeFrameTimes(Array.from({ length: 100 }, (_, i) => 100 - i)), { count: 100, p50: 50, p95: 95, p99: 99, mean: 50.5, max: 100 });
  assert.deepEqual(summarizeFrameTimes([]), { count: 0, p50: 0, p95: 0, p99: 0, mean: 0, max: 0 });
});

test("bench: heavy-combat frame-time baseline through the Renderer (headless, Neon on vs off)", () => {
  for (const neon of [true, false]) {
    const r = runHeavyCombatBench({ frames: 40, warmup: 5, neon, wallStyle: "grid" });
    console.log(`heavy-combat baseline (headless mock Canvas2D, JS/dispatch CPU) ${JSON.stringify(r)}`);
    for (const k of ["p50", "p95", "p99", "mean", "max"] as const) assert.ok(Number.isFinite(r[k]) && r[k] >= 0, k);
    assert.equal(r.frames, 40); assert.equal(r.neon, neon); assert.ok(r.drawCalls > 0); assert.ok(r.p50 <= r.p95 && r.p95 <= r.p99 && r.p99 <= r.max);

    assert.equal(r.messagesLive, 6, "HUD messages are anchored to performance.now() and stay fresh");
    assert.ok(r.warmupFrames >= 5 && r.wallCacheLive && r.wallCacheFlips === 0, "warmup settles the wall cache before timing");
    assert.ok(r.warmupFrames % 32 === 0 && r.startPhase === 0, "timing starts at scene phase 0");
  }
  const f = runHeavyCombatBench({ frames: 40, warmup: 5, neon: true, wallStyle: "filled" });
  console.log(`heavy-combat baseline (headless mock Canvas2D, JS/dispatch CPU) ${JSON.stringify(f)}`);
  assert.ok(f.wallCacheLive && f.wallCacheFlips === 0 && f.messagesLive === 6);
  assert.ok(f.warmupFrames % 32 === 0 && f.startPhase === 0, "timing starts at scene phase 0");
});

test("audio: PKT_AUDIO volume scale clamps to [0, 1]; asset base follows the bundle under / and /join", () => {
  assert.deepEqual([150, 100, 50, 0, -5, NaN].map(legacyAudioScale), [1, 1, 0.5, 0, 0, 0]);
  assert.equal(audioBaseUrl("https://x.org/app.js?v=1"), "https://x.org/audio/");
  assert.equal(audioBaseUrl("https://x.org/join/app.js?v=1"), "https://x.org/join/audio/");
  assert.equal(new URL("vector-arcade/pack.json", audioBaseUrl("https://x.org/sub/join/app.js")).href, "https://x.org/sub/join/audio/vector-arcade/pack.json");
});

test("audio engine: setPack re-applies snapshot, stops old stems, caches buffers by resolved URL; play scales gain", async () => {
  const g = globalThis as any, saved = { AC: g.AudioContext, fetch: g.fetch }, fetched: string[] = [], srcs: any[] = [], gains: any[] = [];
  const param = () => ({ value: 1, setTargetAtTime(v: number) { this.value = v; }, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = (extra = {}) => ({ connect() {}, disconnect() { (this as any).off = true; }, ...extra });
  g.AudioContext = class { currentTime = 0; state = "running"; destination = node();
    createGain() { const n = node({ gain: param() }); gains.push(n); return n; }
    createBufferSource() { const s = node({ playbackRate: param(), start() {}, stop() { (this as any).stopped = true; } }); srcs.push(s); return s; }
    decodeAudioData(a: any) { return Promise.resolve({ a }); } };
  g.fetch = (u: string) => { fetched.push(u); return Promise.resolve({ arrayBuffer: () => Promise.resolve(u) }); };
  try {
    const pk = (id: string, w: number): AudioPackManifest => ({ id, name: id, snapshots: { combat: { worldGain: w, hudGain: 1 } },
      stems: { bed: { src: "bed.ogg" } }, tokens: { "weapon.fire": { srcs: ["f.ogg"], bus: "world" } } });
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/join/audio/"); e.unlock(); e.setSnapshot("combat");
    const flush = () => new Promise(r => setTimeout(r, 0));
    e.setPack(pk("a", 0.3)); await flush(); const oldStem = srcs[0];
    assert.equal(e.resolveAssetUrl("f.ogg"), "https://x.org/join/audio/a/f.ogg?v=0.5.33");
    e.setPack(pk("b", 0.6)); assert.equal((e as any).buses.world.gain.value, 0.6, "new pack's snapshot applies immediately");
    assert.ok(oldStem.stopped && oldStem.off, "previous pack's stems stop"); await flush();
    assert.deepEqual(fetched.sort(), ["a/bed.ogg", "a/f.ogg", "b/bed.ogg", "b/f.ogg"].map(f => "https://x.org/join/audio/" + f + "?v=0.5.33"));
    e.play("weapon.fire", 0.5); assert.equal(gains.at(-1).gain.value, 0.5);
  } finally { g.AudioContext = saved.AC; g.fetch = saved.fetch; }
});

test("audio pack manifest: extends inheritance, cycle safety, fallback, Setup selection + override", () => {
  const va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  assert.equal(va.id, "vector-arcade");
  for (const k of ["ship.thrust", "weapon.fire", "ship.explode", "hud.lock", "ball.team_pickup", "ball.enemy_pickup", "hud.low_fuel", "ship.high_speed", "ship.wall_hit"])
    assert.ok(["world", "hud"].includes(va.tokens[k].bus) && va.tokens[k].synth, k);
  for (const k of ["normal", "low_fuel", "combat"]) assert.equal(typeof va.snapshots![k].worldGain, "number");
  const packs: Record<string, AudioPackManifest> = { "vector-arcade": va,
    ball: { id: "ball", name: "Ball", extends: "vector-arcade", match: { namePattern: "ball" }, tokens: { "hud.lock": { srcs: ["l.ogg"], bus: "hud" } } },
    a: { id: "a", name: "A", extends: "b", tokens: { x: { srcs: [], bus: "world" } } }, b: { id: "b", name: "B", extends: "a", tokens: { y: { srcs: [], bus: "hud" } } } };
  const r = resolveAudioPack("ball", packs)!;
  assert.deepEqual(r.tokens["hud.lock"].srcs, ["l.ogg"]); assert.ok(r.tokens["weapon.fire"]); assert.ok(r.snapshots!.combat);
  assert.deepEqual(Object.keys(resolveAudioPack("a", packs)!.tokens).sort(), ["x", "y"]);
  assert.equal(resolveAudioPack("nope", packs)!.id, "vector-arcade"); assert.equal(resolveAudioPack("x", {}), null);
  assert.equal(selectAudioPack({ name: "Blood's Ball Arena", author: "", mode: 0 }, packs), "ball");
  assert.equal(selectAudioPack({ name: "Teamball", author: "", mode: 0 }, packs, "a"), "a");
  assert.equal(selectAudioPack({ name: "Default", author: "", mode: 0 }, packs, "missing"), "vector-arcade");
});
test("audio signals: ball/fuel/speed/lock edges fire once; legacy sound tokens", () => {
  const self = { fuelSum: 500, fuelMax: 1000, vx: 0, vy: 0, lockId: -1 } as any;
  const players = new Map([[1, { team: 2 }], [7, { team: 2 }], [9, { team: 3 }]]);
  let st = AUDIO_IDLE; const run = (s: any, balls: any[] = []) => { const o = deriveAudioSignals({ self: s, balls }, players, st, 1); st = o.state; return o; };
  assert.deepEqual(run(self).tokens, []); assert.equal(run(self).snapshot, "normal");
  assert.deepEqual(run(self, [{ id: 7 }]).tokens, ["ball.team_pickup"]); assert.deepEqual(run(self, [{ id: 7 }]).tokens, []);
  assert.deepEqual(run(self, [{ id: 9 }]).tokens, ["ball.enemy_pickup", "ball.lost"]); run(self);
  const o = run({ ...self, fuelSum: 100, vx: 15, vy: 12, lockId: 4 });
  assert.deepEqual(o.tokens, ["hud.low_fuel", "hud.lock"], "high speed no longer plays a whoosh"); assert.equal(o.snapshot, "low_fuel");
  assert.deepEqual(run({ ...self, fuelSum: 100, vx: 15, vy: 12, lockId: 4 }).tokens, []);
  assert.equal(run({ ...self, lockId: 4 }).snapshot, "combat");
  assert.equal(legacyAudioToken(1), "weapon.fire"); assert.equal(legacyAudioToken(5), "ship.explode"); assert.equal(legacyAudioToken(250), null);
  assert.equal(legacyAudioToken(23), null, "0.5.24: server thrust is silent (our own thrust loop plays)"); assert.notEqual(legacyAudioToken(13), "ship.thrust");
  assert.equal(legacyAudioToken(13), "ship.wall_hit");
  const va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  for (const n of [1, 2, 3, 4, 5, 13]) assert.ok(va.tokens[legacyAudioToken(n)!], `legacy sound ${n} → undefined token`);
});
test("audio prefs: sound is opt-in (0.5.14 saved prefs stay off), mute/volume/pack round-trip, volume clamped; engine no-ops headless", () => {
  const store: Record<string, unknown> = { audioMuted: false, audioVolume: 0.8 }; const get = (k: string) => store[k], set = (k: string, v: unknown) => { store[k] = v; };
  assert.deepEqual(readAudioPrefs(get), { enabled: false, muted: false, volume: 0.8, pack: undefined, mix: { effects: 1, ui: 1, engine: 1 } }, "audioMuted:false from 0.5.14 stays silent");
  store.audioEnabled = true; delete store.audioVolume;
  assert.deepEqual(readAudioPrefs(get), { enabled: true, muted: false, volume: 0.7, pack: undefined, mix: { effects: 1, ui: 1, engine: 1 } });
  saveAudioPrefs(set, { enabled: true, muted: true, volume: 3, pack: "ball" }); assert.deepEqual(readAudioPrefs(get), { enabled: true, muted: true, volume: 1, pack: "ball", mix: { effects: 1, ui: 1, engine: 1 } });
  saveAudioPrefs(set, { enabled: false, muted: true, volume: 0.5 }); assert.equal(readAudioPrefs(get).enabled, false);
  store.audioVolume = -2; assert.equal(readAudioPrefs(get).volume, 0);
  const e = new AudioEngine(readAudioPrefs(get)); e.unlock(); e.setSnapshot("combat"); e.play("weapon.fire"); e.setThrust(true); assert.equal(e.ctx, null); assert.equal(e.thrustActive(), false);
});

test("audio: default pack manifest is lazy (no request until enabled), loaded once, retried after a failure", async () => {
  let calls = 0, fail = true; const load = lazyOnce(async () => { calls++; if (fail) throw new Error("offline"); return "pack"; });
  assert.equal(calls, 0, "creating the loader fetches nothing");
  await assert.rejects(load()); assert.equal(calls, 1); fail = false;
  assert.equal(await load(), "pack"); assert.equal(await load(), "pack"); assert.equal(calls, 2, "one retry after the failure, then cached");
});

test("audio controls: mute/volume/pack apply live + persist; Auto clears the override; NaN volume rejected; F9 guard", () => {
  const store: Record<string, unknown> = {}, set = (k: string, v: unknown) => { store[k] = v; }, shown: any[] = [], packs: Record<string, AudioPackManifest> = {
    "vector-arcade": { id: "vector-arcade", name: "VA", tokens: {} }, ball: { id: "ball", name: "Ball", tokens: {} } };
  const e = new AudioEngine({ enabled: false, muted: false, volume: 0.7 }), picked: (string | undefined)[] = []; e.setPack = p => { picked.push(p?.id); };
  const ctl = audioControls(e, packs, set, p => shown.push(p));
  ctl.update({ enabled: true }); assert.equal(e.prefs.enabled, true); assert.equal(store.audioEnabled, true);
  ctl.update({ pack: "ball" }); assert.deepEqual(picked, ["ball"], "no map yet: the override applies at once (0.5.32)"); assert.equal(store.audioPack, "ball");
  ctl.setup = { name: "Default", author: "", mode: 0 };
  ctl.toggleMute(); assert.equal(e.prefs.muted, true); assert.equal(store.audioMuted, true); assert.equal(shown.at(-1).muted, true);
  ctl.update({ volume: 0.25 }); ctl.update({ volume: NaN }); ctl.update({ volume: 4 });
  assert.equal(e.prefs.volume, 1); assert.equal(readAudioPrefs(k => store[k]).volume, 1); assert.deepEqual(picked, ["ball"]);
  ctl.update({ pack: "vector-arcade" }); ctl.update({ pack: "" });
  assert.deepEqual(picked, ["ball", "vector-arcade", "vector-arcade"]); assert.equal(store.audioPack, undefined); assert.equal(e.prefs.pack, undefined);
  assert.ok(isMuteShortcut({ code: "F9" }, false)); assert.ok(!isMuteShortcut({ code: "F9" }, true), "chat / text field");
  assert.ok(!isMuteShortcut({ code: "F9" }, false, false), "effects off: F9 does nothing (and is not swallowed)");
  assert.ok(!isMuteShortcut({ code: "KeyM" }, false)); assert.ok(!isMuteShortcut({ code: "F9", repeat: true }, false));
  assert.equal(applyBindings(BINDINGS, { F9: [KEY.FIRE_SHOT] }).F9, undefined, "F9 cannot be rebound");
});

test("0.5.32 Pack select: a switch applies at once outside a map and mid-game, is saved, and Auto returns to the map's pick", () => {
  const store: Record<string, unknown> = {}, set = (k: string, v: unknown) => { if (v === undefined) delete store[k]; else store[k] = v; };
  const packs: Record<string, AudioPackManifest> = { "vector-arcade": { id: "vector-arcade", name: "Vector Arcade", tokens: {} },
    classic: { id: "classic", name: "Classic", extends: "vector-arcade", tokens: {} } };
  const e = new AudioEngine({ enabled: true, muted: false, volume: 0.7 }), picked: (string | undefined)[] = []; e.setPack = p => { picked.push(p?.id); };
  const ctl = audioControls(e, packs, set, () => {});
  ctl.update({ pack: "classic" });
  assert.deepEqual(picked, ["classic"], "outside a map (menu, between maps) the chosen pack applies immediately");
  assert.equal(store.audioPack, "classic"); assert.equal(readAudioPrefs(k => store[k]).pack, "classic", "restored on reload");
  ctl.update({ volume: 0.4 }); assert.deepEqual(picked, ["classic"], "other settings do not reload the pack");
  ctl.setup = { name: "Default", author: "", mode: 0 };
  ctl.update({ pack: "vector-arcade" }); ctl.update({ pack: "classic" });
  assert.deepEqual(picked, ["classic", "vector-arcade", "classic"], "mid-game switches apply immediately");
  ctl.update({ pack: "" }); assert.equal(picked.at(-1), "vector-arcade", "Auto: the map's pick (default pack)"); assert.equal(store.audioPack, undefined);
  ctl.setup = null; ctl.update({ pack: "missing" }); assert.equal(picked.at(-1), "vector-arcade", "an unknown saved pack falls back to the default");
  const empty = new AudioEngine({ enabled: true, muted: false, volume: 0.7 }), none: unknown[] = []; empty.setPack = p => { none.push(p); };
  audioControls(empty, {}, set, () => {}).update({ pack: "classic" }); assert.deepEqual(none, [], "before the manifests load there is nothing to apply");
});

test("0.5.32 extends: inherited samples load from the base pack's folder; base:variant tokens gate, dedupe and prioritise as their base", () => {
  const va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  const child = resolveAudioPack("c", { [va.id]: va, c: { id: "c", name: "C", extends: va.id, tokens: { "weapon.fire": { srcs: ["own.ogg"], bus: "world" } } } })!;
  const e = new AudioEngine({ enabled: false, muted: false, volume: 1 }, "https://x.org/join/audio/");
  assert.equal(e.resolveAssetUrl(child.tokens["weapon.fire"].srcs[0], child), `https://x.org/join/audio/c/own.ogg?v=${AUDIO_ASSET_VERSION}`);
  assert.equal(e.resolveAssetUrl(child.tokens["weapon.laser"].srcs[0], child), `https://x.org/join/audio/vector-arcade/weapon.laser.ogg?v=${AUDIO_ASSET_VERSION}`, "inherited token");
  assert.equal(e.resolveAssetUrl(va.tokens["weapon.laser"].srcs[0], resolveAudioPack(va.id, { [va.id]: va })!), `https://x.org/join/audio/vector-arcade/weapon.laser.ogg?v=${AUDIO_ASSET_VERSION}`);
  const st: CombatSfxState = { ...createCombatSfxState(), seeded: true, pickupPending: true };
  assert.equal(combatGate(st, "item.pickup:tank", 1000, "server"), true, "a pickup variant is the pickup cue, not quieted by it");
  assert.equal(combatGate(st, "item.pickup", 1050, "derived"), false, "and the derived pickup right after is deduped against it");
  const boom: CombatSfxState = { ...createCombatSfxState(), seeded: true };
  combatGate(boom, "explode.small:mine", 2000, "server");
  assert.equal(combatGate(boom, "ship.explode", 2050, "derived"), false, "an explode.small variant dedupes like explode.small");
  assert.equal(tokenPriority("item.pickup:tank", { bus: "world" }), tokenPriority("item.pickup", { bus: "world" }));
  const pend = { ...createCombatSfxState(), seeded: true }; serverShipContact(pend, "player_hit_wall", 100, "ship.wall_hit:crash", null, null, 3000);
  assert.equal(pend.pendingShipContact?.token, "ship.bounce", "our own wall contact keeps the bounce cue for a wall_hit variant");
});

test("0.5.32 Classic pack: 46 original sounds (29 from the 1993 archive, 17 from fun-lover.com) as Opus + MP3, extends Vector Arcade, nothing silent that Vector Arcade plays, keys Classic lacks fall back", () => {
  const dir = "client/public/audio/classic/", va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  const classic = JSON.parse(fs.readFileSync(dir + "pack.json", "utf8")) as AudioPackManifest;
  assert.equal(classic.id, "classic"); assert.equal(classic.name, "Classic"); assert.equal(classic.extends, "vector-arcade");
  const sources = JSON.parse(fs.readFileSync(dir + "sources.json", "utf8")) as Record<string, { source: string; source_sha256: string; events: string[]; archive?: string; source_url?: string; origin?: string }>;
  const entries = Object.values(sources);
  assert.equal(new Set(entries.map(s => s.source)).size, 46, "46 classic files");
  assert.equal(entries.filter(s => s.archive?.endsWith("/sounds.tar.z")).length, 29, "every file of the 1993 archive");
  const third = entries.filter(s => s.source_url?.startsWith("https://www.fun-lover.com/music/au/"));
  assert.equal(third.length, 17, "17 files from fun-lover.com"); for (const s of third) { assert.match(s.origin!, /third-party copy/); assert.match(s.source_sha256, /^[0-9a-f]{64}$/); }
  const used = new Set(Object.values(classic.tokens).flatMap(t => t.srcs));
  assert.deepEqual([...used].sort(), Object.keys(sources).sort(), "every converted file is used by a token, and every used file has provenance");
  for (const src of used) for (const ext of ["ogg", "mp3"]) assert.ok(fs.statSync(dir + src.replace(/\.ogg$/, "." + ext)).size > 300, src + " " + ext);
  const packs = { [va.id]: va, classic }, rc = resolveAudioPack("classic", packs)!, rv = resolveAudioPack(va.id, packs)!;
  for (const [n, t] of Object.entries(classic.server!)) { assert.ok(SERVER_SOUND_NAMES.includes(n), "unknown server name " + n); if (t) assert.ok(rc.tokens[t], n + " → missing token " + t); }
  SERVER_SOUND_NAMES.forEach((n, id) => {
    const vt = serverSoundToken(id, rv), ct = serverSoundToken(id, rc);
    if (vt) assert.ok(ct && rc.tokens[ct].srcs.length, `${n}: Vector Arcade plays ${vt}, Classic must play something`);
  });
  for (const n of SERVER_SOUND_NAMES.filter(n => /^(armor_pickup|asteroid_|deflector|emergency_shield|hyperjump|mirror_pickup|phasing|refuel)/.test(n))) {
    const id = SERVER_SOUND_NAMES.indexOf(n), vt = serverSoundToken(id, rv), ct = serverSoundToken(id, rc);
    assert.equal(ct, vt, n + " keeps the Vector Arcade token");
    if (ct) assert.deepEqual(rc.tokens[ct].srcs, rv.tokens[vt!].srcs.map(s => "../vector-arcade/" + s), n + " keeps the Vector Arcade samples");
  }
  // the 13 events with no classic file keep Vector Arcade, except nuke_explosion: it shares the death token Classic overrides
  for (const n of ["autopilot_off", "autopilot_on", "emergency_thrust_on", "emergency_thrust_pickup", "fire_heat_shot", "fire_laser", "fire_torpedo",
    "nuke_launch", "player_ran_over_player", "player_shot_themself", "transporter_fail", "transporter_success"]) {
    const id = SERVER_SOUND_NAMES.indexOf(n), vt = serverSoundToken(id, rv)!, ct = serverSoundToken(id, rc)!;
    assert.deepEqual(rc.tokens[ct].srcs, rv.tokens[vt].srcs.map(s => "../vector-arcade/" + s), n + " keeps the Vector Arcade samples");
  }
  assert.deepEqual(rc.tokens[serverSoundToken(SERVER_SOUND_NAMES.indexOf("nuke_explosion"), rc)!].srcs, ["explosion.ogg"]);
  assert.deepEqual(rc.tokens["ship.thrust"].srcs, ["thrust.loop.ogg"], "classic thrust.au drives the continuous engine voice");
  assert.deepEqual(rc.tokens["ship.tractor"].srcs, ["beep_robotic.loop.ogg"], "classic beep_robotic.au drives the tractor/pressor beam loop");
  assert.deepEqual(rc.tokens["ship.bounce"].srcs, ["better_boing.ogg"], "player_bounced and our own wall contacts: better_boing.au");
  for (const n of ["thrust", "tractor_beam", "pressor_beam", "refuel"]) assert.equal(serverSoundToken(SERVER_SOUND_NAMES.indexOf(n), rc), null, n + " stays client-driven / silent");
  const credits = fs.readFileSync(dir + "CREDITS.md", "utf8");
  assert.ok(credits.includes("GPL") && credits.includes("fun-lover.com") && /third-party copy/.test(credits), "credits and provenance note");
});

test("0.5.33 ElevenLabs pack: Bjørn's 6 ElevenLabs files as mono Opus + MP3, extends Vector Arcade, three shots in turn, nothing silent that Vector Arcade plays", () => {
  const dir = "client/public/audio/elevenlabs/", va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  const el = JSON.parse(fs.readFileSync(dir + "pack.json", "utf8")) as AudioPackManifest;
  assert.equal(el.id, "elevenlabs"); assert.equal(el.name, "ElevenLabs"); assert.equal(el.extends, "vector-arcade");
  assert.deepEqual(AUDIO_PACKS, ["vector-arcade", "classic", "elevenlabs"], "offered in Controls → Audio → Pack and on the soundboard");
  // the downloaded files (SHA256SUMS of the sound lab); the *-original.wav reference files are not shipped
  const SHA: Record<string, string> = {
    "elevenlabs-wall-bounce-1.wav": "c9377362f2927f7a8223e2d963b086f7b04157a327c4e2f8db3906668181df35",
    "explosion-big-6s.wav": "fe69838304200463c7d808cae1431daba9f0c2b3136dcceede871f6d1a121bd9",
    "explosion-small-2.5s.wav": "dd66abecdd88d2bc5621af0786f63e521670a3e6a3534621e2cb1df98511232a",
    "shot-1.wav": "6638557d9b7163562cf2cca5099adb6421fb2a51a63ab0c8a0e658eeda870be3",
    "shot-2-high.wav": "8726c06e2f0ff13f6a813b963456b83792755b2813d75d97d5ec6cf5fa9838d3",
    "shot-3-low.wav": "51378a2fe8cea9c1c8fddc42e99e4452822fc5fe8f0bcd8f0d86ab9e129e6d38" };
  const sources = JSON.parse(fs.readFileSync(dir + "sources.json", "utf8")) as Record<string, { source: string; source_sha256: string; source_url: string; events: string[] }>;
  assert.deepEqual(Object.values(sources).map(s => [s.source, s.source_sha256]).sort(), Object.entries(SHA).sort());
  for (const s of Object.values(sources)) assert.equal(s.source_url, "https://play.xpilot.org/sound-lab/elevenlabs/" + s.source);
  assert.ok(!fs.readdirSync(dir).some(f => /original/.test(f)), "reference originals are not shipped");
  const used = new Set(Object.values(el.tokens).flatMap(t => t.srcs));
  assert.deepEqual([...used].sort(), Object.keys(sources).sort(), "every converted file is used by a token, and every used file has provenance");
  for (const src of used) for (const ext of ["ogg", "mp3"]) assert.ok(fs.statSync(dir + src.replace(/\.ogg$/, "." + ext)).size > 300, src + " " + ext);
  // the issue's mapping, on Vector Arcade's keys; shots play in turn (round-robin, in this order); ship.bounce is our own wall contact
  assert.deepEqual(Object.fromEntries(Object.entries(el.tokens).map(([k, t]) => [k, t.srcs])), {
    "weapon.fire": ["shot-1.ogg", "shot-2-high.ogg", "shot-3-low.ogg"], "ship.explode": ["explosion-big-6s.ogg"],
    "explode.cannon": ["explosion-small-2.5s.ogg"], "ship.wall_hit": ["elevenlabs-wall-bounce-1.ogg"], "ship.bounce": ["elevenlabs-wall-bounce-1.ogg"] });
  const strip = ({ srcs, gain, pitchJitter, gainJitter, ...rest }: AudioPackManifest["tokens"][string]) => rest;
  for (const [k, t] of Object.entries(el.tokens)) {
    assert.ok(va.tokens[k], k + " is a Vector Arcade key");
    assert.deepEqual(strip(t), strip(va.tokens[k]), k + ": bus, cooldown, priority, synth and explosion tail of the Vector Arcade token");
    assert.ok(t.gain! > 0); assert.equal(t.pitchJitter, 0, k + " plays as authored (the shot variants carry the pitch)");
  }
  const packs = { [va.id]: va, elevenlabs: el }, re = resolveAudioPack("elevenlabs", packs)!, rv = resolveAudioPack(va.id, packs)!;
  const OWN: Record<string, string> = { fire_shot: "weapon.fire", player_explosion: "ship.explode", nuke_explosion: "ship.explode", cannon_explosion: "explode.cannon",
    destroy_target: "explode.cannon", player_hit_wall: "ship.wall_hit", player_hit_player: "ship.wall_hit", player_hit_cannon: "ship.wall_hit",
    player_ran_over_player: "ship.wall_hit", player_bounced: "ship.bounce" };
  let played = 0;
  SERVER_SOUND_NAMES.forEach((n, id) => {
    const vt = serverSoundToken(id, rv), et = serverSoundToken(id, re);
    assert.equal(et, vt, n + ": same token as Vector Arcade");
    if (!vt) return; played++;
    assert.ok(re.tokens[et!].srcs.length, `${n}: Vector Arcade plays ${vt}, ElevenLabs must play something`);
    assert.deepEqual(re.tokens[et!].srcs, OWN[n] ? el.tokens[OWN[n]].srcs : rv.tokens[vt].srcs.map(s => "../vector-arcade/" + s), n + (OWN[n] ? " plays the ElevenLabs file" : " keeps the Vector Arcade samples"));
  });
  assert.ok(played > 70);
  const e = new AudioEngine({ enabled: false, muted: false, volume: 1 }, "https://x.org/join/audio/");
  assert.equal(e.resolveAssetUrl(re.tokens["weapon.fire"].srcs[2], re), `https://x.org/join/audio/elevenlabs/shot-3-low.ogg?v=${AUDIO_ASSET_VERSION}`);
  assert.equal(e.resolveAssetUrl(re.tokens["weapon.laser"].srcs[0], re), `https://x.org/join/audio/vector-arcade/weapon.laser.ogg?v=${AUDIO_ASSET_VERSION}`, "inherited token");
  const picked: (string | undefined)[] = []; e.setPack = p => { picked.push(p?.tokens["weapon.fire"].srcs[0]); };
  audioControls(e, packs, () => {}, () => {}).update({ pack: "elevenlabs" }); assert.deepEqual(picked, ["shot-1.ogg"], "choosing ElevenLabs applies its samples");
  const credits = fs.readFileSync(dir + "CREDITS.md", "utf8"), readme = fs.readFileSync("README.md", "utf8");
  for (const text of [credits, readme]) assert.ok(text.includes("Bjørn") && text.includes("ElevenLabs") && text.includes("elevenlabs.io") && /to be confirmed/.test(text), "credit and license note");
  assert.ok(readme.includes("client/public/audio/elevenlabs/"));
});

test("0.5.33 version and soundboard: one version everywhere; the soundboard can switch packs", () => {
  const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version, html = fs.readFileSync("client/public/index.html", "utf8");
  assert.equal(version, "0.5.33"); assert.equal(AUDIO_ASSET_VERSION, version);
  assert.equal(JSON.parse(fs.readFileSync("package-lock.json", "utf8")).version, version); assert.equal(JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages[""].version, version);
  assert.match(html, new RegExp(`<title>XPilot JS ${version.replace(/\./g, "\\.")}</title>`)); assert.match(html, new RegExp(`js ${version.replace(/\./g, "\\.")}</span>`));
  assert.match(fs.readFileSync("client/public/soundboard.html", "utf8"), /<select id="pack"/);
  assert.match(fs.readFileSync("client/src/soundboard.ts", "utf8"), /AUDIO_PACKS/);
});
test("audio stems: a stem load resolving after stopStems() (leave) never starts playback", async () => {
  const g = globalThis as any, saved = { AC: g.AudioContext, fetch: g.fetch }, started: any[] = []; let release!: () => void;
  const gate = new Promise<void>(r => { release = r; }), node = (x = {}) => ({ connect() {}, disconnect() {}, ...x });
  g.AudioContext = class { currentTime = 0; state = "running"; destination = node(); createGain() { return node({ gain: { value: 1, setTargetAtTime() {} } }); }
    createBufferSource() { return node({ start() { started.push(this); }, stop() {} }); } decodeAudioData(a: any) { return Promise.resolve({ a }); } };
  g.fetch = () => gate.then(() => ({ arrayBuffer: () => Promise.resolve(1) }));
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/"); e.unlock();
    e.setPack({ id: "a", name: "a", stems: { bed: { src: "bed.ogg" } }, tokens: {} }); e.stopStems();
    release(); await new Promise(r => setTimeout(r, 5));
    assert.equal(started.length, 0); assert.equal((e as any).stems.length, 0);
  } finally { g.AudioContext = saved.AC; g.fetch = saved.fetch; }
});

test("audio engine: opt-in gate (no AudioContext, no fetches), runtime toggle, one continuous thrust voice", () => {
  const g = globalThis as any, saved = { AC: g.AudioContext, fetch: g.fetch }, created: any[] = [], starts: any[] = [], fetched: string[] = [], closes: number[] = [];
  const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime() {}, setTargetAtTime(v: number) { this.value = v; }, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = (extra: any = {}) => ({ connect() {}, disconnect() { (this as any).off = true; }, ...extra });
  const source = (extra: any = {}) => node({ start(t?: number) { starts.push(this); }, stop() { (this as any).stopped = true; }, ...extra });
  g.AudioContext = class { currentTime = 0; state = "running"; sampleRate = 48000; destination = node(); constructor() { created.push(this); }
    createGain() { return node({ gain: param() }); }
    createOscillator() { return source({ type: "sine", frequency: param() }); }
    createBiquadFilter() { return node({ type: "lowpass", frequency: param(), Q: param() }); }
    createBufferSource() { return source({ playbackRate: param(), loop: false, buffer: null }); }
    createBuffer(_ch: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    decodeAudioData(a: any) { return Promise.resolve({ a }); }
    close() { this.state = "closed"; closes.push(this); return Promise.resolve(); } resume() { return Promise.resolve(); } };
  g.fetch = (u: string) => { fetched.push(u); return Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }); };
  try {
    const e = new AudioEngine({ enabled: false, muted: false, volume: 0.7 }, "https://x.org/audio/");
    e.unlock(); e.play("weapon.fire"); e.setThrust(true);
    assert.equal(created.length, 0, "disabled: unlock/play/thrust construct no AudioContext");
    e.setPack({ id: "a", name: "a", tokens: { "weapon.fire": { srcs: ["f.ogg"], bus: "world" } } });
    assert.deepEqual(fetched, [], "disabled: no pack assets fetched");
    e.setPrefs({ enabled: true, muted: false, volume: 0.7 }); e.unlock();
    assert.equal(created.length, 1, "enabling creates the context on the next gesture");
    assert.equal(e.thrustActive(), true, "held thrust starts as soon as the engine is armed");
    const n = starts.length; e.setThrust(true); e.setThrust(true);
    assert.equal(starts.length, n, "sustained thrust keeps exactly one voice");
    e.setThrust(false); assert.equal(e.thrustActive(), false, "release stops it");
    e.setThrust(true); assert.equal(e.thrustActive(), true);
    e.setPrefs({ enabled: true, muted: true, volume: 0.7 }); assert.equal(e.thrustActive(), false, "mute stops the voice");
    e.setPrefs({ enabled: true, muted: false, volume: 0.7 }); assert.equal(e.thrustActive(), true, "unmute resumes while held");
    e.setThrust(false);
    e.setPrefs({ enabled: false, muted: false, volume: 0.7 });
    assert.equal(e.ctx, null, "runtime disable closes the context"); assert.equal(closes.length, 1);
  } finally { g.AudioContext = saved.AC; g.fetch = saved.fetch; }
});

test("audio pack: Soundza samples are the default (every src has an .ogg + .mp3 twin on disk, synth fallback kept), format by canPlayType", () => {
  const dir = "client/public/audio/vector-arcade/", va = JSON.parse(fs.readFileSync(dir + "pack.json", "utf8")) as AudioPackManifest;
  for (const [name, t] of Object.entries(va.tokens)) {
    assert.ok(t.srcs.length > 0, `${name} uses pack samples`); assert.ok(t.synth, `${name} keeps its synth fallback`);
    for (const src of t.srcs) for (const f of [src, assetName(src, false)]) assert.ok(fs.existsSync(dir + f), `${f} exists`);
  }
  assert.ok(fs.existsSync(dir + "CREDITS.md")); assert.match(fs.readFileSync(dir + "CREDITS.md", "utf8"), /NOT covered by the repository's GPL/);
  assert.deepEqual(va.tokens["weapon.fire"].srcs, ["weapon.fire.1.ogg", "weapon.fire.2.ogg"], "darker fire variant 3 dropped");
  assert.deepEqual(va.tokens["ship.thrust"].srcs, ["ship.thrust.loop.ogg"]);
  for (const t of Object.values(va.tokens)) assert.ok((t.gain ?? 1) <= 1.5, "no jarring gains (loudness is normalized in the files; gains compensate)");
  assert.equal(assetName("a.ogg", true), "a.ogg"); assert.equal(assetName("a.ogg", false), "a.mp3"); assert.equal(assetName("a.wav", false), "a.wav");
  const g = globalThis as any, saved = g.Audio;
  try {
    assert.equal(opusSupported(), true, "headless keeps ogg");
    g.Audio = class { canPlayType(t: string) { return /opus/.test(t) ? "" : "maybe"; } }; assert.equal(opusSupported(), false, "Safari: no Ogg Opus → mp3");
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/"); assert.equal(e.opus, false);
    assert.equal(e.resolveAssetUrl("weapon.fire.1.ogg", va), "https://x.org/audio/vector-arcade/weapon.fire.1.mp3?v=0.5.33");
    g.Audio = class { canPlayType() { return "probably"; } }; assert.equal(new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/").opus, true);
  } finally { g.Audio = saved; }
});

test("audio engine: thrust uses the pack loop (looping buffer, one voice, upgrades from synth once decoded); play() never one-shots the loop", async () => {
  const g = globalThis as any, saved = { AC: g.AudioContext, fetch: g.fetch }, fetched: string[] = [], bufSrc: any[] = [];
  const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = (extra: any = {}) => ({ connect() {}, disconnect() {}, ...extra });
  const source = (extra: any = {}) => node({ start() {}, stop() { (this as any).stopped = true; }, ...extra });
  g.AudioContext = class { currentTime = 0; state = "running"; sampleRate = 48000; destination = node();
    createGain() { return node({ gain: param() }); } createOscillator() { return source({ type: "sine", frequency: param() }); }
    createBiquadFilter() { return node({ type: "lowpass", frequency: param(), Q: param() }); }
    createBufferSource() { const s = source({ playbackRate: param(), loop: false, buffer: null }); bufSrc.push(s); return s; }
    createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    decodeAudioData(a: any) { return Promise.resolve({ decoded: a }); } close() { return Promise.resolve(); } resume() { return Promise.resolve(); } };
  g.fetch = (u: string) => { fetched.push(u); return Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }); };
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/"); e.opus = false;
    e.setPack({ id: "p", name: "p", tokens: { "ship.thrust": { srcs: ["t.loop.ogg"], bus: "world", gain: 0.3, synth: { wave: "sawtooth", freq: 70, dur: 0.12 } } } });
    e.unlock(); e.setThrust(true);
    assert.equal(e.thrustActive(), true, "synth voice drones until the loop decodes"); assert.deepEqual(fetched, ["https://x.org/audio/p/t.loop.mp3?v=0.5.33"]);
    const synthVoiceBufSrc = bufSrc.length; await new Promise(r => setTimeout(r, 5));
    const loop = bufSrc.slice(synthVoiceBufSrc).find(s => s.loop); assert.ok(loop, "upgraded to the looping sample buffer"); assert.deepEqual(loop.buffer, { decoded: new ArrayBuffer(8) });
    assert.equal(e.thrustActive(), true); const n = bufSrc.length; e.setThrust(true); assert.equal(bufSrc.length, n, "still one voice");
    e.play("ship.thrust"); assert.equal(bufSrc.length, n, "the loop is never one-shotted");
    e.setThrust(false); assert.equal(e.thrustActive(), false);
    // a loop that fails to load must not restart the running synth voice
    g.fetch = () => Promise.reject(new Error("404")); const e2 = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/");
    e2.setPack({ id: "q", name: "q", tokens: { "ship.thrust": { srcs: ["bad.ogg"], bus: "world", synth: { wave: "sawtooth", freq: 70, dur: 0.12 } } } });
    e2.unlock(); e2.setThrust(true); const voice = (e2 as any).thrustVoice; await new Promise(r => setTimeout(r, 5));
    assert.equal((e2 as any).thrustVoice, voice, "failed load leaves the synth voice untouched"); assert.equal(e2.thrustActive(), true);
  } finally { g.AudioContext = saved.AC; g.fetch = saved.fetch; }
});

test("ship tuning: bank swap between Setting 1 and Setting 2; picking the active bank is a no-op", () => {
  const t = defaultTuning();
  assert.equal(pickBank(t, false).tuning, t);
  const two = pickBank(t, true).tuning;
  assert.equal(two.alt, true); assert.equal(two.power, 35);
  assert.equal(pickBank(two, true).tuning, two);
  assert.equal(pickBank(two, false).tuning.alt, false);
});

test("ship tuning HUD strip: full labels and live keycaps", () => {
  assert.deepEqual(TUNE_SPECS.map(s => s.label), ["Thrust power", "Turn speed", "Turn resistance"]);
  const kc = tuneKeycaps(BINDINGS);
  assert.equal(kc.swap, "Esc");
  assert.deepEqual(kc.power, ["Shift −", "Shift ="]); assert.deepEqual(kc.turnspeed, ["−", "="]); assert.deepEqual(kc.turnresistance, ["", ""]);
  assert.equal(tuneKeycaps(applyBindings(BINDINGS, { Escape: [], KeyY: [KEY.SWAP_SETTINGS] })).swap, "Y");
  assert.equal(tuneKeycaps(applyBindings(BINDINGS, { Escape: [], Equal: [KEY.SWAP_SETTINGS] })).swap, "Ctrl =");
});

test("ship tuning strip: compact rule keeps <, bar, value and > inside the 768px strip", () => {
  const css = fs.readFileSync(new URL("../client/public/app.css", import.meta.url), "utf8");
  const media = css.match(/@media \(max-width:900px\) \{\n  #tune \.trow \{([^}]*)\}([\s\S]*?)\n\}/);
  assert.ok(media, "#tune needs a ≤900px compact rule");
  assert.match(media[2], /#tune \.trow \.tkc \{ display:none; \}/);
  const tracks = media[1].match(/grid-template-columns:([^;]+);/)![1].split(/ (?![^(]*\))/);
  const min = tracks.reduce((n, t) => n + Number((t.match(/^minmax\((\d+)px/) ?? t.match(/^(\d+)px/))![1]), 0);
  const gap = Number(media[1].match(/gap:(\d+)px/)![1]);
  const inner = (768 - 288 - 244) - 2 * 6 - 2;   // #tune width at 768px, less #tunerows padding and border
  assert.equal(tracks.length, 5);
  assert.ok(min + gap * (tracks.length - 1) <= inner, `${min}+gaps must fit ${inner}px`);
});

test("ship tuning strip auto-hide: 5000ms after poke, held while hovered or dragging", () => {
  let now = 0; const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const tick = (ms: number) => { now += ms; for (const t of timers) if (t.live && t.at <= now) { t.live = false; t.fn(); } };
  const seen: boolean[] = [];
  const v = new TuneVisibility(on => seen.push(on), (fn, ms) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; });
  assert.equal(TUNE_AUTO_HIDE_MS, 5000);
  v.poke(); assert.equal(v.shown, true);
  tick(4999); assert.equal(v.shown, true);
  v.poke(); tick(4999); assert.equal(v.shown, true, "an adjust or swap restarts the countdown");
  tick(1); assert.equal(v.shown, false);
  v.poke(); v.setHover(true); tick(20000); assert.equal(v.shown, true);
  v.setDrag(true); v.setHover(false); tick(20000); assert.equal(v.shown, true);
  v.setDrag(false); tick(4999); assert.equal(v.shown, true); tick(1); assert.equal(v.shown, false);
  assert.deepEqual(seen, [true, false, true, false]);
});

test("focused native controls keep their keys: no game keydown/keyup, but F9 mute and Esc dismiss still work", () => {
  const range = { tagName: "INPUT", type: "range" }, check = { tagName: "input", type: "checkbox" };
  const select = { tagName: "SELECT" }, button = { tagName: "button" }, text = { tagName: "INPUT", type: "text" };
  for (const el of [range, check, select, button]) {
    assert.equal(isControlTarget(el), true);
    const focus = keyFocus([el, el]);
    assert.equal(focus, "control");
    assert.equal(shouldIgnoreGameKey(focus, "keydown"), "ignore", "ArrowRight on range / Space on checkbox stay native");
    assert.equal(shouldIgnoreGameKey(focus, "keyup"), "release", "keyup only drops held bits, never preventDefault");
    assert.ok(isMuteShortcut({ code: "F9" }, focus === "typing"), "F9 still mutes");
    assert.equal(helpGesture({ key: "Escape" }, focus === "typing"), "dismiss", "Esc still closes #helpbox");
  }
  assert.equal(isControlTarget(text), false); assert.equal(isControlTarget(null), false);
  assert.equal(keyFocus([text, range]), "typing", "a text field beats a control");
  assert.equal(keyFocus([{ tagName: "canvas" }, null]), "game");
  assert.equal(keyFocus([button, button], true), "typing", "hud.talk");
  assert.equal(shouldIgnoreGameKey("game", "keydown"), "handle"); assert.equal(shouldIgnoreGameKey("game", "keyup"), "handle");
  assert.equal(shouldIgnoreGameKey("typing", "keydown"), "ignore");
  assert.ok(!isMuteShortcut({ code: "F9" }, keyFocus([text, text]) === "typing"), "text field suppresses F9");
  assert.ok(!isMuteShortcut({ code: "F9" }, keyFocus([null], true) === "typing"), "chat suppresses F9");
  assert.equal(helpGesture({ key: "Escape" }, keyFocus([text, text]) === "typing"), null);
});

test("active chat (hud.talk) beats a focused control: Enter/Escape/typing route to chat; inactive chat leaves controls native", () => {
  const els = [{ tagName: "INPUT", type: "range" }, { tagName: "input", type: "checkbox" }, { tagName: "SELECT" }, { tagName: "button" }];
  for (const el of els) {
    const focus = keyFocus([el, el]);
    assert.equal(chatKey(focus, true, "Enter", 3), "submit", "Enter submits chat, not the focused button");
    assert.equal(chatKey(focus, true, "Escape", 3), "cancel");
    assert.equal(chatKey(focus, true, "Backspace", 3), "erase");
    assert.equal(chatKey(focus, true, " ", 3), "type", "Space types, never toggles the mute button/checkbox");
    assert.equal(chatKey(focus, true, "a", 79), "swallow", "79-char cap");
    assert.equal(chatKey(focus, true, "ArrowRight", 3), "swallow", "slider does not move while chatting");
    for (const key of ["Enter", "Escape", " ", "ArrowRight"]) assert.equal(chatKey(focus, false, key), null, "chat inactive: native");
    assert.equal(shouldIgnoreGameKey(focus, "keydown"), "ignore");
    assert.ok(isMuteShortcut({ code: "F9" }, false)); assert.equal(helpGesture({ key: "Escape" }, false), "dismiss");
  }
  const text = { tagName: "INPUT", type: "text" };
  assert.equal(keyFocus([text, text]), "typing", "a real text field is still DOM typing");
  assert.equal(chatKey(keyFocus([text, text]), true, "Enter"), null, "chat never hijacks a text field");
  assert.equal(chatKey(keyFocus([{ tagName: "canvas" }, null]), true, "x", 0), "type");
});

test("audio combat SFX: every trigger, baseline/reset silence, rate limit + per-frame cap, PKT_AUDIO dedup both ways, pack tokens", () => {
  const me = (o: object = {}) => ({ x: 500, y: 500, vx: 0, vy: 0, fuelSum: 100, viewW: 512, viewH: 512, ...o }) as unknown as Frame["self"];
  const fr = (o: Partial<Frame> = {}) => ({ self: me(), ships: [{ id: 7, shield: false, eshield: false }], fastshots: [], debris: [], lasers: [],
    missiles: [], wreckage: [], damaged: 0, thrustTime: null, ...o }) as unknown as Frame;
  const run = (prev: Frame | null, curr: Frame, st = createCombatSfxState(), t = 1000) => {
    const seeded = deriveCombatSignals(null, prev ?? curr, 7, st, t - 1000).state; return deriveCombatSignals(prev, curr, 7, seeded, t); };
  const toks = (r: { tokens: { token: string }[] }) => r.tokens.map(x => x.token);
  const base = fr();
  assert.deepEqual(toks(deriveCombatSignals(null, fr({ damaged: 3 }), 7, createCombatSfxState(), 0)), [], "first frame seeds only");
  assert.deepEqual(toks(deriveCombatSignals(base, fr({ self: null }), 7, createCombatSfxState(), 0)), [], "post-reset first delta is silent");
  assert.deepEqual(toks(run(base, fr())), [], "steady state");
  const shot = { type: 0, pts: Uint8Array.of(250, 250) }, far = { x: 3000, y: 3000, len: 1, dir: 0 };
  assert.deepEqual(toks(run(base, fr({ fastshots: [shot] }))), ["weapon.fire"]);
  assert.deepEqual(toks(run(base, fr({ missiles: [far], lasers: [{ ...far, color: 1 }] }))), [], "distant enemy fire");
  assert.deepEqual(toks(run(base, fr({ thrustTime: [5, 10] }))), [], "thrust is a continuous voice, never a capped combat token");
  assert.deepEqual(toks(run(base, fr({ self: me({ fuelSum: 99, vx: 2 }) }))), [], "fuel delta / PKT_THRUSTTIME no longer gate thrust");
  assert.deepEqual(toks(run(base, fr({ self: null }))), ["ship.explode"]);
  assert.deepEqual(toks(run(base, fr({ wreckage: [{ x: 510, y: 500, type: 0, size: 1, rot: 0 }] }))), ["ship.explode"]);
  const burst = fr({ debris: [{ type: 0, pts: new Uint8Array(40).fill(250) }] });
  assert.deepEqual(toks(run(base, burst)), [], "a spark burst alone is not an explosion (thrust exhaust sparks)"); assert.deepEqual(toks(run(burst, burst)), [], "persisting debris");
  assert.deepEqual(toks(run(base, fr({ debris: burst.debris, wreckage: [{ x: 510, y: 500, type: 0, size: 1, rot: 0 }] }))), ["ship.explode"], "sparks + a new wreck still explode");
  assert.deepEqual(toks(run(base, fr({ ships: [{ id: 7, eshield: true }] as Frame["ships"] }))), ["ship.shield"]);
  assert.deepEqual(toks(run(base, fr({ ships: [{ id: 3, shield: true }] as Frame["ships"] }))), [], "someone else's shield");
  assert.deepEqual(toks(run(base, fr({ damaged: 2 }))), ["ship.wall_hit"]);
  assert.deepEqual(toks(run(base, fr({ self: me({ vx: -8 }) }))), ["ship.bounce"]);
  assert.deepEqual(toks(run(base, fr({ self: me({ x: 900, vx: -8 }) }))), [], "teleport is not a bounce");
  // cap + priority: four triggers at once → the top three; the next one waits for its per-token interval
  const all = fr({ self: me({ vx: 8, fuelSum: 50 }), thrustTime: [1, 1], fastshots: [shot], ships: [{ id: 7, shield: true }] as Frame["ships"], damaged: 1, wreckage: [{ x: 500, y: 500, type: 0, size: 1, rot: 0 }] });
  const r1 = run(base, all); assert.equal(MAX_COMBAT_TOKENS_PER_FRAME, 3); assert.deepEqual(toks(r1), ["ship.explode", "ship.shield", "weapon.fire"], "0.5.23: wall_hit suppressed on an explosion frame");
  assert.deepEqual(toks(deriveCombatSignals(base, all, 7, r1.state, 1010)), [], "weapon.fire already played in r1 (0.5.23: it took the slot wall_hit lost), so its min interval holds it");
  // PKT_AUDIO dedup, both directions; item.pickup goes through the same gate
  const st = run(base, base).state;
  assert.equal(combatGate(st, null, 1000, "server"), false); assert.deepEqual(st.server, {}, "unmapped type leaves state clean");
  assert.equal(combatGate(st, "weapon.fire", 1000, "server"), true);
  assert.deepEqual(toks(deriveCombatSignals(base, fr({ fastshots: [shot] }), 7, st, 1000 + PKT_AUDIO_DEDUP_MS - 1)), [], "server suppresses derived");
  assert.deepEqual(toks(deriveCombatSignals(base, fr({ fastshots: [shot] }), 7, st, 1000 + PKT_AUDIO_DEDUP_MS)), [], "0.5.24: once the server sends audio, the shot guess is retired");
  const d = deriveCombatSignals(base, fr({ fastshots: [shot] }), 7, { ...createCombatSfxState(), seeded: true }, 1000); assert.deepEqual(toks(d), ["weapon.fire"]);
  assert.equal(combatGate(d.state, "weapon.fire", 1050, "server"), false, "derived suppresses a late server echo");
  assert.equal(combatGate(d.state, "weapon.fire", 1000 + PKT_AUDIO_DEDUP_MS, "server"), true);
  assert.equal(combatGate(d.state, "item.pickup", 2000, "derived"), true); assert.equal(combatGate(d.state, "item.pickup", 2010, "derived"), false);
  assert.equal(combatGate(createCombatSfxState(), "item.pickup", 0, "derived"), false, "reset (leave / map change): nothing until a new baseline");
  // team fastshot: type carries the DEBRIS_TYPES (128) team offset; 1024x768 view = 12 areas, area 6 + (0,128) is self
  const wide = fr({ self: me({ viewW: 1024, viewH: 768 }) });
  assert.deepEqual(toks(run(wide, fr({ self: me({ viewW: 1024, viewH: 768 }), fastshots: [{ type: 134, pts: Uint8Array.of(0, 128) }] }))), ["weapon.fire"], "team fastshot at self");
  assert.deepEqual(toks(run(wide, fr({ self: me({ viewW: 1024, viewH: 768 }), fastshots: [{ type: 128, pts: Uint8Array.of(0, 0) }] }))), [], "distant team fastshot");
  // queued pickup: same cap + priority as frame-derived tokens; alone it plays once; reset drops it
  const seededAt = (t: number) => ({ ...deriveCombatSignals(null, base, 7, createCombatSfxState(), t).state, pickup: true });
  const capped = deriveCombatSignals(base, all, 7, seededAt(0), 1000);
  assert.deepEqual(toks(capped), ["item.pickup"], "0.5.23: a pickup frame plays only the pickup cue"); assert.equal(capped.state.pickup, undefined);
  const alone = deriveCombatSignals(base, base, 7, seededAt(0), 1000); assert.deepEqual(toks(alone), ["item.pickup"], "pickup alone plays");
  assert.deepEqual(toks(deriveCombatSignals(base, base, 7, alone.state, 2000)), [], "consumed: next steady frame is silent");
  const reset = { ...createCombatSfxState(), pickup: true }, r0 = deriveCombatSignals(null, base, 7, reset, 0);
  assert.deepEqual(toks(r0), []); assert.deepEqual(toks(deriveCombatSignals(base, base, 7, r0.state, 1000)), [], "stale pickup cleared by reset + seeding");
  assert.equal(createCombatSfxState().pickup, undefined, "leave() / onMap reset starts with no queued pickup");
  const va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  for (const t of COMBAT_TOKENS) assert.ok(va.tokens[t]?.synth, `${t} in vector-arcade`);
});

test("0.5.23 death/explosion: ship.wall_hit is suppressed on a frame that also plays ship.explode, but still plays on its own", () => {
  const me = (o: object = {}) => ({ x: 500, y: 500, vx: 0, vy: 0, fuelSum: 100, viewW: 512, viewH: 512, ...o }) as unknown as Frame["self"];
  const fr = (o: Partial<Frame> = {}) => ({ self: me(), ships: [], fastshots: [], debris: [], lasers: [], missiles: [], wreckage: [], damaged: 0, thrustTime: null, ...o }) as unknown as Frame;
  const run = (prev: Frame, curr: Frame) => deriveCombatSignals(prev, curr, 7, deriveCombatSignals(null, prev, 7, createCombatSfxState(), 0).state, 1000).tokens.map(x => x.token);
  const base = fr();
  assert.deepEqual(run(base, fr({ self: null, damaged: 3 })), ["ship.explode"], "death + damage: explosion only");
  assert.deepEqual(run(base, fr({ self: me({ vx: -9 }), wreckage: [{ x: 510, y: 500, type: 0, size: 1, rot: 0 }] })), ["ship.explode"], "nearby wreck + velocity jolt: explosion only");
  assert.deepEqual(run(base, fr({ self: me({ vx: -9 }) })), ["ship.bounce"], "a real wall bounce plays the spring cue");
  assert.deepEqual(run(base, fr({ damaged: 2 })), ["ship.wall_hit"]);
});

test("ship bounce plays one spring cue when server and client detect the same impact", () => {
  const pack = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  const bounce = serverSoundToken(SERVER_SOUND_NAMES.indexOf("player_bounced"), pack);
  assert.equal(bounce, "ship.bounce");
  assert.equal(serverSoundToken(SERVER_SOUND_NAMES.indexOf("player_hit_player"), pack), "ship.wall_hit");

  const self = { x: 500, y: 500, vx: 8, vy: 0, viewW: 512, viewH: 512 };
  const before = { self, ships: [], fastshots: [], missiles: [], debris: [], lasers: [], wreckage: [], damaged: 0 } as Frame;
  const after = { ...before, self: { ...self, x: 502, vx: -8 } } as Frame;
  const seed = () => deriveCombatSignals(null, before, 7, createCombatSfxState(), 0).state;
  const clientFirst = deriveCombatSignals(before, after, 7, seed(), 1000);
  assert.deepEqual(clientFirst.tokens.map(({ token }) => token), ["ship.bounce"]);
  assert.equal(combatGate(clientFirst.state, bounce, 1050, "server"), false);

  const serverFirst = seed();
  assert.equal(combatGate(serverFirst, bounce, 1000, "server"), true);
  assert.deepEqual(deriveCombatSignals(before, after, 7, serverFirst, 1050).tokens, []);
});

test("resting ship contact stays silent for ten seconds of full-volume bounce packets", () => {
  const ship = (vx: number) => ({ x: 500, y: 500, vx, vy: 0, viewW: 512, viewH: 512 });
  const frame = (vx: number) => ({ self: ship(vx), ships: [], fastshots: [], missiles: [], debris: [], lasers: [], wreckage: [], damaged: 0 }) as Frame;
  let previous = frame(0);
  let state = deriveCombatSignals(null, previous, 7, createCombatSfxState(), 0).state;
  const sounds: string[] = [];
  for (let index = 1; index <= 100; index++) {
    const now = index * 100;
    const current = frame(index % 2 ? 0.15 : -0.15);
    const contact = serverShipContact(state, "player_bounced", 100, "ship.bounce", previous, previous, now);
    if (contact) sounds.push(contact.token);
    const derived = deriveCombatSignals(previous, current, 7, state, now + 10);
    sounds.push(...derived.tokens.map(({ token }) => token));
    previous = current;
    state = derived.state;
  }
  assert.deepEqual(sounds, []);
});

test("ship contact uses the next frame, scales real impacts, and consumes repeats for 400 ms", () => {
  const frame = (vx: number) => ({
    self: { x: 500, y: 500, vx, vy: 0, viewW: 512, viewH: 512 },
    ships: [], fastshots: [], missiles: [], debris: [], lasers: [], wreckage: [], damaged: 0, recvAt: 1040,
  }) as Frame;
  const impulse = (vx: number) => {
    const before = frame(vx), after = frame(-vx);
    const initial = deriveCombatSignals(null, before, 7, createCombatSfxState(), 0).state;
    assert.equal(serverShipContact(initial, "player_bounced", 60, "ship.bounce", before, after, 990), undefined, "remote contact keeps server scaling");
    assert.equal(serverShipContact(initial, "player_bounced", 100, "ship.bounce", before, before, 1000), null, "packet arrives before the frame");
    const impact = deriveCombatSignals(before, after, 7, initial, 1040);
    assert.equal(impact.tokens.length, 1);
    assert.equal(impact.tokens[0]?.token, "ship.bounce");
    const nextContactFrame = { ...after, recvAt: 1250 };
    assert.equal(serverShipContact(impact.state, "player_hit_wall", 100, "ship.wall_hit", before, nextContactFrame, 1250), null, "the contact cooldown covers a repeat after the dedup window");
    assert.equal(serverShipContact(impact.state, "player_bounced", 100, "ship.bounce", before, after, 1500), null, "a stale frame cannot authorize another voice");
    const fresh = seedForContact(before);
    assert.deepEqual(serverShipContact(fresh, "player_bounced", 100, "ship.bounce", before, after, 1060), impact.tokens[0], "a packet after a fresh impact uses the same gain");
    return impact.tokens[0]!.scale!;
  };
  const seedForContact = (before: Frame) => deriveCombatSignals(null, before, 7, createCombatSfxState(), 0).state;
  const slow = impulse(5), fast = impulse(10);
  assert.ok(slow > 0 && slow < fast && fast <= 1);
});

test("0.5.23 item pickup: plays only the pickup cue, and nothing else for 250 ms after", () => {
  const me = (o: object = {}) => ({ x: 500, y: 500, vx: 0, vy: 0, fuelSum: 100, viewW: 512, viewH: 512, ...o }) as unknown as Frame["self"];
  const fr = (o: Partial<Frame> = {}) => ({ self: me(), ships: [], fastshots: [], debris: [], lasers: [], missiles: [], wreckage: [], damaged: 0, thrustTime: null, ...o }) as unknown as Frame;
  const toks = (r: { tokens: { token: string }[] }) => r.tokens.map(x => x.token);
  const base = fr(), shot = { type: 0, pts: Uint8Array.of(250, 250) };
  let st = deriveCombatSignals(null, base, 7, createCombatSfxState(), 0).state;
  st = { ...st, pickup: true };
  const noisy = fr({ fastshots: [shot], damaged: 2, self: me({ vx: -9 }) });
  const r = deriveCombatSignals(base, noisy, 7, st, 1000);
  assert.deepEqual(toks(r), ["item.pickup"], "pickup frame: only the pickup blip");
  const r2 = deriveCombatSignals(noisy, fr({ fastshots: [shot], damaged: 4, self: me({ vx: 9 }) }), 7, r.state, 1100);
  assert.deepEqual(toks(r2), [], "within 250 ms after the pickup: other cues stay quiet");
  const r3 = deriveCombatSignals(noisy, fr({ damaged: 5 }), 7, r2.state, 1300);
  assert.deepEqual(toks(r3), ["ship.bounce"], "after the quiet window, the bounce cue returns");
  const sg = { ...createCombatSfxState(), seeded: true, pickupAt: 1000 };
  assert.equal(combatGate(sg, "weapon.fire", 1100, "server"), false, "server PKT_AUDIO cues are quieted too");
  assert.equal(combatGate({ ...createCombatSfxState(), seeded: true, pickupAt: 1000 }, "weapon.fire", 1300, "server"), true);
});

test("0.5.23 tractor beam: beamLevel reads tractor-flagged PKT_CONNECTOR lines, ignores the ball connector, louder when our ship is involved", () => {
  const self = { x: 500, y: 500, viewW: 512, viewH: 512 } as unknown as Frame["self"];
  assert.deepEqual(beamLevel({ connector: [], self }), { active: false, own: false, level: 0 });
  assert.equal(beamLevel({ connector: [[100, 100, 200, 200, 0]], self }).active, false, "ball connector (flag 0) is not a beam");
  const own = beamLevel({ connector: [[505, 498, 300, 300, 1], [498, 506, 300, 300, 1], [503, 503, 300, 300, 1]], self });
  assert.equal(own.active, true); assert.equal(own.own, true); assert.equal(own.level, 1);
  const other = beamLevel({ connector: [[100, 100, 150, 150, 1]], self });
  assert.equal(other.active, true); assert.equal(other.own, false); assert.ok(other.level > 0 && other.level < 0.5, "elsewhere: quieter");
  assert.equal(beamLevel({ connector: [[100, 100, 150, 150, 1]], self: null }).active, true, "dead / no self: still audible quietly");
});

test("0.5.23 tractor beam voice: starts once, keeps running while the beam stays continuous (incl. a one-frame gap), stops after it ends; silent when off or muted", async () => {
  const g = globalThis as any, saved = { AC: g.AudioContext, fetch: g.fetch }, srcs: any[] = [];
  const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime(v: number) { this.value = v; }, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime(v: number) { this.value = v; } });
  const node = (extra: any = {}) => ({ connect() {}, disconnect() {}, ...extra });
  g.AudioContext = class { currentTime = 0; state = "running"; sampleRate = 48000; destination = node();
    createGain() { return node({ gain: param() }); } createOscillator() { const s = node({ type: "sine", frequency: param(), start() { srcs.push(this); }, stop() {} }); return s; }
    createBiquadFilter() { return node({ type: "lowpass", frequency: param(), Q: param() }); }
    createBufferSource() { const s = node({ playbackRate: param(), loop: false, buffer: null, start() { srcs.push(this); }, stop() {} }); return s; }
    createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    decodeAudioData() { return Promise.resolve({}); } close() { return Promise.resolve(); } resume() { return Promise.resolve(); } };
  g.fetch = () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
  const on = { active: true, own: true, level: 1 }, off = { active: false, own: false, level: 0 }, wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/");
    e.setPack({ id: "p", name: "p", tokens: {} }); e.unlock();
    e.setBeam(on); assert.equal(e.beamActive(), true); assert.equal(e.beamStartCount(), 1);
    for (let i = 0; i < 20; i++) e.setBeam(on);
    assert.equal(e.beamStartCount(), 1, "continuous beam: no restart");
    e.setBeam(off); e.setBeam(on); await wait(160);
    assert.equal(e.beamStartCount(), 1, "one missing frame does not restart the buzz"); assert.equal(e.beamActive(), true);
    e.setBeam(off); await wait(160);
    assert.equal(e.beamActive(), false, "stops after the beam ends");
    e.setBeam(on); assert.equal(e.beamStartCount(), 2, "a new beam starts a new voice");
    e.setBeam(off); await wait(160);
    const m = new AudioEngine({ enabled: true, muted: true, volume: 1 }, "https://x.org/audio/"); m.setPack({ id: "p", name: "p", tokens: {} }); m.unlock();
    m.setBeam(on); assert.equal(m.beamActive(), false, "F9 mute: no beam sound");
    const d = new AudioEngine({ enabled: false, muted: false, volume: 1 }, "https://x.org/audio/"); d.setPack({ id: "p", name: "p", tokens: {} }); d.unlock();
    d.setBeam(on); assert.equal(d.beamActive(), false, "sound off by default: no beam sound");
  } finally { g.AudioContext = saved.AC; g.fetch = saved.fetch; }
});

test("0.5.23 bouncing items: a velocity reversal is a bounce; steady motion is not; per-object and global rate limits; distance scaling", () => {
  const self = { x: 256, y: 256, viewW: 512, viewH: 512 } as unknown as Frame["self"];
  const F = (items: { x: number; y: number; type: number }[], mines: { x: number; y: number }[] = []) => ({ items, mines, balls: [], self });
  const bt = new BounceTracker();
  const ys = [100, 104, 108, 112, 108, 104, 100];   // moving down, then bouncing back up at the 4th step
  const hits = ys.map((y, i) => bt.update(F([{ x: 250, y, type: 3 }]), 1000 + i * 70).length);
  assert.deepEqual(hits, [0, 0, 0, 0, 1, 0, 0], "one bounce at the reversal");
  const bt2 = new BounceTracker(); let n = 0;
  for (let i = 0; i < 12; i++) n += bt2.update(F([{ x: 100 + i * 4, y: 100 + i * 3, type: 3 }]), 1000 + i * 70).length;
  assert.equal(n, 0, "straight-line motion never bounces");
  // repeated bounces of one object within 350 ms: only the first plays
  const bt3 = new BounceTracker(); const seq = [100, 106, 100, 106, 100, 106]; let m = 0;
  seq.forEach((y, i) => { m += bt3.update(F([{ x: 250, y, type: 3 }]), 1000 + i * 70).length; });
  assert.equal(m, 1, "per-object rate limit");
  // distance: near our ship louder than far away
  const near = new BounceTracker(), far = new BounceTracker(); let sn = 0, sf = 0;
  [100, 106, 112, 106].forEach((y, i) => { for (const b of near.update(F([{ x: 256, y: 250 + (y - 100), type: 1 }]), 1000 + i * 70)) sn = b.scale; });
  [10, 16, 22, 16].forEach((y, i) => { for (const b of far.update(F([{ x: 5, y, type: 1 }]), 1000 + i * 70)) sf = b.scale; });
  assert.ok(sn > sf && sf > 0, "quieter farther from our ship: " + sn + " vs " + sf);
  // mines bounce too
  const bm = new BounceTracker(); let k = 0;
  [100, 105, 110, 105].forEach((x, i) => { k += bm.update(F([], [{ x, y: 200 }]), 1000 + i * 70).length; });
  assert.equal(k, 1, "mine bounce");
});

test("0.5.23 assets: tractor loop, bounce tink, new pickup chime and big explosions exist with mp3 twins; audio URLs are cache-busted with the version", () => {
  const dir = "client/public/audio/vector-arcade/";
  for (const n of ["ship.tractor.loop", "item.bounce", "item.pickup", "ship.explode.1", "ship.explode.2"]) for (const ext of ["ogg", "mp3"]) assert.ok(fs.statSync(dir + n + "." + ext).size > 1000, n + "." + ext);
  for (const ext of ["ogg", "mp3"]) assert.ok(fs.statSync(dir + "ship.explode.1." + ext).size > 25_000, "big explosion " + ext);
  const pack = JSON.parse(fs.readFileSync(dir + "pack.json", "utf8"));
  assert.ok(pack.tokens["ship.tractor"] && pack.tokens["item.bounce"]);
  assert.equal(AUDIO_ASSET_VERSION, JSON.parse(fs.readFileSync("package.json", "utf8")).version);
  const e = new AudioEngine({ enabled: false, muted: false, volume: 1 }, "https://x.org/join/audio/");
  assert.match(e.resolveAssetUrl("ship.explode.1.ogg", { id: "vector-arcade" } as any), /ship\.explode\.1\.ogg\?v=0\.5\.33$/);
});

test("0.5.23 review fixes: bounce on-screen test is relative to our ship (world coords); fast bounces still match; pickup pending quiets server cues; quieted cues are remembered", () => {
  const self = { x: 3000, y: 2400, viewW: 512, viewH: 512 } as unknown as Frame["self"];
  const F = (items: { x: number; y: number; type: number }[]) => ({ items, mines: [], balls: [], self });
  const bt = new BounceTracker(); let n = 0;
  [2300, 2306, 2312, 2306].forEach((y, i) => { n += bt.update(F([{ x: 3010, y, type: 3 }]), 1000 + i * 70).length; });
  assert.equal(n, 1, "visible bounce far from the map origin still tinkles");
  const bt2 = new BounceTracker(); let m = 0;
  [100, 106, 112, 106].forEach((y, i) => { m += bt2.update(F([{ x: 3000, y, type: 3 }]), 1000 + i * 70).length; });
  assert.equal(m, 0, "an object near the map origin but off screen stays silent");
  const bf = new BounceTracker(); let k = 0;
  [2900, 2930, 2960, 2930, 2900].forEach((x, i) => { k += bf.update(F([{ x, y: 2400, type: 3 }]), 1000 + i * 70).length; });
  assert.equal(k, 1, "fast object (30 px/frame): reversal still matched");
  const pend: CombatSfxState = { ...createCombatSfxState(), seeded: true, pickupPending: true };
  assert.equal(combatGate(pend, "weapon.fire", 1000, "server"), false, "server cue between the pickup packet and the frame is quiet");
  const q: CombatSfxState = { ...createCombatSfxState(), seeded: true, pickupAt: 1000 };
  assert.equal(combatGate(q, "ship.wall_hit", 1200, "server"), false);
  assert.equal(combatGate(q, "ship.wall_hit", 1300, "derived"), false, "derived partner of a quieted server cue stays deduped after the window");
});

test("0.5.24 server sound events: 83 classic names; pack server map → tokens with DEFAULT_SERVER_MAP fallback; loops the client plays are silent", () => {
  assert.equal(SERVER_SOUND_NAMES.length, 83); assert.equal(SERVER_SOUND_NAMES[5], "player_explosion"); assert.equal(SERVER_SOUND_NAMES[80], "cannon_explosion"); assert.equal(SERVER_SOUND_NAMES[82], "asteroid_break");
  assert.equal(serverSoundToken(5), "ship.explode"); assert.equal(serverSoundToken(80), "explode.cannon"); assert.equal(serverSoundToken(30), "explode.small");
  assert.equal(serverSoundToken(37), "explode.small", "object explosion"); assert.equal(serverSoundToken(15), "item.pickup", "every *_pickup → item.pickup");
  for (const n of ["thrust", "tractor_beam", "pressor_beam", "start", "refuel"]) assert.equal(serverSoundToken(SERVER_SOUND_NAMES.indexOf(n)), null, n);
  assert.equal(serverSoundToken(83), null); assert.equal(serverSoundToken(-1), null);
  const pack = { server: { fire_shot: "custom.zap", player_explosion: null } };
  assert.equal(serverSoundToken(1, pack), "custom.zap"); assert.equal(serverSoundToken(5, pack), null, "a pack can silence an id"); assert.equal(serverSoundToken(80, pack), "explode.cannon", "missing names fall back");
  const va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  for (const [n, t] of Object.entries(va.server!)) { assert.ok(SERVER_SOUND_NAMES.includes(n), "unknown server name " + n); if (t) assert.ok(va.tokens[t], n + " → missing token " + t); }
  for (const [n, t] of Object.entries(DEFAULT_SERVER_MAP)) if (t) assert.ok(va.tokens[t], "default " + n + " → " + t);
  const child = resolveAudioPack("c", { [va.id]: va, c: { id: "c", name: "c", extends: va.id, tokens: {}, server: { fire_shot: null } } })!;
  assert.equal(child.server!.fire_shot, null); assert.equal(child.server!.player_explosion, "ship.explode", "server maps merge through extends");
});
test("0.5.24 dedupe: after any PKT_AUDIO the frame-diff shot/explosion/wall-hit guesses retire; shield and pickup stay; servers without audio keep them", () => {
  const me = (o: any = {}) => ({ x: 500, y: 500, vx: 0, vy: 0, viewW: 1024, viewH: 768, fuelSum: 500, fuelMax: 1000, lockId: -1, ...o });
  const fr = (o: any = {}) => ({ self: me(), ships: [], fastshots: [], debris: [], missiles: [], lasers: [], wreckage: [], damaged: 0, ...o }) as any;
  const base = fr(), dead = fr({ self: null });
  const legacy = deriveCombatSignals(base, dead, 7, { ...createCombatSfxState(), seeded: true }, 1000);
  assert.deepEqual(legacy.tokens.map(t => t.token), ["ship.explode"], "no server audio: frame-diff fallback");
  const st = { ...createCombatSfxState(), seeded: true }; combatGate(st, null, 900, "server");
  assert.equal(st.serverAudio, true, "even an unmapped id (e.g. start) marks the server as audio-capable");
  const r = deriveCombatSignals(base, dead, 7, st, 1000); assert.deepEqual(r.tokens, [], "server reports explosions: no guess"); assert.equal(r.state.serverAudio, true, "flag survives frames");
  assert.deepEqual(SERVER_COVERED_TOKENS.sort(), ["ship.explode", "ship.wall_hit", "weapon.fire"]);
  assert.equal(deriveCombatSignals(base, fr({ ships: [{ id: 7, x: 500, y: 500, shield: true }] }), 7, r.state, 1100).tokens[0]?.token, "ship.shield", "shield stays client-side");
  assert.deepEqual(createCombatSfxState().serverAudio, undefined, "reset on a new map/connection");
});
test("0.5.24 explosion size: the bigger the explosion the longer the tail and the deeper its low end; server volume scales within a kind", () => {
  const sh = explosionSize("ship"), ca = explosionSize("cannon"), sm = explosionSize("small");
  assert.ok(sh.tailSec >= 4 && sh.tailSec <= 6 && ca.tailSec >= 2 && ca.tailSec <= 3 && sm.tailSec >= 0.12 && sm.tailSec <= 0.22, [sh, ca, sm].map(x => x.tailSec).join());
  assert.ok(sh.lowHz < ca.lowHz && ca.lowHz < sm.lowHz, "bigger = lower"); assert.ok(sh.gain > ca.gain && ca.gain > sm.gain);
  const far = explosionSize("ship", 0.1); assert.ok(far.tailSec < sh.tailSec && far.tailSec >= 4); assert.equal(explosionSize("ship", NaN).tailSec, sh.tailSec);
  const va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest;
  assert.equal(va.tokens["ship.explode"].explosion, "ship"); assert.equal(va.tokens["explode.cannon"].explosion, "cannon"); assert.equal(va.tokens["explode.small"].explosion, "small");
  const dir = "client/public/audio/vector-arcade/";
  for (const n of ["explode.cannon.1", "explode.cannon.2", "explode.small.1", "explode.small.2", "item.bounce"]) for (const ext of ["ogg", "mp3"]) assert.ok(fs.statSync(dir + n + "." + ext).size > 800, n + "." + ext);
  assert.ok(fs.existsSync("tools/gen-explosion-kinds.py"));
});
test("0.5.24 request audio: PLAY asks for PKT_AUDIO only while effects are on; toggling sends REQUEST_AUDIO mid-game", () => {
  const src = fs.readFileSync("client/src/net/classic.ts", "utf8");
  assert.match(src, /REQUEST_AUDIO\)\.c\(this\.wantAudio \? 1 : 0\)/); assert.match(src, /setAudio\(on: boolean\)/);
  const main = fs.readFileSync("client/src/main.ts", "utf8");
  assert.match(main, /c\.setAudio\(audio\.prefs\.enabled\)/); assert.match(main, /client\?\.setAudio\(p\.enabled\)/);
});

test("0.5.24 review fixes: explosion tokens share one dedup key; effects toggle re-learns server audio; REQUEST_AUDIO is repeated", () => {
  const st = { ...createCombatSfxState(), seeded: true };
  const me = { x: 500, y: 500, vx: 0, vy: 0, viewW: 1024, viewH: 768, fuelSum: 500, fuelMax: 1000, lockId: -1 };
  const fr = (o: any = {}) => ({ self: me, ships: [], fastshots: [], debris: [], missiles: [], lasers: [], wreckage: [], damaged: 0, ...o }) as any;
  const d = deriveCombatSignals(fr(), fr({ self: null }), 7, st, 1000); assert.deepEqual(d.tokens.map(t => t.token), ["ship.explode"]);
  assert.equal(combatGate(d.state, "explode.cannon", 1100, "server"), false, "a server cannon blast right after the derived guess is the same event");
  assert.equal(combatGate(d.state, "explode.small", 1000 + PKT_AUDIO_DEDUP_MS + 1, "server"), true);
  assert.equal(DEDUP_KEY["explode.small"], "ship.explode");
  const main = fs.readFileSync("client/src/main.ts", "utf8"); assert.match(main, /combatSfx\.serverAudio = undefined/);
  assert.match(fs.readFileSync("client/src/net/classic.ts", "utf8"), /for \(const ms of \[700, 2000\]\) setTimeout\(send, ms\)/);
});

const fakeAC = () => {
  // setTargetAtTime: the value heads to the earliest scheduled target (later ones, e.g. a duck's recovery, are still in the future)
  const param = (v = 1) => ({ value: v, _t: undefined as number | undefined, cancelScheduledValues() { this._t = undefined; }, setValueAtTime(x: number) { this.value = x; },
    setTargetAtTime(x: number, t0: number) { if (this._t === undefined || t0 <= this._t) { this.value = x; this._t = t0; } }, exponentialRampToValueAtTime() {}, linearRampToValueAtTime(x: number) { this.value = x; } });
  const node = (extra: any = {}) => ({ connect(d: any) { (this as any).out = d; }, disconnect() {}, ...extra });
  return class { currentTime = 0; state = "running"; sampleRate = 48000; destination = node();
    createGain() { return node({ gain: param() }); } createOscillator() { return node({ type: "sine", frequency: param(), start() {}, stop() { (this as any).stopped = true; } }); }
    createBiquadFilter() { return node({ type: "lowpass", frequency: param(), Q: param() }); }
    createBufferSource() { return node({ playbackRate: param(), loop: false, buffer: null, start() { (this as any).started = true; }, stop() { (this as any).stopped = true; } }); }
    createBuffer(_c: number, len: number) { const d = new Float32Array(len); return { getChannelData: () => d }; }
    decodeAudioData(a: any) { return Promise.resolve({ decoded: a }); } close() { return Promise.resolve(); } resume() { return Promise.resolve(); } };
};
test("0.5.25 mixer: per-token cap steals the oldest of that token; a full global cap steals the lowest priority <= new, else drops", () => {
  const L = (n: string, p: number, t: number) => ({ name: n, prio: p, t });
  assert.equal(chooseVoice([], "a", 2, 4, 20), -1);
  assert.equal(chooseVoice([L("a", 2, 5), L("a", 2, 1), L("b", 2, 0)], "a", 2, 2, 20), 1, "per-token cap: oldest 'a'");
  const full = [L("x", 3, 0), L("y", 1, 5), L("z", 1, 2), L("w", 5, 1)];
  assert.equal(chooseVoice(full, "n", 2, 4, 4), 2, "lowest priority, then oldest");
  assert.equal(chooseVoice([L("x", 5, 0), L("w", 4, 1)], "n", 2, 4, 2), -2, "only higher-priority voices: drop");
  assert.equal(tokenPriority("ship.explode", { bus: "world" }), 5); assert.equal(tokenPriority("hud.lock", { bus: "hud" }), 4); assert.equal(tokenPriority("x", { bus: "world", priority: 7 }), 7);
  assert.ok(DUCK_LEVEL.ship! < DUCK_LEVEL.cannon! && DUCK_LEVEL.small === undefined, "big explosions duck deeper; small ones not at all");
});
test("0.5.25 mixer engine: category buses follow the mix prefs; voices are capped; a ship explosion ducks the other effects and the engine bus", () => {
  const g = globalThis as any, saved = g.AudioContext; g.AudioContext = fakeAC();
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1, mix: { effects: 0.5, ui: 0.25, engine: 0.75 } }, "https://x.org/audio/");
    e.setPack({ id: "a", name: "a", tokens: { "weapon.fire": { srcs: [], bus: "world", synth: { wave: "square", freq: 880, dur: 0.06 } },
      "ship.explode": { srcs: [], bus: "world", explosion: "ship", synth: { wave: "sawtooth", freq: 55, dur: 0.6 } } } });
    e.unlock();
    assert.equal(e.catGain("effects"), 0.5); assert.equal(e.catGain("ui"), 0.25); assert.equal(e.catGain("engine"), 0.75); assert.equal(e.catGain("texture"), 0.75, "crackle follows Engine/ambient");
    e.setPrefs({ ...e.prefs, mix: { effects: 1, ui: 1, engine: 0.1 } }); assert.equal(e.catGain("engine"), 0.1);
    for (let i = 0; i < 10; i++) { (e as any).last.clear(); e.play("weapon.fire"); }
    assert.equal(e.liveVoices().filter(n => n === "weapon.fire").length, 4, "per-token cap 4");
    e.play("ship.explode");
    assert.ok((e as any).duckFx.gain.value < 1 && (e as any).duckEng.gain.value < 1, "ducked under the ship explosion");
  } finally { g.AudioContext = saved; }
});
test("short pop and cannon tails share sparse debris while ship rumble loops", () => {
  const g = globalThis as any, saved = g.AudioContext; g.AudioContext = fakeAC();
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/");
    e.setPack({ id: "a", name: "a", tokens: {
      "explode.cannon": { srcs: [], bus: "world", explosion: "cannon" },
      "ship.explode": { srcs: [], bus: "world", explosion: "ship" },
      "explode.small": { srcs: [], bus: "world", explosion: "small" },
    } });
    e.unlock();
    e.play("explode.cannon");
    const cannon = (e as any).rumbles[0].src;
    const debris: Float32Array = cannon.buffer.getChannelData(0);
    assert.equal(cannon.loop, false);
    assert.ok(debris.some(sample => sample !== 0), "the cannon tail is audible");
    assert.ok(debris.filter(sample => sample !== 0).length < debris.length / 5, "debris is sparse");
    assert.equal((e as any).duckFx.gain.value, DUCK_LEVEL.cannon);
    e.play("ship.explode");
    e.play("explode.small");
    const [ship, small] = (e as any).rumbles.map((voice: any) => voice.src);
    assert.equal(cannon.stopped, true, "cannon shares the existing two-tail limit");
    assert.equal(ship.loop, true);
    assert.equal(small.loop, false);
    assert.equal(small.buffer, cannon.buffer);
    assert.notEqual(ship.buffer, small.buffer);
  } finally { g.AudioContext = saved; }
});
test("0.5.25 spark crackle: counts sparks at walls, ignores our exhaust while thrusting, smoothed/capped level, own texture bus, stops when idle", () => {
  const self = { x: 1000, y: 1000, vx: 0, vy: 0, viewW: 1024, viewH: 768 } as any;
  // view origin (488, 616); area 0 → a spark at area (2,1) + (10,10) = world (1010, 882) is far from self; (0,0)+(0,0) is (488,616)
  const solid = (x: number, y: number) => x < 500;   // a wall on the left of the view
  const f = (pts: number[], area = 0) => ({ self, debris: [{ type: area, pts: new Uint8Array(pts) }] }) as any;
  assert.equal(sparkWallHits(f([5, 5, 200, 5]), solid, false), 1, "one spark at the wall, one in open space");
  const xa = 4, nearSelf = f([0, 0], 1 * xa + 2);   // area (2,1): world (1000, 872)... 128 px from self
  assert.equal(sparkWallHits(nearSelf, () => true, false), 1); assert.equal(sparkWallHits(nearSelf, () => true, true) <= 1, true);
  const exhaust = { self, debris: [{ type: 1 * xa + 1, pts: new Uint8Array([255, 128]) }] } as any;   // ≈ (999, 872+128=1000): at our ship
  assert.equal(sparkWallHits(exhaust, () => true, false), 1); assert.equal(sparkWallHits(exhaust, () => true, true), 0, "own exhaust excluded while thrusting");
  let l = 0; for (let i = 0; i < 30; i++) l = crackleLevel(l, 1000); assert.ok(l <= 1 && l > 0.95, "capped at 1");
  const one = crackleLevel(0, CRACKLE_FULL); assert.ok(one < 0.5, "smoothed attack: " + one);
  for (let i = 0; i < 80; i++) l = crackleLevel(l, 0); assert.equal(l, 0, "decays to silence");
  const buf = crackleGrains(new Float32Array(48000), 48000, 200, (() => { let x = 1; return () => (x = (x * 16807) % 2147483647) / 2147483647; })());
  assert.ok(Math.max(...buf.map(Math.abs)) <= 1.0001 && buf.some(v => v !== 0));
  const g = globalThis as any, saved = g.AudioContext; g.AudioContext = fakeAC();
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/"); e.unlock();
    e.setCrackle(0); assert.equal(e.crackleActive(), false, "no sparks, no loop");
    for (let i = 0; i < 5; i++) e.setCrackle(80); assert.equal(e.crackleActive(), true);
    const v = (e as any).crackle; assert.equal(v.g.out, (e as any).cats.texture, "on its own texture bus"); assert.ok(v.g.gain.value <= AudioEngine.CRACKLE_GAIN, "quiet");
    e.setPrefs({ ...e.prefs, muted: true }); assert.equal(e.crackleActive(), false, "mute stops it");
  } finally { g.AudioContext = saved; }
  assert.deepEqual(clampMix({ effects: 2, ui: NaN }), { effects: 1, ui: 1, engine: 1 });
});
test("0.5.25 Audio pane: one Volume slider with a channel picker (Volume / Effects / UI / Engine-ambient), same row as before", () => {
  const html = fs.readFileSync("client/public/index.html", "utf8");
  assert.match(html, /<select id="avolcat"[^>]*><option value="master">Volume<\/option><option value="effects">Effects<\/option><option value="ui">UI<\/option><option value="engine">Engine\/ambient<\/option><\/select>/);
  assert.equal((html.match(/type="range"/g) || []).length, 1, "still one slider: pane size unchanged");
  assert.match(fs.readFileSync("client/src/main.ts", "utf8"), /mix: \{ \.\.\.clampMix\(audio\.prefs\.mix\), \[volCat\]: v \}/);
});

test("0.5.25 review fixes: crackle stops on leave; a shallower duck never cuts a deeper one's recovery; duck state resets with the context", () => {
  assert.equal((fs.readFileSync("client/src/main.ts", "utf8").match(/audio\.resetCrackle\(\)/g) || []).length, 2, "leave + map change");
  const g = globalThis as any, saved = g.AudioContext; g.AudioContext = fakeAC();
  try {
    const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/"); e.unlock();
    for (let i = 0; i < 5; i++) e.setCrackle(80); assert.equal(e.crackleActive(), true); e.resetCrackle(); assert.equal(e.crackleActive(), false); assert.equal((e as any).crackleLvl, 0);
    const c = e.ctx as any; (e as any).duckFor("ship"); const dfx = (e as any).duckFx;
    c.currentTime = 0.6; dfx.gain.value = 0.5; (e as any).duckFor("cannon"); assert.equal(dfx.gain.value, 0.5, "0.2 s into recovery the bus is still below 0.72: cannon skipped");
    c.currentTime = 0.3; (e as any).duckFor("ship"); assert.ok(Math.abs((e as any).duckUntil - 0.7) < 1e-9, "an equal explosion during the hold extends it");
    c.currentTime = 5; (e as any).duckFor("cannon"); assert.equal(dfx.gain.value, 0.72, "recovered: cannon ducks");
    e.setPrefs({ ...e.prefs, enabled: false }); assert.equal((e as any).duckUntil, 0); assert.equal((e as any).duckDepth, 1);
  } finally { g.AudioContext = saved; }
});

test("0.5.26 palette: every classic server sound is mapped (only the client-played loops are silent) to a token with ogg+mp3 assets", () => {
  const va = JSON.parse(fs.readFileSync("client/public/audio/vector-arcade/pack.json", "utf8")) as AudioPackManifest, dir = "client/public/audio/vector-arcade/";
  const silent = SERVER_SOUND_NAMES.filter(n => va.server![n] === null).sort();
  assert.deepEqual(silent, ["pressor_beam", "refuel", "start", "thrust", "tractor_beam"]);
  for (const n of SERVER_SOUND_NAMES) { assert.ok(n in va.server!, "unmapped " + n); const t = va.server![n]; if (t) assert.ok(va.tokens[t], n + " → " + t); }
  for (const [k, t] of Object.entries(va.tokens)) for (const src of t.srcs) for (const f of [src, src.replace(/\.ogg$/, ".mp3")]) assert.ok(fs.existsSync(dir + f), k + ": " + f);
  assert.equal(serverSoundToken(SERVER_SOUND_NAMES.indexOf("cannon_fire"), va), "weapon.cannon"); assert.equal(serverSoundToken(SERVER_SOUND_NAMES.indexOf("team_win"), va), "round.win");
  assert.ok(new Set(Object.values(va.server!).filter(Boolean)).size >= 20, "a real palette, not one blip for everything");
  assert.ok(fs.existsSync("tools/gen-palette.py"));
});
test("game-state cues: respawn, ball lost, and transitions to low fuel", () => {
  const players = new Map([[7, { team: 1 }], [8, { team: 1 }], [9, { team: 2 }]]);
  const me = (o: any = {}) => ({ x: 0, y: 0, vx: 0, vy: 0, fuelSum: 900, fuelMax: 1000, lockId: -1, ...o });
  let st = AUDIO_IDLE; const run = (self: any, balls: any[] = []) => { const r = deriveAudioSignals({ self, balls } as any, players, st, 7); st = r.state; return r.tokens; };
  assert.deepEqual(run(me()), [], "first spawn after joining: quiet"); run(null);
  assert.deepEqual(run(me()), ["ship.respawn"]);
  assert.deepEqual(run(me(), [{ id: 8 }]), ["ball.team_pickup"]); assert.deepEqual(run(me(), []), ["ball.lost"]);
  assert.deepEqual(run(me(), [{ id: 9 }]), ["ball.enemy_pickup"]); assert.deepEqual(run(me(), []), [], "enemy losing it is not our loss");
  assert.deepEqual(run(me({ fuelSum: 100 })), ["hud.low_fuel"]);
  assert.deepEqual(run(me({ fuelSum: 100 })), []);
  assert.deepEqual(run(me()), []);
  assert.deepEqual(run(me({ fuelSum: 100 })), ["hud.low_fuel"], "warn again after refueling");
  const main = fs.readFileSync("client/src/main.ts", "utf8"); assert.match(main, /"round\.start"/);
});
test("ambient silence: full-fuel idle starts no voices and low fuel only plays on entry", () => {
  const starts: string[] = [];
  const FakeContext = fakeAC();
  class RecordingContext extends FakeContext {
    createOscillator() {
      const oscillator = super.createOscillator();
      return { ...oscillator, start() { starts.push("one-shot"); } };
    }
    createBufferSource() {
      const source = super.createBufferSource();
      return { ...source, start() { starts.push(this.loop ? "loop" : "one-shot"); } };
    }
  }
  const saved = globalThis.AudioContext;
  globalThis.AudioContext = RecordingContext as unknown as typeof AudioContext;
  try {
    const engine = new AudioEngine({ enabled: true, muted: false, volume: 1 }, "https://x.org/audio/");
    engine.setPack({ id: "test", name: "Test", tokens: {
      "hud.low_fuel": { srcs: [], bus: "hud", synth: { wave: "sine", freq: 880, dur: 0.1 } },
    } });
    engine.unlock();
    let state = AUDIO_IDLE;
    const self = { x: 0, y: 0, vx: 0, vy: 0, lockId: -1, fuelSum: 1000, fuelMax: 1000 };
    const frame = { self, balls: [] } as Parameters<typeof deriveAudioSignals>[0];
    const players = new Map([[7, { team: 1 }]]);
    const run = (now: number) => {
      (engine.ctx as unknown as RecordingContext).currentTime = now / 1000;
      const signals = deriveAudioSignals(frame, players, state, 7);
      state = signals.state;
      for (const token of signals.tokens) engine.play(token);
      engine.setThrust(false);
      engine.setBeam({ active: false, own: false, level: 0 });
      engine.setCrackle(0);
    };
    for (let now = 0; now <= 20_000; now += 50) run(now);
    assert.deepEqual(starts, [], "no voice or loop during 20 seconds of full-fuel idle");

    self.fuelSum = 100;
    for (let now = 20_050; now <= 40_050; now += 50) run(now);
    assert.deepEqual(starts, ["one-shot"], "entering low fuel warns once");
  } finally {
    globalThis.AudioContext = saved;
  }
});
test("0.5.26 panning: server volume → distance → the matching on-screen object; centre when at our ship or unsure", () => {
  const self = { x: 1000, y: 1000, viewW: 1000, viewH: 800 } as any;
  const f = { self, ships: [{ id: 1, x: 1000, y: 1000 }, { id: 2, x: 1300, y: 1000 }, { id: 3, x: 900, y: 1050 }], mines: [{ x: 790, y: 1000 }], missiles: [] } as any;
  assert.equal(serverEventPan("fire_shot", 100, f, null), 0, "our own shot");
  const p = serverEventPan("fire_shot", Math.round(100 * (1 - 300 / 525)), f, null); assert.ok(p > 0.4, "ship 2 is 300 px to the right: " + p);
  assert.ok(serverEventPan("fire_shot", 81, f, null) < 0, "about 100 px: ship 3 on the left");
  assert.ok(serverEventPan("mine_explosion", 60, f, null) < -0.3, "the mine 210 px to the left");
  const prev = { ships: [...f.ships, { id: 4, x: 1400, y: 1000 }] } as any;
  assert.ok(serverEventPan("player_explosion", Math.round(100 * (1 - 400 / 525)), f, prev) > 0.6, "the ship that just vanished");
  assert.ok(serverEventPan("cannon_fire", 81, f, null, [{ x: 1100, y: 1000 }]) > 0, "cannons for cannon events");
  assert.equal(serverEventPan("fire_shot", 20, f, null), 0, "nothing near 420 px: centre");
  assert.equal(serverEventPan("fire_shot", 50, null, null), 0);
  const top = { self: { x: 1000, y: 20, viewW: 1000 }, ships: [{ id: 5, x: 1300, y: 3480 }], mines: [], missiles: [] } as any;   // 40 px across the seam of a 3500 px map
  assert.ok(serverEventPan("fire_shot", Math.round(100 * (1 - 300 / 525)), top, null, [], 3500, 3500) > 0.4, "vertical wrap (review fix)");
});

test("0.5.28 loudness: every pack asset is measured in loudness.json, within tolerance or peak-limited", () => {
  const loud = JSON.parse(fs.readFileSync("client/public/audio/loudness.json", "utf8"));
  const files = new Set<string>();
  for (const id of AUDIO_PACKS) {
    const pack = JSON.parse(fs.readFileSync(`client/public/audio/${id}/pack.json`, "utf8"));
    for (const token of Object.values(pack.tokens) as { srcs: string[] }[]) for (const src of token.srcs) files.add(`${pack.id}/${src}`);
  }
  assert.ok(files.size > 50, "Vector Arcade and Classic");
  assert.deepEqual(Object.keys(loud.assets).sort(), [...files].sort());
  for (const file of files) {
    const entry = loud.assets[file];
    for (const [path, { rms, peak, bytes }] of [[file, entry], [file.replace(/\.ogg$/, ".mp3"), entry.mp3]] as const) {
      assert.equal(bytes, fs.statSync(`client/public/audio/${path}`).size, `${path}: recorded byte count`);
      assert.ok(peak <= loud.peak_max_dbfs, `${path}: peak ${peak} dBFS`);
      assert.ok(Math.abs(rms - loud.target_rms_dbfs) <= loud.tolerance_db ||
        (rms < loud.target_rms_dbfs - loud.tolerance_db && peak >= loud.peak_max_dbfs - 0.5),
      `${path}: RMS ${rms} dBFS and peak ${peak} dBFS`);
    }
  }
});
test("0.5.28 soundboard page and offline render harness ship", () => {
  const html = fs.readFileSync("client/public/soundboard.html", "utf8");
  assert.match(html, /soundboard\.js/);
  assert.match(fs.readFileSync("package.json", "utf8"), /--outfile=client\/public\/app\.js/);
  assert.match(fs.readFileSync("package.json", "utf8"), /soundboard\.ts/);
  assert.ok(fs.readFileSync("test/render-harness.ts", "utf8").includes("OfflineAudioContext"));
});
