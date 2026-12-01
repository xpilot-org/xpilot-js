// Map setup + decompression (client/netclient.c Uncompress_map, client/client.c Map_init).
import { SETUP, BLOCK_SZ, MAX_STATION_FUEL, TARGET_DAMAGE, MODE } from "./proto";

export interface Setup {
  mapDataLen: number; mode: number; lives: number; x: number; y: number; fps: number; mapOrder: number;
  name: string; author: string; width: number; height: number;
  dataUrl?: string;   // NG polygon maps: optional texture/data URL
}
export interface Fuel { pos: number; bx: number; by: number; fuel: number }
export interface Cannon { pos: number; bx: number; by: number; type: number; deadTime: number }
export interface Target { pos: number; bx: number; by: number; team: number; deadTime: number; damage: number }
export interface Base { pos: number; bx: number; by: number; dir: number; team: number; id: number }

/** In-place RLE decompression, running backwards exactly like the C client. data has room for x*y bytes. */
export function uncompressMap(data: Uint8Array, compLen: number, total: number): Uint8Array {
  const out = new Uint8Array(total); out.set(data.subarray(0, compLen));
  let cmp = compLen - 1, ump = total - 1;
  while (cmp >= 0) {
    let p = cmp;
    for (; p > 0; p--) if ((out[p - 1] & 0x80) === 0) break;
    if (p === cmp) { out[ump--] = out[cmp--]; continue; }
    if ((cmp - p) % 2 === 0) out[ump--] = out[cmp--];
    while (p < cmp) {
      const count = out[cmp--];
      if (count < 2) throw new Error("map compress count error " + count);
      out[cmp] &= ~0x80;
      for (let i = 0; i < count; i++) out[ump--] = out[cmp];
      cmp--;
      if (ump < cmp) throw new Error("map uncompression error");
    }
  }
  if (ump !== cmp) throw new Error(`map uncompress error (${cmp},${ump})`);
  return out;
}

// Which sides of a block are solid wall (setup.h BLUE_* semantics: up/right/down/left = 1/2/4/8).
const U = 1, R = 2, D = 4, L = 8;
export function solidSides(t: number) {
  switch (t) {
    case SETUP.FILLED: case SETUP.FILLED_NO_DRAW: case SETUP.FUEL: return U | R | D | L;
    case SETUP.REC_RU: return R | U;
    case SETUP.REC_RD: return R | D;
    case SETUP.REC_LU: return L | U;
    case SETUP.REC_LD: return L | D;
    default: return 0;
  }
}

export class GameMap {
  data: Uint8Array;          // index = x * Y + y, y = 0 is the bottom row (world y grows upwards)
  grid: Uint8Array;          // classic boxed/grid wall sides (default 4.5.5 look)
  edges: Uint8Array;         // wall sides to draw per block (outline only, like Map_blue)
  fuels: Fuel[] = []; cannons: Cannon[] = []; targets: Target[] = []; bases: Base[] = [];
  checks: { bx: number; by: number }[] = [];
  wrap: boolean;
  constructor(public setup: Setup, raw: Uint8Array) {
    const X = setup.x, Y = setup.y;
    this.data = raw;
    this.wrap = (setup.mode & MODE.WRAP_PLAY) !== 0;
    for (let i = 0; i < X * Y; i++) {
      const t = raw[i], bx = Math.floor(i / Y), by = i % Y;
      if (t === SETUP.FUEL) this.fuels.push({ pos: i, bx, by, fuel: MAX_STATION_FUEL });
      else if (t >= SETUP.CANNON_UP && t <= SETUP.CANNON_LEFT) this.cannons.push({ pos: i, bx, by, type: t, deadTime: 0 });
      else if (t >= SETUP.TARGET && t < SETUP.TARGET + 10) this.targets.push({ pos: i, bx, by, team: t - SETUP.TARGET, deadTime: 0, damage: TARGET_DAMAGE });
      else if (t >= 30 && t <= 69) { this.bases.push({ pos: i, bx, by, dir: Math.floor((t - 30) / 10), team: t % 10, id: -1 }); raw[i] = t - (t % 10); }
      else if (t >= SETUP.CHECK && t < SETUP.CHECK + 26) { this.checks[t - SETUP.CHECK] = { bx, by }; raw[i] = SETUP.CHECK; }
    }
    this.edges = new Uint8Array(X * Y); this.grid = new Uint8Array(X * Y);
    const at = (x: number, y: number) => {
      if (x < 0 || x >= X || y < 0 || y >= Y) { if (!this.wrap) return 0; x = (x + X) % X; y = (y + Y) % Y; }
      return solidSides(raw[x * Y + y]);
    };
    for (let x = 0; x < X; x++) for (let y = 0; y < Y; y++) {
      const s = solidSides(raw[x * Y + y]); if (!s) continue;
      let e = 0;
      if ((s & L) && !(at(x - 1, y) & R)) e |= L;
      if ((s & R) && !(at(x + 1, y) & L)) e |= R;
      if ((s & D) && !(at(x, y - 1) & U)) e |= D;
      if ((s & U) && !(at(x, y + 1) & D)) e |= U;
      this.edges[x * Y + y] = e;
      // Classic default look (outlineWorld=No, filledWorld=No in client.c Map_blue): every wall block is boxed, so the
      // inside of walls shows the block grid. Right/up sides are always drawn; left/down only where the neighbour
      // does not already draw the shared edge.
      let gr = s & (R | U);
      if ((s & L) && !(at(x - 1, y) & R)) gr |= L;
      if ((s & D) && !(at(x, y - 1) & U)) gr |= D;
      this.grid[x * Y + y] = gr;
    }
  }
  get X() { return this.setup.x; } get Y() { return this.setup.y; }
  type(bx: number, by: number) {
    const X = this.setup.x, Y = this.setup.y;
    if (bx < 0 || bx >= X || by < 0 || by >= Y) { if (!this.wrap) return -1; bx = ((bx % X) + X) % X; by = ((by % Y) + Y) % Y; }
    return this.data[bx * Y + by];
  }
  static readonly BLOCK = BLOCK_SZ;
}
