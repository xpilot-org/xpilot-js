// Canvas2D HiDPI renderer for the Classic 4.5.5 world. Draws at display refresh rate; server frames arrive at
// the server's FPS (often 12–30 Hz), so the camera and other ships are extrapolated by their per-frame velocity
// (self: PKT_SELF vx/vy, others: delta to the previous frame matched by id), capped at ~1 frame.
import { GameMap } from "./net/map";
import { PolyMap, STYLE } from "./net/polymap";
import { Fx, BG } from "./fx";
import { Terrain, BIOMES, BIOME_P, wallWobble } from "./terrain";
import { blitItem, itemName, ITEM_KEYS } from "./items";
import type { ClassicClient, Frame, ShipObj, Self } from "./net/classic";
import { SETUP, BLOCK_SZ as B, RES, DEBRIS_TYPES, MAX_STATION_FUEL , MAX_VIEW_SIZE } from "./net/proto";
import { setPref } from "./prefs";
import { clamp, mod, wrapDelta, mkCanvas } from "./util";
import { TileCache } from "./tiles";
import { TurnPredictor, lerpDir } from "./clock";
import { inside, layoutTune, NO_TUNE, type Rect, type TuneLayout, type TuneState } from "./tune";

export const COLORS = {
  bg: BG, wall: "#4e7cff", wallFill: "rgba(78,124,255,0.12)", accent: "#22d3ee", text: "#d6ecff", dim: "#7088a6",
  fuel: "#ffb02e", red: "#ff4d5e", white: "#ffffff", panel: "rgba(4,10,20,0.62)", panelLine: "rgba(34,211,238,0.22)",
};
/** rim-light stroke colours per biome (wide soft glow, narrow bright edge), built once */
const rimOf = (rgb: string) => ({ wide: `rgba(${rgb},0.07)`, narrow: `rgba(${rgb},0.14)`, polyWide: `rgba(${rgb},0.08)`, polyNarrow: `rgba(${rgb},0.16)` });
const RIM = BIOME_P.map(p => rimOf(p.rim)), RIM_DEFAULT = rimOf("150,185,255");
/** NG edge line styles: solid, on-off dash, double dash */
const DASH: number[][] = [[], [8, 8], [8, 4, 2, 4]];
const hexCache = new Map<number, string>();
/** 0xRRGGBB → "#rrggbb" (memoised: polygon and edge styles are drawn every frame) */
const hex = (rgb: number) => { let h = hexCache.get(rgb); if (!h) hexCache.set(rgb, h = "#" + (rgb & 0xffffff).toString(16).padStart(6, "0")); return h; };
const TEAM = ["#c7d2e0", "#22d3ee", "#ff5c7a", "#7cff6b", "#ffd23f", "#c084fc", "#ff9f43", "#6b8cff", "#f472b6", "#a3e635"];
// client default sparkColors "5,6,7,3" from the classic 16-colour palette (colors.c), indexed by debris colour 0..3
const SPARK = ["#b0391a", "#bb7700", "#ee9900", "#ff3a27"];   // classic 5,6,7,3; the coolest lifted from #992200 so it stays visible
// wreckage outlines (common/wreckshape.h): 12 points each, scaled by size/256 and rotated by rot/128 of a turn
const WRECK: Pt[][] = [
  [[-9, 6], [-2, 8], [5, 2], [9, 3], [10, 0], [5, -1], [3, 0], [-2, -9], [-5, -6], [-3, -2], [-7, -1], [-5, 2]],
  [[-8, -9], [-9, -3], [-7, 3], [-1, 7], [8, 9], [9, 6], [2, 5], [-2, 2], [4, -1], [2, -5], [0, -2], [-5, -2]],
  [[-9, -2], [-7, 2], [-2, -3], [2, -3], [0, 1], [1, 10], [4, 9], [4, 2], [7, -2], [7, -5], [2, -8], [-4, -7]],
];
/** plain-look starfield layers: world cell size, fill (of 255), dot size (CSS px), alpha range, colour, seed */
const STAR_LAYERS = [
  { cell: 72, fill: 150, size: 1, a0: 0.16, a1: 0.42, rgb: "170,195,255", seed: 0x9e3779b1 },
  { cell: 260, fill: 170, size: 1.6, a0: 0.45, a1: 0.85, rgb: "225,235,255", seed: 0x85ebca6b },
];
/** marking-light positions (ship coords): the shape's LL:/RL: points, else like Parse_shape_str: the leftmost hull point
 *  (largest y; ties: rearmost) for the left light and the rightmost (smallest y) for the right one */
export function shipLights(pts: Pt[], ll: Pt[] = [], rl: Pt[] = []): { l: Pt[]; r: Pt[] } {
  const pick = (better: (a: Pt, b: Pt) => boolean) => { let m = pts[0]; for (const p of pts) if (better(p, m)) m = p; return [m]; };
  return { l: ll.length ? ll.slice(0, 3) : pick((a, b) => a[1] > b[1] || (a[1] === b[1] && a[0] < b[0])),
    r: rl.length ? rl.slice(0, 3) : pick((a, b) => a[1] < b[1] || (a[1] === b[1] && a[0] < b[0])) };
}
/** integer hash of a star cell (deterministic, well mixed) */
export function starHash(i: number, j: number, seed: number) {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ seed;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return (h ^ (h >>> 15)) >>> 0;
}
export type WallStyle = "grid" | "outline" | "filled";
const FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const NAME_FONT = '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif';
/** In-world ship and home-base names: bold sans-serif with a dark outline that holds up on terrain and space. */
function drawWorldName(g: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, px: number, baseline: CanvasTextBaseline) {
  if (!text) return;
  const size = Math.max(9, Math.round(px));
  g.save();
  g.font = `700 ${size}px ${NAME_FONT}`;
  g.textAlign = "center";
  g.textBaseline = baseline;
  g.lineJoin = "round";
  g.miterLimit = 2;
  g.lineWidth = Math.max(2.4, size * 0.28);
  g.strokeStyle = "rgba(4, 8, 16, 0.88)";
  g.strokeText(text, x, y);
  g.fillStyle = fill;
  g.fillText(text, x, y);
  g.restore();
}
/** HUD fonts (fixed CSS px; built once instead of a template string per draw call) */
const F = { b11: `600 11px ${FONT}`, n11: `11px ${FONT}`, n12: `12px ${FONT}`, b12: `600 12px ${FONT}`, pill: `700 11px ${FONT}`, key: `600 10px ${FONT}`,
  b13: `600 13px ${FONT}`, n13: `13px ${FONT}`, b18: `600 18px ${FONT}` } as const;
/** chat pill colours: public (green), addressed (amber); text on the pill, message text */
const CHAT = { ink: "#04140a", text: "#9dff8c" } as const;

export interface Hud {
  fps: number; serverFps: number; ping: number; kbps: number; server: string; thrusting: boolean;
  messages: { text: string; t: number; outAt?: number }[]; talk: string | null; hint: string | null;
  /** ship tuning to draw between the player panel and the radar; null hides the strip */
  tune: TuneState | null;
}

type Pt = [number, number];
const DEFAULT_PTS: Pt[] = [[15, 0], [-9, 8], [-9, -8]];

/** chat name badges: bright, distinct fills that all carry the same dark ink at high contrast (≥ 7:1) */
export const NAME_PALETTE = ["#7cff6b", "#ffd166", "#5ee7ff", "#ff8fab", "#c3a6ff", "#ffad5c", "#8affd2", "#f5f57a", "#9fc2ff", "#ff9ef0", "#b8f26a", "#ffc2a1"];
/** a player's badge colour: stable per name (FNV-1a hash, case-insensitive), so the same pilot always looks the same */
export function nameColor(name: string): string {
  let h = 2166136261; const n = name.trim().toLowerCase();
  for (let i = 0; i < n.length; i++) h = Math.imul(h ^ n.charCodeAt(i), 16777619);
  return NAME_PALETTE[(h >>> 0) % NAME_PALETTE.length];
}
/** Classic Paint_balls: a ball whose `id` is a player id (not NO_ID −1) is tied to that ship with a visible string.
 *  The server only sends PKT_CONNECTOR while the connector is still reaching (`pl->ball` set, ball still unowned);
 *  once the ball is attached, `pl->ball` is cleared and the string is inferred from the ball's owner id. */
export function ballTethers(
  balls: { x: number; y: number; id: number }[],
  ships: { id: number; x: number; y: number }[],
  self?: { id: number; x: number; y: number } | null,
): { x0: number; y0: number; x1: number; y1: number }[] {
  const pos = new Map<number, { x: number; y: number }>();
  for (const sh of ships) pos.set(sh.id, sh);
  if (self && self.id >= 0) pos.set(self.id, self);
  const out: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const b of balls) {
    if (!(b.id >= 0)) continue;
    const sh = pos.get(b.id); if (!sh) continue;
    out.push({ x0: b.x, y0: b.y, x1: sh.x, y1: sh.y });
  }
  return out;
}
/** a message from a player (public "… [Name]", team/private "… [Name]:[Name]"), not a server line ("[*Server notice*]") */
const isChat = (t: string) => /\[[^\]*][^\]]*\](:\[[^\]]*\])?$/.test(t);
/** "text [Sender]" / "text [Sender]:[Target]" → parts (null for anything else, e.g. "[*Server notice*]") */
export function parseChat(t: string): { from: string; to: string; text: string } | null {
  const m = /^(.*?)\s*\[([^\]*][^\]]*)\](?::\[([^\]]*)\])?$/.exec(t); return m ? { from: m[2], to: m[3] || "", text: m[1] } : null;
}

/** the radar's backing canvas (2× for HiDPI): at most 220×220 CSS px, aspect of the map, dark translucent ground */
function radarCanvas(mw: number, mh: number): HTMLCanvasElement {
  const RW = 220, RH = clamp(Math.round(RW * mh / mw), 40, 220), rw = Math.min(RW, Math.round(RH * mw / mh));
  const c = mkCanvas(rw * 2, RH * 2), g = c.getContext("2d")!; g.fillStyle = "rgba(2,6,14,0.82)"; g.fillRect(0, 0, c.width, c.height);
  return c;
}
/** t shortened with "…" to fit maxW in the current font */
export function fitText(g: CanvasRenderingContext2D, t: string, maxW: number): string {
  if (g.measureText(t).width <= maxW) return t;
  let lo = 0, hi = t.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (g.measureText(t.slice(0, mid) + "…").width <= maxW) lo = mid; else hi = mid - 1; }
  return t.slice(0, lo) + "…";
}

/** wall-cache tile edge in device pixels, and how far (world px) surface features may reach outside their chunk */
const TILE = 256, FEAT_PAD = 128;
/** block types painted into the static wall layer (everything else is a map object drawn every frame) */
const wallLayer = (t: number) => t === SETUP.FILLED || t === SETUP.FILLED_NO_DRAW || t === SETUP.FUEL || (t >= SETUP.REC_RU && t <= SETUP.REC_LD) || t === SETUP.SPACE_DOT;

export class Renderer {
  ctx: CanvasRenderingContext2D;
  map: GameMap | PolyMap | null = null;
  private polyPaths: { fill: Path2D; edges: { path: Path2D; es: number }[] }[] = []; private polyVer = -1;
  private radar: HTMLCanvasElement | null = null;
  private shapes = new Map<number, Pt[]>();
  private shapeSrc = new Map<number, string>();
  private lights = new Map<number, { l: Pt[]; r: Pt[] }>();
  private fuelAt = new Map<number, number>(); private cannonAt = new Map<number, number>();
  private targetAt = new Map<number, number>(); private baseAt = new Map<number, number>();
  cssW = 0; cssH = 0; dpr = 1; scale = 1; viewW = 1024; viewH = 768;
  sparkGap = 0;   // debug: nearest drawn spark to the drawn self ship (px)
  camX = 0; camY = 0; shipX = 0; shipY = 0; private camInit = false; private svx = 0; private svy = 0; private leadX = 0; private leadY = 0; private selfDir = 0; private tickFrame: Frame | null = null; private tickMs = 0;
  private anchor: (wx: number, wy: number) => [number, number] = (x, y) => [x, y];
  private lastSelf: Self | null = null;
  private flash = 0;
  wallStyle: WallStyle = "grid";
  fx = new Fx();
  terrain = new Terrain();
  dynZoom = 1;
  private roundDelay = 0;
  /** local turn prediction: input (+1 left / −1 right) and the lag it must cover, set by main.ts each frame */
  turnInput = 0; inputLagMs = 0; predictTurns = true; turn = new TurnPredictor(RES);
  /** last laid-out tuning strip (empty when hidden); main.ts hit-tests pointer events against it */
  tuneLayout: TuneLayout = NO_TUNE;
  tunePointer: { x: number; y: number } | null = null;

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: false, desynchronized: true })!;
  }

  /** Forget per-session state (after leaving a game): smoothing, callouts, ship shapes, flash. The map caches stay. */
  reset() {
    this.camInit = false; this.lastSelf = null; this.tickFrame = null; this.turn.reset(); this.tickMs = 0; this.flash = 0; this.toasts = [];
    this.shapes.clear(); this.shapeSrc.clear(); this.lights.clear(); this.shipSX = this.shipSY = NaN; this.dynZoom = 1; this.lastDrawT = 0; this.fx.nLights = 0;
    this.tuneLayout = NO_TUNE; this.tunePointer = null;
  }
  /** Fit canvas to the window; choose the server view (<=1024 px world) that covers the screen. */
  resize(): { viewW: number; viewH: number } {
    const dpr = Math.min(window.devicePixelRatio || 1, 3), w = window.innerWidth, h = window.innerHeight;
    this.cssW = w; this.cssH = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + "px"; this.canvas.style.height = h + "px";
    this.baseK = Math.max(1, w / 1024, h / 1024);   // classic view is at most 1024x1024 world pixels
    this.zoomTarget = this.clampZoom(this.zoomTarget); this.zoom = this.clampZoom(this.zoom);
    this.applyZoom();
    return { viewW: this.viewW, viewH: this.viewH };
  }

  // ---- zoom (wheel / pinch / 9 0 8 keys): eased toward zoomTarget, saved; the server view follows (≤ 1024 px) ----
  private baseK = 1; zoom = 1; zoomTarget = 1; private lastDrawT = 0;
  /** smallest zoom keeps the visible world within the server's maximum view; largest is 3× */
  get zoomMin() { return Math.min(1, Math.max(this.cssW, this.cssH, 1) / (MAX_VIEW_SIZE * this.baseK)); }
  get zoomMax() { return 3; }
  clampZoom(z: number) { return clamp(Number.isFinite(z) ? z : 1, this.zoomMin, this.zoomMax); }
  setZoom(z: number) { this.zoomTarget = this.clampZoom(z); setPref("zoom", Math.abs(this.zoomTarget - 1) < 1e-3 ? undefined : +this.zoomTarget.toFixed(3)); }
  private applyZoom() {
    const k = Math.max(this.baseK * this.zoomMin, this.baseK * this.zoom * this.dynZoom); this.scale = k;
    // ask the server for a bit more than is visible: the camera look-ahead can show up to 16% beyond the ship-centred view
    const pad = 1 + 2 * 0.16 * Math.min(this.cssW, this.cssH) / Math.max(this.cssW, this.cssH, 1);
    this.viewW = Math.min(MAX_VIEW_SIZE, Math.ceil(this.cssW / k * pad)); this.viewH = Math.min(MAX_VIEW_SIZE, Math.ceil(this.cssH / k * pad));
  }
  private stepZoom(dt: number) {
    if (this.zoom === this.zoomTarget) return;
    // ease in log space (feels uniform in and out), ~90 ms time constant
    const lz = Math.log(this.zoom), lt = Math.log(this.zoomTarget), nz = lt + (lz - lt) * Math.exp(-dt / 90);
    this.zoom = Math.abs(nz - lt) < 0.002 ? this.zoomTarget : Math.exp(nz);
    this.applyZoom();
  }

  setMap(m: GameMap | PolyMap) {
    this.camInit = false; this.mapSeq++; this.ucx = NaN;
    if (m instanceof PolyMap) { this.setPolyMap(m); return; }
    this.map = m; this.fuelAt.clear(); this.cannonAt.clear(); this.targetAt.clear(); this.baseAt.clear();
    m.fuels.forEach((f, i) => this.fuelAt.set(f.pos, i)); m.cannons.forEach((c, i) => this.cannonAt.set(c.pos, i));
    m.targets.forEach((t, i) => this.targetAt.set(t.pos, i)); m.bases.forEach((b, i) => this.baseAt.set(b.pos, i));
    // Pre-render the radar walls once (idea borrowed from xpilot.io's build_radar_walls).
    const c = radarCanvas(m.X, m.Y), g = c.getContext("2d")!;
    const sx = c.width / m.X, sy = c.height / m.Y;
    for (let x = 0; x < m.X; x++) for (let y = 0; y < m.Y; y++) {
      const t = m.data[x * m.Y + y];
      if (t === SETUP.FILLED || t === SETUP.FILLED_NO_DRAW || (t >= SETUP.REC_RU && t <= SETUP.REC_LD)) g.fillStyle = "#3653b8";
      else if (t === SETUP.FUEL) g.fillStyle = "#b3781c";
      else if (t >= SETUP.DECOR_FILLED && t <= SETUP.DECOR_DOT_LD) g.fillStyle = "#1b2a55";
      else continue;
      g.fillRect(Math.floor(x * sx), Math.floor(c.height - (y + 1) * sy), Math.ceil(sx), Math.ceil(sy));
    }
    this.radar = c;
  }

  // ---- NG / TNG polygon maps ----
  private setPolyMap(m: PolyMap) {
    this.map = m; this.fuelAt.clear(); this.cannonAt.clear(); this.targetAt.clear(); this.baseAt.clear();
    this.buildPolyPaths(m);
    this.radar = this.polyRadar(m);
  }
  /** World-space Path2Ds, built once per map (and again after a PKT_POLYSTYLE change): the fill outline plus one path per
   *  run of edges that share an edge style, so drawing is just a transform + fill/stroke per visible polygon. */
  private buildPolyPaths(m: PolyMap) {
    this.polyVer = m.version;
    this.polyPaths = m.polys.map(p => {
      const n = p.pts.length / 2, fill = new Path2D();
      fill.moveTo(p.pts[0], p.pts[1]); for (let j = 1; j < n; j++) fill.lineTo(p.pts[2 * j], p.pts[2 * j + 1]); fill.closePath();
      const edges: { path: Path2D; es: number }[] = [];
      if (!p.edgeStyles) edges.push({ path: fill, es: -1 });   // -1: the polygon style's default edge style
      else {
        let j = 0;
        while (j < n) {
          const es = p.edgeStyles[j], path = new Path2D(); path.moveTo(p.pts[2 * j], p.pts[2 * j + 1]);
          while (j < n && p.edgeStyles[j] === es) { const q = (j + 1) % n; path.lineTo(p.pts[2 * q], p.pts[2 * q + 1]); j++; }
          edges.push({ path, es });
        }
      }
      return { fill, edges };
    });
  }
  private polyRadar(m: PolyMap): HTMLCanvasElement {
    const MW = m.setup.width, MH = m.setup.height, c = radarCanvas(MW, MH), g = c.getContext("2d")!;
    g.setTransform(c.width / MW, 0, 0, -c.height / MH, 0, c.height);
    m.polys.forEach((p, i) => {
      const st = m.pstyles[p.style]; if (st.flags & (STYLE.INVISIBLE | STYLE.INVISIBLE_RADAR)) return;
      g.fillStyle = "#3653b8"; g.fill(this.polyPaths[i].fill, "evenodd");
    });
    g.fillStyle = "#b3781c"; for (const f of m.fuels) g.fillRect(f.x - 17, f.y - 17, 35, 35);
    return c;
  }
  private drawTerrainFeatures(m: GameMap | PolyMap, cx: number, cy: number, camX: number, camY: number, k: number) {
    const g = this.ctx, d = this.dpr;
    const P = this.featPad, vx0 = camX - cx / k - P, vx1 = camX + cx / k + P, vy0 = camY - cy / k - P, vy1 = camY + cy / k + P;
    g.save();
    this.terrain.drawFeatures(g, vx0, vy0, vx1, vy1, k, m.wrap, (dx, dy) => g.setTransform(d * k, 0, 0, -d * k, d * (cx - (camX - dx) * k), d * (cy + (camY - dy) * k)));
    g.restore(); g.setTransform(d, 0, 0, d, 0, 0);
  }
  /** NG polygon map: the static wall layer (walls) and/or fuel stations, bases and checkpoints (objects) */
  private drawPolyMap(client: ClassicClient, m: PolyMap, cx: number, cy: number, camX: number, camY: number, k: number, walls: boolean, objects: boolean) {
    const g = this.ctx, MW = m.setup.width, MH = m.setup.height, d = this.dpr;
    if (this.polyVer !== m.version) this.buildPolyPaths(m);
    if (walls) {
    const vx0 = camX - cx / k - 40, vx1 = camX + cx / k + 40, vy0 = camY - cy / k - 40, vy1 = camY + cy / k + 40;
    const offs = m.wrap ? [-1, 0, 1] : [0];
    const fillAll = this.wallStyle !== "outline";
    const wallPat = this.fx.wallFill(0, 0, 1);   // world-space pattern: the polygon transform scales it
    if (wallPat) this.terrain.build(m, g);
    for (const ox of offs) for (const oy of offs) {
      const dx = ox * MW, dy = oy * MH;
      if (vx1 < dx || vx0 > dx + MW || vy1 < dy || vy0 > dy + MH) continue;
      g.setTransform(d * k, 0, 0, -d * k, d * (cx - (camX - dx) * k), d * (cy + (camY - dy) * k));
      m.polys.forEach((p, i) => {
        if (p.maxX + dx < vx0 || p.minX + dx > vx1 || p.maxY + dy < vy0 || p.minY + dy > vy1) return;
        const st = m.pstyles[p.style]; if (st.flags & STYLE.INVISIBLE) return;
        const pp = this.polyPaths[i];
        let didFill = false;
        if (wallPat) {   // Scenery: the polygon's biome rock, lightly tinted by the map's own colour, rim-lit edges
          const pb = this.terrain.polyBiome ? this.terrain.polyBiome[i] : 0, rim = RIM[pb] || RIM_DEFAULT;
          g.fillStyle = (this.terrain.polyBiome && this.terrain.pattern(pb, 1, 1, 0, 0)) || wallPat; g.fill(pp.fill, "evenodd");
          if (st.flags & STYLE.FILLED) { g.globalCompositeOperation = "color"; g.globalAlpha = 0.12; g.fillStyle = hex(st.rgb); g.fill(pp.fill, "evenodd"); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; }
          g.save(); g.clip(pp.fill, "evenodd"); g.lineJoin = "round";
          g.strokeStyle = rim.polyWide; g.lineWidth = 16; g.stroke(pp.fill);
          g.strokeStyle = rim.polyNarrow; g.lineWidth = 5; g.stroke(pp.fill);
          g.restore();
          didFill = true;
        }
        else if (fillAll && st.flags & (STYLE.FILLED | STYLE.TEXTURED)) {   // no bitmap textures: a textured wall gets its tint
          g.globalAlpha = st.flags & STYLE.FILLED ? 1 : 0.55; g.fillStyle = hex(st.rgb); g.fill(pp.fill, "evenodd"); g.globalAlpha = 1; didFill = true;
        }
        for (const e of pp.edges) {
          const idx = e.es < 0 ? st.defEdge : e.es; const es = m.estyles[idx]; if (!es) continue;
          if (e.es === 0) continue;                       // edge style 0 marks internal edges, never drawn
          if (es.width < 0 && didFill) continue;          // hidden edge (but an unfilled polygon must stay visible)
          g.lineWidth = Math.max(1 / (d * k), es.width < 0 ? 0 : es.width);
          g.setLineDash(DASH[es.style] || DASH[0]);
          g.strokeStyle = es.width < 0 ? COLORS.wall : hex(es.rgb); g.lineJoin = "miter"; g.lineCap = "butt"; g.stroke(e.path);
        }
      });
      g.setLineDash([]);
    }
    if (wallPat) this.drawTerrainFeatures(m, cx, cy, camX, camY, k);
    g.setTransform(d, 0, 0, d, 0, 0);
    }
    if (!objects) return;
    // fuel stations, bases, checkpoints (positions are block centres in pixels)
    const z = B * k, wdx = (v: number) => wrapDelta(v, m.wrap ? MW : 0), wdy = (v: number) => wrapDelta(v, m.wrap ? MH : 0);
    const on = (x: number, y: number) => { const sx = cx + wdx(x - camX) * k, sy = cy - wdy(y - camY) * k;
      return sx > -z && sx < 2 * cx + z && sy > -z && sy < 2 * cy + z ? [sx - z / 2, sy - z / 2] : null; };
    m.fuels.forEach((f, i) => { const q = on(f.x, f.y); if (q) this.drawFuel(q[0], q[1], z, f.fuel); });
    m.bases.forEach(b => { const q = on(b.x, b.y); if (!q) return;
      // NG base dir 0..127 (0 = right, counter-clockwise); the pad sits behind the ship
      const dir = b.dir < 16 || b.dir >= 112 ? 1 : b.dir < 48 ? 0 : b.dir < 80 ? 3 : 2;
      this.drawBase(client, q[0], q[1], z, dir, b, m.setup.mode); });
    g.font = `bold ${Math.round(12 * k)}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle";
    m.checks.forEach((c, i) => { const q = on(c.x, c.y); if (!q) return;
      g.strokeStyle = "rgba(255,214,90,0.8)"; g.lineWidth = Math.max(1, 1.25 * k); g.beginPath(); g.arc(q[0] + z / 2, q[1] + z / 2, z * 0.45, 0, Math.PI * 2); g.stroke();
      g.fillStyle = "rgba(255,214,90,0.9)"; g.fillText(String.fromCharCode(65 + (i % 26)), q[0] + z / 2, q[1] + z / 2 + 1); });
  }

  // ---- static wall layer cache ----
  // Walls (rock, rim light, surface features, outlines) only change with the map, the zoom, the device pixel ratio,
  // the wall style and Scenery. Once the zoom has settled they are painted into 256 px device tiles on a grid anchored
  // to the (unwrapped) world, and each frame is an unscaled integer-offset blit of the visible tiles. The camera is
  // snapped to whole device pixels (≤ ½ device px) so the blit lines up exactly with what direct drawing would paint;
  // while the zoom moves (zoom keys, speed zoom) walls are drawn directly as before.
  wallCache = true;
  private tiles = new TileCache<HTMLCanvasElement>(() => mkCanvas(TILE, TILE));
  private mapSeq = 0; private featPad = 16;
  private ucx = NaN; private ucy = NaN; private lcx = NaN; private lcy = NaN; private orgX = 0; private orgY = 0;
  private kSeen = 0; private kSince = 0; private cacheLive = false;
  /** stats for tests / benchmarks */
  get wallTiles() { return { live: this.cacheLive, tiles: this.tiles.size, built: this.tiles.built, key: this.tiles.key }; }

  /** Snap the camera so world (unwrapped) (0,0) lands on a whole device pixel; remembers that origin for the tile grid. */
  private snapCam(m: GameMap | PolyMap, camX: number, camY: number, cx: number, cy: number, k: number): [number, number] {
    const MW = m.wrap ? m.setup.width : 0, MH = m.wrap ? m.setup.height : 0, d = this.dpr, kd = k * d;
    const dx = wrapDelta(camX - this.lcx, MW), dy = wrapDelta(camY - this.lcy, MH);
    if (Number.isFinite(dx) && Number.isFinite(dy) && Number.isFinite(this.ucx)) { this.ucx += dx; this.ucy += dy; }
    else { this.ucx = camX; this.ucy = camY; }
    if (Math.abs(this.ucx) > 1e7 || Math.abs(this.ucy) > 1e7) { this.ucx = camX; this.ucy = camY; }   // keep doubles exact-ish
    this.lcx = camX; this.lcy = camY;
    const ox = d * cx - this.ucx * kd, oy = d * cy + this.ucy * kd;
    this.orgX = Math.round(ox); this.orgY = Math.round(oy);
    return [camX + (ox - this.orgX) / kd, camY + (this.orgY - oy) / kd];
  }

  /** walls (cached or direct), then the map objects on top */
  private drawWorld(client: ClassicClient, m: GameMap | PolyMap, cx: number, cy: number, camX: number, camY: number, k: number, now: number) {
    const poly = m instanceof PolyMap;
    const layer = (walls: boolean, objects: boolean) => poly ? this.drawPolyMap(client, m, cx, cy, camX, camY, k, walls, objects)
      : this.drawBlockMap(client, m as GameMap, cx, cy, camX, camY, k, now, walls, objects);
    if (!this.blitWalls(m, k)) { this.cacheLive = false; layer(true, true); return; }
    this.cacheLive = true;
    layer(false, true);
  }

  /** draw the wall layer from the tile cache; false = not cached right now (draw directly) */
  private blitWalls(m: GameMap | PolyMap, k: number): boolean {
    const t = performance.now();
    if (k !== this.kSeen) { this.kSeen = k; this.kSince = t; }
    if (!this.wallCache || t - this.kSince < 150) return false;   // zoom still moving: tiles would be repainted every frame
    const d = this.dpr, cw = this.canvas.width, ch = this.canvas.height;
    this.tiles.setKey(`${this.mapSeq}|${m instanceof PolyMap ? m.version : 0}|${k}|${d}|${this.wallStyle}|${this.fx.scenery}`);
    const i0 = Math.floor(-this.orgX / TILE), i1 = Math.floor((cw - 1 - this.orgX) / TILE);
    const j0 = Math.floor(-this.orgY / TILE), j1 = Math.floor((ch - 1 - this.orgY) / TILE);
    this.tiles.maxTiles = Math.max(192, (i1 - i0 + 3) * (j1 - j0 + 3) + 8);   // ≥ view + 1-tile ring (48 MB at 256 KB/tile)
    let missing = 0;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (this.tiles.peek(i, j) === undefined) missing++;
    const paint = (i: number, j: number) => (c: HTMLCanvasElement) => this.paintTile(c, m, k, i, j);
    if (missing > 6 && !this.cacheLive) {
      // warming up (new zoom / map / toggle): keep drawing directly and fill the view's tiles over a few frames
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        if (performance.now() - t > 8) return false;
        this.tiles.get(i, j, paint(i, j));
      }
      return false;
    }
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const c = this.tiles.get(i, j, paint(i, j));
      if (c) g.drawImage(c, this.orgX + i * TILE, this.orgY + j * TILE);
    }
    g.setTransform(d, 0, 0, d, 0, 0);
    // prefetch the ring around the view (a couple of tiles per frame) so scrolling never waits for a tile
    let n = 0;
    for (let i = i0 - 1; i <= i1 + 1 && n < 2; i++) for (let j = j0 - 1; j <= j1 + 1 && n < 2; j++) {
      if ((i < i0 || i > i1 || j < j0 || j > j1) && this.tiles.peek(i, j) === undefined) { this.tiles.get(i, j, paint(i, j)); n++; }
    }
    return true;
  }

  /** paint wall tile (i, j) (device pixels [iT, iT+T) right of / below the unwrapped world origin); false if empty */
  private paintTile(c: HTMLCanvasElement, m: GameMap | PolyMap, k: number, i: number, j: number): boolean {
    const d = this.dpr, kd = k * d, half = TILE / 2 / d, MW = m.setup.width, MH = m.setup.height;
    let wx = (i * TILE + TILE / 2) / kd, wy = -(j * TILE + TILE / 2) / kd;   // world point at the tile centre
    if (m.wrap) { wx = mod(wx, MW); wy = mod(wy, MH); }                        // same content one map period over
    const r = half / k + FEAT_PAD;
    if (!this.wallsNear(m, wx - r, wy - r, wx + r, wy + r)) return false;
    const g = c.getContext("2d")!, saved = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, TILE, TILE); g.setTransform(d, 0, 0, d, 0, 0);
    this.ctx = g; this.featPad = FEAT_PAD;
    try {
      if (m instanceof PolyMap) this.drawPolyMap(null!, m, half, half, wx, wy, k, true, false);
      else this.drawBlockMap(null!, m, half, half, wx, wy, k, 0, true, false);
    } finally { this.ctx = saved; this.featPad = 16; }
    return true;
  }
  /** anything of the wall layer inside world rect (x0..x1, y0..y1)? (wrap-aware) */
  private wallsNear(m: GameMap | PolyMap, x0: number, y0: number, x1: number, y1: number): boolean {
    if (m instanceof PolyMap) {
      const MW = m.setup.width, MH = m.setup.height, offs = m.wrap ? [-1, 0, 1] : [0];
      for (const p of m.polys) for (const ox of offs) for (const oy of offs)
        if (p.maxX + ox * MW >= x0 && p.minX + ox * MW <= x1 && p.maxY + oy * MH >= y0 && p.minY + oy * MH <= y1) return true;
      return false;
    }
    const bx0 = Math.floor(x0 / B) - 1, bx1 = Math.floor(x1 / B) + 1, by0 = Math.floor(y0 / B) - 1, by1 = Math.floor(y1 / B) + 1;
    for (let bx = bx0; bx <= bx1; bx++) for (let by = by0; by <= by1; by++) {
      let mx = bx, my = by;
      if (mx < 0 || mx >= m.X || my < 0 || my >= m.Y) { if (!m.wrap) continue; mx = mod(mx, m.X); my = mod(my, m.Y); }
      const t = m.data[mx * m.Y + my]; if (t && (t === SETUP.FUEL || wallLayer(t))) return true;
    }
    return false;
  }

  /** Block map: the static wall layer (walls) and/or the map objects on it (objects: fuel, cannons, bases, decor …) */
  private drawBlockMap(client: ClassicClient, m: GameMap, cx: number, cy: number, camX: number, camY: number, k: number, now: number, walls: boolean, objects: boolean) {
    const g = this.ctx, wrap = m.wrap, lw = clamp(1.25 * k, 1, 2.2);
    // ---- walls + map objects (only blocks on screen) ----
    const bx0 = Math.floor((camX - cx / k) / B) - 1, bx1 = Math.ceil((camX + cx / k) / B) + 1;
    const by0 = Math.floor((camY - cy / k) / B) - 1, by1 = Math.ceil((camY + cy / k) / B) + 1;
    const wallPat = this.fx.wallFill(cx - camX * k, cy + camY * k, k), sceneryFill = !!wallPat;
    // Scenery: solid rock with only its outer outline (the classic boxed grid would tile the rock)
    const grid = this.wallStyle === "grid" && !sceneryFill, filled = this.wallStyle === "filled";
    const fill = new Path2D(), line = new Path2D(), dots = new Path2D();
    if (sceneryFill && walls) this.terrain.build(m, g);
    const tb = sceneryFill ? this.terrain.blockBiome : null, bfill = BIOMES.map(() => new Path2D()), bline = BIOMES.map(() => new Path2D());
    /** the fill and outline paths a block's rock goes into (its island's biome, or the plain rock) */
    const fillOf = (i: number) => (tb && tb[i] !== 255 ? bfill[tb[i]] : fill), lineOf = (i: number) => (tb && tb[i] !== 255 ? bline[tb[i]] : line);
    const objs: [number, number, number, number, number][] = [];   // type, screen x (left), y (top), mx, my
    // Classic lines (Scenery off) sit exactly on device pixels with a whole-pixel width: block edges are 35·k apart (a
    // fractional step), so unsnapped 1-px lines each had their own sub-pixel phase and moving or zooming the camera sent
    // a moiré wave of brighter/dimmer lines across the grid. Snapped, every line renders identically wherever it lands.
    const dp = this.dpr, gw = grid ? clamp(Math.round(k * dp), 1, Math.round(1.6 * dp)) : Math.max(1, Math.round(lw * dp)), half = gw % 2 ? 0.5 : 0;
    const sn = (v: number) => (Math.round(v * dp - half) + half) / dp;
    const L = (x1: number, y1: number, x2: number, y2: number) => { if (!sceneryFill) { x1 = sn(x1); y1 = sn(y1); x2 = sn(x2); y2 = sn(y2); } line.moveTo(x1, y1); line.lineTo(x2, y2); };
    const s35 = B * k;
    // Scenery: walls a little less perfect. Every wall vertex is nudged by a smooth, map-periodic noise field (±2 px in
    // world units, a function of world position only, so neighbouring blocks still meet exactly and fill + outline agree),
    // edges are subdivided so the wobble shows, and convex outline corners are rounded off (r ≈ 5 px).
    const org = sceneryFill;
    if (org && walls && (!this.wobble || this.wobbleKey !== m)) { this.wobble = wallWobble(m.X, m.Y); this.wobbleKey = m; }
    const WB = this.wobble!;
    // world point (unwrapped wx, wy; the wobble is map-periodic) → screen
    const SP = (wx: number, wy: number): [number, number] => { const d = WB(wx, wy); return [cx + (wx + d[0] - camX) * k, cy - (wy + d[1] - camY) * k]; };
    const SUB = 3, R5 = 5;
    // one closed block polygon (world points, CCW in y-up), each edge flagged as outline or not; corners flagged convex get rounded
    const orgPoly = (P: Path2D, LN: Path2D, pts: [number, number][], out: boolean[], round: boolean[]) => {
      const n = pts.length, seq: [number, number, boolean][] = [];   // world points + "edge leading here is outline"
      for (let j = 0; j < n; j++) {
        const [ax, ay] = pts[j], [bx2, by2] = pts[(j + 1) % n], len = Math.hypot(bx2 - ax, by2 - ay), ux = (bx2 - ax) / len, uy = (by2 - ay) / len;
        const t0 = round[j] ? R5 : 0, t1 = round[(j + 1) % n] ? R5 : 0;
        for (let q = 0; q <= SUB; q++) { const t = t0 + (len - t0 - t1) * q / SUB; seq.push([ax + ux * t, ay + uy * t, q > 0 && out[j]]); }
      }
      const scr = seq.map(([x, y]) => SP(x, y));
      P.moveTo(...scr[0]); for (let j = 1; j < scr.length; j++) P.lineTo(...scr[j]); P.closePath();
      // outline: straight runs on outline edges, and a quadratic round-off through the original corner where both sides are outline
      for (let j = 0, q = 0; j < n; j++) {
        const base = j * (SUB + 1);
        if (out[j]) { LN.moveTo(...scr[base]); for (let r = 1; r <= SUB; r++) LN.lineTo(...scr[base + r]); }
        const nj = (j + 1) % n;
        if (round[nj]) { const a = scr[base + SUB], b = scr[nj * (SUB + 1)], c = SP(pts[nj][0], pts[nj][1]);
          if (out[j] && out[nj]) { LN.moveTo(...a); LN.quadraticCurveTo(c[0], c[1], b[0], b[1]); }
          P.moveTo(...a); P.quadraticCurveTo(c[0], c[1], b[0], b[1]); P.lineTo(...a); P.closePath(); }
        q++;
      }
    };
    for (let bx = bx0; bx <= bx1; bx++) for (let by = by0; by <= by1; by++) {
      let mx = bx, my = by;
      if (mx < 0 || mx >= m.X || my < 0 || my >= m.Y) { if (!wrap) continue; mx = ((mx % m.X) + m.X) % m.X; my = ((my % m.Y) + m.Y) % m.Y; }
      const i = mx * m.Y + my, t = m.data[i]; if (!t) continue;
      const x0 = cx + (bx * B - camX) * k, y1 = cy - (by * B - camY) * k, x1 = x0 + s35, y0 = y1 - s35;   // y0 = top
      if (!walls) { if (t === SETUP.FUEL || !wallLayer(t)) objs.push([t, x0, y0, mx, my]); continue; }
      const e = grid ? m.grid[i] : m.edges[i];
      if (org && t >= SETUP.REC_RU && t <= SETUP.REC_LD) {   // slopes: same wobble (no rounding), so they meet the blocks around them
        const wx = bx * B, wy = by * B, P2 = fillOf(i), LN = lineOf(i);
        const BL: [number, number] = [wx, wy], BR: [number, number] = [wx + B, wy], TR: [number, number] = [wx + B, wy + B], TL: [number, number] = [wx, wy + B];
        const no = [false, false, false];
        if (t === SETUP.REC_LU) orgPoly(P2, LN, [BL, TR, TL], [true, !!(e & 1), !!(e & 8)], no);
        else if (t === SETUP.REC_RU) orgPoly(P2, LN, [BR, TR, TL], [!!(e & 2), !!(e & 1), true], no);
        else if (t === SETUP.REC_LD) orgPoly(P2, LN, [BL, BR, TL], [!!(e & 4), true, !!(e & 8)], no);
        else orgPoly(P2, LN, [BL, BR, TR], [!!(e & 4), !!(e & 2), true], no);
        continue;
      }
      switch (t) {
        case SETUP.FILLED: case SETUP.FILLED_NO_DRAW: case SETUP.FUEL:
          if (org) {   // corners BL, BR, TR, TL (world, y up); edges bottom(4), right(2), top(1), left(8)
            const wx = bx * B, wy = by * B, ed = m.edges[i], o = [!!(ed & 4), !!(ed & 2), !!(ed & 1), !!(ed & 8)];
            const P2 = fillOf(i);
            // a corner is rounded (cut by R5 on both sides, filled back with a curve) only where both edges meeting there face open space
            orgPoly(P2, lineOf(i), [[wx, wy], [wx + B, wy], [wx + B, wy + B], [wx, wy + B]], o, [o[3] && o[0], o[0] && o[1], o[1] && o[2], o[2] && o[3]]);
            if (t === SETUP.FUEL) objs.push([t, x0, y0, mx, my]);
            break;
          }
          if (filled || sceneryFill) fillOf(i).rect(x0, y0, s35, s35);
          if (e & 8) L(x0, y0, x0, y1); if (e & 2) L(x1, y0, x1, y1); if (e & 1) L(x0, y0, x1, y0); if (e & 4) L(x0, y1, x1, y1);
          if (t === SETUP.FUEL) objs.push([t, x0, y0, mx, my]);
          break;
        case SETUP.REC_LU: if (filled || sceneryFill) { const T = fillOf(i); T.moveTo(x0, y1); T.lineTo(x0, y0); T.lineTo(x1, y0); T.closePath(); } L(x0, y1, x1, y0); if (e & 8) L(x0, y0, x0, y1); if (e & 1) L(x0, y0, x1, y0); break;
        case SETUP.REC_RU: if (filled || sceneryFill) { const T = fillOf(i); T.moveTo(x0, y0); T.lineTo(x1, y0); T.lineTo(x1, y1); T.closePath(); } L(x0, y0, x1, y1); if (e & 2) L(x1, y0, x1, y1); if (e & 1) L(x0, y0, x1, y0); break;
        case SETUP.REC_LD: if (filled || sceneryFill) { const T = fillOf(i); T.moveTo(x0, y0); T.lineTo(x0, y1); T.lineTo(x1, y1); T.closePath(); } L(x0, y0, x1, y1); if (e & 8) L(x0, y0, x0, y1); if (e & 4) L(x0, y1, x1, y1); break;
        case SETUP.REC_RD: if (filled || sceneryFill) { const T = fillOf(i); T.moveTo(x1, y0); T.lineTo(x1, y1); T.lineTo(x0, y1); T.closePath(); } L(x0, y1, x1, y0); if (e & 2) L(x1, y0, x1, y1); if (e & 4) L(x0, y1, x1, y1); break;
        case SETUP.SPACE_DOT: dots.rect(x0 + s35 / 2 - 0.75, y0 + s35 / 2 - 0.75, 1.5, 1.5); break;
        default: objs.push([t, x0, y0, mx, my]);
      }
    }
    if (walls) {
    if (filled) { g.fillStyle = COLORS.wallFill; g.fill(fill); }
    else if (wallPat) {   // rock, darker deep inside, rim-lit along the faces that meet open space
      // each island its own biome rock (world-anchored, seamless), rim-lit along the crust, then surface features
      const T = this.terrain;
      const all = new Path2D(); for (const p of bfill) all.addPath(p); all.addPath(fill);
      // one clip for the whole rock: the province chunks, then each island's rim light along its own crust only (one
      // clip and two strokes of its outline per biome used to cost ~2 full-screen passes per biome on software canvases)
      g.save(); g.clip(all);
      if (T.layerOrder.length) {
        g.imageSmoothingEnabled = true;
        const wx0 = camX - cx / k, wx1 = camX + cx / k, wy0 = camY - cy / k, wy1 = camY + cy / k, CHW = 256;
        // chunks are laid out per map copy (a map width/height need not be a multiple of 256): the last chunk of a row is
        // cropped at the map edge so the next copy's chunk 0 starts exactly at x = W (no misplaced or doubled strip)
        const MWp = m.X * B, MHp = m.Y * B;
        const qx0 = wrap ? Math.floor(wx0 / MWp) : 0, qx1 = wrap ? Math.floor(wx1 / MWp) : 0, qy0 = wrap ? Math.floor(wy0 / MHp) : 0, qy1 = wrap ? Math.floor(wy1 / MHp) : 0;
        for (let qx = qx0; qx <= qx1; qx++) for (let qy = qy0; qy <= qy1; qy++) {
          const ox = qx * MWp, oy = qy * MHp;
          const gx0 = Math.max(0, Math.floor((wx0 - ox) / CHW)), gx1 = Math.min(Math.ceil(MWp / CHW) - 1, Math.floor((wx1 - ox) / CHW));
          const gy0 = Math.max(0, Math.floor((wy0 - oy) / CHW)), gy1 = Math.min(Math.ceil(MHp / CHW) - 1, Math.floor((wy1 - oy) / CHW));
          for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
            const ch = T.blendChunk(m, gx, gy); if (!ch) continue;
            const sw = Math.min(CHW, MWp - gx * CHW), sh = Math.min(CHW, MHp - gy * CHW);   // canvas row 0 = top of chunk (world y0 + CHW)
            // +0.5 px overlap hides hairline seams between chunks
            g.drawImage(ch, 0, CHW - sh, sw, sh, cx + (ox + gx * CHW - camX) * k - 0.25, cy - (oy + gy * CHW + sh - camY) * k - 0.25, sw * k + 0.5, sh * k + 0.5);
          }
        }
      }
      g.lineJoin = "round";
      for (let b = 0; b < BIOMES.length; b++) {
        if (!T.biomesUsed.has(b)) continue;
        const rim = RIM[b];
        g.strokeStyle = rim.wide; g.lineWidth = 16 * k; g.stroke(bline[b]);
        g.strokeStyle = rim.narrow; g.lineWidth = 5 * k; g.stroke(bline[b]);
      }
      g.restore();
      if (!T.layerOrder.length) { g.fillStyle = wallPat; g.fill(fill); }
      this.drawTerrainFeatures(m, cx, cy, camX, camY, k);
    }
    // classic: crisp 1-device-pixel-ish blue lines on black (wallColor = colour 2, #4E7CFF); no fill, no glow
    g.lineCap = org ? "round" : "square"; g.lineJoin = org ? "round" : "miter"; g.strokeStyle = COLORS.wall;
    g.lineWidth = sceneryFill ? lw : gw / dp;
    if (!grid && !sceneryFill) { g.shadowColor = "rgba(78,124,255,0.55)"; g.shadowBlur = 6 * k; }
    g.stroke(line); if (tb) for (const p of bline) g.stroke(p); g.shadowBlur = 0;
    g.fillStyle = "rgba(160,180,255,0.35)"; g.fill(dots);
    }
    if (!objects) return;
    for (const [t, x0, y0, mx, my] of objs) this.drawBlockObject(client, t, x0, y0, s35, mx * m.Y + my, now);
  }

  private shipPts(id: number, client: ClassicClient): Pt[] {
    const p = client.players.get(id); const src = p?.shape || "";
    if (this.shapeSrc.get(id) !== src) {
      this.shapeSrc.set(id, src);
      const parse = (key: string) => { const m = new RegExp(`\\(${key}:([^)]*)\\)`).exec(src); if (!m) return [] as Pt[];
        return m[1].trim().split(/\s+/).map(s => s.split(",").map(Number) as Pt).filter(q => q.length === 2 && q.every(Number.isFinite)); };
      const v = parse("SH"), pts = v.length >= 3 ? v : DEFAULT_PTS;
      this.shapes.set(id, pts);
      this.lights.set(id, shipLights(pts, v.length >= 3 ? parse("LL") : [], v.length >= 3 ? parse("RL") : []));
    }
    return this.shapes.get(id) || DEFAULT_PTS;
  }

  draw(client: ClassicClient | null, f: Frame | null, prev: Frame | null, now: number, hud: Hud, alphaIn = -1, tickIn = 0) {
    const dt = this.lastDrawT ? clamp(now - this.lastDrawT, 0, 100) : 16; this.lastDrawT = now;
    this.stepZoom(dt);
    const g = this.ctx, k = this.scale, W = this.cssW, H = this.cssH, m = this.map;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!(client && m && f && this.fx.scenery)) { g.fillStyle = COLORS.bg; g.fillRect(0, 0, W, H); }   // Scenery paints an opaque sky
    if (!client) { this.tuneLayout = NO_TUNE; this.idle(now); return; }
    if (!m || !f) { this.drawHud(client, f, hud); return; }
    // One render timeline for everything (main.ts / clock.ts): frames sit on the server's `loops` clock and we draw
    // between the previous and the latest frame at alpha (A→B frame spans). alpha may run a little past 1 (bounded,
    // saturating extrapolation) when the next frame is late, so motion never freezes and surges on minor jitter.
    // a = alpha − 1 (−1..~0.25): objects matched to the previous frame are drawn at curr + (curr − prev)·a.
    const nominal = 1000 / Math.max(1, client.setup?.fps || 14);
    if (this.tickFrame !== f) {
      if (this.tickFrame && f.recvAt > this.tickFrame.recvAt) { const d = f.recvAt - this.tickFrame.recvAt; this.tickMs += (clamp(d, nominal * 0.4, nominal * 2.5) - this.tickMs) * 0.1; }
      this.tickFrame = f;
    }
    if (!(this.tickMs > 0) || Math.abs(this.tickMs / nominal - 1) > 1.6) this.tickMs = nominal;
    if (tickIn > 0) this.tickMs = tickIn;
    const frameMs = this.tickMs, alpha = alphaIn >= 0 ? alphaIn : clamp((now - f.recvAt) / frameMs, 0, 1), a = alpha - 1;
    const s = f.self || this.lastSelf; if (f.self) this.lastSelf = f.self;
    this.roundDelay = f.roundDelay ? f.roundDelay[0] : 0;
    const MW = m.setup.width, MH = m.setup.height, wrap = m.wrap;
    const wrapD = (d: number, M: number) => wrapDelta(d, wrap ? M : 0);
    const nTicks = prev ? Math.max(1, f.loops - prev.loops) : 1;
    if (s) {
      // Self ship: the same interpolation as every other object (no separate filter, so nothing lags and then catches
      // up after a late frame); cut on spawn / teleport.
      const ps = prev?.self, vms = 1 / frameMs;
      let tx = s.x, ty = s.y;
      if (ps && f.self) { const dx = wrapD(s.x - ps.x, MW), dy = wrapD(s.y - ps.y, MH); if (Math.hypot(dx, dy) < 200 * nTicks) { tx = s.x + dx * a; ty = s.y + dy * a; } }
      const kv = 1 - Math.exp(-dt / 60);
      this.svx += (s.vx * vms - this.svx) * kv; this.svy += (s.vy * vms - this.svy) * kv;
      if (!this.camInit || Math.hypot(wrapD(tx - this.shipX, MW), wrapD(ty - this.shipY, MH)) > 160) {
        this.svx = s.vx * vms; this.svy = s.vy * vms; this.leadX = this.leadY = 0; this.camInit = true; }
      this.shipX = tx; this.shipY = ty;
      if (wrap) { this.shipX = mod(this.shipX, MW); this.shipY = mod(this.shipY, MH); }
      // Camera = the ship + a slowly eased look-ahead (≤ 6% of the view, ~0.8 s), so the ship never jitters against the
      // background; only the lead moves the view relative to the ship.
      const maxLead = Math.min(W, H) / k * 0.06, LEAD_MS = 110;
      const lx = clamp(this.svx * LEAD_MS, -maxLead, maxLead), ly = clamp(this.svy * LEAD_MS, -maxLead, maxLead);
      const kl = 1 - Math.exp(-dt / 800); this.leadX += (lx - this.leadX) * kl; this.leadY += (ly - this.leadY) * kl;
      // speed zoom: up to 14% wider view at high speed (on top of the user's zoom), eased over ~0.9 s both ways
      const sp = Math.hypot(this.svx, this.svy) * 1000, sm = clamp((sp - 90) / 520, 0, 1), want = 1 - 0.14 * sm * sm * (3 - 2 * sm);
      const nz = this.dynZoom + (want - this.dynZoom) * (1 - Math.exp(-dt / 900));
      if (Math.abs(nz - this.dynZoom) > 1e-4) { this.dynZoom = nz; this.applyZoom(); }
      this.camX = this.shipX + this.leadX; this.camY = this.shipY + this.leadY;
      // heading: interpolated on the same alpha, then local turn prediction (A/S turn the nose at once; reconciled
      // with the server's heading over ~0.1 s)
      const sh = f.ships.find(q => q.id === client.selfId);
      if (sh) {
        const pd = prev?.ships.find(q => q.id === client.selfId);
        const auth = pd ? lerpDir(pd.dir, sh.dir, alpha, RES) : sh.dir;
        this.selfDir = this.predictTurns ? this.turn.step(now, this.turnInput, auth, this.inputLagMs) : auth;
      } else this.turn.reset();
    }
    // id-less objects: motion over the frame pair from the nearest object of the same kind in the previous frame
    const vel = (x: number, y: number, prevPts: ArrayLike<number> | null, maxD: number): Pt => {
      if (!prevPts) return [0, 0];
      let best = maxD * maxD, bx = 0, by = 0, hit = false;
      for (let j = 0; j < prevPts.length; j += 2) { const dx = wrapD(x - prevPts[j], MW), dy = wrapD(y - prevPts[j + 1], MH), d = dx * dx + dy * dy;
        if (d < best) { best = d; bx = dx; by = dy; hit = true; } }
      if (hit) return [bx, by];
      // new this tick (a shot just fired, fresh exhaust): it left our ship, so it shares our velocity at least; without
      // this it would sit still while our ship is extrapolated ahead, and shots would seem to start behind the nose
      if (s && Math.abs(wrapD(x - s.x, MW)) < 120 && Math.abs(wrapD(y - s.y, MH)) < 120) return [s.vx * nTicks, s.vy * nTicks];
      return [0, 0];
    };
    const flat = (objs: { x: number; y: number }[] | undefined) => { if (!objs || !objs.length) return null; const o = new Float64Array(objs.length * 2); objs.forEach((q, j) => { o[2 * j] = q.x; o[2 * j + 1] = q.y; }); return o; };
    const cx = W / 2, cy = H / 2, [camX, camY] = this.snapCam(m, this.camX, this.camY, cx, cy, k);
    const wdx = (d: number) => wrapD(d, MW), wdy = (d: number) => wrapD(d, MH);
    const X = (wx: number) => cx + wdx(wx - camX) * k, Y = (wy: number) => cy - wdy(wy - camY) * k;

    this.fx.background(g, this.dpr, m.setup.name, camX, camY, W, H, wrap ? MW : 0, wrap ? MH : 0, k);
    if (!this.fx.scenery && this.starfield) this.drawStarfield(camX, camY, cx, cy, k, wrap ? MW : 0, wrap ? MH : 0);
    this.drawWorld(client, m, cx, cy, camX, camY, k, now);
    const lw = clamp(1.25 * k, 1, 2.2);

    this.anchor = (x, y) => [x, y];
    // ---- debris / sparks and shots (area-encoded, relative to the frame's view origin) ----
    const fs = f.self || s;
    if (fs) {
      const vw = fs.viewW || this.viewW, vh = fs.viewH || this.viewH;
      const ox = fs.x - Math.floor(vw / 2), oy = fs.y - Math.floor(vh / 2);
      const xa = (vw + 255) >> 8, ya = (vh + 255) >> 8, areas = xa * ya;
      const at = (type: number, px: number, py: number): Pt => { const area = type % areas; return [ox + (area % xa) * 256 + px, oy + (Math.floor(area / xa) % ya) * 256 + py]; };
      // PKT_DEBRIS: type = colour * areas + area; n (x,y) byte pairs relative to that 256x256 area of the server's view
      // (origin = ship pos - view/2). Classic paints each as a sparkSize (2 px) square in spark_color[colour].
      const prevPts = (list: { type: number; pts: Uint8Array }[] | undefined, pf: Frame | null) => {
        if (!list || !pf) return null; const ps = pf.self; if (!ps) return null;
        const pvw = ps.viewW || vw, pvh = ps.viewH || vh, pox = ps.x - Math.floor(pvw / 2), poy = ps.y - Math.floor(pvh / 2);
        const pxa = (pvw + 255) >> 8, pya = (pvh + 255) >> 8, par = pxa * pya, out: number[] = [];
        for (const d of list) { const t0 = d.type >= DEBRIS_TYPES ? d.type - DEBRIS_TYPES : d.type, area = t0 % par;
          for (let j = 0; j < d.pts.length; j += 2) out.push(pox + (area % pxa) * 256 + d.pts[j], poy + (Math.floor(area / pxa) % pya) * 256 + d.pts[j + 1]); }
        return out;
      };
      const pShot = prevPts(prev?.fastshots, prev);
      const r = Math.max(1, 2 * k);
      // Sparks/debris carry their emitter's velocity (thrust sparks: ship velocity + ejection, NG Make_thrust_sparks)
      // and are re-randomised every frame (spark_rand), so frame-to-frame matching is noise. Draw them from the
      // latest frame shifted by the self ship's offset on the render timeline (render pos − latest PKT_SELF pos),
      // fully near our ship and fading out by 220 px: the exhaust stays attached to the engine, far-away debris stays put.
      const offX = wrapD(this.shipX - fs.x, MW), offY = wrapD(this.shipY - fs.y, MH);
      const anchorW = (wx: number, wy: number) => { const d = Math.hypot(wrapD(wx - fs.x, MW), wrapD(wy - fs.y, MH)); return d < 130 ? 1 : d < 220 ? (220 - d) / 90 : 0; };
      this.anchor = (wx, wy) => { const w = anchorW(wx, wy); return [wx + offX * w, wy + offY * w]; };
      this.sparkGap = 1e9;
      for (const d of f.debris) {   // the hottest loop (hundreds of sparks per frame): inline math, no per-spark tuples
        g.fillStyle = SPARK[Math.min(SPARK.length - 1, Math.floor(d.type / areas))];
        const P = d.pts, area = d.type % areas, ax = ox + (area % xa) * 256, ay = oy + (Math.floor(area / xa) % ya) * 256;
        for (let j = 0; j < P.length; j += 2) {
          let wx = ax + P[j], wy = ay + P[j + 1]; const w = anchorW(wx, wy); wx += offX * w; wy += offY * w;
          if (j === 0) this.fx.light(X(wx), Y(wy), Math.min(90, 18 + P.length) * k, "255,140,40", Math.min(0.5, 0.12 + P.length / 200));
          const gd = Math.hypot(wrapD(wx - this.shipX, MW), wrapD(wy - this.shipY, MH)); if (gd < this.sparkGap) this.sparkGap = gd;
          g.fillRect(Math.round(X(wx) - r / 2), Math.round(Y(wy) - r / 2), r, r);
        }
      }
      for (const sh of f.fastshots) {
        const team = sh.type >= DEBRIS_TYPES, t = team ? sh.type - DEBRIS_TYPES : sh.type, col = Math.floor(t / areas);
        g.fillStyle = team ? TEAM[(col % 9) + 1] : col === 2 ? "#8fb0ff" : COLORS.white;
        const rs = Math.max(2, 2.4 * k);
        for (let j = 0; j < sh.pts.length; j += 2) { const [wx, wy] = at(t, sh.pts[j], sh.pts[j + 1]); const [vx, vy] = vel(wx, wy, pShot, 48);
          g.fillRect(X(wx + vx * a) - rs / 2, Y(wy + vy * a) - rs / 2, rs, rs); if (j < 40) this.fx.light(X(wx + vx * a), Y(wy + vy * a), 16 * k, team ? "120,170,255" : "200,230,255", 0.35); }
      }
    }

    // ---- other dynamic objects ----
    g.lineWidth = lw;
    const ex = <T extends { x: number; y: number }>(list: T[], pl: T[] | undefined, maxD: number) => {
      const pp = flat(pl); return list.map(o => { const [vx, vy] = vel(o.x, o.y, pp, maxD); return { o, x: o.x + vx * a, y: o.y + vy * a }; }); };
    // interpolated ship positions (same alpha as the later ship pass) so the ball string stays attached to the hull
    const prevShipsEarly = new Map<number, ShipObj>(); if (prev) for (const p of prev.ships) prevShipsEarly.set(p.id, p);
    const placedShip = (id: number): { x: number; y: number } | null => {
      if (id === client.selfId && (f.self || this.camInit)) return { x: this.shipX, y: this.shipY };
      const sh = f.ships.find(q => q.id === id); if (!sh) return null;
      const p = prevShipsEarly.get(id);
      if (p && prev) { const dx = wdx(sh.x - p.x), dy = wdy(sh.y - p.y);
        if (Math.abs(dx) < 200 * nTicks && Math.abs(dy) < 200 * nTicks) return { x: sh.x + dx * a, y: sh.y + dy * a }; }
      return sh;
    };
    const ballsEx = ex(f.balls, prev?.balls, 40);
    for (const { x, y } of ballsEx) { g.strokeStyle = "#ffffff"; g.lineWidth = Math.max(1, k); g.beginPath(); g.arc(X(x), Y(y), 10 * k, 0, 7); g.stroke(); }   // classic: white BALL_RADIUS circle
    // attached-ball string: inferred from ball.owner id → ship (classic Paint_balls). PKT_CONNECTOR alone is not enough:
    // the server only sends it while reaching for a still-unowned ball.
    for (const { o, x, y } of ballsEx) {
      if (!(o.id >= 0)) continue;
      const sh = placedShip(o.id); if (!sh) continue;
      this.drawTether(X(x), Y(y), X(sh.x), Y(sh.y), false);
    }
    for (const c of f.connector) { const [x0, y0] = this.anchor(c[0], c[1]), [x1, y1] = this.anchor(c[2], c[3]);
      this.drawTether(X(x0), Y(y0), X(x1), Y(y1), !!c[4]); }
    for (const r of f.refuel) { const [x0, y0] = this.anchor(r[0], r[1]), [x1, y1] = this.anchor(r[2], r[3]); g.strokeStyle = COLORS.fuel; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(X(x0), Y(y0)); g.lineTo(X(x1), Y(y1)); g.stroke(); g.setLineDash([]); }
    for (const t of f.trans) { g.strokeStyle = "#c084fc"; g.beginPath(); g.moveTo(X(t[0]), Y(t[1])); g.lineTo(X(t[2]), Y(t[3])); g.stroke(); }
    for (const { o: mi, x, y } of ex(f.mines, prev?.mines, 30)) { g.strokeStyle = mi.team ? "#22d3ee" : "#ff9f43"; g.beginPath(); g.arc(X(x), Y(y), 4 * k, 0, 7); g.stroke(); }
    // items: classic Paint_item — blue triangle (apex down, ITEM_TRIANGLE_SIZE 12) with the red 16×16 item symbol inside
    for (const { o: it, x: ix, y: iy } of ex(f.items, prev?.items, 30)) { const x = X(ix), y = Y(iy), S = 12 * k;
      g.strokeStyle = "#4f6bff"; g.lineWidth = Math.max(1, k); g.beginPath(); g.moveTo(x - S, y - S); g.lineTo(x, y + S); g.lineTo(x + S, y - S); g.closePath(); g.stroke();
      const size = 16 * k, d = this.dpr;
      if (!blitItem(g, it.type, "#ff3a27", x - size / 2, y - S + 2 * k, size, d)) {
        g.fillStyle = "#ff3a27"; g.font = `bold ${Math.round(10 * k)}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("?", x, y - S / 3);
      }
      this.fx.light(x, y, 24 * k, "255,80,60", 0.25); }
    for (const { o: ms, x, y } of ex(f.missiles, prev?.missiles, 60)) { const ang = ms.dir * 2 * Math.PI / RES; g.strokeStyle = "#ffe066"; g.beginPath(); g.moveTo(X(x), Y(y));
      g.lineTo(X(x - Math.cos(ang) * ms.len), Y(y - Math.sin(ang) * ms.len)); g.stroke(); }
    for (const la0 of f.lasers) {
      const [lx0, ly0] = this.anchor(la0.x, la0.y), ang = la0.dir * 2 * Math.PI / RES;
      const x0 = X(lx0), y0 = Y(ly0), x1 = X(lx0 + Math.cos(ang) * la0.len), y1 = Y(ly0 + Math.sin(ang) * la0.len);
      if (this.fx.neon) {
        // Neon: a vivid red halo (two wide additive strokes), the red beam, then a hot white core; light pools along the
        // beam feed the bloom pass. A handful of line strokes per beam: no blur, no per-frame gradients.
        g.save(); g.lineCap = "round"; g.globalCompositeOperation = "lighter"; g.strokeStyle = COLORS.red;
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1);
        g.globalAlpha = 0.16; g.lineWidth = lw * 9; g.stroke();
        g.globalAlpha = 0.32; g.lineWidth = lw * 4.5; g.stroke();
        g.globalAlpha = 1; g.lineWidth = lw * 2; g.stroke();
        g.strokeStyle = "rgba(255,236,236,0.95)"; g.lineWidth = Math.max(1 / this.dpr, lw * 0.7); g.stroke();
        g.restore();
        const len = Math.hypot(x1 - x0, y1 - y0), n = Math.min(6, Math.floor(len / (40 * k)));
        for (let q = 1; q <= n; q++) { const t2 = q / (n + 1); this.fx.light(x0 + (x1 - x0) * t2, y0 + (y1 - y0) * t2, 26 * k, "255,50,70", 0.3); }
        this.fx.light(x1, y1, 40 * k, "255,90,100", 0.6);
        this.fx.light(x0, y0, 22 * k, "255,60,80", 0.35);
      } else {
        g.strokeStyle = COLORS.red; g.lineWidth = lw * 1.5; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.lineWidth = lw;
      }
    }
    for (const e of f.ecm) { g.strokeStyle = "rgba(192,132,252,0.7)"; g.beginPath(); g.arc(X(e.x), Y(e.y), e.size * k, 0, 7); g.stroke(); }
    for (const w of f.wormholes) { g.strokeStyle = "#c084fc"; for (let r = 4; r <= 16; r += 6) { g.beginPath(); g.arc(X(w.x), Y(w.y), r * k, 0, 7); g.stroke(); } }
    // PKT_WRECKAGE (x, y, type, size, rot): a small closed 12-point outline (Gui_paint_wreck), red, white if deadly (0x80)
    for (const { o: w, x, y } of ex(f.wreckage, prev?.wreckage, 30)) {
      const shape = WRECK[(w.type & 0x7f) % WRECK.length], ang = (w.rot % RES) * 2 * Math.PI / RES, c = Math.cos(ang), sn = Math.sin(ang), z = w.size / 256;
      g.strokeStyle = w.type & 0x80 ? COLORS.white : "#ff3a27"; g.lineWidth = Math.max(1, k); g.beginPath();
      shape.forEach(([px, py], j) => { const rx = (px * c - py * sn) * z, ry = (px * sn + py * c) * z; j ? g.lineTo(X(x + rx), Y(y + ry)) : g.moveTo(X(x + rx), Y(y + ry)); });
      g.closePath(); g.stroke(); this.fx.light(X(x), Y(y), 40 * k, "255,90,40", 0.35); }
    g.lineWidth = lw;
    for (const as of f.asteroids) { const z = (10 + as.size * 8) * k, ang = as.rot * 2 * Math.PI / RES; g.strokeStyle = "#c7b299"; g.beginPath();
      for (let j = 0; j <= 9; j++) { const q = ang + j * 2 * Math.PI / 9, rr = z * (0.8 + 0.2 * Math.sin(j * 7.3)); const px = X(as.x) + Math.cos(q) * rr, py = Y(as.y) - Math.sin(q) * rr; j ? g.lineTo(px, py) : g.moveTo(px, py); } g.stroke(); }
    for (const p of f.paused) { const x = X(p.x), y = Y(p.y), z = 12 * k; g.strokeStyle = COLORS.dim; g.strokeRect(x - z, y - z, 2 * z, 2 * z);
      g.fillStyle = COLORS.dim; g.font = `bold ${Math.round(12 * k)}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("P", x, y); }

    // ---- ships ----
    this.shipSX = this.shipSY = NaN;
    const prevShips = new Map<number, ShipObj>(); if (prev) for (const p of prev.ships) prevShips.set(p.id, p);
    for (const sh of f.ships) {
      let x = sh.x, y = sh.y;
      const isSelf = sh.id === client.selfId;
      let dir = sh.dir;
      if (isSelf && f.self) { x = this.shipX; y = this.shipY; dir = this.selfDir; }
      else { const p = prevShips.get(sh.id); if (p && prev) { const dx = wdx(sh.x - p.x), dy = wdy(sh.y - p.y);
        if (Math.abs(dx) < 200 * nTicks && Math.abs(dy) < 200 * nTicks) { x += dx * a; y += dy * a; dir = lerpDir(p.dir, sh.dir, alpha, RES); } } }
      if (isSelf) { this.shipSX = X(x); this.shipSY = Y(y); }
      this.drawShip(client, dir !== sh.dir ? { ...sh, dir } : sh, X(x), Y(y), isSelf, isSelf && hud.thrusting, now);
      this.fx.light(X(x), Y(y), 46 * k, "150,190,255", 0.16);
      if (sh.shield || sh.eshield) this.fx.light(X(x), Y(y), 70 * k, "90,150,255", 0.32);
      if (isSelf && hud.thrusting) { const ang = (f.self ? this.selfDir : sh.dir) * 2 * Math.PI / RES; this.fx.light(X(x - Math.cos(ang) * 22), Y(y - Math.sin(ang) * 22), 60 * k, "255,150,50", 0.45); }
    }
    // own ship not in the ship list (self id unknown yet, or dead): callouts still float from our predicted position
    if (!isFinite(this.shipSX) && f.self) { this.shipSX = X(this.shipX); this.shipSY = Y(this.shipY); }
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.fx.bloom(g, this.canvas, this.dpr, W, H);

    // ---- lock indicator (server sends lockId/lockDir/lockDist in PKT_SELF) ----
    if (f.self && f.self.lockId >= 0) {
      const p = client.players.get(f.self.lockId), ang = f.self.lockDir * 2 * Math.PI / RES, r = Math.min(W, H) * 0.18;
      const px = cx + Math.cos(ang) * r, py = cy - Math.sin(ang) * r;
      g.strokeStyle = COLORS.accent; g.fillStyle = COLORS.accent; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(px + Math.cos(ang) * 9, py - Math.sin(ang) * 9); g.lineTo(px + Math.cos(ang + 2.5) * 7, py - Math.sin(ang + 2.5) * 7);
      g.lineTo(px + Math.cos(ang - 2.5) * 7, py - Math.sin(ang - 2.5) * 7); g.closePath(); g.fill();
      g.font = F.n11; g.textAlign = "center"; g.textBaseline = "top"; g.fillText(`${p ? p.name : "#" + f.self.lockId}${f.self.lockDist > 0 ? " " + f.self.lockDist : ""}`, px, py + 10);
    }

    if (f.damaged > 0) this.flash = 1;
    if (this.flash > 0.02) { g.fillStyle = `rgba(255,60,80,${0.18 * this.flash})`; g.fillRect(0, 0, W, H); this.flash *= 0.9; }
    this.drawHud(client, f, hud);
  }

  /** Plain-look starfield (Scenery off): faint dots locked to the world, so speed and drift read at a glance in open
   *  space with no walls in view. Two hashed layers (fine dim dust, sparse brighter stars) on cells that tile a wrapping
   *  map exactly; dots snap to whole device pixels so they stay crisp and never shimmer. */
  starfield = true;
  /** classic flashing marking lights on ships (?lights=0 turns them off) */
  navLights = true;
  private drawStarfield(camX: number, camY: number, cx: number, cy: number, k: number, MW: number, MH: number) {
    const g = this.ctx, d = this.dpr, hw = cx / k, hh = cy / k;
    for (const L of STAR_LAYERS) {
      let C = L.cell; while ((2 * hw / C) * (2 * hh / C) > 900) C *= 2;   // far zoomed out: thin out, bounded work
      const nx = MW > 0 ? Math.max(1, Math.round(MW / C)) : 0, ny = MH > 0 ? Math.max(1, Math.round(MH / C)) : 0;
      const cw = nx ? MW / nx : C, ch = ny ? MH / ny : C;
      const i0 = Math.floor((camX - hw) / cw), i1 = Math.floor((camX + hw) / cw), j0 = Math.floor((camY - hh) / ch), j1 = Math.floor((camY + hh) / ch);
      const sz = Math.max(1, Math.round(L.size * d * Math.min(1.5, Math.max(0.75, k)))) / d;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const h = starHash(nx ? mod(i, nx) : i, ny ? mod(j, ny) : j, L.seed);
        if ((h & 255) > L.fill) continue;
        const fx = ((h >>> 8) & 1023) / 1024, fy = ((h >>> 18) & 1023) / 1024, b = L.a0 + (L.a1 - L.a0) * (((h >>> 28) & 15) / 15);
        const x = Math.round((cx + ((i + fx) * cw - camX) * k) * d) / d, y = Math.round((cy - ((j + fy) * ch - camY) * k) * d) / d;
        g.fillStyle = `rgba(${L.rgb},${b.toFixed(2)})`; g.fillRect(x, y, sz, sz);
      }
    }
  }

  /** Backdrop while not connected: slow-drifting dot grid in wall blue. */
  private idle(now: number) {
    const g = this.ctx, W = this.cssW, H = this.cssH, off = (now / 60) % 35;
    g.fillStyle = "rgba(78,124,255,0.22)";
    for (let x = -off; x < W; x += 35) for (let y = -off * 0.6; y < H; y += 35) g.fillRect(x, y, 1.5, 1.5);
  }

  private drawFuel(x0: number, y0: number, z: number, fuel: number) {
    const g = this.ctx, cxb = x0 + z / 2, cyb = y0 + z / 2;
    this.fx.pulse(g, cxb, cyb, z * 1.3, "255,176,46", x0 * 0.01);
    const h = (z - 4) * clamp(fuel / MAX_STATION_FUEL, 0, 1);
    g.fillStyle = "rgba(255,176,46,0.22)"; g.fillRect(x0 + 2, y0 + 2, z - 4, z - 4);
    g.fillStyle = "rgba(255,176,46,0.85)"; g.fillRect(x0 + 2, y0 + z - 2 - h, z - 4, h);
    // crisp gold rim (full or drained alike) so neighbouring stations and the level read clearly next to the walls
    g.lineWidth = 1; g.strokeStyle = "rgba(255,200,95,0.55)"; g.strokeRect(x0 + 1.5, y0 + 1.5, z - 3, z - 3);   // soft gold halo
    g.strokeStyle = "rgba(138,72,0,0.9)"; g.strokeRect(x0 + 2.5, y0 + 2.5, z - 5, z - 5);                         // dark amber edge
    g.fillStyle = "#1a0f00"; g.font = `bold ${Math.round(z * 0.55)}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("F", cxb, cyb + 1);
  }
  /** d: 0 up, 1 right, 2 down, 3 left (the way a ship on the base faces; the pad is on the opposite side) */
  private drawBase(client: ClassicClient, x0: number, y0: number, z: number, d: number, b: { team: number; id: number } | null, mode: number) {
    const g = this.ctx, k = this.scale, cxb = x0 + z / 2, col = TEAM[b ? b.team % 10 : 0];
    this.fx.pulse(g, cxb, y0 + z / 2, z, "120,160,255", x0 * 0.013);
    g.lineWidth = Math.max(1, 1.25 * k); g.strokeStyle = col; g.beginPath();
    if (d === 0) { g.moveTo(x0, y0 + z); g.lineTo(x0 + z, y0 + z); } else if (d === 2) { g.moveTo(x0, y0); g.lineTo(x0 + z, y0); }
    else if (d === 1) { g.moveTo(x0, y0); g.lineTo(x0, y0 + z); } else { g.moveTo(x0 + z, y0); g.lineTo(x0 + z, y0 + z); }
    g.stroke();
    const p = b && b.id >= 0 ? client.players.get(b.id) : null;
    drawWorldName(g, p ? p.name : b && mode & 256 ? String(b.team) : "", cxb, d === 2 ? y0 - 2 : y0 + z + 2,
      p ? col : "rgba(150,170,200,0.45)", 9 * k, d === 2 ? "bottom" : "top");
  }

  private drawBlockObject(client: ClassicClient, t: number, x0: number, y0: number, z: number, pos: number, now: number) {
    const g = this.ctx, m = this.map!, k = this.scale, cxb = x0 + z / 2, cyb = y0 + z / 2;
    g.lineWidth = Math.max(1, 1.25 * k);
    if (t === SETUP.FUEL) {
      const fi = this.fuelAt.get(pos); this.drawFuel(x0, y0, z, fi !== undefined ? m.fuels[fi].fuel : MAX_STATION_FUEL);
    } else if (t >= SETUP.CANNON_UP && t <= SETUP.CANNON_LEFT) {
      const ci = this.cannonAt.get(pos); if (ci !== undefined && m.cannons[ci].deadTime > 0) return;
      g.strokeStyle = COLORS.white; g.beginPath();
      // the V's feet sit a little in from the block corners and ~2 px into the wall, so they stay planted on rounded / wobbly terrain
      const a = z * 0.15, tk = z * 0.06;
      if (t === SETUP.CANNON_UP) { g.moveTo(x0 + a, y0 + z + tk); g.lineTo(cxb, y0 + z * 0.62); g.lineTo(x0 + z - a, y0 + z + tk); }
      else if (t === SETUP.CANNON_DOWN) { g.moveTo(x0 + a, y0 - tk); g.lineTo(cxb, y0 + z * 0.38); g.lineTo(x0 + z - a, y0 - tk); }
      else if (t === SETUP.CANNON_RIGHT) { g.moveTo(x0 - tk, y0 + a); g.lineTo(x0 + z * 0.38, cyb); g.lineTo(x0 - tk, y0 + z - a); }
      else { g.moveTo(x0 + z + tk, y0 + a); g.lineTo(x0 + z * 0.62, cyb); g.lineTo(x0 + z + tk, y0 + z - a); }
      g.stroke();
    } else if (t >= SETUP.BASE_UP && t <= 69) {
      const bi = this.baseAt.get(pos); const b = bi !== undefined ? m.bases[bi] : null;
      this.drawBase(client, x0, y0, z, Math.floor((t - 30) / 10), b, m.setup.mode);
    } else if (t >= SETUP.TARGET && t < SETUP.TARGET + 10) {
      const ti = this.targetAt.get(pos); if (ti !== undefined && m.targets[ti].deadTime > 0) return;
      g.strokeStyle = TEAM[t - SETUP.TARGET]; g.strokeRect(x0 + 3, y0 + 3, z - 6, z - 6);
      g.beginPath(); g.moveTo(x0 + 3, y0 + 3); g.lineTo(x0 + z - 3, y0 + z - 3); g.moveTo(x0 + z - 3, y0 + 3); g.lineTo(x0 + 3, y0 + z - 3); g.stroke();
    } else if (t >= SETUP.TREASURE && t < SETUP.TREASURE + 10) {
      // classic Gui_paint_setup_treasure: an arch (bottom line, sides up to half height, half circle on top) in RED,
      // BLUE for your own team's treasure; the team digit sits 2*BALL_RADIUS above the bottom in team play
      const team = t - SETUP.TREASURE, me = client.players.get(client.selfId), own = !!me && me.team === team;
      g.strokeStyle = own ? COLORS.wall : "#ff0000"; g.lineWidth = Math.max(1, k); g.beginPath();
      g.moveTo(x0, cyb); g.lineTo(x0, y0 + z); g.lineTo(x0 + z, y0 + z); g.lineTo(x0 + z, cyb); g.arc(cxb, cyb, z / 2, 0, Math.PI, true); g.stroke();
      if (m.setup.mode & 256) { g.fillStyle = own ? COLORS.wall : "#ff0000"; g.font = `${Math.round(11 * k)}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "alphabetic";
        g.fillText(String(team), cxb, y0 + z - 20 * k); }
    } else if (t === SETUP.CHECK) {
      g.strokeStyle = "#ffd23f"; g.beginPath(); g.moveTo(cxb, y0 + 3); g.lineTo(x0 + z - 3, cyb); g.lineTo(cxb, y0 + z - 3); g.lineTo(x0 + 3, cyb); g.closePath(); g.stroke();
    } else if (t >= SETUP.WORM_NORMAL && t <= SETUP.WORM_OUT) {
      this.fx.pulse(g, cxb, cyb, z * 1.4, "192,132,252", pos);
      const ph = now / 400; g.strokeStyle = "#c084fc";
      for (let r = 0.15; r < 0.5; r += 0.12) { g.beginPath(); g.arc(cxb, cyb, z * r, ph + r * 8, ph + r * 8 + 4.2); g.stroke(); }
    } else if ((t >= SETUP.ACWISE_GRAV && t <= SETUP.NEG_GRAV) || (t >= SETUP.UP_GRAV && t <= SETUP.LEFT_GRAV)) {
      g.strokeStyle = "rgba(255,120,160,0.75)"; g.beginPath(); g.arc(cxb, cyb, z * 0.32, 0, 7); g.stroke();
      g.fillStyle = "rgba(255,120,160,0.9)"; g.font = `bold ${Math.round(z * 0.4)}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(({ 8: "↺", 9: "↻", 10: "+", 11: "−", 121: "↑", 122: "↓", 123: "→", 124: "←" } as Record<number, string>)[t] || "g", cxb, cyb + 1);
    } else if (t >= SETUP.DECOR_FILLED && t <= SETUP.DECOR_DOT_LD) {
      g.fillStyle = "rgba(78,124,255,0.16)"; g.fillRect(x0, y0, z, z);
    } else if (t === SETUP.ITEM_CONCENTRATOR || t === SETUP.ASTEROID_CONCENTRATOR) {
      g.strokeStyle = "rgba(124,255,107,0.5)"; g.beginPath(); g.arc(cxb, cyb, z * 0.2 + Math.sin(now / 300) * 2, 0, 7); g.stroke();
    }
  }


  /** Ball string (tractor=false) or tractor/pressor beam (tractor=true). Classic: a dashed xpblue/green line;
   *  Neon: a softly glowing rope, reddening as a ball string stretches past the usual 120 px rest length. */
  private drawTether(x0: number, y0: number, x1: number, y1: number, tractor: boolean) {
    const g = this.ctx, k = this.scale, len = Math.hypot(x1 - x0, y1 - y0);
    const stretch = !tractor ? clamp((len / k - 120) / 36, 0, 1) : 0;
    const rgb = tractor ? "124,255,107" : stretch > 0 ? `${Math.round(78 + 177 * stretch)},${Math.round(124 - 74 * stretch)},${Math.round(255 - 185 * stretch)}` : "78,124,255";
    const col = `rgb(${rgb})`, lw = Math.max(1.25, (tractor ? 1.6 : 2) * k);
    if (this.fx.neon) {
      g.save(); g.lineCap = "round"; g.globalCompositeOperation = "lighter";
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1);
      g.strokeStyle = `rgba(${rgb},0.22)`; g.lineWidth = lw * 5; g.stroke();
      g.strokeStyle = `rgba(${rgb},0.7)`; g.lineWidth = lw * 1.8; g.stroke();
      g.strokeStyle = "rgba(255,255,255,0.9)"; g.lineWidth = Math.max(1 / this.dpr, lw * 0.45); g.stroke();
      g.restore();
      this.fx.light((x0 + x1) / 2, (y0 + y1) / 2, Math.min(70, 18 + len / 8) * k, rgb, 0.28);
    } else {
      g.save(); g.lineCap = "round"; g.strokeStyle = col; g.lineWidth = lw; g.setLineDash(tractor ? [5 * k, 7 * k] : [8 * k, 4 * k]);
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.restore();
    }
  }

  private drawShip(client: ClassicClient, sh: ShipObj, x: number, y: number, isSelf: boolean, thrust: boolean, now: number) {
    const g = this.ctx, k = this.scale, pts = this.shipPts(sh.id, client), p = client.players.get(sh.id);
    const ang = sh.dir * 2 * Math.PI / RES, c = Math.cos(ang), s = Math.sin(ang);
    // classic Gui_calculate_ship_color: WHITE; BLUE for team mates / allies (never yourself); RED while a round delay runs
    const me = client.players.get(client.selfId);
    const friend = !isSelf && !!p && !!me && ((!!client.setup && (client.setup.mode & 256) !== 0 && p.team === me.team) || (me.alliance !== " " && p.alliance === me.alliance));
    const base = friend ? COLORS.wall : (this.roundDelay > 0 ? "#ff0000" : "#ffffff");
    const team = friend ? COLORS.wall : null;
    const col = sh.phased ? "rgba(255,255,255,0.35)" : sh.cloak ? "rgba(255,255,255,0.25)" : base;
    void thrust;   // no fake flame: the server sends the real exhaust sparks (PKT_DEBRIS), like the classic client
    g.beginPath();
    for (let i = 0; i < pts.length; i++) { const [px, py] = pts[i]; const wx = (px * c - py * s) * k, wy = (px * s + py * c) * k; i ? g.lineTo(x + wx, y - wy) : g.moveTo(x + wx, y - wy); }
    g.closePath(); g.strokeStyle = col; g.lineWidth = Math.max(1.2, 1.4 * k);
    g.stroke();
    // classic marking lights (Gui_paint_marking_lights): on a 12 Hz "loopsSlow" clock offset by ship id, the left
    // (port) lights flash red on step 0 of 16 and the right (starboard) lights green on step 2: a short double blink
    // every 1.33 s, each light a small square with a cross through it
    const lt = this.navLights && !sh.cloak && !sh.phased ? this.lights.get(sh.id) : undefined;
    if (lt) {
      const ph = (Math.floor(now / (1000 / 12)) + sh.id) & 15;
      const pts2 = ph === 0 ? lt.l : ph === 2 ? lt.r : null;
      if (pts2) {
        const rgb = ph === 0 ? "255,58,39" : "51,187,68", q = clamp(k, 0.75, 1.6), d = this.dpr, sn = (v: number) => Math.round(v * d) / d;
        g.fillStyle = g.strokeStyle = `rgb(${rgb})`; g.lineWidth = 1;
        for (const [px, py] of pts2) {
          const lx = sn(x + (px * c - py * s) * k), ly = sn(y - (px * s + py * c) * k), h = sn(3 * q), arm = sn(8 * q);
          g.fillRect(lx - h, ly - h, 2 * h, 2 * h);
          g.beginPath(); g.moveTo(lx - arm, ly + 0.5 / d); g.lineTo(lx + arm, ly + 0.5 / d); g.moveTo(lx + 0.5 / d, ly - arm); g.lineTo(lx + 0.5 / d, ly + arm); g.stroke();
          this.fx.light(lx, ly, 20 * k, rgb, 0.55);
        }
      }
    }
    if (sh.shield || sh.eshield) { g.strokeStyle = sh.eshield ? "rgba(255,210,63,0.9)" : "rgba(120,170,255,0.9)"; g.lineWidth = 1.5;
      g.beginPath(); g.arc(x, y, 23 * k, 0, 7); g.stroke(); }
    if (sh.deflector) { g.strokeStyle = "rgba(124,255,107,0.6)"; g.beginPath(); g.arc(x, y, 27 * k, now / 200, now / 200 + 4); g.stroke(); }
    if (p && !isSelf && !sh.cloak) drawWorldName(g, p.name, x, y + 20 * k, team || COLORS.dim, 10 * Math.min(k, 1.4), "top");
  }

  /** one player chat line: the sender (→ target) as an inverse pill in the sender's own colour, then the text in
   *  green; returns its width. Unboxed, the same for everyone (the composer is the only boxed line). */
  private chatLine(c: { from: string; to: string; text: string }, x: number, y: number, maxW: number, measureOnly = false): number {
    const g = this.ctx, name = c.to ? `${c.from} → ${c.to}` : c.from;
    const pw = this.pill(name, x, y, nameColor(c.from), CHAT.ink, true);
    g.font = F.n12; const room = maxW - pw - 7, t = fitText(g, c.text, room);
    const total = pw + 7 + g.measureText(t).width; if (measureOnly) return total;
    this.pill(name, x, y, nameColor(c.from), CHAT.ink);
    g.font = F.n12; g.fillStyle = CHAT.text; g.textAlign = "left"; g.fillText(t, x + pw + 7, y);
    return total;
  }
  /** an inverse name pill (3.5 px corners, 16 px tall) with its left edge at x and the text baseline at y; returns its width */
  private pill(text: string, x: number, y: number, bg: string, ink: string, measureOnly = false, font: string = F.pill): number {
    const g = this.ctx; g.font = font; const w = g.measureText(text).width + 12; if (measureOnly) return w;
    g.fillStyle = bg; g.beginPath(); g.roundRect(x, y - 12, w, 16, 3.5); g.fill();
    g.fillStyle = ink; g.textAlign = "left"; g.fillText(text, x + 6, y);
    return w;
  }
  /** a small keycap badge with its left edge at x, vertically centred on y; returns its width */
  private keycap(label: string, x: number, y: number, measureOnly = false): number {
    const g = this.ctx; g.save(); g.font = F.key; const w = Math.max(15, g.measureText(label).width + 8);
    if (!measureOnly) { g.beginPath(); g.roundRect(x + 0.5, y - 7.5, w, 15, 3); g.fillStyle = "rgba(214,236,255,0.10)"; g.fill();
      g.strokeStyle = "rgba(214,236,255,0.45)"; g.lineWidth = 1; g.stroke();
      g.fillStyle = "#e6f2ff"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(label, x + 0.5 + w / 2, y + 0.5); }
    g.restore(); return w;
  }
  private panel(x: number, y: number, w: number, h: number) {
    const g = this.ctx; g.fillStyle = COLORS.panel; g.strokeStyle = COLORS.panelLine; g.lineWidth = 1;
    g.beginPath(); g.roundRect(x + 0.5, y + 0.5, w, h, 6); g.fill(); g.stroke();
  }

  /** item pickups float up off the ship ("+1 Afterburner"), ~2.4 s; same item while still showing adds up */
  toasts: { item: number; n: number; t: number; slot: number }[] = [];
  shipSX = NaN; shipSY = NaN; private wobble: ((x: number, y: number) => [number, number]) | null = null; private wobbleKey: unknown = null;
  pickup(item: number, n: number) {
    const now = performance.now(), t = this.toasts.find(o => o.item === item && now - o.t < 900);
    if (t) { t.n += n; return; }
    const used = new Set(this.toasts.filter(o => now - o.t < 2400).map(o => o.slot)); let slot = 0; while (used.has(slot)) slot++;
    this.toasts.push({ item, n, t: now, slot }); if (this.toasts.length > 6) this.toasts.shift();
  }
  private drawCallouts() {
    const g = this.ctx, now = performance.now(), LIFE = 2400;
    this.toasts = this.toasts.filter(o => now - o.t < LIFE);
    if (!isFinite(this.shipSX)) return;
    for (const o of this.toasts) {
      const age = now - o.t, u = age / LIFE, a = Math.min(1, age / 120) * (u < 0.6 ? 1 : 1 - (u - 0.6) / 0.4);
      const y = this.shipSY - 30 - o.slot * 20 - 36 * (1 - (1 - u) * (1 - u)), txt = `+${o.n} ${itemName(o.item)}`;
      g.save(); g.globalAlpha = a; g.font = F.b13; g.textBaseline = "middle"; g.textAlign = "left";
      // [icon] +1 Name, centred over the ship (the activation key is shown in the inventory pane only)
      const tw = g.measureText(txt).width, x = this.shipSX - (tw + 20) / 2;
      g.shadowColor = "rgba(0,0,0,0.95)"; g.shadowBlur = 6;
      g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,0.85)"; g.strokeText(txt, x + 20, y);
      g.fillStyle = "#ffd36b"; g.fillText(txt, x + 20, y); g.shadowBlur = 0;
      blitItem(g, o.item, "#ffd36b", x, y - 8, 16, this.dpr);
      g.restore();
    }
  }

  /** talk composer: looks like the line it will become — your name as the green chat pill, then the text in chat green,
   *  a blinking caret, and a very faint placeholder while empty */
  private drawComposer(client: ClassicClient, talk: string, W: number, H: number, nowMs: number) {
    const g = this.ctx, pw0 = Math.min(620, W - 24), y = H - 20;
    // the pill's left edge lines up with the name pills of the chat lines above (x 16), same 7 px gap to the text
    const PX = 16, BX = 9;
    this.panel(BX, H - 38, pw0 + 12 - BX, 26);
    const me = client.players.get(client.selfId)?.name || client.nick || "you";
    const pw = this.pill(me, PX, y, nameColor(me), CHAT.ink), tx = PX + pw + 7;
    g.font = F.n12; g.textAlign = "left"; g.textBaseline = "alphabetic";
    // keep the end of a long message (where you type) in view
    let t = talk; while (t.length && g.measureText(t).width > pw0 - (tx - 12) - 16) t = t.slice(1);
    if (t) { g.fillStyle = CHAT.text; g.fillText(t, tx, y); }
    else { g.fillStyle = "rgba(157,255,140,0.26)"; g.fillText("message…", tx, y); }
    if (Math.floor(nowMs / 530) % 2 === 0) { g.fillStyle = CHAT.text; g.fillRect(Math.round(tx + (t ? g.measureText(t).width + 1 : -3)), y - 10, 1.5, 13); }   // empty: caret in the gap, before the placeholder
  }

  /** Ship tuning: one labelled bar per setting, < and > on the sides, MAIN/ALT for the bank Esc swaps. */
  private drawTune(L: TuneLayout) {
    const p = L.panel; if (!p) return;
    const g = this.ctx, alt = L.bank === 1, fill = alt ? COLORS.fuel : COLORS.accent;
    const track = alt ? "rgba(255,176,46,0.16)" : "rgba(34,211,238,0.16)";
    const ptr = this.tunePointer;
    const hot = (r: Rect) => inside(r, ptr?.x ?? NaN, ptr?.y ?? NaN);
    this.panel(p.x, p.y, p.w, p.h);
    g.textBaseline = "middle";
    for (const row of L.rows) {
      const cy = row.dec.y + row.dec.h / 2;
      this.tuneBtn(row.dec, "<", hot(row.dec));
      this.tuneBtn(row.inc, ">", hot(row.inc));
      g.font = F.n11; g.textAlign = "left"; g.fillStyle = COLORS.dim; g.fillText(row.label, row.labelX, cy);
      const trackY = row.bar.y + (row.bar.h - 8) / 2, trackH = 8;
      g.fillStyle = hot(row.bar) ? (alt ? "rgba(255,176,46,0.28)" : "rgba(34,211,238,0.28)") : track;
      g.beginPath(); g.roundRect(row.bar.x, trackY, row.bar.w, trackH, 2); g.fill();
      const fw = Math.max(row.frac > 0 ? 2 : 0, row.bar.w * row.frac);
      if (fw > 0) { g.fillStyle = fill; g.beginPath(); g.roundRect(row.bar.x, trackY, fw, trackH, 2); g.fill(); }
      g.font = F.n11; g.textAlign = "right"; g.fillStyle = COLORS.text; g.fillText(row.value, row.valueRight, cy);
    }
    if (L.swap) {
      const s = L.swap, on = hot(s);
      g.beginPath(); g.roundRect(s.x, s.y, s.w, s.h, 4);
      g.fillStyle = alt ? "rgba(255,176,46,0.18)" : on ? "rgba(34,211,238,0.16)" : "rgba(34,211,238,0.08)"; g.fill();
      g.strokeStyle = alt ? "rgba(255,176,46,0.7)" : on ? COLORS.accent : COLORS.panelLine; g.lineWidth = 1; g.stroke();
      g.font = F.b11; g.textAlign = "center"; g.fillStyle = alt ? COLORS.fuel : COLORS.accent;
      g.fillText(alt ? "ALT" : "MAIN", s.x + s.w / 2, s.y + s.h / 2);
    }
    g.textAlign = "left"; g.textBaseline = "alphabetic";
  }
  private tuneBtn(r: Rect, glyph: string, hot: boolean) {
    const g = this.ctx;
    g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 3);
    g.fillStyle = hot ? "rgba(34,211,238,0.2)" : "rgba(214,236,255,0.07)"; g.fill();
    g.strokeStyle = hot ? COLORS.accent : "rgba(214,236,255,0.32)"; g.lineWidth = 1; g.stroke();
    g.font = F.b12; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = hot ? "#fff" : COLORS.text;
    g.fillText(glyph, r.x + r.w / 2, r.y + r.h / 2 + 0.5);
  }

  private drawHud(client: ClassicClient, f: Frame | null, hud: Hud) {
    const g = this.ctx, W = this.cssW, H = this.cssH, m = this.map;
    g.textAlign = "left"; g.textBaseline = "alphabetic";
    // live stats sit in the top bar (#stats); the map name is a small header over the radar (top-right)
    let ry = 12;   // panes hug the top edge (the top bar is hidden while playing)
    let mapBox: Rect | null = null, scoreBox: Rect | null = null;
    if (m && this.radar && f) {   // not before the first game frame: the radar appears together with the playfield
      const rw = this.radar.width / 2, rh = this.radar.height / 2, rx = W - rw - 12;
      mapBox = { x: rx, y: ry, w: rw, h: rh };
      // one rounded pane like the others: MAP NAME header inside the top, the radar below it (clipped to the corners)
      // the radar fills its rounded pane; MAP NAME is overlaid top-left (drawn after the radar, below)
      const ry0 = ry, rr = () => { g.beginPath(); g.roundRect(rx + 0.5, ry0 + 0.5, rw, rh, 6); };
      g.save(); rr(); g.fillStyle = COLORS.panel; g.fill(); g.clip();
      g.drawImage(this.radar, rx, ry, rw, rh);
      for (const d of f.radar) { const friend = d.size & 0x80, z = Math.max(2, (d.size & 7) + 1);
        g.fillStyle = friend ? "#6b8cff" : "#ffffff"; g.fillRect(rx + d.x * rw - z / 2, ry + rh - d.y * rh - z / 2, z, z); }
      const MW = m.setup.width, MH = m.setup.height, sx = mod(this.camX, MW), sy = mod(this.camY, MH);
      g.fillStyle = COLORS.accent; g.fillRect(rx + (sx / MW) * rw - 2, ry + rh - (sy / MH) * rh - 2, 4, 4);
      // view rectangle
      g.strokeStyle = "rgba(34,211,238,0.45)"; const vw = W / this.scale, vh = H / this.scale; g.strokeRect(rx + ((sx - vw / 2) / MW) * rw, ry + rh - ((sy + vh / 2) / MH) * rh, (vw / MW) * rw, (vh / MH) * rh);
      { // overlaid map name: a soft dark fade behind it plus a text shadow keep it readable over bright radar walls
        g.font = F.b11; g.textAlign = "left"; g.textBaseline = "alphabetic";
        let name = (m.setup.name || "XPilot").toUpperCase(); while (name.length > 4 && g.measureText(name).width > rw - 20) name = name.slice(0, -2).trimEnd() + "…";
        const fade = g.createLinearGradient(0, ry, 0, ry + 26); fade.addColorStop(0, "rgba(4,10,20,0.7)"); fade.addColorStop(1, "rgba(4,10,20,0)");
        g.fillStyle = fade; g.fillRect(rx, ry, rw, 26);
        g.shadowColor = "rgba(0,0,0,0.95)"; g.shadowBlur = 4; g.fillStyle = COLORS.accent; g.fillText(name, rx + 9, ry + 15); g.shadowBlur = 0; }
      g.restore(); rr(); g.strokeStyle = COLORS.panelLine; g.lineWidth = 1; g.stroke();
      ry += rh + 10;
    }
    // scoreboard
    const players = [...client.players.values()].sort((a, b) => b.score - a.score);
    if (players.length && f) {   // with the radar, from the first game frame on
      const rows = Math.min(players.length, 14), w = 220, x = W - w - 12;
      scoreBox = { x, y: ry, w, h: 24 + rows * 16 };
      this.panel(x, ry, w, 24 + rows * 16);
      g.font = F.b11; g.fillStyle = COLORS.accent; g.fillText("PILOTS", x + 10, ry + 16);
      g.textAlign = "right"; g.fillText("SCORE", x + w - 10, ry + 16); g.textAlign = "left";
      g.font = F.n12;
      players.slice(0, rows).forEach((p, i) => {
        const y = ry + 34 + i * 16, me = p.id === client.selfId;
        if (f?.self && f.self.lockId === p.id && !me) {   // locked-on pilot: a gentle cyan pulse on its row
          const q = 0.5 + 0.5 * Math.sin(performance.now() / 260);
          g.fillStyle = `rgba(34,211,238,${0.06 + 0.10 * q})`; g.beginPath(); g.roundRect(x + 3, y - 12, w - 6, 16, 4); g.fill();
          g.strokeStyle = `rgba(34,211,238,${0.25 + 0.4 * q})`; g.lineWidth = 1; g.stroke();
        }
        const tag = p.robot || p.char === "R" ? "🤖" : p.char === "P" ? "‖" : p.char === "W" ? "·" : "";
        const label = p.name.slice(0, 16) + (tag ? " " + tag : "");
        if (me) { this.pill(label, x + 4, y, COLORS.accent, "#021418", false, F.pill); g.font = F.n12; g.fillStyle = COLORS.accent; }   // you: an inverse cyan pill, text flush with the names below
        else { g.fillStyle = client.setup && client.setup.mode & 256 ? TEAM[p.team % 10] : COLORS.text; g.fillText(label, x + 10, y); }
        g.textAlign = "right"; g.fillText(p.score.toFixed(p.score % 1 ? 1 : 0), x + w - 10, y); g.textAlign = "left";
      });
    }
    // ship status (top-left, under the bar): fuel bar + SPD/PWR/TRN, then the items you carry in a left-aligned column
    const s = f?.self;
    const playerBox: Rect | null = s ? { x: 12, y: 12, w: 264, h: 56 } : null;
    if (s && playerBox) {
      const w = playerBox.w, x = playerBox.x, y0 = playerBox.y, y = y0 + 12;   // name → bar gap matches bar → stats line   // room for "FUEL 1170" + "SPD 12 · PWR 45 · TRN 40" at 11px
      // PILOT NAME header inside the top of the status pane (like MAP NAME in the radar pane and PILOTS in the list)
      // (the server's name for us once known, else the nick we joined with: never blank while playing)
      const me = (client.players.get(client.selfId)?.name || client.nick || "").toUpperCase();
      this.panel(x, y0, w, 56);
      g.font = F.b11; g.fillStyle = COLORS.accent; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.fillText(me, x + 12, y0 + 16);
      const frac = s.fuelMax > 0 ? clamp(s.fuelSum / s.fuelMax, 0, 1) : 0;
      g.fillStyle = "rgba(255,176,46,0.18)"; g.fillRect(x + 12, y + 12, w - 24, 8);
      g.fillStyle = frac < 0.2 ? COLORS.red : COLORS.fuel; g.fillRect(x + 12, y + 12, (w - 24) * frac, 8);
      if (f.shieldTime) { g.fillStyle = "rgba(120,170,255,0.9)"; g.fillRect(x + 12, y + 22, (w - 24) * f.shieldTime[0] / Math.max(1, f.shieldTime[1]), 2); }
      g.font = F.n11; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillStyle = COLORS.text;
      g.fillText(`FUEL ${s.fuelSum}`, x + 12, y + 35);
      g.textAlign = "right"; g.fillStyle = COLORS.dim;
      g.fillText(`SPD ${Math.hypot(s.vx, s.vy).toFixed(0)} · PWR ${s.power} · TRN ${s.turnspeed}`, x + w - 12, y + 35); g.textAlign = "left";
      const inv = client.items.map((n, i) => [i, n] as [number, number]).filter(([i, n]) => n > 0 && i > 0 && i < 21);
      if (inv.length) {
        // rows: [icon] Name ……… count [key]; the key column only exists if something you carry is activatable
        g.font = F.n12;
        const nameW = Math.max(...inv.map(([i]) => g.measureText(itemName(i)).width));
        const keyW = Math.max(0, ...inv.map(([i]) => ITEM_KEYS[i] ? this.keycap(ITEM_KEYS[i], 0, 0, true) : 0));
        const rowH = 20, iy = y + 52, pw = 10 + 16 + 8 + nameW + 12 + 22 + (keyW ? 8 + keyW : 0) + 10;
        this.panel(x, iy, pw, inv.length * rowH + 8);
        g.textBaseline = "middle";
        inv.forEach(([i, n], r) => { const ry2 = iy + 4 + r * rowH, cyR = ry2 + rowH / 2 + 0.5;
          blitItem(g, i, "#ff6a55", x + 10, ry2 + 2, 16, this.dpr);
          g.font = F.n12; g.textAlign = "left"; g.fillStyle = "rgba(214,236,255,0.82)"; g.fillText(itemName(i), x + 34, cyR);
          const cr = x + pw - 10 - (keyW ? keyW + 8 : 0);
          g.font = F.b12; g.fillStyle = COLORS.text; g.textAlign = "right"; g.fillText(String(n), cr, cyR);
          if (ITEM_KEYS[i]) { const kw = this.keycap(ITEM_KEYS[i], 0, 0, true); this.keycap(ITEM_KEYS[i], x + pw - 10 - keyW + (keyW - kw) / 2, cyR - 0.5); } });
        g.textAlign = "left";
      }
    }
    this.tuneLayout = hud.tune && playerBox && mapBox
      ? layoutTune({ viewW: W, player: playerBox, map: mapBox, score: scoreBox, state: hud.tune, show: true })
      : NO_TUNE;
    if (this.tuneLayout.panel) this.drawTune(this.tuneLayout);
    this.drawCallouts();
    // centre notices
    g.textAlign = "center"; g.textBaseline = "middle";
    if (f && (f.destruct > 0 || f.shutdown)) {
      g.font = F.b18; g.fillStyle = COLORS.red;
      g.fillText(f.destruct > 0 ? `SELF DESTRUCT IN ${f.destruct}` : `SERVER SHUTDOWN IN ${f.shutdown!.count}`, W / 2, H * 0.3);
    }
    if (hud.hint) { g.font = F.n13; const tw = g.measureText(hud.hint).width; this.panel(W / 2 - tw / 2 - 12, 104, tw + 24, 26); g.fillStyle = "rgba(214,236,255,0.85)"; g.fillText(hud.hint, W / 2, 118); }
    // messages (bottom-left)
    g.textAlign = "left"; g.textBaseline = "alphabetic"; g.font = F.n12;
    const nowMs = performance.now(); const live = hud.messages.filter(mm => nowMs - mm.t < 30000), msgs = live.slice(-7);
    // player chat ("… [Name]" or "… [Name]:[Name]", not "[*Server notice*]") that has left the feed (scrolled out by
    // activity spam, or aged out) stays in a sticky queue just above it for another 10 s
    const shown = new Set(msgs);
    const sticky = hud.messages.filter(mm => {
      if (!isChat(mm.text) || shown.has(mm)) return false;
      if (mm.outAt === undefined) mm.outAt = nowMs;
      return nowMs - mm.outAt < 10000;
    }).slice(-4);
    // keep clear of the centred fuel panel: clip to the space left of it, or stack above it on narrow screens
    const panelL = W, roomLeft = panelL - 16 - 14, narrow = roomLeft < 360;
    const maxW = narrow ? W - 32 : roomLeft, lift = narrow && f?.self ? 62 : 0;
    msgs.forEach((mm, i) => {
      const age = (nowMs - mm.t) / 30000, y = H - 20 - lift - (msgs.length - 1 - i) * 17 - (hud.talk !== null ? 26 : 0);
      g.fillStyle = `rgba(214,236,255,${Math.max(0.15, 1 - age * age)})`;
      const pc = parseChat(mm.text);
      if (pc) { g.globalAlpha = Math.max(0.2, 1 - age * age); this.chatLine(pc, 16, y, maxW); g.globalAlpha = 1; return; }
      if (/\[\*[^\]]*\*\]$/.test(mm.text)) g.fillStyle = `rgba(150,200,255,${Math.max(0.15, 1 - age * age)})`;   // server notices
      g.fillText(fitText(g, mm.text, maxW), 16, y);
    });
    if (sticky.length) {
      const top = H - 20 - lift - (msgs.length - 1) * 17 - (hud.talk !== null ? 26 : 0) - 17 - 10;
      sticky.forEach((mm, i) => {
        const y = top - (sticky.length - 1 - i) * 17, left = 10000 - (nowMs - mm.outAt!), a = Math.min(1, left / 1500);
        // same unboxed style as the live feed (a box here looked like a second chat composer)
        g.globalAlpha = a; this.chatLine(parseChat(mm.text)!, 16, y, maxW); g.globalAlpha = 1;
      });
    }
    if (hud.talk !== null) this.drawComposer(client, hud.talk, W, H, nowMs);
  }
}
