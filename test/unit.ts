// Offline unit tests: buffers, map RLE (vs the C reference), and the gateway's relay policy.
import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import crypto from "node:crypto"; import dgram from "node:dgram";
import { spawn } from "node:child_process"; import { WebSocket } from "ws";
import { Reader, Writer } from "../client/src/net/buf";
import { uncompressMap, GameMap } from "../client/src/net/map";
import { PolyMap, encodePolyMap, STYLE } from "../client/src/net/polymap";
import { ClassicClient, decodeSelfItems, itemPickups } from "../client/src/net/classic";
import {
  choosePath, connectTransport, decodeCertHash, decodeDatagram, encodeDatagram, fetchDirectory,
  findServer, isControlJson, readUniStreamBytes, withPortQuery, TRANSPORT_LABEL, WebTransportTransport,
  DirectConnectError, type DatagramTransport, type Directory, type Listing, type ServerTransports, type TransportKind,
} from "../client/src/net/transport";
import { parseHostPort, parseCertHash, parseJoinTarget } from "../client/src/net/target";
import { clamp, mod, wrapDelta, rng, hashStr, tileNoise } from "../client/src/util";
import { PKT } from "../client/src/net/proto";
import { TileCache } from "../client/src/tiles";
import { ballTethers } from "../client/src/render";
import { BINDINGS, HELP, applyBindings, blocksHelpShortcut, buildHelp, codeLabel, helpGesture, helpHTML, helpOpenAfter, isTypingTarget, keepsNativeKey, keycaps, tuneKey, wantsHelpToggle } from "../client/src/input";
import { prefBindings } from "../client/src/prefs";
import { KEY } from "../client/src/net/proto";
import { TUNE_SPECS, bankFromSelf, hitTune, initialTune, judgeSwap, layoutTune, reconcileTune, reduceTune, settleSwap, swapBasisFrom, tuneForNewSession, tunePref, tuneSlot, tuneWirePatch, type Rect } from "../client/src/tune";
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
    const b = Buffer.alloc(10); b.writeUInt32BE(0x4501f4ed, 0); b[4] = 0x00; b[5] = 0; b.writeUInt16BE(loginPort, 6); fake.send(b.subarray(0, 8), rinfo.port, rinfo.address); });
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
  return { c: s.c, frame, pickups, reliable };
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

test("HELP lists both power directions and helpHTML is a sectioned two-column overlay", () => {
  const text = HELP.flatMap(s => s.rows.map(([k, v]) => `${k} ${v}`)).join("\n");
  assert.match(text, /power more \/ less/);
  assert.match(text, /turn speed faster \/ slower/);
  assert.match(text, /detonate mines/);
  const html = helpHTML();
  for (const title of ["Flight &amp; Combat", "Specials &amp; Items", "Ship Tuning", "View &amp; Game"]) {
    assert.match(html, new RegExp(`<h3>${title}</h3>`));
  }
  assert.match(html, /<kbd>Shift<\/kbd><kbd>=<\/kbd>/);
  assert.match(html, /<kbd>Ctrl<\/kbd><kbd>=<\/kbd>/);
  assert.equal((html.match(/<section>/g) || []).length, 4);
  assert.match(keycaps("/"), /<kbd>\/<\/kbd>/);
  assert.doesNotMatch(keycaps("/"), />or</);
  assert.match(keycaps("0 / 9 / 8"), /ksep">or<\/i>/);
  assert.match(helpHTML(), /<kbd>\/<\/kbd>/);
});

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const tuneEv = (p: { key?: string; code: string; shiftKey?: boolean }) => ({ key: "", shiftKey: false, ...p });

test("ship tuning: clamp, step, drag and keyboard stay on the same values", () => {
  const power = TUNE_SPECS[0], turn = TUNE_SPECS[1], res = TUNE_SPECS[2];
  assert.equal(Math.abs(tuneKey(tuneEv({ key: "=", code: "Equal" }))![0]), turn.step);
  assert.equal(Math.abs(tuneKey(tuneEv({ key: "+", code: "Equal", shiftKey: true }))![1]), power.step);
  let s = initialTune(() => null, () => undefined);
  assert.equal(s.power, 45); assert.equal(s.powerS, 35); assert.equal(s.turnspeed, 40); assert.equal(s.turnresistance, 0.22);
  const up = reduceTune(s, { kind: "step", id: "power", dir: 1 });
  assert.equal(up.value, 50); assert.equal(up.field, "power"); assert.equal(up.announce, "Power 50");
  s = up.state;
  const turned = reduceTune(s, { kind: "step", id: "turnspeed", dir: Math.sign(tuneKey(tuneEv({ key: "=", code: "Equal" }))![0]) });
  assert.equal(turned.state.turnspeed, 44); assert.equal(turned.announce, "Turn speed 44");
  s = turned.state;
  // mouse step back matches the keyboard delta
  s = reduceTune(s, { kind: "step", id: "turnspeed", dir: -1 }).state;
  assert.equal(s.turnspeed, 40);
  for (let i = 0; i < 20; i++) s = reduceTune(s, { kind: "step", id: "power", dir: 1 }).state;
  assert.equal(s.power, 55);
  const stuck = reduceTune(s, { kind: "step", id: "power", dir: 1 });
  assert.equal(stuck.state, s); assert.equal(stuck.announce, undefined); assert.equal(stuck.field, undefined);
  for (let i = 0; i < 20; i++) s = reduceTune(s, { kind: "step", id: "power", dir: -1 }).state;
  assert.equal(s.power, 5);
  for (let i = 0; i < 20; i++) s = reduceTune(s, { kind: "step", id: "turnspeed", dir: -1 }).state;
  assert.equal(s.turnspeed, 4);
  for (let i = 0; i < 20; i++) s = reduceTune(s, { kind: "step", id: "turnspeed", dir: 1 }).state;
  assert.equal(s.turnspeed, 64);
  assert.equal(reduceTune(s, { kind: "fraction", id: "turnresistance", frac: 0 }).state.turnresistance, 0);
  assert.equal(reduceTune(s, { kind: "fraction", id: "turnresistance", frac: 1 }).state.turnresistance, 1);
  assert.equal(reduceTune(s, { kind: "fraction", id: "turnresistance", frac: 0.22 }).state.turnresistance, 0.22);
  assert.equal(reduceTune(s, { kind: "fraction", id: "power", frac: 0 }).state.power, 5);
  assert.equal(reduceTune(s, { kind: "fraction", id: "power", frac: 1 }).state.power, 55);
  assert.equal(reduceTune(s, { kind: "fraction", id: "power", frac: (45 - power.min) / (power.max - power.min) }).state.power, 45);
  assert.equal(reduceTune(s, { kind: "fraction", id: "turnspeed", frac: 0 }).state.turnspeed, 4);
  assert.equal(reduceTune(s, { kind: "fraction", id: "turnspeed", frac: 1 }).state.turnspeed, 64);
  // alt bank: the other set moves, the main set stays
  const mainPower = s.power, mainTurn = s.turnspeed;
  s = reduceTune(s, { kind: "swap" }).state;
  assert.equal(s.bank, 1);
  const alt = reduceTune(s, { kind: "step", id: "power", dir: 1 });
  assert.equal(alt.field, "powerS"); assert.equal(alt.value, 40); assert.equal(alt.announce, "Alt power 40");
  s = alt.state;
  s = reduceTune(s, { kind: "step", id: "turnspeed", dir: -1 }).state;
  assert.equal(s.turnspeedS, 31); assert.equal(s.power, mainPower); assert.equal(s.turnspeed, mainTurn);
  s = reduceTune(s, { kind: "step", id: "turnresistance", dir: 1 }).state;
  assert.equal(s.turnresistanceS, 0.24); assert.equal(s.turnresistance, 0.22);
  assert.equal(reduceTune(s, { kind: "swap" }).announce, "Main ship settings");
  // query string and prefs, including out-of-range values
  const loaded = initialTune(
    k => ({ power: "3", turnspeed: "80", turnresistance: "2" })[k] ?? null,
    k => ({ powerS: "nope", turnresistanceS: 0.5, turnspeed: 12 })[k],
  );
  assert.equal(loaded.power, 5); assert.equal(loaded.turnspeed, 64); assert.equal(loaded.turnresistance, 1);
  assert.equal(loaded.powerS, power.altDef); assert.equal(loaded.turnresistanceS, 0.5);
  assert.equal(tunePref(power, "power", power.def), undefined);
  assert.equal(tunePref(power, "power", 50), 50);
  assert.equal(tunePref(power, "powerS", power.altDef), undefined);
  assert.equal(tunePref(power, "powerS", 40), 40);
  assert.equal(tunePref(res, "turnresistance", 0.22), undefined);
  assert.equal(tunePref(res, "turnresistance", 0.4), 0.4);
  // server echo picks the bank that matches, and leaves a tie alone
  const base = initialTune(() => null, () => undefined);
  assert.equal(bankFromSelf(base, { power: 45, turnspeed: 40, turnresistance: 0.2196 }), 0);
  assert.equal(bankFromSelf(base, { power: 35, turnspeed: 35, turnresistance: 0.22 }), 1);
  const same = { ...base, powerS: base.power, turnspeedS: base.turnspeed };
  assert.equal(bankFromSelf(same, { power: 45, turnspeed: 40, turnresistance: 0.22 }), null);
});

test("reconcileTune ignores a stale SELF and follows a real bank change", () => {
  const base = initialTune(() => null, () => undefined);
  const main = { power: 45, turnspeed: 40, turnresistance: 0.22 };
  const alt = { power: 35, turnspeed: 35, turnresistance: 0.22 };
  // nothing acked yet: the first echo must not jump the strip onto the other bank
  assert.equal(reconcileTune({ state: base, self: alt, acked: null, revertSwap: false }).state, base);
  const seen = reconcileTune({ state: base, self: main, acked: null, revertSwap: false });
  assert.equal(seen.state, base); assert.deepEqual(seen.acked, main); assert.equal(seen.confirmed, true);
  // banks were equal, then main was stepped; the echo is still the old numbers, which now match alt
  const equal = { ...base, powerS: 45, turnspeedS: 40 };
  const stepped = reduceTune(equal, { kind: "step", id: "power", dir: 1 }).state;
  assert.equal(stepped.power, 50); assert.equal(stepped.bank, 0);
  const stale = reconcileTune({ state: stepped, self: main, acked: main, revertSwap: false });
  assert.equal(stale.state, stepped); assert.equal(stale.state.bank, 0); assert.equal(stale.confirmed, false);
  // the server really swapped: the echo is the other bank and is not the last acked snapshot
  const swapped = reconcileTune({ state: base, self: alt, acked: main, revertSwap: false });
  assert.equal(swapped.state.bank, 1); assert.deepEqual(swapped.acked, alt); assert.equal(swapped.confirmed, true);
  // optimistic swap, echo not back yet: stay on the new bank
  const optimistic = { ...base, bank: 1 as const };
  assert.equal(reconcileTune({ state: optimistic, self: main, acked: main, revertSwap: false }).state.bank, 1);
  // a post-swap frame still shows the old bank: undo the optimistic flip
  const undone = reconcileTune({ state: optimistic, self: main, acked: main, revertSwap: true });
  assert.equal(undone.state.bank, 0); assert.equal(undone.confirmed, true);
  // a new session starts on main. With the ack cleared, the strip would otherwise stay on alt and keep editing it.
  const onAlt = { ...base, bank: 1 as const, powerS: 40 };
  const again = tuneForNewSession(onAlt);
  assert.equal(again.bank, 0); assert.equal(again.powerS, 40); assert.equal(again.power, base.power);
  assert.equal(tuneForNewSession(base), base);
  const rejoined = reconcileTune({ state: again, self: main, acked: null, revertSwap: false });
  assert.equal(rejoined.state.bank, 0); assert.equal(rejoined.confirmed, true);
  const stuck = reconcileTune({ state: onAlt, self: main, acked: null, revertSwap: false });
  assert.equal(stuck.state.bank, 1); assert.equal(stuck.confirmed, false);
  // a swap in the first second has no acked echo yet; once it is due, a SELF that still matches main undoes it
  const early = reconcileTune({ state: optimistic, self: main, acked: null, revertSwap: true });
  assert.equal(early.state.bank, 0); assert.equal(early.confirmed, true);
  assert.equal(reconcileTune({ state: optimistic, self: main, acked: null, revertSwap: false }).state.bank, 1);
  // one resistance step apart still distinguishes the banks at the echoed byte, not at half a step
  const close = { ...base, turnresistance: 0.27, turnresistanceS: 0.28, powerS: base.power, turnspeedS: base.turnspeed };
  const echo27 = Math.trunc(Math.trunc(0.27 * 256) / 256 * 255 + 0.5) / 255;
  assert.equal(bankFromSelf(close, { power: 45, turnspeed: 40, turnresistance: echo27 }), 0);
  const basis = swapBasisFrom(base);
  assert.equal(judgeSwap(basis, { power: 35, turnspeed: 35, turnresistance: 0.22 }), "ok");
  assert.equal(judgeSwap(basis, { power: 45, turnspeed: 40, turnresistance: 0.2196 }), "revert");
  const tied = swapBasisFrom({ ...base, powerS: base.power, turnspeedS: base.turnspeed });
  assert.equal(judgeSwap(tied, { power: 45, turnspeed: 40, turnresistance: 0.22 }), "same");
  // a step after the swap changes the live numbers, but the echo of the pre-swap spare still confirms it
  const after = reduceTune({ ...base, bank: 1 }, { kind: "step", id: "power", dir: 1 }).state;
  assert.equal(after.powerS, 40);
  assert.equal(judgeSwap(basis, { power: 35, turnspeed: 35, turnresistance: 0.22 }), "ok");
  assert.equal(bankFromSelf(after, { power: 35, turnspeed: 35, turnresistance: 0.22 }), null);
  const edited = reduceTune(base, { kind: "step", id: "power", dir: 1 }).state;
  assert.equal(judgeSwap(swapBasisFrom(edited), { power: 45, turnspeed: 40, turnresistance: 0.22 }), "wait");
  // the server is still showing the last confirmed live bank, so the swap did not land
  assert.equal(judgeSwap(swapBasisFrom(edited), main, main), "revert");
  assert.equal(judgeSwap(swapBasisFrom(edited), { power: 10, turnspeed: 10, turnresistance: 0.5 }, main), "wait");
  // spare equals the last confirmed bank, so a landed swap flies the same numbers and must not snap back
  const equalAlt = reduceTune({ ...base, powerS: base.power, turnspeedS: base.turnspeed }, { kind: "step", id: "power", dir: 1 }).state;
  assert.equal(judgeSwap(swapBasisFrom(equalAlt), main), "ok");
  assert.equal(judgeSwap(swapBasisFrom(equalAlt), main, main), "same");
  // the first echo after a click still shows the old bank; that must not end the watch or skip the revert.
  // a later echo that matches neither preset is not a rejection, so the queue is released on the optimistic bank
  assert.deepEqual(settleSwap("revert", false), { revert: false, settle: false });
  assert.deepEqual(settleSwap("revert", true), { revert: true, settle: true });
  assert.deepEqual(settleSwap("ok", false), { revert: false, settle: true });
  assert.deepEqual(settleSwap("same", false), { revert: false, settle: true });
  assert.deepEqual(settleSwap("wait", false), { revert: false, settle: false });
  assert.deepEqual(settleSwap("wait", true), { revert: false, settle: true });
  assert.equal(tuneSlot("power", 0), "power"); assert.equal(tuneSlot("powerS", 0), "powerS");
  assert.equal(tuneSlot("powerS", 1), "power"); assert.equal(tuneSlot("power", 1), "powerS");
  assert.equal(tuneSlot("turnresistance", 1), "turnresistanceS"); assert.equal(tuneSlot("turnresistanceS", 1), "turnresistance");
  // a confirmed alt bank must be resent with the alt preset in the live slot, not the last pre-swap payload
  const altBank = { ...base, bank: 1 as const, powerS: 40 };
  const wire = tuneWirePatch(altBank);
  assert.equal(wire.power, 40); assert.equal(wire.powerS, base.power);
  assert.equal(wire.turnspeed, altBank.turnspeedS); assert.equal(wire.turnspeedS, altBank.turnspeed);
  assert.equal(wire.turnresistance, altBank.turnresistanceS); assert.equal(wire.turnresistanceS, altBank.turnresistance);
  assert.equal(tuneWirePatch(base).power, base.power); assert.equal(tuneWirePatch(base).powerS, base.powerS);
});

test("ship tuning strip sits between the player panel and the radar", () => {
  const player: Rect = { x: 12, y: 12, w: 264, h: 56 };
  const map: Rect = { x: 1280 - 220 - 12, y: 12, w: 220, h: 180 };
  const state = initialTune(() => null, () => undefined);
  const L = layoutTune({ viewW: 1280, player, map, score: null, state, show: true });
  assert.ok(L.panel); assert.equal(L.rows.length, 3);
  assert.equal(L.panel!.y, player.y); assert.equal(L.panel!.h, player.h);
  assert.ok(L.panel!.x >= player.x + player.w);
  assert.ok(L.panel!.x + L.panel!.w <= map.x);
  assert.equal(overlaps(L.panel!, player), false);
  assert.equal(overlaps(L.panel!, map), false);
  for (const row of L.rows) for (const r of [row.dec, row.inc, row.bar]) {
    assert.ok(r.w > 0 && r.h > 0);
    assert.ok(r.x >= L.panel!.x && r.x + r.w <= L.panel!.x + L.panel!.w);
    assert.ok(r.y >= L.panel!.y && r.y + r.h <= L.panel!.y + L.panel!.h);
  }
  assert.ok(L.swap && L.swap.x >= L.rows[0].inc.x + L.rows[0].inc.w);
  assert.deepEqual(L.rows.map(r => r.id), ["power", "turnspeed", "turnresistance"]);
  assert.equal(L.rows[0].value, "45"); assert.equal(L.rows[1].value, "40"); assert.equal(L.rows[2].value, "0.22");
  const bar = L.rows[1].bar, mid = hitTune(L, bar.x + bar.w / 2, bar.y + bar.h / 2);
  assert.equal(mid?.kind, "bar"); if (mid?.kind === "bar") { assert.equal(mid.id, "turnspeed"); assert.ok(Math.abs(mid.frac - 0.5) < 1e-6); }
  const dec = L.rows[2].dec, inc = L.rows[0].inc;
  assert.deepEqual(hitTune(L, dec.x + 1, dec.y + 1), { kind: "step", id: "turnresistance", dir: -1 });
  assert.deepEqual(hitTune(L, inc.x + 1, inc.y + 1), { kind: "step", id: "power", dir: 1 });
  assert.deepEqual(hitTune(L, L.swap!.x + 2, L.swap!.y + 2), { kind: "swap" });
  assert.equal(hitTune(L, player.x + 4, player.y + 4), null);
  assert.equal(hitTune(L, L.panel!.x - 1, L.panel!.y + 4), null);
  assert.equal(layoutTune({ viewW: 1280, player, map, score: null, state, show: false }).panel, null);
  assert.equal(layoutTune({ viewW: 1280, player, map: null, score: null, state, show: true }).panel, null);
  // gap too narrow to hold the bars: hide them instead of covering a pane
  const cramped: Rect = { x: player.x + player.w + 24, y: 12, w: 180, h: 160 };
  assert.equal(layoutTune({ viewW: 520, player, map: cramped, score: null, state, show: true }).panel, null);
  // a short radar lets the scoreboard stick out to the left; the strip stays clear of it
  const shortMap: Rect = { x: 900 - 120 - 12, y: 12, w: 120, h: 36 };
  const score: Rect = { x: 900 - 220 - 12, y: 12 + 36 + 10, w: 220, h: 120 };
  const Ls = layoutTune({ viewW: 900, player, map: shortMap, score, state, show: true });
  assert.ok(Ls.panel);
  assert.equal(overlaps(Ls.panel!, player), false);
  assert.equal(overlaps(Ls.panel!, shortMap), false);
  assert.equal(overlaps(Ls.panel!, score), false);
});

test("setTuning clamps every bank and sends the field that changed, including alt turn resistance", () => {
  const sent: Uint8Array[] = [];
  const c = new ClassicClient((port, data) => sent.push(data.slice()), { nick: "t" });
  c.phase = "playing";
  c.setTuning({ power: 100, turnspeed: 1, turnresistance: 2, turnresistanceS: 0.5, powerS: 0 });
  assert.equal(c.tuning.power, 55); assert.equal(c.tuning.turnspeed, 4);
  assert.equal(c.tuning.turnresistance, 1); assert.equal(c.tuning.turnresistanceS, 0.5); assert.equal(c.tuning.powerS, 5);
  assert.equal(sent.length, 1);
  const r = new Reader(sent[0]), pkts: [number, number][] = [];
  while (r.left) pkts.push([r.u8(), r.u16()]);
  assert.deepEqual(pkts, [
    [PKT.POWER, 55 * 256], [PKT.POWER_S, 5 * 256], [PKT.TURNSPEED, 4 * 256],
    [PKT.TURNRESISTANCE, 256], [PKT.TURNRESISTANCE_S, 128],
  ]);
  // before play, values are stored for the PLAY packet and nothing is sent
  const early: Uint8Array[] = [];
  const c2 = new ClassicClient((_p, d) => early.push(d.slice()), { nick: "t" });
  c2.setTuning({ turnspeed: 48 });
  assert.equal(c2.tuning.turnspeed, 48); assert.equal(early.length, 0);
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
  assert.equal(keepsNativeKey({ tagName: "button" }, "Enter"), true);
  assert.equal(keepsNativeKey({ tagName: "BUTTON" }, " "), true);
  assert.equal(keepsNativeKey({ tagName: "a" }, "Enter"), true);
  assert.equal(keepsNativeKey({ tagName: "canvas" }, "Enter"), false);
  assert.equal(keepsNativeKey({ tagName: "button" }, "a"), false);
  assert.equal(keepsNativeKey(null, "Enter"), false);
});

import "./smooth";
