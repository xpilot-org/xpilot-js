// A bounded LRU of pre-rendered square tiles on a fixed device-pixel grid (the static wall layer: rock, rim light,
// surface features, outlines). Tiles are addressed by integer (i, j); everything is dropped when the content key
// (map, zoom, device pixel ratio, wall style, Scenery) changes. Tiles found to hold nothing are remembered as empty
// and cost no memory. Generic over the canvas type so the bookkeeping is unit-testable without a DOM.

const OFF = 2 ** 20;   // i, j in ±2^20 pack into one exact double key
const id = (i: number, j: number) => (i + OFF) * 2 ** 21 + (j + OFF);

export class TileCache<C> {
  key = "";
  private tiles = new Map<number, C | null>();   // insertion order = LRU order (oldest first)
  private pool: C[] = [];
  private live = 0;                               // tiles holding a canvas
  built = 0;                                      // tiles painted since the last key change (stats / tests)

  constructor(private alloc: () => C, public maxTiles = 192, private poolMax = 24) {}

  /** switch content; returns true when the key changed (and the cache was emptied) */
  setKey(key: string): boolean {
    if (key === this.key) return false;
    this.clear(); this.key = key; return true;
  }
  clear() {
    for (const c of this.tiles.values()) if (c) this.release(c);
    this.tiles.clear(); this.live = 0; this.built = 0;
  }
  get size() { return this.live; }

  /** cached tile without painting: a canvas, null (known empty) or undefined (not built yet); refreshes its LRU slot */
  peek(i: number, j: number): C | null | undefined {
    const k = id(i, j), c = this.tiles.get(k);
    if (c !== undefined) { this.tiles.delete(k); this.tiles.set(k, c); }
    return c;
  }
  /** cached tile, painting it first if needed; paint returns false when the tile turned out empty */
  get(i: number, j: number, paint: (c: C) => boolean): C | null {
    const c = this.peek(i, j); if (c !== undefined) return c;
    const cv = this.pool.pop() ?? this.alloc(), full = paint(cv);
    this.built++;
    if (full) this.live++; else this.release(cv);
    this.tiles.set(id(i, j), full ? cv : null);
    this.evict();
    return full ? cv : null;
  }
  private release(c: C) { if (this.pool.length < this.poolMax) this.pool.push(c); }
  private evict() {
    // oldest first; empty markers are bounded too (a long flight over open space would otherwise grow the map)
    while (this.live > this.maxTiles || this.tiles.size > this.maxTiles * 4) {
      const [k, c] = this.tiles.entries().next().value!;
      this.tiles.delete(k); if (c) { this.live--; this.release(c); }
    }
  }
}
