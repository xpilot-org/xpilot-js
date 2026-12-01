// Optional eye candy on top of the classic look. Both off = pure classic.
//  Neon:    a cheap bloom (the frame downsampled to 1/4 resolution, blurred once, added back) plus additive radial
//           light pools around thrust, shields, shots and explosions. One blur per frame on a tiny canvas, no
//           per-segment shadowBlur, so it stays at display rate.
//  Scenery: parallax starfield and faint nebula seeded from the map name, a subtle texture inside walls, and a gentle
//           pulse on fuel stations, bases and wormholes. Never drawn over objects, so readability is unchanged.

import { rng, hashStr, tileNoise, mkCanvas as mk, mod } from "./util";

/** the space colour under everything */
export const BG = "#02040a";

export type Light = [x: number, y: number, r: number, rgb: string, a: number];

export class Fx {
  neon = false; scenery = false;
  lights: Light[] = [];
  private glow: HTMLCanvasElement | null = null; private glowG: CanvasRenderingContext2D | null = null;
  private shrink: HTMLCanvasElement | null = null; private shrinkG: CanvasRenderingContext2D | null = null;
  private seed = -1; private stars: HTMLCanvasElement[] = []; private dust: Float32Array = new Float32Array(0);   // 512-px tile specks: x, y, r, alpha, blue?
  private wallPat: CanvasPattern | null = null;
  // the two background tiles at CSS resolution (sky: opaque, both fixed star layers; nebula: soft clouds), and the same
  // tiles baked at device resolution (nebula alpha included) so drawing them is an unscaled integer-offset pattern blit
  private skyTile: HTMLCanvasElement | null = null; private nebTile: HTMLCanvasElement | null = null;
  private baked: { key: string; sky: CanvasPattern; neb: CanvasPattern; skyN: number; nebN: number } | null = null;
  private sprites = new Map<string, HTMLCanvasElement>();

  /** queue a light pool for this frame (pooled tuples: no garbage per light) */
  light(x: number, y: number, r: number, rgb: string, a: number) {
    if (!this.neon || this.nLights >= 120) return;
    const L = this.lights[this.nLights++];
    if (L) { L[0] = x; L[1] = y; L[2] = r; L[3] = rgb; L[4] = a; } else this.lights.push([x, y, r, rgb, a]);
  }
  nLights = 0;

  // ---------------------------------------------------------------- scenery
  private build(g: CanvasRenderingContext2D, name: string) {
    const seed = hashStr(name || "xpilot"); if (seed === this.seed) return; this.seed = seed;
    const R = rng(seed);
    // three star layers (far = small, dim, many)
    this.stars = [0, 1, 2].map(layer => {
      const S = 512, c = mk(S, S), s = c.getContext("2d")!, n = [140, 60, 22][layer];
      for (let i = 0; i < n; i++) {
        const x = R() * S, y = R() * S, b = [0.22, 0.34, 0.55][layer] * (0.5 + R() * 0.5), z = [0.8, 1.1, 1.6][layer] * (0.7 + R() * 0.6);
        const tint = R(); s.fillStyle = tint < 0.15 ? `rgba(255,214,170,${b})` : tint < 0.35 ? `rgba(170,200,255,${b})` : `rgba(235,240,255,${b})`;
        s.beginPath(); s.arc(x, y, z / 2, 0, 7); s.fill();
      }
      return c;
    });
    // space dust in the ship's own plane (world-locked 1:1): crisp sparse specks that make speed and drift readable
    // (kept as a list of specks drawn directly: a scaled full-screen pattern fill is the most expensive op on software canvases)
    { const sp: number[][] = [];
      for (let i = 0; i < 64; i++) { const x = R() * 512, y = R() * 512, big = R() < 0.18, r = big ? 1.1 + R() * 0.5 : 0.6 + R() * 0.4, a = big ? 0.75 : 0.42 + R() * 0.3;
        sp.push([x, y, r, a, R() < 0.25 ? 1 : 0]); }
      sp.sort((p, q) => p[4] - q[4]); this.dust = Float32Array.from(sp.flat()); }
    // nebula: a handful of very soft colour clouds on a 1024 tile (drawn at low alpha, barely-there wisps)
    const N = 1024, c = mk(N, N), s = c.getContext("2d")!, hues = [[60, 120, 255], [150, 70, 220], [30, 200, 210], [220, 80, 140]];
    const base = Math.floor(R() * hues.length);
    for (let i = 0; i < 9; i++) {
      const [r, gg, b] = hues[(base + (i % 2 ? 1 : 0) + (i > 6 ? 2 : 0)) % hues.length], x = R() * N, y = R() * N, rad = 140 + R() * 260;
      for (let dx = -N; dx <= N; dx += N) for (let dy = -N; dy <= N; dy += N) {   // all 9 toroidal copies (corners too): no tile seams
        const gr = s.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
        gr.addColorStop(0, `rgba(${r},${gg},${b},0.07)`); gr.addColorStop(0.5, `rgba(${r},${gg},${b},0.025)`); gr.addColorStop(1, `rgba(${r},${gg},${b},0)`);
        s.fillStyle = gr; s.fillRect(0, 0, N, N);
      }
    }
    // both star layers are fixed (no parallax), so they are baked once onto an opaque space tile: the background starts
    // with one opaque pattern fill instead of a clear + two blended full-screen fills
    { const sky = mk(512, 512), q = sky.getContext("2d")!; q.fillStyle = BG; q.fillRect(0, 0, 512, 512);
      q.globalAlpha = 0.6; q.drawImage(this.stars[0], 0, 0); q.globalAlpha = 0.4; q.drawImage(this.stars[1], 0, 0);   // kept calm: the bloom pass lifts them too
      this.skyTile = sky; }
    this.nebTile = c; this.baked = null;
    // wall interior: procedural rock (tileable value-noise fBm, ridges, strata, craters, mineral veins), rendered once
    const w = rockTile(seed);
    this.wallPat = g.createPattern(w, "repeat");
  }

  /** starfield + nebula under everything (screen space, parallax against the camera) */
  // parallax runs on an UNWRAPPED camera: each frame adds the shortest-wrap step, so crossing a map seam (camX 5949 → 1)
  // is seamless (camX·parallax mod tile would otherwise jump, the tile never divides the map width × parallax)
  private ux = 0; private uy = 0; private lastX = NaN; private lastY = NaN;
  background(g: CanvasRenderingContext2D, dpr: number, name: string, camX0: number, camY0: number, W: number, H: number, MW = 0, MH = 0, k = 1) {
    if (!this.scenery) return;
    this.build(g, name);
    let dx = camX0 - this.lastX, dy = camY0 - this.lastY;
    if (MW) dx -= MW * Math.round(dx / MW); if (MH) dy -= MH * Math.round(dy / MH);
    if (!isFinite(dx) || !isFinite(dy)) { this.ux = camX0; this.uy = camY0; }
    else { this.ux += dx; this.uy += dy; }      // respawn: a teleport is a jump on screen anyway, but stars keep their continuity
    this.lastX = camX0; this.lastY = camY0;
    const camX = this.ux, camY = this.uy, B = this.bake(g, dpr), cw = g.canvas.width, ch = g.canvas.height;
    const draw = (p: CanvasPattern, par: number, tile: number, N: number) => {
      // whole device pixels and no scaling: every pixel is a straight copy of a tile pixel (a scaled or sub-pixel
      // pattern makes every pixel a filtered sample, the most expensive fill on software canvases)
      const sc = N / tile, ox = -Math.round(mod(camX * par, tile) * sc), oy = Math.round(mod(camY * par, tile) * sc);
      p.setTransform(new DOMMatrix([1, 0, 0, 1, ox, oy])); g.fillStyle = p; g.fillRect(0, 0, cw, ch);
    };
    // three planes: distant stars fixed (too far for parallax), smoky nebulae with gentle parallax in between, and the
    // world-locked dust in the ships' own plane (1:1) below
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
    draw(B.sky, 0, 512, B.skyN);
    draw(B.neb, 0.25, 1024, B.nebN);
    // dust: 1:1 with the world (same plane as the ships); the tile is stretched so a whole number spans a wrap map.
    // Tile point (u, v) is world (u·tx/512, −v·ty/512) → screen (W/2 + (wx − cam)·k, H/2 − (wy − cam)·k)
    const D = this.dust;
    if (D.length) {
      const tx = MW ? MW / Math.max(1, Math.round(MW / 512)) : 512, ty = MH ? MH / Math.max(1, Math.round(MH / 512)) : 512;
      const sx = k * tx / 512, sy = k * ty / 512, ox = W / 2 - camX0 * k, oy = H / 2 + camY0 * k, rk = (sx + sy) / 2;
      const i0 = Math.floor(-ox / (512 * sx)) - 1, i1 = Math.floor((W - ox) / (512 * sx)) + 1, j0 = Math.floor(-oy / (512 * sy)) - 1, j1 = Math.floor((H - oy) / (512 * sy)) + 1;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); let blue = -1;
      for (let n = 0; n < D.length; n += 5) {
        if (D[n + 4] !== blue) { blue = D[n + 4]; g.fillStyle = blue ? "rgb(170,215,255)" : "rgb(230,238,255)"; }
        const r = Math.max(0.35, D[n + 2] * rk); g.globalAlpha = D[n + 3];
        for (let i = i0; i <= i1; i++) { const x = ox + (D[n] + 512 * i) * sx; if (x < -r || x > W + r) continue;
          for (let j = j0; j <= j1; j++) { const y = oy + (D[n + 1] + 512 * j) * sy; if (y < -r || y > H + r) continue;
            g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); } }
      }
    }
    g.globalAlpha = 1; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  /** The sky and nebula tiles resampled once to device resolution (a whole number of device pixels per tile, so the
   *  repeat stays seamless), drawn through a repeating pattern so the edge samples wrap like the live scaled pattern did. */
  private bake(g: CanvasRenderingContext2D, dpr: number) {
    const key = `${this.seed}|${dpr}`;
    if (this.baked?.key === key) return this.baked;
    const one = (src: HTMLCanvasElement, tile: number, alpha: number) => {
      const N = Math.max(1, Math.round(tile * dpr)), c = mk(N, N), q = c.getContext("2d")!, p = q.createPattern(src, "repeat")!;
      q.imageSmoothingEnabled = true; q.setTransform(N / tile, 0, 0, N / tile, 0, 0); q.globalAlpha = alpha; q.fillStyle = p; q.fillRect(0, 0, tile, tile);
      return { pat: g.createPattern(c, "repeat")!, N };
    };
    const sky = one(this.skyTile!, 512, 1), neb = one(this.nebTile!, 1024, 0.4);   // nebula alpha baked in (faint mist under the bloom)
    return this.baked = { key, sky: sky.pat, neb: neb.pat, skyN: sky.N, nebN: neb.N };
  }
  /** A light pool as a sprite: the radial gradient drawn once per colour at full strength (128 px radius), then
   *  stamped with globalAlpha = strength and scaled to the radius. Same falloff as building the gradient per light. */
  private sprite(rgb: string, pulse: boolean): HTMLCanvasElement {
    const key = (pulse ? "p" : "l") + rgb; let c = this.sprites.get(key);
    if (c) return c;
    const R = 128; c = mk(2 * R, 2 * R); const q = c.getContext("2d")!, gr = q.createRadialGradient(R, R, 0, R, R, R);
    gr.addColorStop(0, `rgba(${rgb},1)`);
    if (!pulse) gr.addColorStop(0.4, `rgba(${rgb},0.35)`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    q.fillStyle = gr; q.fillRect(0, 0, 2 * R, 2 * R);
    if (this.sprites.size > 64) this.sprites.clear();   // colours come from a small fixed set; this is only a backstop
    this.sprites.set(key, c); return c;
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
    const ga = g.globalAlpha; g.globalAlpha = ga * a; g.drawImage(this.sprite(rgb, true), x - r, y - r, 2 * r, 2 * r); g.globalAlpha = ga;
  }

  // ---------------------------------------------------------------- neon
  /** bloom + light pools, after the world and before the HUD. Canvas transform must be dpr-only.
   *  The frame is first downscaled to 1/4 with a plain copy, and only that small image is blurred: a canvas filter on
   *  the full-size source costs ~20 ms per frame on software (non-GPU) canvases, the small blur well under 1 ms. The
   *  two glow passes (0.7 + a slightly larger 0.25 halo) are summed at 1/4 size too, so one full-screen upscale remains. */
  bloom(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement, dpr: number, W: number, H: number) {
    const lights = this.lights;
    const n = this.nLights; this.nLights = 0;
    if (!this.neon) return;
    const gw = Math.max(1, Math.round(W / 4)), gh = Math.max(1, Math.round(H / 4));
    if (!this.glow || this.glow.width !== gw || this.glow.height !== gh) {
      this.glow = mk(gw, gh); this.glowG = this.glow.getContext("2d")!; this.shrink = mk(gw, gh); this.shrinkG = this.shrink.getContext("2d")!;
    }
    const q = this.glowG!, sg = this.shrinkG!;
    sg.globalCompositeOperation = "copy"; sg.globalAlpha = 1; sg.drawImage(canvas, 0, 0, gw, gh);           // 1/4-size frame
    q.globalCompositeOperation = "copy"; q.filter = "blur(2.5px)"; q.drawImage(this.shrink!, 0, 0); q.filter = "none";   // blurred
    sg.globalAlpha = 0.7; sg.drawImage(this.glow!, 0, 0);                                                     // glow…
    sg.globalCompositeOperation = "lighter"; sg.globalAlpha = 0.25; sg.drawImage(this.glow!, -0.5, -0.5, gw + 1, gh + 1);   // …+ halo
    sg.globalCompositeOperation = "source-over"; sg.globalAlpha = 1;
    g.save(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalCompositeOperation = "lighter";
    // light pools first (soft), then the bloom for that Tron edge glow
    for (let i = 0; i < n; i++) {
      const [x, y, r, rgb, a] = lights[i];
      if (x < -r || y < -r || x > W + r || y > H + r) continue;
      g.globalAlpha = a; g.drawImage(this.sprite(rgb, false), x - r, y - r, 2 * r, 2 * r);
    }
    g.globalAlpha = 1;
    g.imageSmoothingEnabled = true; g.drawImage(this.shrink!, 0, 0, W, H);
    g.restore();
  }
}

/** 256×256 seamless rock texture: dark blue-grey stone with ridged fBm grain, bent strata, a few craters and thin veins. */
function rockTile(seed: number): HTMLCanvasElement {
  const S = 256, R = rng(seed ^ 0x9e3779b9);
  const vn = tileNoise(R);   // tileable value noise, u,v in 0..1
  const craters = Array.from({ length: 5 }, () => ({ x: R() * S, y: R() * S, r: 6 + R() * 18 }));
  const veinPhase = R() * 10, strataTilt = (R() - 0.5) * 0.6;
  const c = mk(S, S), g = c.getContext("2d")!, img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    const fbm = vn(u, v, 0) * 0.45 + vn(u, v, 1) * 0.27 + vn(u, v, 2) * 0.15 + vn(u, v, 3) * 0.09 + vn(u, v, 4) * 0.04;
    const ridge = 1 - Math.abs(2 * vn(u, v, 2) - 1);
    const strata = Math.sin((v + u * strataTilt + fbm * 0.35) * Math.PI * 2 * 6);   // 6 bands per tile keeps it seamless
    let L = 0.085 + 0.09 * fbm + 0.05 * ridge * ridge * ridge + 0.018 * strata + 0.02 * (vn(u, v, 4) - 0.5);
    for (const cr of craters) {   // wrap-aware distance
      let dx = Math.abs(x - cr.x), dy = Math.abs(y - cr.y); dx = Math.min(dx, S - dx); dy = Math.min(dy, S - dy);
      const q = Math.hypot(dx, dy) / cr.r;
      if (q < 1) L *= 0.62 + 0.25 * q * q; else if (q < 1.25) L += 0.03 * (1.25 - q) * 4 * ((x - cr.x + y - cr.y) < 0 ? 1 : 0.3);
    }
    const vein = Math.abs(vn(u, v, 1) + 0.5 * vn(u, v, 3) - 0.75 + 0.02 * Math.sin(veinPhase));
    const vv = vein < 0.012 ? (0.012 - vein) / 0.012 : 0;
    const o = (y * S + x) * 4;
    d[o] = Math.min(255, (L * 0.62 + vv * 0.10) * 255); d[o + 1] = Math.min(255, (L * 0.72 + vv * 0.20) * 255); d[o + 2] = Math.min(255, (L * 1.0 + vv * 0.30) * 255); d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}
