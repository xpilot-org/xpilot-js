// Heavy-combat frame-time benchmark (#14): drives Canvas2DRenderer.draw over a deterministic busy scene. Runs headless in
// Node on a Proxy stub Canvas2D (measures JS/dispatch CPU cost) or in a browser on a real <canvas> (window.__xpBench).
import { Canvas2DRenderer, MESSAGE_LIFE_MS } from "./render";
import type { Hud, WallStyle } from "./renderer";
import type { ClassicClient, Frame, Self } from "./net/classic";
import { GameMap } from "./net/map";
import { SETUP } from "./net/proto";

export function summarizeFrameTimes(samples: number[]) {
  const s = [...samples].sort((a, b) => a - b), n = s.length, at = (p: number) => n ? s[Math.min(n - 1, Math.max(0, Math.ceil(p / 100 * n) - 1))] : 0;
  return { count: n, p50: at(50), p95: at(95), p99: at(99), mean: n ? s.reduce((a, b) => a + b, 0) / n : 0, max: n ? s[n - 1] : 0 };
}

/** a canvas whose 2D context swallows every call, counting calls and shadowBlur > 0 assignments */
export function createHeadlessCanvas(w = 1280, h = 720) {
  const stats = { drawCalls: 0, shadowBlurCalls: 0 }, inert = () => new Proxy({}, { get: () => () => {} });
  const img = (iw: number, ih: number) => ({ width: iw, height: ih, data: new Uint8ClampedArray(Math.max(1, iw * ih) * 4) });
  const special: Record<string, (...a: any[]) => unknown> = {
    measureText: (t: unknown) => ({ width: String(t).length * 7, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    createLinearGradient: inert, createRadialGradient: inert, createConicGradient: inert, createPattern: inert,
    getImageData: (_x: number, _y: number, iw: number, ih: number) => img(iw, ih), createImageData: img,
  };
  const mk = (cw: number, ch: number): HTMLCanvasElement => {
    const c: any = { width: cw, height: ch, style: {} }, fns: Record<string | symbol, unknown> = {};
    const state: Record<string | symbol, unknown> = { canvas: c, globalAlpha: 1, lineWidth: 1, shadowBlur: 0, font: "10px sans-serif", globalCompositeOperation: "source-over" };
    const ctx = new Proxy({}, {
      get: (_, k) => k in state ? state[k] : fns[k] ??= (...a: unknown[]) => { stats.drawCalls++; return special[k as string]?.(...a); },
      set: (_, k, v) => { if (k === "shadowBlur" && v > 0) stats.shadowBlurCalls++; state[k] = v; return true; },
    });
    c.getContext = () => ctx; return c;
  };
  const canvas = mk(w, h);
  const installGlobals = () => {
    const g = globalThis as any, keys = ["window", "document", "location", "localStorage", "Path2D", "DOMMatrix"];
    const saved = keys.map(k => [k, Object.getOwnPropertyDescriptor(g, k)] as const);
    const def = (k: string, v: unknown) => Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
    def("window", { devicePixelRatio: 1, innerWidth: w, innerHeight: h }); def("location", { hostname: "localhost", protocol: "http:" });
    def("document", { cookie: "", createElement: () => mk(300, 150) }); def("localStorage", { getItem: () => null, setItem: () => {} });
    def("Path2D", function () { return inert(); }); def("DOMMatrix", function () { return inert(); });
    return () => { for (const [k, d] of saved) if (d) Object.defineProperty(g, k, d); else delete g[k]; };
  };
  return { canvas, stats, installGlobals };
}

/** deterministic classic map with filled walls, a fake client and a loop of 32 heavy-combat frames */
export function createHeavyCombatScene() {
  const X = 64, Y = 64, raw = new Uint8Array(X * Y);
  for (let x = 0; x < X; x++) for (let y = 0; y < Y; y++)
    if (x === 0 || y === 0 || x === X - 1 || y === Y - 1 || (x * 7 + y * 13) % 11 === 0 && Math.hypot(x - 32, y - 32) > 3) raw[x * Y + y] = SETUP.FILLED;
  const setup = { mapDataLen: X * Y, mode: 0, lives: 3, x: X, y: Y, fps: 14, mapOrder: 0, name: "Bench", author: "bench", width: X * 35, height: Y * 35 };
  const map = new GameMap(setup, raw), players = new Map();
  for (let i = 0; i < 16; i++) players.set(i, { id: i, team: i % 4 + 1, char: " ", name: `Pilot${i}`, real: "", host: "", shape: "", score: i * 3, life: 3, alliance: " ", robot: i > 7 });
  const client = { setup, selfId: 0, nick: "Pilot0", players, items: new Array(32).fill(0).map((_, i) => i % 5) } as unknown as ClassicClient;
  const pts = (n: number, s: number) => Uint8Array.from({ length: 2 * n }, (_, j) => (j * 37 + s * 53) & 255);
  const frames: Frame[] = Array.from({ length: 32 }, (_, j) => {
    const cx = 1120 + j * 3, cy = 1120 + j * 2, around = (i: number, r: number) => ({ x: cx + Math.cos(i + j * 0.1) * r, y: cy + Math.sin(i + j * 0.1) * r });
    const self: Self = { x: cx, y: cy, vx: 3, vy: 2, heading: j * 4 % 128, power: 30, turnspeed: 20, turnresistance: 0, lockId: 3, lockDist: 200, lockDir: 10,
      nextCheckPoint: 0, currentTank: 0, fuelSum: 800, fuelMax: 1000, viewW: 1024, viewH: 768, debrisColors: 4, stat: 0, autopilot: 0 };
    return { loops: 100 + j, recvAt: j * 1000 / 14, self,
      ships: Array.from({ length: 16 }, (_, i) => ({ ...(i ? around(i, 120 + i * 20) : { x: cx, y: cy }), id: i, dir: (i * 8 + j * 3) % 128, shield: i % 3 === 0, cloak: false, eshield: false, phased: false, deflector: false })),
      fastshots: Array.from({ length: 6 }, (_, i) => ({ type: (i % 3) * 12 + 4 + (i % 2), pts: pts(12, i + j) })),
      debris: Array.from({ length: 10 }, (_, i) => ({ type: (i % 4) * 12 + 5 + (i % 3), pts: pts(20, i * 3 + j) })),
      radar: Array.from({ length: 16 }, (_, i) => ({ x: 0.5 + Math.cos(i) * 0.1, y: 0.5 + Math.sin(i) * 0.1, size: 3 })),
      refuel: [], connector: [], trans: [], paused: [], appearing: [], wormholes: [], balls: [], ecm: [around(9, 250)].map(p => ({ ...p, size: 80 })),
      lasers: Array.from({ length: 6 }, (_, i) => ({ color: i % 3, ...around(i * 2, 80), len: 150, dir: (i * 20 + j) % 128 })),
      missiles: Array.from({ length: 8 }, (_, i) => ({ ...around(i * 3, 200), len: 8, dir: (i * 16 + j) % 128 })),
      mines: Array.from({ length: 8 }, (_, i) => ({ ...around(i * 5, 300), team: i % 4, id: i % 2 ? i : -1 })),
      items: Array.from({ length: 6 }, (_, i) => ({ ...around(i * 7, 260), type: i + 1 })),
      wreckage: Array.from({ length: 8 }, (_, i) => ({ ...around(i * 11, 180), type: i % 3, size: 6 + i, rot: (i * 30 + j) % 128 })),
      asteroids: Array.from({ length: 6 }, (_, i) => ({ ...around(i * 13, 340), type: i % 2, size: 2 + i % 3, rot: (i * 20 + j) % 128 })),
      damaged: 0, destruct: 0, shutdown: null, thrustTime: [8, 10], shieldTime: [5, 10], phasingTime: null, roundDelay: null, timeLeft: 600, eyes: -1, modifiers: "" };
  });
  return { map, client, frames };
}

export function runHeavyCombatBench(opts: { canvas?: HTMLCanvasElement; frames?: number; warmup?: number; neon?: boolean; wallStyle?: WallStyle } = {}) {
  const { frames = 120, warmup = 10, neon = true, wallStyle = "filled" } = opts, head = opts.canvas ? null : createHeadlessCanvas();
  const restore = head?.installGlobals();
  try {
    const R = new Canvas2DRenderer(opts.canvas ?? head!.canvas), { map, client, frames: seq } = createHeavyCombatScene();
    R.fx.neon = neon; R.wallStyle = wallStyle; R.resize(); R.setMap(map);
    // render.ts ages HUD messages against performance.now(), not the synthetic frame clock, so anchor them to it
    const basePerf = performance.now();
    const hud: Hud = { fps: 60, serverFps: 14, ping: 40, kbps: 30, server: "bench", thrusting: true, talk: null, hint: null,
      messages: Array.from({ length: 6 }, (_, i) => ({ text: `Pilot${i + 1} was killed by Pilot${i + 2}'s shot`, t: basePerf - i * 500 })) };
    const draw = (i: number) => {
      const n = seq.length, f = seq[i % n], p = seq[(i + n - 1) % n], now = i * 1000 / 14 + 35;
      R.draw(client, { ...f, recvAt: now - 35, loops: 100 + i }, { ...p, loops: 99 + i }, now, hud, 0.5, 1000 / 14);
    };
    // Wall-cache warmup: blitWalls() only uses the tile cache once performance.now() is >= 150 ms past the first draw at
    // this zoom (kSince), then fills the view's tiles over a few frames before going live. That timer is the real clock,
    // so advancing synthetic `now` cannot settle it: keep drawing warmup frames until >= 200 ms of real time have passed
    // and the cache is live (capped at 2 s), so every timed frame runs in the same (cached) wall mode.
    let w = 0;
    while (w < warmup || R.wallCache && !R.wallTiles.live || performance.now() - basePerf < 200) {
      draw(w++);
      if (performance.now() - basePerf > 2000) break;
    }
    // keep drawing (same monotonic clock, cache stays warm) to the end of the scene cycle, so timing always starts at
    // phase 0 (seq[0], prev = seq[n - 1]) whatever the machine speed or Neon setting
    while (w % seq.length !== 0) draw(w++);
    const startPhase = w % seq.length;
    const times: number[] = [], live0 = R.wallTiles.live, dc0 = head?.stats.drawCalls ?? 0, sb0 = head?.stats.shadowBlurCalls ?? 0;
    let wallCacheFlips = 0;
    for (let i = w; i < w + frames; i++) {
      const t = performance.now(); draw(i); times.push(performance.now() - t);
      if (R.wallTiles.live !== live0) wallCacheFlips++;
    }
    const messagesLive = hud.messages.filter(m => performance.now() - m.t < MESSAGE_LIFE_MS).length;
    const { p50, p95, p99, mean, max } = summarizeFrameTimes(times), drawCalls = head ? head.stats.drawCalls - dc0 : 0, shadowBlurCalls = head ? head.stats.shadowBlurCalls - sb0 : 0;
    return { frames, neon, wallStyle, warmupFrames: w, startPhase, wallCacheLive: live0, wallCacheFlips, messagesLive, p50, p95, p99, mean, max, drawCalls, shadowBlurCalls, drawCallsPerFrame: drawCalls / Math.max(1, frames), shadowBlurPerFrame: shadowBlurCalls / Math.max(1, frames) };
  } finally { restore?.(); }
}
