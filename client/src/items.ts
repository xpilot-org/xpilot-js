// XPilot item symbols: the classic client's 16×16 item bitmaps (src/client/items/item*.xbm, GPL v2, same licence as this
// client), in item.h order. Each row is a 16-bit mask, bit 0 = leftmost pixel (XBM order).
export const ITEM_BITS: number[][] = [
  [0x3f00, 0x2180, 0x60c0, 0x7ff0, 0x7ffc, 0x7ffe, 0x701e, 0x701e, 0x7f1e, 0x7f1e, 0x7c1e, 0x7f1e, 0x7f1e, 0x7f1e, 0x7ffe, 0x3ffc],   // itemEnergyPack
  [0x0180, 0x318c, 0x300c, 0x0000, 0x0180, 0x0db0, 0x0c30, 0x0000, 0x0000, 0x0180, 0x03c0, 0x0240, 0x0660, 0x0420, 0x0c30, 0x0810],   // itemWideangleShot
  [0x1818, 0x1818, 0x300c, 0x300c, 0x3ffc, 0x0180, 0x0000, 0x0000, 0x0000, 0x0180, 0x0180, 0x0000, 0x0000, 0x0000, 0x0180, 0x0180],   // itemRearShot
  [0x1818, 0x1818, 0x300c, 0x300c, 0x3ffc, 0x0140, 0x0280, 0x00a0, 0x0620, 0x0550, 0x0850, 0x1588, 0x1028, 0x2200, 0x14a4, 0x428a],   // itemAfterburner
  [0x0100, 0x0100, 0x0300, 0x0200, 0x0200, 0x0040, 0x0040, 0x0c60, 0x0800, 0x0800, 0x0010, 0x0010, 0x3018, 0x2000, 0x6000, 0x4f3c],   // itemCloakingDevice
  [0x0078, 0x01fe, 0x0186, 0x0303, 0x0303, 0x0303, 0x0303, 0x0186, 0x03fe, 0x0778, 0x0e00, 0x1c00, 0x3800, 0x7000, 0xe000, 0x4000],   // itemSensorPack
  [0xf000, 0xe010, 0xc010, 0x9010, 0x1838, 0x0828, 0x0228, 0x036c, 0x0144, 0x0044, 0x00e6, 0x00b2, 0x0092, 0x0183, 0x0101, 0x01ff],   // itemTransporter
  [0x0820, 0x0820, 0x1c70, 0x1450, 0x1450, 0x36d8, 0x2288, 0x2208, 0x630c, 0x4104, 0x4104, 0xc186, 0xff82, 0x0002, 0x0603, 0x07ff],   // itemTank
  [0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x07e0, 0x7ffe, 0xffff, 0xffff, 0x7ffe, 0x07e0, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000],   // itemMinePack
  [0x0180, 0x0180, 0x03c0, 0x03c0, 0x07e0, 0x03c0, 0x03c0, 0x03c0, 0x03c0, 0x03c0, 0x03c0, 0x07e0, 0x0ff0, 0x3ffc, 0x03c0, 0x0180],   // itemRocketPack
  [0x07e0, 0x0810, 0x03c0, 0x0420, 0x4002, 0x9009, 0xa005, 0xa185, 0xa185, 0xa005, 0x9009, 0x4002, 0x0420, 0x03c0, 0x0810, 0x07e0],   // itemEcm
  [0x0180, 0x0180, 0x0180, 0x0180, 0x0180, 0x0180, 0x0180, 0x0180, 0x0180, 0x0180, 0x0000, 0x0180, 0x03c0, 0x0240, 0x0660, 0x0420],   // itemLaser
  [0xc000, 0xb000, 0x4c00, 0x4300, 0x2224, 0x2500, 0x1b50, 0x1584, 0x0349, 0x08c0, 0x0222, 0x0088, 0x0122, 0x0808, 0x0242, 0x0010],   // itemEmergencyThrust
  [0xfe00, 0x8200, 0x5400, 0x4400, 0x2900, 0x2a40, 0x1410, 0x1088, 0x0208, 0x003c, 0x011c, 0x003e, 0x00be, 0x007f, 0x007f, 0x0000],   // itemTractorBeam
  [0x07c0, 0x0820, 0x17d0, 0x2fe8, 0x5ff4, 0xbbba, 0xbbba, 0xb83a, 0xbbba, 0xbbba, 0xbbba, 0x5ff4, 0x2fe8, 0x17d0, 0x0820, 0x07c0],   // itemAutopilot
  [0x0000, 0x0aa0, 0x1010, 0x2108, 0x4104, 0x0280, 0x4284, 0x0440, 0x4444, 0x0820, 0x4fe4, 0x2008, 0x1010, 0x0aa0, 0x0000, 0x0000],   // itemEmergencyShield
  [0x0080, 0x0080, 0x1004, 0x0808, 0x0080, 0x0080, 0x01c0, 0x61c3, 0x03e0, 0x03e0, 0x07f0, 0x0000, 0x1004, 0x2082, 0x0080, 0x0000],   // itemDeflector
  [0x0100, 0x638c, 0x610c, 0x1110, 0x0920, 0x0540, 0x4004, 0xfc7e, 0x4004, 0x0540, 0x0920, 0x1110, 0x610c, 0x638c, 0x0100, 0x0000],   // itemHyperJump
  [0x0100, 0x0000, 0x0200, 0x0100, 0x0480, 0x0240, 0x0100, 0x0480, 0x0240, 0x0920, 0x0490, 0x1240, 0x0920, 0x2490, 0x1248, 0x4924],   // itemPhasingDevice
  [0x0000, 0x0000, 0x07e0, 0x0810, 0x1108, 0x1108, 0x17c8, 0x1108, 0x1108, 0x1008, 0x1008, 0x1008, 0x0810, 0x07e0, 0x0000, 0x0000],   // itemMirror
  [0x0000, 0x0000, 0x0000, 0x0380, 0x0100, 0x06c0, 0x0280, 0x0c60, 0x0440, 0x1830, 0x0fe0, 0x0aa0, 0x0000, 0x0000, 0x0000, 0x0000],   // itemArmor
];
/** item.h order (classic 4.5 and NG/TNG): names as shown in pickup callouts and the inventory */
export const ITEM_NAMES = ["Fuel", "Wideangle", "Rearshot", "Afterburner", "Cloaking", "Sensor", "Transporter", "Tank", "Mine", "Missile", "ECM",
  "Laser", "Emergency thrust", "Tractor beam", "Autopilot", "Emergency shield", "Deflector", "Hyperjump", "Phasing", "Mirror", "Armor"];
export const NUM_ITEMS = ITEM_NAMES.length;
/** activation key per item (item.h order) as bound in input.ts; passive items have none */
export const ITEM_KEYS: Readonly<Record<number, string>> = { 4: "Del", 6: "T", 8: "Tab", 9: "\\", 10: "[", 11: "/", 12: "J", 13: ",", 15: "G", 16: "O", 17: "Q", 18: "P" };
export const itemName = (i: number) => ITEM_NAMES[i] || `Item ${i}`;

/** the 16×16 bitmap of item `i` as a 0/1 mask (row-major), or null */
export function itemMask16(i: number): Uint8Array | null {
  const bits = ITEM_BITS[i]; if (!bits) return null;
  const m = new Uint8Array(256); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) m[y * 16 + x] = bits[y] & (1 << x) ? 1 : 0;
  return m;
}
/** Scale2x / EPX, edge-aware: doubles a 0/1 mask, rounding off the staircases of solid shapes by filling their inner corners (it never erodes a set pixel). A corner is filled only when
 *  the diagonal pixel agrees with both neighbours, so sparse dot patterns (phasing, emergency thrust) stay dots. */
export function scale2x(m: Uint8Array, w: number, h: number): Uint8Array {
  const o = new Uint8Array(4 * w * h), W = 2 * w, at = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const P = m[y * w + x], A = at(x, y - 1), B = at(x + 1, y), C = at(x - 1, y), D = at(x, y + 1);
    let e0 = P, e1 = P, e2 = P, e3 = P;
    if (P) { o[2 * y * W + 2 * x] = o[2 * y * W + 2 * x + 1] = o[(2 * y + 1) * W + 2 * x] = o[(2 * y + 1) * W + 2 * x + 1] = 1; continue; }   // never erode: tiny dots stay whole
    if (C === A && C !== D && A !== B && at(x - 1, y - 1) === A) e0 = A;
    if (A === B && A !== C && B !== D && at(x + 1, y - 1) === A) e1 = B;
    if (D === C && D !== B && C !== A && at(x - 1, y + 1) === C) e2 = C;
    if (B === D && B !== A && D !== C && at(x + 1, y + 1) === B) e3 = D;
    o[2 * y * W + 2 * x] = e0; o[2 * y * W + 2 * x + 1] = e1; o[(2 * y + 1) * W + 2 * x] = e2; o[(2 * y + 1) * W + 2 * x + 1] = e3;
  }
  return o;
}
const masks64 = new Map<number, Uint8Array>();
/** item `i` redrawn at 64×64 (Scale2x twice): the classic glyph with smooth diagonals */
export function itemMask64(i: number): Uint8Array | null {
  let m = masks64.get(i); if (m) return m;
  const m16 = itemMask16(i); if (!m16) return null;
  m = scale2x(scale2x(m16, 16, 16), 32, 32); masks64.set(i, m); return m;
}
/** coverage (0..255) of item `i` rendered at n×n device pixels: 4×4 supersampled from the 64×64 glyph; at n ≤ 16 the
 *  original bitmap 1:1 (or integer-replicated), so a 1× display keeps the exact classic pixels */
export function itemCoverage(i: number, n: number): Uint8Array | null {
  n = Math.max(1, Math.round(n));
  if (n <= 16) { const m = itemMask16(i); if (!m) return null; const o = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) o[y * n + x] = m[Math.floor(y * 16 / n) * 16 + Math.floor(x * 16 / n)] * 255; return o; }
  const m = itemMask64(i); if (!m) return null;
  const o = new Uint8Array(n * n), S = 4, f = 64 / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let c = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) c += m[Math.min(63, Math.floor((y + (sy + 0.5) / S) * f)) * 64 + Math.min(63, Math.floor((x + (sx + 0.5) / S) * f))];
    o[y * n + x] = Math.round(c * 255 / (S * S));
  }
  return o;
}

/** Every item is a HiDPI mono vector faithful to its classic 16×16 ITEM_BITS silhouette: one colour, 100 % opacity
 *  (no shades, no globalAlpha). The XBM bitmaps stay for itemMask16 / the Scale2x tests and the preview comparison.
 *  Proposed 0.5.11 set — not shipped until Bjørn approves the side-by-side preview. */
export const SMOOTH_ITEMS: ReadonlySet<number> = new Set(Array.from({ length: 21 }, (_, i) => i));

const TAU = Math.PI * 2;
const at = (m: Uint8Array, x: number, y: number) => x >= 0 && x < 16 && y >= 0 && y < 16 && m[y * 16 + x] !== 0;

/** 8-connected components of a 16×16 mask (diagonal ships stay in one piece). */
export function maskComponents(m: Uint8Array, eight = true): Uint8Array[] {
  const seen = new Uint8Array(256), out: Uint8Array[] = [];
  const nbr: [number, number][] = eight
    ? [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => [dx, dy] as [number, number])).filter(([dx, dy]) => dx || dy)
    : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let i = 0; i < 256; i++) {
    if (!m[i] || seen[i]) continue;
    const comp = new Uint8Array(256), q = [i]; seen[i] = 1;
    while (q.length) {
      const p = q.pop()!, x = p % 16, y = p >> 4; comp[p] = 1;
      for (const [dx, dy] of nbr) {
        const nx = x + dx, ny = y + dy, j = ny * 16 + nx;
        if (nx >= 0 && nx < 16 && ny >= 0 && ny < 16 && m[j] && !seen[j]) { seen[j] = 1; q.push(j); }
      }
    }
    out.push(comp);
  }
  return out;
}

/** Pixel-corner contours (outer + holes) of a 16×16 mask, winding suitable for even-odd fill. */
export function maskContours(m: Uint8Array): [number, number][][] {
  type E = [number, number, number, number];
  const edges: E[] = [];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (at(m, x, y)) {
    if (!at(m, x, y - 1)) edges.push([x, y, x + 1, y]);
    if (!at(m, x + 1, y)) edges.push([x + 1, y, x + 1, y + 1]);
    if (!at(m, x, y + 1)) edges.push([x + 1, y + 1, x, y + 1]);
    if (!at(m, x - 1, y)) edges.push([x, y + 1, x, y]);
  }
  const key = (x: number, y: number) => x * 17 + y;
  const from = new Map<number, E[]>();
  for (const e of edges) { const k = key(e[0], e[1]); const a = from.get(k); a ? a.push(e) : from.set(k, [e]); }
  const used = new Set<E>(), loops: [number, number][][] = [];
  const pick = (x: number, y: number, px: number, py: number): E | undefined => {
    const a = (from.get(key(x, y)) || []).filter(e => !used.has(e));
    if (!a.length) return;
    // prefer the leftmost turn (keep holes and outers as simple cycles)
    const ang = (e: E) => Math.atan2(e[3] - e[1], e[2] - e[0]);
    const inc = ang([0, 0, x - px, y - py]);
    a.sort((e1, e2) => {
      const d = (e: E) => { let t = ang(e) - inc; while (t <= -Math.PI) t += TAU; while (t > Math.PI) t -= TAU; return t; };
      return d(e2) - d(e1);
    });
    return a[0];
  };
  for (const e0 of edges) {
    if (used.has(e0)) continue;
    const loop: [number, number][] = [[e0[0], e0[1]]];
    used.add(e0);
    let x = e0[2], y = e0[3], px = e0[0], py = e0[1];
    for (let n = 0; n < 1024; n++) {
      if (x === e0[0] && y === e0[1]) break;
      loop.push([x, y]);
      const e = pick(x, y, px, py); if (!e) break;
      used.add(e); px = x; py = y; x = e[2]; y = e[3];
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Replace unit-length 90° stair corners with a straight diagonal, so jaggies become smooth edges
 *  while long axis-aligned sides and real corners (a 2+ px flat) stay put. */
export function cutStairs(loop: [number, number][]): [number, number][] {
  const n = loop.length; if (n < 3) return loop;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = loop[(i - 1 + n) % n], b = loop[i], c = loop[(i + 1) % n];
    const dax = b[0] - a[0], day = b[1] - a[1], dbx = c[0] - b[0], dby = c[1] - b[1];
    const axis = (dx: number, dy: number) => dx === 0 || dy === 0;
    const man = (dx: number, dy: number) => Math.abs(dx) + Math.abs(dy);
    const turn90 = dax * dbx + day * dby === 0 && (dax || day) && (dbx || dby);
    if (turn90 && axis(dax, day) && axis(dbx, dby) && man(dax, day) === 1 && man(dbx, dby) === 1) continue;
    out.push(b);
  }
  return out.length >= 3 ? out : loop;
}
type P = [number, number];
const tri = (g: CanvasRenderingContext2D, a: P, b: P, c: P, mode: "fill" | "stroke", lw = 1.2) => {
  g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineTo(c[0], c[1]); g.closePath();
  if (mode === "fill") g.fill();
  else { g.lineJoin = "miter"; g.miterLimit = 4; g.lineWidth = lw; g.stroke(); }
};
const line = (g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, lw: number, cap: CanvasLineCap = "butt") => {
  g.lineWidth = lw; g.lineCap = cap; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
};
const dot = (g: CanvasRenderingContext2D, pts: P[], r = 0.6) => {
  g.beginPath();
  for (const [x, y] of pts) { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
  g.fill();
};
/** Open chevron (ship nose) — two sides only, never a closing stern bar. Shared by Wideangle and Laser. */
function shipTip(g: CanvasRenderingContext2D) {
  g.beginPath(); g.moveTo(5.4, 15.3); g.lineTo(8, 11.1); g.lineTo(10.6, 15.3);
  g.lineJoin = "miter"; g.miterLimit = 4; g.lineWidth = 1.3; g.lineCap = "round"; g.stroke();
}

function drawFuel(g: CanvasRenderingContext2D) {
  // Jerrycan: slanted shoulder at the top-left, handle on top, crisp F knocked out (even-odd).
  const r = 1.6;
  g.beginPath();
  g.moveTo(1, 6); g.lineTo(4, 3); g.lineTo(15, 3); g.lineTo(15, 16 - r);
  g.arcTo(15, 15.9, 15 - r, 15.9, r); g.lineTo(1 + r, 15.9); g.arcTo(1, 15.9, 1, 15.9 - r, r); g.closePath();
  g.moveTo(5, 6); g.lineTo(12, 6); g.lineTo(12, 8); g.lineTo(8, 8); g.lineTo(8, 10); g.lineTo(10, 10); g.lineTo(10, 11);
  g.lineTo(8, 11); g.lineTo(8, 14); g.lineTo(5, 14); g.closePath();
  g.fill("evenodd");
  g.lineJoin = "round"; g.lineWidth = 1.3; g.lineCap = "round";
  g.beginPath(); g.moveTo(6.3, 3.2); g.lineTo(8.2, 0.85); g.lineTo(13.6, 0.85); g.lineTo(13.6, 3.2); g.stroke();
}

function hullLegs(g: CanvasRenderingContext2D) {
  // classic stern: two legs flaring outward and a bar across them
  g.lineCap = "butt";
  for (const s of [-1, 1]) {
    const x0 = 8 + s * 4, x1 = 8 + s * 5;
    g.beginPath(); g.moveTo(x0 - 1, 0); g.lineTo(x0 + 1, 0); g.lineTo(x1 + 1, 4.4); g.lineTo(x1 - 1, 4.4); g.closePath(); g.fill();
  }
  g.fillRect(2, 4, 12, 1.2);
}
function drawRearshot(g: CanvasRenderingContext2D) {
  hullLegs(g);
  g.fillRect(7, 5.2, 2, 1.1); g.fillRect(7, 9, 2, 2); g.fillRect(7, 14, 2, 2);
}
function drawAfterburner(g: CanvasRenderingContext2D) {
  hullLegs(g);
  const m = itemMask16(3)!, pts: P[] = [];
  for (let y = 5; y < 16; y++) for (let x = 0; x < 16; x++) if (m[y * 16 + x]) pts.push([x + 0.5, y + 0.5]);
  dot(g, pts, 0.58);
}

function drawWideangle(g: CanvasRenderingContext2D) {
  dot(g, [[8, 1], [3, 2], [13, 2], [8, 5], [5, 6], [11, 6]], 1.0);   // the 6 shots, symmetrical
  shipTip(g);
}
function drawLaser(g: CanvasRenderingContext2D) {
  line(g, 8, 0.2, 8, 9.8, 2.0);
  shipTip(g);
}

function drawCloaking(g: CanvasRenderingContext2D) {
  g.lineJoin = "miter"; g.miterLimit = 4; g.lineWidth = 1.2; g.lineCap = "butt";
  g.setLineDash([2.15, 1.65]);
  g.beginPath(); g.moveTo(8, 0.55); g.lineTo(2.35, 15.3); g.lineTo(14.15, 15.3); g.closePath(); g.stroke();
  g.setLineDash([]);
}

function drawSensor(g: CanvasRenderingContext2D) {
  // Dish + handle, both fully inside the tile (handle ends at ~14.6).
  g.lineWidth = 1.9; g.beginPath(); g.arc(5.3, 5.3, 3.85, 0, TAU); g.stroke();
  line(g, 8.6, 8.6, 13.4, 13.4, 2.3, "round");
}

function drawTransporter(g: CanvasRenderingContext2D) {
  // Outlined ship; the long dashed arrow starts inside it and reaches the top-right corner, head on the shaft's 45° axis.
  tri(g, [4.6, 1.5], [0.85, 15.0], [8.35, 15.0], "stroke", 1.5);
  const s = Math.SQRT1_2, sx = 4.0, sy = 11.8, tipx = 15.4, tipy = 0.4, T = (tipx - sx) / s;
  void T;
  const hl = 3.7, hw = 1.85, bx = tipx - hl * s, by = tipy + hl * s;
  g.setLineDash([2.1, 1.5]); line(g, sx, sy, bx, by, 1.5); g.setLineDash([]);
  g.beginPath(); g.moveTo(tipx, tipy); g.lineTo(bx + hw * s, by + hw * s); g.lineTo(bx - hw * s, by - hw * s); g.closePath(); g.fill();
}

function drawTank(g: CanvasRenderingContext2D) {
  // Back ship (left, tall) is cut away in a small gap around the front ship (right, shorter).
  const back: [P, P, P] = [[5.5, 0.4], [0.5, 15.2], [10.5, 15.2]], front: [P, P, P] = [[11.5, 0.9], [7.4, 12.6], [15.5, 12.6]];
  const [a, b, c] = front, d = (p: P, q: P) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const la = d(b, c), lb = d(a, c), lc = d(a, b), s = la + lb + lc;
  const ix = (la * a[0] + lb * b[0] + lc * c[0]) / s, iy = (la * a[1] + lb * b[1] + lc * c[1]) / s;
  const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2, inr = 2 * area / s, k = (inr + 1.7) / inr;
  const grown = front.map(p => [ix + (p[0] - ix) * k, iy + (p[1] - iy) * k] as P);
  g.save();
  g.beginPath(); g.rect(-4, -4, 24, 24);
  g.moveTo(grown[0][0], grown[0][1]); g.lineTo(grown[1][0], grown[1][1]); g.lineTo(grown[2][0], grown[2][1]); g.closePath();
  g.clip("evenodd");
  tri(g, back[0], back[1], back[2], "stroke", 1.3);
  g.restore();
  tri(g, a, b, c, "stroke", 1.3);
}

function drawMine(g: CanvasRenderingContext2D) {
  g.beginPath(); g.ellipse(8, 8, 8, 3, 0, 0, TAU); g.fill();
}

function drawMissile(g: CanvasRenderingContext2D) {
  const half: P[] = [[0, 0], [1.9, 2.4], [2, 4.1], [3, 5], [2, 5.8], [2, 11], [6.1, 13.1], [6.1, 14.1], [2.3, 14.1], [1.2, 16]];
  g.beginPath();
  half.forEach(([x, y], i) => i ? g.lineTo(8 + x, y) : g.moveTo(8 + x, y));
  for (let i = half.length - 1; i >= 0; i--) g.lineTo(8 - half[i][0], half[i][1]);
  g.closePath(); g.fill();
}

function drawECM(g: CanvasRenderingContext2D) {
  g.lineCap = "round";
  const rings = (r: number, lw: number) => {
    g.lineWidth = lw;
    for (const a0 of [-Math.PI / 2, 0, Math.PI / 2, Math.PI]) { g.beginPath(); g.arc(8, 8, r, a0 - 0.54, a0 + 0.54); g.stroke(); }
  };
  rings(7.35, 1.2); rings(5.35, 1.15);
  g.beginPath(); g.arc(8, 8, 1.2, 0, TAU); g.fill();
}

function drawThrust(g: CanvasRenderingContext2D) {
  // Ship at the top-right; an organic cone of sparks starts narrow at the middle of its stern and fans out to the lower-left:
  // dense and bigger near the nozzle, scattering wider and smaller farther back (deterministic pseudo-random placement).
  const s = Math.SQRT1_2, bx = 10.7, by = 5.3, len = 5.8, half = 2.6;
  tri(g, [bx + len * s, by - len * s], [bx - half * s, by - half * s], [bx + half * s, by + half * s], "stroke", 1.25);
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pts: { x: number; y: number; r: number }[] = [];
  for (let tries = 0; tries < 900 && pts.length < 34; tries++) {
    const t = 0.9 + 10.4 * Math.pow(rnd(), 1.25), o = (rnd() - 0.5) * 2 * (0.35 + 0.5 * t);
    const x = bx - t * s + o * s, y = by + t * s + o * s, r = Math.max(0.4, 0.78 - 0.035 * t);
    if (x < 0.8 || x > 15.2 || y < 0.8 || y > 15.2) continue;
    if (pts.some(q => Math.hypot(q.x - x, q.y - y) < 1.25 + (q.r + r) * 0.4)) continue;
    pts.push({ x, y, r });
  }
  for (const q of pts) dot(g, [[q.x, q.y]], q.r);
}

function drawTractor(g: CanvasRenderingContext2D) {
  // Upright filled ship (lower-left) and a long hollow ship (upper-right, nose down). Beam: two dotted lines from the lower
  // ship's nose and base corner converge on the centre of the upper ship, with a sparser, smaller-dot line down the middle.
  tri(g, [4.2, 6.4], [0.3, 15.0], [6.6, 15.0], "fill");
  tri(g, [12.6, 11.4], [9.7, 0.9], [15.5, 0.9], "stroke", 1.3);
  const cx = 12.6, cy = 4.4;
  const along = (x0: number, y0: number, step: number, r: number) => {
    const n = Math.max(1, Math.round(Math.hypot(cx - x0, cy - y0) / step)), pts: P[] = [];
    for (let k = 0; k <= n; k++) pts.push([x0 + (cx - x0) * k / n, y0 + (cy - y0) * k / n]);
    dot(g, pts, r);
  };
  along(5.1, 6.2, 1.75, 0.6);     // from the top (nose) of the lower ship
  along(7.2, 13.7, 1.75, 0.6);    // from the bottom (base corner)
  along(5.9, 10.2, 2.7, 0.4);     // centre axis: sparser, smaller dots
}

function drawAutopilot(g: CanvasRenderingContext2D) {
  // Ring, disc, and a hollow H, all centred exactly on (8,8).
  g.beginPath(); g.arc(8, 8, 7.15, 0, TAU); g.lineWidth = 1.25; g.stroke();
  g.beginPath(); g.arc(8, 8, 5.5, 0, TAU);
  g.moveTo(5.6, 4.8); g.lineTo(6.9, 4.8); g.lineTo(6.9, 7.35); g.lineTo(9.1, 7.35); g.lineTo(9.1, 4.8); g.lineTo(10.4, 4.8);
  g.lineTo(10.4, 11.2); g.lineTo(9.1, 11.2); g.lineTo(9.1, 8.65); g.lineTo(6.9, 8.65); g.lineTo(6.9, 11.2); g.lineTo(5.6, 11.2); g.closePath();
  g.fill("evenodd");
}

function drawShield(g: CanvasRenderingContext2D) {
  g.lineWidth = 1.2; g.lineCap = "butt"; g.setLineDash([1.55, 1.35]);
  g.beginPath(); g.arc(8, 7.15, 6.25, 0, TAU); g.stroke();
  g.setLineDash([]);
  tri(g, [8, 2.9], [5.15, 10.55], [10.85, 10.55], "stroke", 1.2);
}

function drawDeflector(g: CanvasRenderingContext2D) {
  // Tall narrow ship with eight evenly spaced rays; the lower diagonal rays start farther out so they stay well clear of the
  // ship's bottom corners, and the bottom ray is short so nothing crowds the bottom edge.
  const cy = 7.5;
  tri(g, [8, cy - 3.5], [5.7, cy + 3.2], [10.3, cy + 3.2], "fill");
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4, ux = Math.sin(a), uy = -Math.cos(a), down = k === 4, lowDiag = k === 3 || k === 5;
    const r0 = down ? 5.6 : lowDiag ? 6.0 : 5.0, r1 = down ? 6.6 : lowDiag ? 7.1 : 6.9;
    line(g, 8 + ux * r0, cy + uy * r0, 8 + ux * r1, cy + uy * r1, 1.2, "round");
  }
}

function drawHyper(g: CanvasRenderingContext2D) {
  // Eight outward arrows: four cardinal, four diagonal.
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4, ux = Math.sin(a), uy = -Math.cos(a), px = -uy, py = ux;
    const rt = k % 2 ? 7.2 : 7.6;
    line(g, 8 + ux * 2.9, 8 + uy * 2.9, 8 + ux * (rt - 1.6), 8 + uy * (rt - 1.6), 1.2);
    const tx = 8 + ux * rt, ty = 8 + uy * rt, bx = tx - ux * 2.5, by = ty - uy * 2.5;
    g.beginPath(); g.moveTo(tx, ty); g.lineTo(bx + px * 1.6, by + py * 1.6); g.lineTo(bx - px * 1.6, by - py * 1.6); g.closePath(); g.fill();
  }
}

function drawPhasing(g: CanvasRenderingContext2D) {
  // Ship silhouette made only of parallel diagonal stripes (no outline) with wide empty gaps between them.
  g.save();
  g.beginPath(); g.moveTo(8, 0.9); g.lineTo(2.4, 15.1); g.lineTo(13.6, 15.1); g.closePath(); g.clip();
  g.lineCap = "butt"; g.lineWidth = 1.2;
  for (let d = 3.2; d < 32; d += 3.8) { g.beginPath(); g.moveTo(d - 18, 18); g.lineTo(d + 2, -2); g.stroke(); }
  g.restore();
}

function drawMirror(g: CanvasRenderingContext2D) {
  // Rounded vertical frame, two short parallel 45° sheen strokes upper-left, one short stroke lower-right.
  g.lineWidth = 1.25; g.lineJoin = "round"; g.lineCap = "round";
  const x = 3.1, y = 2.1, w = 9.8, h = 11.8, r = 3.6;
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); g.stroke();
  line(g, 5.8, 7.0, 8.0, 4.8, 1.25, "round");
  line(g, 5.8, 9.6, 9.5, 5.9, 1.25, "round");
  line(g, 9.1, 11.6, 10.3, 10.4, 1.25, "round");
}

function drawArmor(g: CanvasRenderingContext2D) {
  // One bold hull outline wrapped in chunky studs: tip, both bottom corners, the base, and along the sides.
  const n: P = [8, 3.3], l: P = [4.0, 13.0], r: P = [12.0, 13.0];
  tri(g, n, l, r, "stroke", 1.9);
  const pts: P[] = [[8, 2.3], [3.3, 13.8], [12.7, 13.8], [8, 14.2]];
  for (const [e, sx] of [[l, -1], [r, 1]] as [P, number][]) {
    const dx = e[0] - n[0], dy = e[1] - n[1], len = Math.hypot(dx, dy), nx = sx * dy / len, ny = -sx * dx / len;
    for (const f of [0.36, 0.7]) pts.push([n[0] + dx * f + nx * 1.55, n[1] + dy * f + ny * 1.55]);
  }
  dot(g, pts, 1.0);
}

const DRAW: Record<number, (g: CanvasRenderingContext2D) => void> = {
  0: drawFuel, 1: drawWideangle, 2: drawRearshot, 3: drawAfterburner, 4: drawCloaking, 5: drawSensor, 6: drawTransporter,
  7: drawTank, 8: drawMine, 9: drawMissile, 10: drawECM, 11: drawLaser, 12: drawThrust, 13: drawTractor, 14: drawAutopilot,
  15: drawShield, 16: drawDeflector, 17: drawHyper, 18: drawPhasing, 19: drawMirror, 20: drawArmor,
};

/** Draw item `i` as a mono HiDPI vector in 16×16 design space (one colour, 100 % opacity). */
export function drawItemIcon(g: CanvasRenderingContext2D, i: number, color: string): boolean {
  const f = DRAW[i]; if (!f) return false;
  g.save();
  g.fillStyle = g.strokeStyle = color;
  g.lineCap = "round"; g.lineJoin = "round"; g.miterLimit = 4;
  f(g);
  g.restore();
  return true;
}

const cache = new Map<string, HTMLCanvasElement>();
/** Sprite of item `i` in `color` ("#rrggbb"), `px` device pixels square (cached).
 *  Vector icons are never rasterized below 64 device px — blitItem draws them
 *  directly on the main canvas so they stay crisp at any CSS size. Bitmap icons are the authentic
 *  16×16 XBM, nearest-neighbour, integer-aligned, with imageSmoothingEnabled = false. */
export function itemSprite(i: number, color: string, px = 16): HTMLCanvasElement | null {
  if (i < 0 || i >= NUM_ITEMS) return null;
  const vector = SMOOTH_ITEMS.has(i);
  px = Math.max(vector ? 64 : 8, Math.min(256, Math.round(px)));
  const key = `${vector ? "s" : "b"}|${i}|${color}|${px}`;
  let c = cache.get(key); if (c) return c;
  c = document.createElement("canvas"); c.width = c.height = px; const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = !vector;
  if (vector) {
    g.scale(px / 16, px / 16);
    if (!drawItemIcon(g, i, color)) return null;
  } else {
    const m = itemMask16(i); if (!m) return null;
    const img = g.createImageData(px, px);
    const r = parseInt(color.slice(1, 3), 16), gr = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
      const src = m[Math.min(15, Math.floor(y * 16 / px)) * 16 + Math.min(15, Math.floor(x * 16 / px))];
      if (!src) continue;
      const j = (y * px + x) * 4; img.data[j] = r; img.data[j + 1] = gr; img.data[j + 2] = b; img.data[j + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }
  if (cache.size > 400) cache.clear();
  cache.set(key, c); return c;
}

/** Paint item `i` at CSS top-left (`x`,`y`) and CSS size `size`. Vector icons are
 *  drawn directly into `g` (the main, already-DPR-scaled canvas) — never via a 16×16 bitmap.
 *  Classic bitmaps are snapped to device pixels with imageSmoothingEnabled = false. */
export function blitItem(g: CanvasRenderingContext2D, i: number, color: string, x: number, y: number, size: number, dpr: number): boolean {
  const ax = Math.round(x * dpr) / dpr, ay = Math.round(y * dpr) / dpr;
  if (SMOOTH_ITEMS.has(i)) {
    g.save(); g.translate(ax, ay); g.scale(size / 16, size / 16);
    const ok = drawItemIcon(g, i, color); g.restore(); return ok;
  }
  const sp = itemSprite(i, color, Math.max(1, Math.round(size * dpr))); if (!sp) return false;
  const prev = g.imageSmoothingEnabled; g.imageSmoothingEnabled = false;
  g.drawImage(sp, ax, ay, sp.width / dpr, sp.height / dpr);
  g.imageSmoothingEnabled = prev; return true;
}
