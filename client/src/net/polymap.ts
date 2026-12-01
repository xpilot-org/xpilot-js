// XPilot NG / TNG polygon maps (protocol 0x4F09..0x4F15). Format of the setup's map data (server Polys_to_client),
// all numbers big-endian:
//   u8 #polygonStyles, u8 #edgeStyles, u8 #bitmapStyles
//   polygonStyle × n: u32 rgb, u8 texture, u8 defaultEdgeStyle, u8 flags (1 filled, 2 textured, 4 invisible, 8 invisible on radar)
//   edgeStyle × n:    i8 width (-1 = hidden), u32 rgb, u8 lineStyle (0 solid, 1 on-off dash, 2 double dash)
//   bitmapStyle × n:  NUL-terminated file name, u8 flags                (textures: not used here)
//   u16 #polygons; polygon × n: u8 style, u16 n, then n × u16: (edge index, style) pairs,
//                               u16 #points, u16 x0, u16 y0, then (#points-1) × (i16 dx, i16 dy)   [pixels]
//   u8 #bases;  base × n: u8 team, u16 x, u16 y, u8 dir (0..127)
//   u16 #fuels; fuel × n: u16 x, u16 y
//   u8 #checks; check × n: u16 x, u16 y
import type { Setup } from "./map";
import { MAX_STATION_FUEL, MODE } from "./proto";

export interface PolyStyle { rgb: number; texture: number; defEdge: number; flags: number }
export interface EdgeStyle { width: number; rgb: number; style: number }
export interface Polygon { style: number; pts: Float64Array; edgeStyles: Uint8Array | null; minX: number; minY: number; maxX: number; maxY: number }
export interface PolyFuel { pos: number; x: number; y: number; fuel: number }
export interface PolyBase { pos: number; x: number; y: number; team: number; dir: number; id: number }
export const STYLE = { FILLED: 1, TEXTURED: 2, INVISIBLE: 4, INVISIBLE_RADAR: 8 } as const;

export class PolyMap {
  readonly kind = "poly" as const;
  pstyles: PolyStyle[] = []; estyles: EdgeStyle[] = []; bitmaps: string[] = [];
  polys: Polygon[] = []; bases: PolyBase[] = []; fuels: PolyFuel[] = []; checks: { x: number; y: number }[] = [];
  cannons: never[] = []; targets: never[] = [];          // not part of the polygon setup (NG client draws none either)
  wrap: boolean;
  version = 0;   // bumped when a polygon's style changes (PKT_POLYSTYLE) so cached renderings rebuild
  constructor(public setup: Setup, raw: Uint8Array) {
    this.wrap = (setup.mode & MODE.WRAP_PLAY) !== 0;
    let p = 0;
    const u8 = () => { if (p >= raw.length) throw new Error("polygon map truncated"); return raw[p++]; };
    const u16 = () => (u8() << 8) | u8();
    const i16 = () => { const v = u16(); return v & 0x8000 ? v - 0x10000 : v; };
    const u32 = () => ((u16() << 16) | u16()) >>> 0;
    const nP = u8(), nE = u8(), nB = u8();
    for (let i = 0; i < nP; i++) this.pstyles.push({ rgb: u32(), texture: u8(), defEdge: u8(), flags: u8() });
    if (!nP) this.pstyles.push({ rgb: 0x4e7cff, texture: 0, defEdge: 0, flags: 0 });
    for (let i = 0; i < nE; i++) { const w = u8(); this.estyles.push({ width: w > 127 ? w - 256 : w, rgb: u32(), style: u8() }); }
    if (!nE) this.estyles.push({ width: 1, rgb: 0x4e7cff, style: 0 });
    for (let i = 0; i < nB; i++) { let s = ""; for (let c = u8(); c; c = u8()) s += String.fromCharCode(c); u8(); this.bitmaps.push(s); }
    const nPoly = u16();
    for (let i = 0; i < nPoly; i++) {
      const style = Math.min(u8(), this.pstyles.length - 1);
      const nChg = u16(), chg: number[] = []; for (let j = 0; j < nChg; j++) chg.push(u16());
      const n = u16(); if (n < 2) throw new Error("degenerate polygon");
      const pts = new Float64Array(n * 2);
      let x = u16(), y = u16(), minX = x, minY = y, maxX = x, maxY = y;
      pts[0] = x; pts[1] = y;
      for (let j = 1; j < n; j++) { x += i16(); y += i16(); pts[2 * j] = x; pts[2 * j + 1] = y;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
      // per-edge style: starts at the style's default; the change list is (edge index, new style) pairs
      let edgeStyles: Uint8Array | null = null;
      if (nChg) {
        edgeStyles = new Uint8Array(n); let cur = this.pstyles[style].defEdge, k = 0;
        for (let j = 0; j < n; j++) { while (k + 1 < chg.length && chg[k] === j) { cur = chg[k + 1]; k += 2; } edgeStyles[j] = cur; }
      }
      this.polys.push({ style, pts, edgeStyles, minX, minY, maxX, maxY });
    }
    const nBase = u8();
    for (let i = 0; i < nBase; i++) { const team = u8(), x = u16(), y = u16(), dir = u8(); this.bases.push({ pos: -1 - i, x, y, team, dir, id: -1 }); }
    const nFuel = u16();
    for (let i = 0; i < nFuel; i++) { const x = u16(), y = u16(); this.fuels.push({ pos: -1 - i, x, y, fuel: MAX_STATION_FUEL }); }
    const nCheck = u8();
    for (let i = 0; i < nCheck; i++) { const x = u16(), y = u16(); this.checks.push({ x, y }); }
  }
  get X() { return Math.ceil(this.setup.width / 35); } get Y() { return Math.ceil(this.setup.height / 35); }
}

/** Build a polygon map blob in the wire format above (for tests and offline previews). */
export function encodePolyMap(m: { pstyles: PolyStyle[]; estyles: EdgeStyle[]; polys: { style: number; pts: number[]; changes?: number[] }[];
  bases: { team: number; x: number; y: number; dir: number }[]; fuels: { x: number; y: number }[]; checks: { x: number; y: number }[] }): Uint8Array {
  const o: number[] = []; const b = (v: number) => o.push(v & 255), h = (v: number) => { b(v >> 8); b(v); }, l = (v: number) => { h(v >>> 16); h(v); };
  b(m.pstyles.length); b(m.estyles.length); b(0);
  for (const s of m.pstyles) { l(s.rgb); b(s.texture); b(s.defEdge); b(s.flags); }
  for (const e of m.estyles) { b(e.width); l(e.rgb); b(e.style); }
  h(m.polys.length);
  for (const p of m.polys) {
    b(p.style); const c = p.changes || []; h(c.length); for (const v of c) h(v);
    const n = p.pts.length / 2; h(n); h(p.pts[0]); h(p.pts[1]);
    for (let j = 1; j < n; j++) { h(p.pts[2 * j] - p.pts[2 * j - 2]); h(p.pts[2 * j + 1] - p.pts[2 * j - 1]); }
  }
  b(m.bases.length); for (const x of m.bases) { b(x.team); h(x.x); h(x.y); b(x.dir); }
  h(m.fuels.length); for (const f of m.fuels) { h(f.x); h(f.y); }
  b(m.checks.length); for (const c of m.checks) { h(c.x); h(c.y); }
  return new Uint8Array(o);
}
