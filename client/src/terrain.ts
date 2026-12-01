// Scenery terrain: every wall "island" (connected wall blocks, or one NG polygon) gets its own biome, a seamless
// procedural rock texture and matching low-profile surface details just inside its crust. Everything is computed once
// per map; per frame it is a few pattern fills and the Path2Ds of the visible 256 px chunks.
import { GameMap } from "./net/map";
import { PolyMap } from "./net/polymap";
import { SETUP, BLOCK_SZ as B } from "./net/proto";

export const BIOMES = ["basalt", "sandstone", "magma", "ice", "moss", "amethyst", "brass", "sulfur"] as const;
/** Per biome: rock tint, vein/fissure colour, vein width & strength, strata strength & band count, craters, body brightness,
 *  rim (crust light) colour. Kept dark so ships, shots and sparks still pop, but each with its own clear hue. */
interface BiomeP { tint: [number, number, number]; vein: [number, number, number]; vw: number; vk: number; strata: number; bands: number; craters: number; L: number; panels?: boolean; facets?: boolean; rim: string }
export const BIOME_P: BiomeP[] = [
  { tint: [0.62, 0.72, 1.0], vein: [0.3, 0.4, 0.6],  vw: 0.010, vk: 0.16, strata: 0.014, bands: 5, craters: 6, L: 1.0,  rim: "140,165,215" },   // basalt / slate
  { tint: [1.25, 0.62, 0.36], vein: [1.0, 0.7, 0.45], vw: 0.008, vk: 0.14, strata: 0.034, bands: 11, craters: 0, L: 1.12, rim: "255,150,95" },   // Martian sandstone canyon
  { tint: [0.5, 0.42, 0.5],  vein: [1.0, 0.5, 0.12], vw: 0.022, vk: 0.75, strata: 0.01, bands: 4, craters: 3, L: 0.72, rim: "255,120,50" },    // obsidian with magma fissures
  { tint: [0.55, 0.85, 1.25], vein: [0.75, 0.95, 1.0], vw: 0.014, vk: 0.3, strata: 0.012, bands: 3, craters: 0, L: 1.05, facets: true, rim: "150,225,255" },   // glacial ice cavern
  { tint: [0.36, 0.95, 0.75], vein: [0.3, 1.0, 0.8], vw: 0.02, vk: 0.42, strata: 0.012, bands: 5, craters: 0, L: 0.95, rim: "90,240,190" },   // bioluminescent moss
  { tint: [0.85, 0.52, 1.2], vein: [0.95, 0.65, 1.0], vw: 0.016, vk: 0.38, strata: 0.01, bands: 4, craters: 2, L: 0.95, facets: true, rim: "200,150,255" },   // amethyst geode
  { tint: [1.05, 0.82, 0.48], vein: [0.3, 0.6, 0.85], vw: 0, vk: 0, strata: 0, bands: 5, craters: 0, L: 1.0, panels: true, rim: "235,195,120" },   // weathered brass hull
  { tint: [1.15, 0.95, 0.38], vein: [1.0, 0.92, 0.35], vw: 0.009, vk: 0.22, strata: 0.04, bands: 8, craters: 1, L: 1.0, rim: "240,210,90" },    // ochre / sulfur strata
];
type Biome = number;

function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function hashStr(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
const hash2 = (a: number, b: number) => { let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35); h ^= h >>> 15; return h >>> 0; };
const mk = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

// ---------------------------------------------------------------- textures (seamless: every term is periodic in the tile)
function biomeTile(seed: number, biome: Biome): HTMLCanvasElement {
  const S = 256, R = rng(seed ^ (biome * 0x51ed27));
  const grids = [4, 8, 16, 32, 64].map(n => { const a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = R(); return { n, a }; });
  const vn = (u: number, v: number, gi: number) => {
    const { n, a } = grids[gi], fx = u * n, fy = v * n, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty), i = (X: number, Y: number) => a[(((Y % n) + n) % n) * n + (((X % n) + n) % n)];
    const top = i(x0, y0) + (i(x0 + 1, y0) - i(x0, y0)) * sx, bot = i(x0, y0 + 1) + (i(x0 + 1, y0 + 1) - i(x0, y0 + 1)) * sx;
    return top + (bot - top) * sy;
  };
  const P = BIOME_P[biome];
  const craters = Array.from({ length: P.craters }, () => ({ x: R() * S, y: R() * S, r: 6 + R() * 18 }));
  const kx = Math.floor(R() * 3) - 1, bands = P.bands;       // integer slopes keep strata periodic
  const [tr, tg, tb] = P.tint, [vr, vg, vb] = P.vein;
  // ice / amethyst facets: a periodic Voronoi-ish cell shading (cells wrap around the tile)
  const cells = P.facets ? Array.from({ length: 14 }, () => ({ x: R() * S, y: R() * S, l: R() })) : [];
  const c = mk(S, S), g = c.getContext("2d")!, img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    const fbm = vn(u, v, 0) * 0.45 + vn(u, v, 1) * 0.27 + vn(u, v, 2) * 0.15 + vn(u, v, 3) * 0.09 + vn(u, v, 4) * 0.04;
    const ridge = 1 - Math.abs(2 * vn(u, v, 2) - 1);
    const strata = Math.sin(2 * Math.PI * (bands * v + kx * u) + fbm * 3.2);
    let L = (0.075 + 0.08 * fbm + 0.045 * ridge ** 3 + P.strata * strata + 0.018 * (vn(u, v, 4) - 0.5)) * P.L;
    if (cells.length) {
      let b1 = 1e9, b2 = 1e9, bl = 0;
      for (const ce of cells) { let dx = Math.abs(x - ce.x), dy = Math.abs(y - ce.y); dx = Math.min(dx, S - dx); dy = Math.min(dy, S - dy);
        const dd = dx * dx + dy * dy; if (dd < b1) { b2 = b1; b1 = dd; bl = ce.l; } else if (dd < b2) b2 = dd; }
      const edge = Math.sqrt(b2) - Math.sqrt(b1);
      L = L * (0.75 + 0.5 * bl) + (edge < 1.5 ? 0.035 : 0);
    }
    if (P.panels) {                                                       // brass hull: panel seams + rivets on a 64 px grid
      const px = x % 64, py = y % 64, off = (Math.floor(y / 64) % 2) * 32, qx = (x + off) % 64;
      L = 0.085 + 0.03 * fbm + 0.01 * (vn(u, v, 4) - 0.5) + 0.02 * (vn(u, v, 1) - 0.5);   // weathering
      if (py < 1 || qx < 1) L *= 0.45; else if (py < 2 || qx < 2) L *= 1.35;
      if ((px === 6 || px === 58) && (py % 16 === 8)) L += 0.07;
    }
    for (const cr of craters) {
      let dx = Math.abs(x - cr.x), dy = Math.abs(y - cr.y); dx = Math.min(dx, S - dx); dy = Math.min(dy, S - dy);
      const q = Math.hypot(dx, dy) / cr.r;
      if (q < 1) L *= 0.62 + 0.25 * q * q; else if (q < 1.25) L += 0.025 * (1.25 - q) * 4;
    }
    const vein = Math.abs(vn(u, v, 1) + 0.5 * vn(u, v, 3) - 0.75);
    const vv = P.vw && vein < P.vw ? (P.vw - vein) / P.vw : 0;
    const k = P.vk;
    const o = (y * S + x) * 4;
    d[o] = Math.min(255, (L * tr + vv * vr * k) * 255); d[o + 1] = Math.min(255, (L * tg + vv * vg * k) * 255);
    d[o + 2] = Math.min(255, (L * tb + vv * vb * k) * 255); d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// ---------------------------------------------------------------- surface features
interface ChunkArt { fill: Path2D[]; stroke: Path2D[]; glow: Path2D[] }   // indexed by biome
const FEAT = [   // per biome: fill, stroke, glow colours
  { fill: "rgba(70,82,104,0.85)", stroke: "rgba(150,170,210,0.45)", glow: "" },                          // basalt crags
  { fill: "rgba(150,72,40,0.85)", stroke: "rgba(255,160,100,0.5)", glow: "" },                            // sandstone ledges
  { fill: "rgba(40,30,36,0.9)", stroke: "rgba(255,120,40,0.55)", glow: "rgba(255,140,40,0.8)" },          // magma vents
  { fill: "rgba(120,190,235,0.35)", stroke: "rgba(200,240,255,0.7)", glow: "rgba(190,240,255,0.6)" },     // icicles / frost
  { fill: "rgba(20,80,60,0.8)", stroke: "rgba(80,240,180,0.5)", glow: "rgba(110,255,200,0.7)" },          // moss tendrils
  { fill: "rgba(110,60,160,0.75)", stroke: "rgba(215,170,255,0.7)", glow: "rgba(220,170,255,0.65)" },     // crystal clusters
  { fill: "rgba(120,96,52,0.9)", stroke: "rgba(230,195,120,0.55)", glow: "rgba(255,90,70,0.6)" },          // riveted brass
  { fill: "rgba(140,110,30,0.85)", stroke: "rgba(250,220,90,0.5)", glow: "rgba(255,230,90,0.55)" },       // sulfur crusts
];
const CH = 256;
export const MASK_RES = 3;   // biome mask pixels per block (bilinear-smoothed when drawn)

/** Decorate one crust segment p→q (world px, y up); n = inward unit normal. Depth stays ≤ 7 px inside the wall. */
function decorate(art: ChunkArt, b: Biome, px: number, py: number, qx: number, qy: number, nx: number, ny: number, seed: number) {
  const R = rng(seed), len = Math.hypot(qx - px, qy - py); if (len < 4) return;
  const tx = (qx - px) / len, ty = (qy - py) / len;
  const at = (s: number, dpt: number): [number, number] => [px + tx * s + nx * dpt, py + ty * s + ny * dpt];
  const F = art.fill[b], S = art.stroke[b], G = art.glow[b];
  const count = Math.max(1, Math.round(len / 14));
  for (let i = 0; i < count; i++) {
    const s = (i + 0.2 + R() * 0.6) * len / count;
    if (b === 0) {        // basalt: crags / rubble lumps on the crust
      const w = 4 + R() * 6, h = 2 + R() * 4; const a = at(s - w / 2, 0.5), m = at(s - w * 0.1, h), m2 = at(s + w * 0.25, h * 0.6), e = at(s + w / 2, 0.5);
      F.moveTo(...a); F.lineTo(...m); F.lineTo(...m2); F.lineTo(...e); F.closePath(); S.moveTo(...a); S.lineTo(...m); S.lineTo(...m2);
    } else if (b === 1) { // sandstone: stepped ledges parallel to the crust
      const w = 7 + R() * 9, d1 = 1.2 + R() * 2.5, d2 = d1 + 1.5 + R() * 1.5;
      F.moveTo(...at(s - w / 2, d1)); F.lineTo(...at(s + w / 2, d1)); F.lineTo(...at(s + w / 2 - 1.5, d2)); F.lineTo(...at(s - w / 2 + 1.5, d2)); F.closePath();
      S.moveTo(...at(s - w / 2, d1)); S.lineTo(...at(s + w / 2, d1));
    } else if (b === 2) { // magma: glowing vents and short lava cracks running inward
      if (R() < 0.45) { const c = at(s, 2.5 + R() * 2); G.moveTo(c[0] + 1.6, c[1]); G.arc(c[0], c[1], 1.6, 0, 7); }
      if (R() < 0.5) { S.moveTo(...at(s, 0.5)); S.lineTo(...at(s + (R() - 0.5) * 4, 3 + R() * 2)); S.lineTo(...at(s + (R() - 0.5) * 6, 5.5 + R() * 1.5)); }
    } else if (b === 3) { // ice: icicles hanging inward + frost glints
      const w = 1.6 + R() * 2.2, h = 3.5 + R() * 3.5; const a = at(s - w / 2, 0.4), tip = at(s, h), e = at(s + w / 2, 0.4);
      F.moveTo(...a); F.lineTo(...tip); F.lineTo(...e); F.closePath(); S.moveTo(...a); S.lineTo(...tip);
      if (R() < 0.15) { const f = at(s + 3, 1.5); G.moveTo(f[0] + 0.8, f[1]); G.arc(f[0], f[1], 0.8, 0, 7); }
    } else if (b === 4) { // moss: curling tendrils + bioluminescent spores
      const c = at(s, 0.8); S.moveTo(...c); S.bezierCurveTo(...at(s + 3 + R() * 2, 2), ...at(s - 2 - R() * 2, 4), ...at(s + (R() - 0.5) * 4, 6 + R() * 1.5));
      if (R() < 0.35) { const v = at(s + (R() - 0.5) * 6, 2 + R() * 4); G.moveTo(v[0] + 1, v[1]); G.arc(v[0], v[1], 1, 0, 7); }
    } else if (b === 5) { // amethyst: clusters of 2–3 crystals growing inward
      const n = 2 + Math.floor(R() * 2);
      for (let q = 0; q < n; q++) { const o = (q - (n - 1) / 2) * 2.4, w = 1.6 + R() * 1.6, h = 3.5 + R() * 3.5, lean = o * 0.6 + (R() - 0.5) * 1.5;
        const a = at(s + o - w / 2, 0.4), tip = at(s + o + lean, h), e = at(s + o + w / 2, 0.4);
        F.moveTo(...a); F.lineTo(...tip); F.lineTo(...e); F.closePath(); S.moveTo(...a); S.lineTo(...tip); S.lineTo(...e);
        if (R() < 0.15) { G.moveTo(tip[0] + 0.8, tip[1]); G.arc(tip[0], tip[1], 0.8, 0, 7); } }
    } else if (b === 6) { // brass hull: rivets along a trim line, panel notches, rare warning light
      if (i === 0) { S.moveTo(...at(0, 3)); S.lineTo(...at(len, 3)); }
      const r = at(s, 5.2); F.moveTo(r[0] + 0.9, r[1]); F.arc(r[0], r[1], 0.9, 0, 7);
      if (R() < 0.3) { S.moveTo(...at(s + 4, 0.5)); S.lineTo(...at(s + 4, 3)); }
      if (R() < 0.06) { const l = at(s - 3, 1.8); G.moveTo(l[0] + 1, l[1]); G.arc(l[0], l[1], 1, 0, 7); }
    } else {              // sulfur: crusty nodules + bright mineral specks
      const c = at(s, 1.5 + R() * 2), rr = 1.2 + R() * 1.8; F.moveTo(c[0] + rr, c[1]); F.arc(c[0], c[1], rr, 0, 7);
      if (R() < 0.3) { const v = at(s + 2.5, 1 + R() * 3); G.moveTo(v[0] + 0.7, v[1]); G.arc(v[0], v[1], 0.7, 0, 7); }
    }
  }
}

export class Terrain {
  ready = false; key = "";
  private seed = 0; private tiles: (CanvasPattern | null)[] = [];
  /** block maps: biome per block (255 = none); poly maps: biome per polygon */
  blockBiome: Uint8Array | null = null; polyBiome: Uint8Array | null = null;
  private chunks = new Map<number, ChunkArt>(); private NX = 1; private NY = 1; private MW = 1; private MH = 1;
  biomesUsed = new Set<number>();
  /** block maps: continents (island ids), per-block biome bits present (for culling layers), biome layer order + alpha masks
   *  (MASK_RES px per block, row 0 = world y 0) used to cross-fade provinces */
  continents = new Set<number>(); islandId: Int32Array | null = null; blockBits: Uint8Array | null = null;
  layerOrder: number[] = []; masks: HTMLCanvasElement[] = [];

  build(m: GameMap | PolyMap, g: CanvasRenderingContext2D) {
    const key = m.setup.name + "|" + m.setup.width + "x" + m.setup.height + "|" + (m instanceof PolyMap ? "p" : "b");
    if (key === this.key) return; this.key = key;
    this.seed = hashStr(m.setup.name || "xpilot"); this.chunks.clear(); this.biomesUsed.clear(); this.tiles = []; this.continents.clear(); this.masks = []; this.blend.clear(); this.layerOrder = []; this.blockBits = null;
    this.MW = m.setup.width; this.MH = m.setup.height; this.NX = Math.ceil(this.MW / CH); this.NY = Math.ceil(this.MH / CH);
    if (m instanceof PolyMap) this.buildPoly(m); else this.buildBlocks(m);
    for (let b = 0; b < BIOMES.length; b++) this.tiles.push(this.biomesUsed.has(b) ? g.createPattern(biomeTile(this.seed, b), "repeat") : null);
    this.ready = true;
  }
  private biomeFor(id: number, cx: number, cy: number) {
    // deterministic from map + island; neighbouring islands avoid repeating the same biome where possible
    return hash2(this.seed, id * 7919 + Math.floor(cx / 700) * 131 + Math.floor(cy / 700)) % BIOMES.length;
  }
  private art(x: number, y: number): ChunkArt {
    const cx = Math.min(this.NX - 1, Math.max(0, Math.floor(x / CH))), cy = Math.min(this.NY - 1, Math.max(0, Math.floor(y / CH))), k = cy * this.NX + cx;
    let a = this.chunks.get(k);
    if (!a) { a = { fill: BIOMES.map(() => new Path2D()), stroke: BIOMES.map(() => new Path2D()), glow: BIOMES.map(() => new Path2D()) }; this.chunks.set(k, a); }
    return a;
  }
  private buildBlocks(m: GameMap) {
    const X = m.X, Y = m.Y, solid = (t: number) => t === SETUP.FILLED || t === SETUP.FILLED_NO_DRAW || t === SETUP.FUEL || (t >= SETUP.REC_RU && t <= SETUP.REC_LD);
    const id = new Int32Array(X * Y).fill(-1); let n = 0; const biome = new Uint8Array(X * Y).fill(255);
    const stack: number[] = [];
    for (let i = 0; i < X * Y; i++) {
      if (id[i] >= 0 || !solid(m.data[i])) continue;
      const cells: number[] = []; stack.push(i); id[i] = n;
      while (stack.length) {
        const c = stack.pop()!; cells.push(c); const x = Math.floor(c / Y), y = c % Y;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          let nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= X || ny < 0 || ny >= Y) { if (!m.wrap) continue; nx = (nx + X) % X; ny = (ny + Y) % Y; }
          const j = nx * Y + ny; if (id[j] < 0 && solid(m.data[j])) { id[j] = n; stack.push(j); }
        }
      }
      let sx = 0, sy = 0; for (const c of cells) { sx += Math.floor(c / Y); sy += c % Y; }
      if (cells.length <= 160) { const b = this.biomeFor(n, (sx / cells.length) * B, (sy / cells.length) * B); for (const c of cells) biome[c] = b; this.biomesUsed.add(b); }
      else this.continents.add(n);   // a continent (The Globe): organic soft-Voronoi provinces, below
      n++;
    }
    this.islandId = id;
    // ---- continents: domain-warped soft Voronoi. Province seeds sit on a jittered 12-block grid (brass plating never: it
    // stays on whole small islands); each sample point is warped by low-frequency noise so borders curve, and weights
    // are a soft-min over seed distances so neighbouring provinces cross-fade over ~3 blocks instead of a straight cut.
    const R = MASK_RES, MWd = X * R, MHd = Y * R, nb = BIOMES.length, Wt = new Float32Array(nb * MWd * MHd);
    const seedB = (isl: number, gx: number, gy: number) => { const h = hash2(this.seed ^ (isl * 0x9e37), gx * 977 + gy * 131); let b = h % (nb - 1); if (b >= 6) b++; return b; };
    const seedP = (gx: number, gy: number) => { const h = hash2(this.seed, gx * 7331 + gy * 3119); return [(gx + 0.2 + 0.6 * ((h & 1023) / 1023)) * 12, (gy + 0.2 + 0.6 * (((h >> 10) & 1023) / 1023)) * 12]; };
    const vnoise = (x: number, y: number, o: number) => { const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0, sx2 = tx * tx * (3 - 2 * tx), sy2 = ty * ty * (3 - 2 * ty);
      const h = (a: number, b: number) => (hash2(this.seed + o, a * 1619 + b * 31337) & 0xffff) / 0xffff;
      const t = h(x0, y0) + (h(x0 + 1, y0) - h(x0, y0)) * sx2, u = h(x0, y0 + 1) + (h(x0 + 1, y0 + 1) - h(x0, y0 + 1)) * sx2; return t + (u - t) * sy2; };
    const tmp = new Float32Array(nb);
    const islandNear = (x: number, y: number) => {   // own island, or a neighbour's for the empty blocks right next to a wall
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        let nx = x + dx, ny = y + dy; if (m.wrap) { nx = (nx + X) % X; ny = (ny + Y) % Y; } else if (nx < 0 || nx >= X || ny < 0 || ny >= Y) continue;
        const j = nx * Y + ny; if (id[j] >= 0) return j; }
      return -1; };
    const blockBits = new Uint8Array(X * Y);
    for (let x = 0; x < X; x++) for (let y = 0; y < Y; y++) {
      const j = islandNear(x, y); if (j < 0) continue; const isl = id[j];
      for (let sy = 0; sy < R; sy++) for (let sx = 0; sx < R; sx++) {
        const o = (y * R + sy) * MWd + (x * R + sx);
        if (!this.continents.has(isl)) { Wt[biome[j] * MWd * MHd + o] = 1; blockBits[x * Y + y] |= 1 << biome[j]; continue; }
        const px = x + (sx + 0.5) / R, py = y + (sy + 0.5) / R;
        const wx = px + 5 * (vnoise(px / 9, py / 9, 1) - 0.5) + 2 * (vnoise(px / 3.5, py / 3.5, 3) - 0.5);
        const wy = py + 5 * (vnoise(px / 9, py / 9, 2) - 0.5) + 2 * (vnoise(px / 3.5, py / 3.5, 4) - 0.5);
        const gx = Math.floor(wx / 12), gy = Math.floor(wy / 12); let dmin = 1e9; const ds: [number, number][] = [];
        for (let a = -1; a <= 1; a++) for (let b2 = -1; b2 <= 1; b2++) { const [qx, qy] = seedP(gx + a, gy + b2), d = Math.hypot(wx - qx, wy - qy); ds.push([d, seedB(isl, gx + a, gy + b2)]); if (d < dmin) dmin = d; }
        tmp.fill(0); let tot = 0;
        for (const [d, b] of ds) { const w = Math.exp(-(d - dmin) / 0.9); tmp[b] += w; tot += w; }
        for (let b = 0; b < nb; b++) if (tmp[b] > 0) { const w = tmp[b] / tot; Wt[b * MWd * MHd + o] = w; if (w > 0.01) blockBits[x * Y + y] |= 1 << b; }
      }
      if (this.continents.has(isl) && id[x * Y + y] >= 0) {   // primary biome (rim colour + surface features) = strongest at the block centre
        let best = 0, bw = -1; const o0 = (y * R + (R >> 1)) * MWd + (x * R + (R >> 1));
        for (let b = 0; b < nb; b++) { const w = Wt[b * MWd * MHd + o0]; if (w > bw) { bw = w; best = b; } }
        biome[x * Y + y] = best; this.biomesUsed.add(best);
      }
    }
    for (let i = 0; i < X * Y; i++) for (let b = 0; b < nb; b++) if (blockBits[i] & (1 << b)) this.biomesUsed.add(b);
    // layers: the first used biome is the base (drawn opaque); every later one is laid over it with
    // alpha_k = w_k / (w_1 + … + w_k), which composites to exactly the weighted mix of all of them
    const order = [...this.biomesUsed].sort((a, b) => a - b); this.layerOrder = order; this.masks = [];
    const cum = new Float32Array(MWd * MHd);
    order.forEach((b, li) => {
      const c = mk(MWd, MHd), g2 = c.getContext("2d")!, img = g2.createImageData(MWd, MHd), d = img.data, base = b * MWd * MHd;
      for (let o = 0; o < MWd * MHd; o++) {
        const w = Wt[base + o]; cum[o] += w;
        const a = li === 0 ? 1 : cum[o] > 0 ? w / cum[o] : 0;
        // image row 0 = world y 0 (drawn with a y-flipped transform)
        d[4 * o] = d[4 * o + 1] = d[4 * o + 2] = 255; d[4 * o + 3] = Math.round(a * 255);
      }
      g2.putImageData(img, 0, 0); this.masks.push(c);
    });
    this.blockBits = blockBits;
    this.blockBiome = biome;
    // crust segments: outline edges facing open space (edges bits: 1 up, 2 right, 4 down, 8 left) and slope diagonals
    for (let x = 0; x < X; x++) for (let y = 0; y < Y; y++) {
      const i = x * Y + y, b = biome[i]; if (b === 255) continue;
      const e = m.edges[i], x0 = x * B, y0 = y * B, x1 = x0 + B, y1 = y0 + B, sd = hash2(this.seed, i);
      const A = this.art(x0 + B / 2, y0 + B / 2);
      if (e & 1) decorate(A, b, x0, y1, x1, y1, 0, -1, sd);
      if (e & 4) decorate(A, b, x1, y0, x0, y0, 0, 1, sd + 1);
      if (e & 8) decorate(A, b, x0, y0, x0, y1, 1, 0, sd + 2);
      if (e & 2) decorate(A, b, x1, y1, x1, y0, -1, 0, sd + 3);
      const t = m.data[i], s = Math.SQRT1_2;   // slopes: the solid half is named by its right-angle corner
      if (t === SETUP.REC_LU) decorate(A, b, x0, y0, x1, y1, -s, s, sd + 4);        // solid upper-left
      else if (t === SETUP.REC_RU) decorate(A, b, x0, y1, x1, y0, s, s, sd + 4);   // solid upper-right
      else if (t === SETUP.REC_LD) decorate(A, b, x0, y1, x1, y0, -s, -s, sd + 4); // solid lower-left
      else if (t === SETUP.REC_RD) decorate(A, b, x0, y0, x1, y1, s, -s, sd + 4);  // solid lower-right
    }
  }
  private buildPoly(m: PolyMap) {
    const pb = new Uint8Array(m.polys.length);
    m.polys.forEach((p, i) => {
      const b = this.biomeFor(i, (p.minX + p.maxX) / 2, (p.minY + p.maxY) / 2); pb[i] = b; this.biomesUsed.add(b);
      if (m.pstyles[p.style].flags & 4) return;   // invisible
      const n = p.pts.length / 2; let area = 0;
      for (let j = 0; j < n; j++) { const q = (j + 1) % n; area += p.pts[2 * j] * p.pts[2 * q + 1] - p.pts[2 * q] * p.pts[2 * j]; }
      const sgn = area > 0 ? 1 : -1;   // CCW (y up): interior is to the left of each edge
      for (let j = 0; j < n; j++) {
        if (p.edgeStyles && p.edgeStyles[j] === 0) continue;   // internal edge
        const q = (j + 1) % n, ax = p.pts[2 * j], ay = p.pts[2 * j + 1], bx = p.pts[2 * q], by = p.pts[2 * q + 1], L = Math.hypot(bx - ax, by - ay); if (!L) continue;
        let nx = -(by - ay) / L * sgn, ny = (bx - ax) / L * sgn;
        // orientation can be unreliable (self-touching outlines, holes): make sure the normal really points inside
        if (!inside(p.pts, (ax + bx) / 2 + nx * 2, (ay + by) / 2 + ny * 2)) { nx = -nx; ny = -ny; }
        // long edges are split so each piece lands in the chunk it decorates
        const pieces = Math.max(1, Math.ceil(L / 120));
        for (let k = 0; k < pieces; k++) {
          const t0 = k / pieces, t1 = (k + 1) / pieces, sx = ax + (bx - ax) * t0, sy = ay + (by - ay) * t0, ex = ax + (bx - ax) * t1, ey = ay + (by - ay) * t1;
          decorate(this.art((sx + ex) / 2, (sy + ey) / 2), b, sx, sy, ex, ey, nx, ny, hash2(this.seed, i * 65537 + j * 31 + k));
        }
      }
    });
    this.polyBiome = pb;
  }
  /** rock pattern for a biome, anchored to world space by the given matrix values */
  /** Pre-blended rock for one 256×256 world chunk of a block map (continent provinces cross-faded through their masks).
   *  Built lazily the first time it is in view, kept in a small LRU; drawn with one drawImage per chunk per frame. */
  private blend = new Map<number, HTMLCanvasElement>(); private bscr: HTMLCanvasElement | null = null;
  blendChunk(m: GameMap, cx: number, cy: number): HTMLCanvasElement | null {
    if (!this.masks.length || !this.blockBits) return null;
    const NX = Math.ceil(this.MW / CH), NY = Math.ceil(this.MH / CH);
    cx = ((cx % NX) + NX) % NX; cy = ((cy % NY) + NY) % NY;
    const key = cy * NX + cx; let c = this.blend.get(key);
    if (c) { this.blend.delete(key); this.blend.set(key, c); return c; }
    let bits = 0; const bx0 = Math.floor(cx * CH / B), bx1 = Math.min(m.X - 1, Math.floor(((cx + 1) * CH - 1) / B)), by0 = Math.floor(cy * CH / B), by1 = Math.min(m.Y - 1, Math.floor(((cy + 1) * CH - 1) / B));
    for (let x = Math.max(0, bx0 - 1); x <= Math.min(m.X - 1, bx1 + 1); x++) for (let y = Math.max(0, by0 - 1); y <= Math.min(m.Y - 1, by1 + 1); y++) bits |= this.blockBits[x * m.Y + y];
    c = mk(CH, CH); const g = c.getContext("2d")!, x0 = cx * CH, y0 = cy * CH;
    const sc = this.bscr || (this.bscr = mk(CH, CH)), sg = sc.getContext("2d")!, q = B / MASK_RES;
    const W = m.X * B, H = m.Y * B;
    this.layerOrder.forEach((b, li) => {
      const pat = this.tiles[b]; if (!pat || (li > 0 && !(bits & (1 << b)))) return;
      pat.setTransform(new DOMMatrix([1, 0, 0, -1, -x0, y0 + CH]));
      if (li === 0) { g.fillStyle = pat; g.fillRect(0, 0, CH, CH); return; }
      sg.setTransform(1, 0, 0, 1, 0, 0); sg.globalCompositeOperation = "source-over"; sg.clearRect(0, 0, CH, CH); sg.imageSmoothingEnabled = true; sg.imageSmoothingQuality = "high";
      for (const ax of m.wrap ? [-1, 0, 1] : [0]) for (const ay of m.wrap ? [-1, 0, 1] : [0]) {
        sg.setTransform(q, 0, 0, -q, ax * W - x0, y0 + CH - ay * H); sg.drawImage(this.masks[li], 0, 0); }
      sg.setTransform(1, 0, 0, 1, 0, 0); sg.globalCompositeOperation = "source-in"; sg.fillStyle = pat; sg.fillRect(0, 0, CH, CH);
      g.drawImage(sc, 0, 0);
    });
    this.blend.set(key, c); if (this.blend.size > 96) this.blend.delete(this.blend.keys().next().value!);
    return c;
  }
  pattern(b: number, a: number, d: number, e: number, f: number): CanvasPattern | null {
    const p = this.tiles[b]; if (!p) return null; p.setTransform(new DOMMatrix([a, 0, 0, d, e, f])); return p;
  }
  /** surface features of the chunks inside the view; g must carry the world transform for wrap offset (dx, dy) */
  drawFeatures(g: CanvasRenderingContext2D, vx0: number, vy0: number, vx1: number, vy1: number, k: number, wrap: boolean, setT: (dx: number, dy: number) => void) {
    const cx0 = Math.floor(vx0 / CH), cx1 = Math.floor(vx1 / CH), cy0 = Math.floor(vy0 / CH), cy1 = Math.floor(vy1 / CH);
    const lw = Math.max(0.6, 1 / k);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const qx = Math.floor(cx / this.NX), qy = Math.floor(cy / this.NY);
      if (!wrap && (qx || qy)) continue;
      const a = this.chunks.get((cy - qy * this.NY) * this.NX + (cx - qx * this.NX)); if (!a) continue;
      setT(qx * this.MW, qy * this.MH);
      for (let b = 0; b < BIOMES.length; b++) {
        if (!this.biomesUsed.has(b)) continue; const st = FEAT[b];
        g.fillStyle = st.fill; g.fill(a.fill[b]);
        g.strokeStyle = st.stroke; g.lineWidth = lw; g.lineCap = "round"; g.lineJoin = "round"; g.stroke(a.stroke[b]);
        if (st.glow) { g.fillStyle = st.glow; g.fill(a.glow[b]); }
      }
    }
  }
}

function inside(pts: Float64Array, x: number, y: number) {   // even-odd point in polygon
  let c = false; const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[2 * i], yi = pts[2 * i + 1], xj = pts[2 * j], yj = pts[2 * j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
