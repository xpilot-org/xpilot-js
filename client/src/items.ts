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

const cache = new Map<string, HTMLCanvasElement>();
/** a crisp sprite of item `i` in `color` ("#rrggbb"), `px` device pixels square (cached): draw it at its CSS size
 *  (px / devicePixelRatio) so one sprite pixel is one device pixel; no browser resampling, no blur, no jaggies */
export function itemSprite(i: number, color: string, px = 16): HTMLCanvasElement | null {
  px = Math.max(8, Math.min(256, Math.round(px)));
  const key = `${i}|${color}|${px}`; let c = cache.get(key); if (c) return c;
  const cov = itemCoverage(i, px); if (!cov) return null;
  c = document.createElement("canvas"); c.width = c.height = px; const g = c.getContext("2d")!;
  const img = g.createImageData(px, px), r = parseInt(color.slice(1, 3), 16), gr = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
  for (let j = 0; j < cov.length; j++) { img.data[4 * j] = r; img.data[4 * j + 1] = gr; img.data[4 * j + 2] = b; img.data[4 * j + 3] = cov[j]; }
  g.putImageData(img, 0, 0);
  if (cache.size > 400) cache.clear();
  cache.set(key, c); return c;
}
