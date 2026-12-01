// Small shared helpers: numeric clamps, toroidal (wrap) math, seeded randomness, offscreen canvases. Pure and DOM-free
// except `mkCanvas`, so the unit tests can import them.

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** v mod m in [0, m) for any sign of v */
export const mod = (v: number, m: number) => ((v % m) + m) % m;
/** shortest signed distance on a ring of size M (M ≤ 0: no wrap) */
export const wrapDelta = (d: number, M: number) => (M > 0 ? d - M * Math.round(d / M) : d);

/** small deterministic PRNG (mulberry32): a function returning uniform numbers in [0, 1) */
export function rng(seed: number): () => number {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** FNV-1a 32-bit string hash */
export function hashStr(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }

/** Tileable value-noise octaves on [0,1)² (grid sizes 4…64, smoothstep-interpolated, wrapping at the tile edge):
 *  `vn(u, v, octave)` → [0, 1). Seeded from `R`, so the same R sequence always gives the same texture. */
export function tileNoise(R: () => number, sizes = [4, 8, 16, 32, 64]) {
  const grids = sizes.map(n => { const a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = R(); return { n, a }; });
  return (u: number, v: number, gi: number) => {
    const { n, a } = grids[gi], fx = u * n, fy = v * n, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const xa = mod(x0, n), xb = mod(x0 + 1, n), ya = mod(y0, n) * n, yb = mod(y0 + 1, n) * n;
    const top = a[ya + xa] + (a[ya + xb] - a[ya + xa]) * sx, bot = a[yb + xa] + (a[yb + xb] - a[yb + xa]) * sx;
    return top + (bot - top) * sy;
  };
}

export const mkCanvas = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
