// Protocol smoke test without a browser: runs ClassicClient over plain UDP sockets (no gateway).
// build+run: npx esbuild test/node-live.ts --bundle --platform=node --format=esm --outfile=test/.node-live.mjs && node test/.node-live.mjs <ip> [port] [seconds]
import dgram from "node:dgram";
import { ClassicClient } from "../client/src/net/classic";
import { KEY } from "../client/src/net/proto";
const [ip = "157.230.15.236", port = "15345", secs = "12"] = process.argv.slice(2);
let sock: dgram.Socket;
const c = new ClassicClient((p, d) => { if (process.env.DUMP) console.log(">", p, d.length, Buffer.from(d).subarray(0, 24).toString("hex")); sock.send(d, p, ip); },
  { nick: "NativeTest", contactPort: +port, view: { w: 1024, h: 640 } });
const onMsg = (m: Buffer, r: dgram.RemoteInfo) => { if (process.env.DUMP) console.log("<", r.address, r.port, m.length, m.subarray(0, 16).toString("hex")); c.input(r.port, new Uint8Array(m)); };
const open = () => { sock = dgram.createSocket("udp4"); sock.on("message", onMsg); sock.bind(0); };
c.rebind = () => { sock.close(); open(); };
c.onStatus = s => console.log("status:", s);
c.onMessage = m => console.log("msg:", m);
c.onMap = m => console.log(`map: ${m.setup.name} by ${m.setup.author} ${m.X}x${m.Y} fps=${m.setup.fps} mode=${m.setup.mode.toString(16)} bases=${m.bases.length} fuels=${m.fuels.length} cannons=${m.cannons.length}`);
let first = 0, playingAt = 0; const selfs: any[] = [];
c.onFrame = f => { if (!first++) { console.log("first frame", f.loops); playingAt = Date.now(); } if (f.self) selfs.push(f.self); };
c.onClose = r => console.log("closed:", r);
open(); c.start();
const iv = setInterval(() => {
  if (playingAt && Date.now() - playingAt > 3000 && !c.keyv[3]) { console.log("thrust+turn+fire"); c.setKey(KEY.THRUST, true); c.setKey(KEY.TURN_LEFT, true); c.setKey(KEY.FIRE_SHOT, true); }
  if ((playingAt && Date.now() - playingAt > 7000) || c.phase === "closed") {
    clearInterval(iv);
    const s0 = selfs[Math.max(0, selfs.length - 60)], s1 = selfs[selfs.length - 1];
    console.log("frames", c.stats.frames, "dropped", c.stats.dropped, "players", [...c.players.values()].map(p => `${p.name}(${p.id}) ${p.score}`).join(", "), "selfId", c.selfId);
    console.log("self before", s0 && JSON.stringify(s0)); console.log("self after ", s1 && JSON.stringify(s1));
    console.log("keyRtt", c.stats.keyRtt.toFixed(1), "bytesIn", c.stats.bytesIn, "out", c.stats.bytesOut);
    c.close(); setTimeout(() => process.exit(0), 300);
  }
}, 100);
setTimeout(() => { console.log("timeout"); process.exit(1); }, +secs * 1000);
