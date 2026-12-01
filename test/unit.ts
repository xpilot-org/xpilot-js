// Offline unit tests: buffers, map RLE (vs the C reference), and the gateway's relay policy.
import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs"; import crypto from "node:crypto"; import dgram from "node:dgram";
import { spawn } from "node:child_process"; import { WebSocket } from "ws";
import { Reader, Writer } from "../client/src/net/buf";
import { uncompressMap, GameMap } from "../client/src/net/map";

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
