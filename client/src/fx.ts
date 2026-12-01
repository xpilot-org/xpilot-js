// Optional eye candy on top of the classic look. Both off = pure classic.
//  Neon:    a cheap bloom (the frame downsampled to 1/4 resolution, blurred once, added back) plus additive radial
//           light pools around thrust, shields, shots and explosions. One blur per frame on a tiny canvas, no
//           per-segment shadowBlur, so it stays at display rate.
//  Scenery: parallax starfield and faint nebula seeded from the map name, a subtle texture inside walls, and a gentle
//           pulse on fuel stations, bases and wormholes. Never drawn over objects, so readability is unchanged.

export type Light = [x: number, y: number, r: number, rgb: string, a: number];

/** small deterministic PRNG (mulberry32) */
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function hashStr(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }

const mk = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

export class Fx {
  neon = false; scenery = false;
  lights: Light[] = [];
  private glow: HTMLCanvasElement | null = null; private glowG: CanvasRenderingContext2D | null = null;
  private seed = -1; private stars: HTMLCanvasElement[] = [];
  private pats: (CanvasPattern | null)[] = []; private nebPat: CanvasPattern | null = null; private wallPat: CanvasPattern | null = null;

  light(x: number, y: number, r: number, rgb: string, a: number) { if (this.neon && this.lights.length < 120) this.lights.push([x, y, r, rgb, a]); }

  // ---------------------------------------------------------------- scenery
  private build(g: CanvasRenderingContext2D, name: string) {
    const seed = hashStr(name || "xpilot"); if (seed === this.seed) return; this.seed = seed;
    const R = rng(seed);
    // three star layers (far = small, dim, many)
    this.stars = [0, 1, 2].map(layer => {
      const S = 512, c = mk(S, S), s = c.getContext("2d")!, n = [140, 60, 22][layer];
      for (let i = 0; i < n; i++) {
        const x = R() * S, y = R() * S, b = [0.35, 0.55, 0.85][layer] * (0.5 + R() * 0.5), z = [0.8, 1.1, 1.6][layer] * (0.7 + R() * 0.6);
        const tint = R(); s.fillStyle = tint < 0.15 ? `rgba(255,214,170,${b})` : tint < 0.35 ? `rgba(170,200,255,${b})` : `rgba(235,240,255,${b})`;
        s.beginPath(); s.arc(x, y, z / 2, 0, 7); s.fill();
      }
      return c;
    });
    // nebula: a handful of very soft colour clouds on a 1024 tile (drawn at low alpha, barely-there wisps)
    const N = 1024, c = mk(N, N), s = c.getContext("2d")!, hues = [[60, 120, 255], [150, 70, 220], [30, 200, 210], [220, 80, 140]];
    const base = Math.floor(R() * hues.length);
    for (let i = 0; i < 9; i++) {
      const [r, gg, b] = hues[(base + (i % 2 ? 1 : 0) + (i > 6 ? 2 : 0)) % hues.length], x = R() * N, y = R() * N, rad = 140 + R() * 260;
      for (const [dx, dy] of [[0, 0], [N, 0], [-N, 0], [0, N], [0, -N]]) {   // wrap so the tile seams vanish
        const gr = s.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
        gr.addColorStop(0, `rgba(${r},${gg},${b},0.16)`); gr.addColorStop(0.5, `rgba(${r},${gg},${b},0.06)`); gr.addColorStop(1, `rgba(${r},${gg},${b},0)`);
        s.fillStyle = gr; s.fillRect(0, 0, N, N);
      }
    }
    this.pats = this.stars.map(t => g.createPattern(t, "repeat")); this.nebPat = g.createPattern(c, "repeat");
    // wall interior: faint fill + fine diagonal hatching
    const w = mk(14, 14), ws = w.getContext("2d")!;
    ws.fillStyle = "rgba(40,70,170,0.10)"; ws.fillRect(0, 0, 14, 14);
    ws.strokeStyle = "rgba(110,150,255,0.13)"; ws.lineWidth = 1; ws.beginPath(); ws.moveTo(-2, 16); ws.lineTo(16, -2); ws.stroke();
    this.wallPat = g.createPattern(w, "repeat");
  }

  /** starfield + nebula under everything (screen space, parallax against the camera) */
  background(g: CanvasRenderingContext2D, dpr: number, name: string, camX: number, camY: number, W: number, H: number) {
    if (!this.scenery) return;
    this.build(g, name);
    const draw = (p: CanvasPattern | null, par: number, tile: number, alpha: number) => {
      if (!p) return; const ox = -((camX * par) % tile), oy = (camY * par) % tile;
      g.setTransform(dpr, 0, 0, dpr, dpr * ox, dpr * oy); g.globalAlpha = alpha; g.fillStyle = p;
      g.fillRect(-ox - tile, -oy - tile, W + 2 * tile, H + 2 * tile);
    };
    draw(this.nebPat, 0.05, 1024, 0.9);
    draw(this.pats[0], 0.08, 512, 1); draw(this.pats[1], 0.18, 512, 1); draw(this.pats[2], 0.32, 512, 1);
    g.globalAlpha = 1; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  /** pattern for wall interiors, anchored to the world (pass the screen position of world (0,0) and the scale) */
  wallFill(ox: number, oy: number, k: number): CanvasPattern | null {
    if (!this.scenery || !this.wallPat) return null;
    this.wallPat.setTransform(new DOMMatrix([k, 0, 0, k, ox, oy])); return this.wallPat;
  }
  /** gentle ambient pulse (fuel, bases, wormholes) */
  pulse(g: CanvasRenderingContext2D, x: number, y: number, r: number, rgb: string, phase: number) {
    if (!this.scenery) return;
    const a = 0.10 + 0.07 * Math.sin(performance.now() / 650 + phase);
    const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }

  // ---------------------------------------------------------------- neon
  /** bloom + light pools, after the world and before the HUD. Canvas transform must be dpr-only. */
  bloom(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement, dpr: number, W: number, H: number) {
    const lights = this.lights; this.lights = [];
    if (!this.neon) return;
    const gw = Math.max(1, Math.round(W / 4)), gh = Math.max(1, Math.round(H / 4));
    if (!this.glow || this.glow.width !== gw || this.glow.height !== gh) { this.glow = mk(gw, gh); this.glowG = this.glow.getContext("2d")!; }
    const q = this.glowG!;
    q.globalCompositeOperation = "copy"; q.filter = "blur(2.5px)"; q.drawImage(canvas, 0, 0, gw, gh);
    q.filter = "none"; q.globalCompositeOperation = "source-over";
    g.save(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalCompositeOperation = "lighter";
    // light pools first (soft), then the bloom twice-ish strong for that Tron edge glow
    for (const [x, y, r, rgb, a] of lights) {
      if (x < -r || y < -r || x > W + r || y > H + r) continue;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(0.4, `rgba(${rgb},${a * 0.35})`); gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    g.imageSmoothingEnabled = true; g.globalAlpha = 0.95; g.drawImage(this.glow!, 0, 0, W, H);
    g.globalAlpha = 0.45; g.drawImage(this.glow!, -2, -2, W + 4, H + 4);
    g.restore();
  }
}
