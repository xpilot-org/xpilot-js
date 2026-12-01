// Offline unit tests: buffers, map RLE (vs the C reference), and the gateway's relay policy.
import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import crypto from "node:crypto"; import dgram from "node:dgram";
import { spawn } from "node:child_process"; import { WebSocket } from "ws";
import { Reader, Writer } from "../client/src/net/buf";
import { uncompressMap, GameMap } from "../client/src/net/map";
import { PolyMap, encodePolyMap, STYLE } from "../client/src/net/polymap";
import { ClassicClient } from "../client/src/net/classic";
import { PKT } from "../client/src/net/proto";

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
