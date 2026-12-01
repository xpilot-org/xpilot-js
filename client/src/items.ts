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

// ---- HiDPI vector icons (16×16 design space, scaled to the device) ----
const TAU = Math.PI * 2;
const ship = (g: CanvasRenderingContext2D, cx: number, cy: number, len: number, half: number, a: number) => {
  const c = Math.cos(a), s = Math.sin(a), p = (x: number, y: number): [number, number] => [cx + x * c - y * s, cy + x * s + y * c];
  const n = p(len, 0), r = p(-len * 0.48, half), l = p(-len * 0.48, -half);
  g.moveTo(n[0], n[1]); g.lineTo(r[0], r[1]); g.lineTo(l[0], l[1]); g.closePath();
};
const fillShip = (g: CanvasRenderingContext2D, cx: number, cy: number, len: number, half: number, a: number) => {
  g.beginPath(); ship(g, cx, cy, len, half, a); g.fill();
};
const strokeShip = (g: CanvasRenderingContext2D, cx: number, cy: number, len: number, half: number, a: number, w: number) => {
  g.beginPath(); ship(g, cx, cy, len, half, a); g.lineWidth = w; g.stroke();
};
const rr = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  g.roundRect(x, y, w, h, r);
};
const dots = (g: CanvasRenderingContext2D, pts: [number, number, number][]) => {
  g.beginPath(); for (const [x, y, r] of pts) { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); } g.fill();
};

/** Draw item `i` in a 16×16 design space (origin top-left). The caller scales the context to the target size. */
export function drawItemIcon(g: CanvasRenderingContext2D, i: number, color: string): boolean {
  const draw = ICONS[i]; if (!draw) return false;
  g.save();
  g.fillStyle = g.strokeStyle = color;
  g.lineCap = "round"; g.lineJoin = "round"; g.miterLimit = 2;
  draw(g);
  g.restore();
  return true;
}

const ICONS: Array<(g: CanvasRenderingContext2D) => void> = [
  // 0 Fuel: jerrycan with a handle and an E cutout
  g => {
    // handle first (a clear arch above the can), then the body with an E cutout
    g.lineWidth = 1.35;
    g.beginPath(); g.moveTo(8.3, 4.4); g.bezierCurveTo(8.3, 0.45, 14.55, 0.45, 14.55, 4.4); g.stroke();
    g.beginPath();
    rr(g, 1.2, 4.15, 13.3, 11.15, 1.45);
    g.moveTo(5.2, 6.7); g.lineTo(5.2, 13.5); g.lineTo(11.7, 13.5); g.lineTo(11.7, 11.7);
    g.lineTo(7.15, 11.7); g.lineTo(7.15, 10.85); g.lineTo(11.25, 10.85); g.lineTo(11.25, 9.15);
    g.lineTo(7.15, 9.15); g.lineTo(7.15, 8.3); g.lineTo(11.7, 8.3); g.lineTo(11.7, 6.7); g.closePath();
    g.fill("evenodd");
  },
  // 1 Wideangle: ship pointing up, plus side and forward shot ticks
  g => {
    strokeShip(g, 8, 11.1, 4.6, 3.3, -Math.PI / 2, 1.15);
    g.lineWidth = 1.25;
    g.beginPath(); g.moveTo(8, 0.6); g.lineTo(8, 2.6); g.moveTo(2.4, 1.2); g.lineTo(2.4, 3.5); g.moveTo(13.6, 1.2); g.lineTo(13.6, 3.5); g.stroke();
    g.beginPath(); g.moveTo(4.2, 5.3); g.lineTo(4.2, 7.2); g.moveTo(11.8, 5.3); g.lineTo(11.8, 7.2); g.stroke();
  },
  // 2 Rearshot: rear of a ship and a dashed shot behind it
  g => {
    g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(2.6, 0.6); g.lineTo(2.6, 3.2); g.lineTo(1.6, 5.15); g.lineTo(14.4, 5.15); g.lineTo(13.4, 3.2); g.lineTo(13.4, 0.6); g.stroke();
    g.beginPath(); g.setLineDash([1.7, 1.35]); g.moveTo(8, 6.3); g.lineTo(8, 15.3); g.stroke(); g.setLineDash([]);
  },
  // 3 Afterburner: same rear + a smooth exhaust flame
  g => {
    g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(2.6, 0.6); g.lineTo(2.6, 3.2); g.lineTo(1.6, 5.15); g.lineTo(14.4, 5.15); g.lineTo(13.4, 3.2); g.lineTo(13.4, 0.6); g.stroke();
    g.beginPath();
    g.moveTo(7.15, 5.4); g.bezierCurveTo(5.2, 8.6, 3.2, 11.2, 2.2, 14.8);
    g.bezierCurveTo(5.6, 13.2, 7.0, 11.4, 7.6, 9.2);
    g.bezierCurveTo(8.5, 11.6, 10.2, 13.6, 13.6, 15.0);
    g.bezierCurveTo(11.4, 11.0, 10.2, 8.2, 8.85, 5.4); g.closePath(); g.fill();
  },
  // 4 Cloaking: a dashed (cloaked) ship silhouette
  g => {
    g.setLineDash([1.7, 1.25]); g.lineWidth = 1.2;
    strokeShip(g, 8.2, 8.2, 6.4, 4.6, -0.55, 1.2);
    g.setLineDash([]);
  },
  // 5 Sensor: magnifying glass
  g => {
    g.lineWidth = 1.35;
    g.beginPath(); g.arc(5.15, 5.15, 4.05, 0, TAU); g.stroke();
    g.beginPath(); g.moveTo(8.15, 8.15); g.lineTo(14.6, 14.6); g.lineWidth = 1.8; g.stroke();
  },
  // 6 Transporter: articulated diagonal beam
  g => {
    g.lineWidth = 1.45; g.lineCap = "round";
    g.beginPath(); g.moveTo(14.3, 1.0); g.lineTo(10.2, 2.4); g.lineTo(8.6, 5.6); g.lineTo(5.5, 7.4); g.lineTo(4.2, 10.6); g.lineTo(1.4, 14.5); g.stroke();
    g.lineWidth = 1.15;
    g.beginPath(); g.moveTo(14.5, 0.7); g.lineTo(11.6, 0.7); g.moveTo(14.5, 0.7); g.lineTo(14.5, 3.5);
    g.moveTo(1.2, 14.6); g.lineTo(6.8, 14.6); g.stroke();
  },
  // 7 Tank: two canisters with caps and a connecting base
  g => {
    g.beginPath();
    rr(g, 2.2, 2.4, 5.0, 10.4, 1.6);
    rr(g, 8.3, 2.4, 5.0, 10.4, 1.6);
    rr(g, 1.3, 11.6, 13.4, 3.2, 1.1);
    g.fill();
    g.beginPath(); rr(g, 3.7, 0.7, 2.0, 2.4, 0.6); rr(g, 9.8, 0.7, 2.0, 2.4, 0.6); g.fill();
  },
  // 8 Mine: a smooth oval (the classic 16×6 disc, without the pixel staircase)
  g => { g.beginPath(); g.ellipse(8, 8, 7.85, 3.05, 0, 0, TAU); g.fill(); },
  // 9 Missile: nose, body, fins, exhaust
  g => {
    g.beginPath();
    g.moveTo(8, 0.4); g.quadraticCurveTo(10.3, 3.2, 10.15, 6.2);
    g.lineTo(10.15, 11.0); g.lineTo(13.6, 13.7); g.lineTo(10.15, 13.1);
    g.lineTo(10.15, 14.3); g.lineTo(8, 15.6); g.lineTo(5.85, 14.3);
    g.lineTo(5.85, 13.1); g.lineTo(2.4, 13.7); g.lineTo(5.85, 11.0);
    g.lineTo(5.85, 6.2); g.quadraticCurveTo(5.7, 3.2, 8, 0.4); g.closePath(); g.fill();
  },
  // 10 ECM: concentric radar rings + centre
  g => {
    g.lineWidth = 1.2;
    g.beginPath(); g.arc(8, 8, 7.05, 0, TAU); g.stroke();
    g.beginPath(); g.arc(8, 8, 4.15, 0, TAU); g.stroke();
    g.beginPath(); g.arc(8, 8, 1.25, 0, TAU); g.fill();
  },
  // 11 Laser: vertical beam with a gap, emitter below
  g => {
    g.lineWidth = 1.35;
    g.beginPath(); g.moveTo(8, 0.4); g.lineTo(8, 9.2); g.stroke();
    g.beginPath(); g.arc(8, 11.05, 0.7, 0, TAU); g.fill();
    strokeShip(g, 8, 13.35, 2.5, 2.15, -Math.PI / 2, 1.1);
  },
  // 12 Emergency thrust: dart pointing NE with a dotted exhaust trail
  g => {
    fillShip(g, 11.1, 4.9, 4.7, 2.55, -0.62);
    dots(g, [[8.2, 7.6, 0.7], [6.5, 8.9, 0.65], [4.7, 10.3, 0.6], [3.0, 11.7, 0.55], [1.6, 13.2, 0.5], [7.6, 9.8, 0.45], [5.4, 11.6, 0.45], [2.6, 9.6, 0.4]]);
  },
  // 13 Tractor beam: ship pulling a target
  g => {
    g.beginPath(); rr(g, 9.3, 0.5, 6.2, 5.3, 0.7); rr(g, 10.45, 1.55, 3.9, 3.2, 0.4); g.fill("evenodd");
    fillShip(g, 5.1, 11.3, 5.2, 3.2, -0.7);
    g.lineWidth = 1.15; g.setLineDash([1.5, 1.2]);
    g.beginPath(); g.moveTo(7.6, 8.6); g.lineTo(10.8, 5.4); g.stroke(); g.setLineDash([]);
  },
  // 14 Autopilot: ship inside a circle
  g => {
    g.lineWidth = 1.25; g.beginPath(); g.arc(8, 8, 7.15, 0, TAU); g.stroke();
    fillShip(g, 8, 8.35, 5.5, 3.55, -Math.PI / 2);
  },
  // 15 Emergency shield: kite shield with an outlined ship
  g => {
    g.beginPath();
    g.moveTo(8, 1.0); g.bezierCurveTo(12.8, 1.3, 14.6, 4.2, 14.6, 7.6);
    g.quadraticCurveTo(14.5, 12.4, 8, 15.15); g.quadraticCurveTo(1.5, 12.4, 1.4, 7.6);
    g.bezierCurveTo(1.4, 4.2, 3.2, 1.3, 8, 1.0); g.closePath();
    g.lineWidth = 1.2; g.stroke();
    strokeShip(g, 8, 8.3, 4.2, 3.05, -Math.PI / 2, 1.1);
  },
  // 16 Deflector: downward force chevron with sparkles
  g => {
    g.beginPath();
    g.moveTo(8, 14.5); g.lineTo(2.2, 7.4); g.lineTo(5.5, 7.4); g.lineTo(5.5, 3.2);
    g.lineTo(10.5, 3.2); g.lineTo(10.5, 7.4); g.lineTo(13.8, 7.4); g.closePath(); g.fill();
    const spark = (x: number, y: number, s: number) => {
      g.beginPath(); g.moveTo(x, y - s); g.lineTo(x, y + s); g.moveTo(x - s, y); g.lineTo(x + s, y); g.stroke();
    };
    g.lineWidth = 1.05; spark(8, 0.85, 1.15); spark(2.3, 2.5, 1.0); spark(13.7, 2.5, 1.0); spark(2.0, 13.5, 1.0); spark(14.0, 13.5, 1.0);
  },
  // 17 Hyperjump: inward arrows with a vertical spark
  g => {
    const arrow = (tipX: number, dir: number) => {
      g.beginPath();
      g.moveTo(tipX, 8);
      g.lineTo(tipX - dir * 5.6, 4.15); g.lineTo(tipX - dir * 5.6, 6.15);
      g.lineTo(tipX - dir * 7.4, 6.15); g.lineTo(tipX - dir * 7.4, 9.85);
      g.lineTo(tipX - dir * 5.6, 9.85); g.lineTo(tipX - dir * 5.6, 11.85);
      g.closePath(); g.fill();
    };
    arrow(6.35, 1); arrow(9.65, -1);
    g.lineWidth = 1.15;
    g.beginPath(); g.moveTo(8, 0.5); g.lineTo(8, 4.6); g.moveTo(8, 11.4); g.lineTo(8, 15.3); g.stroke();
    g.beginPath(); g.moveTo(8, 4.2); g.lineTo(10.3, 2.3); g.moveTo(8, 4.2); g.lineTo(5.7, 2.3);
    g.moveTo(8, 11.8); g.lineTo(10.3, 13.7); g.moveTo(8, 11.8); g.lineTo(5.7, 13.7); g.stroke();
  },
  // 18 Phasing: a fading ship dissolving into a trail of dots
  g => {
    g.globalAlpha = 0.4; fillShip(g, 6.6, 3.6, 2.6, 1.7, 0.7); g.globalAlpha = 1;
    const trail: [number, number, number][] = [];
    for (let i = 0; i < 14; i++) {
      const t = i / 13, x = 3.2 + t * 11.0, y = 1.2 + t * 13.2, r = 0.35 + t * 0.45;
      trail.push([x, y, r]);
      if (i % 3 === 1) trail.push([x - 1.15, y + 0.7, r * 0.7]);
      if (i % 3 === 2) trail.push([x + 1.05, y - 0.55, r * 0.65]);
    }
    dots(g, trail);
  },
  // 19 Mirror: oval glass with a shine
  g => {
    g.lineWidth = 1.25; g.beginPath(); g.ellipse(8, 8, 5.2, 6.15, 0, 0, TAU); g.stroke();
    g.lineWidth = 1.2;
    g.beginPath(); g.ellipse(8, 8, 2.4, 3.0, -0.35, -2.3, -0.5); g.stroke();
  },
  // 20 Armor: smooth heater shield with a boss and a decorated base
  g => {
    g.beginPath();
    g.moveTo(8, 1.1); g.bezierCurveTo(10.8, 1.4, 13.5, 4.0, 13.5, 8.0);
    g.lineTo(13.3, 11.6);
    for (const [x, y] of [[11.5, 13.55], [9.75, 14.35], [8, 14.65], [6.25, 14.35], [4.5, 13.55]] as [number, number][]) {
      g.quadraticCurveTo(x + 0.9, 12.35, x, y);
    }
    g.lineTo(2.7, 11.6); g.lineTo(2.5, 8.0);
    g.bezierCurveTo(2.5, 4.0, 5.2, 1.4, 8, 1.1); g.closePath(); g.fill();
  },
];

const cache = new Map<string, HTMLCanvasElement>();
/** a crisp vector sprite of item `i` in `color` ("#rrggbb"), `px` device pixels square (cached). Draw it at CSS size
 *  (px / devicePixelRatio) so one canvas pixel is one device pixel — no browser resampling. */
export function itemSprite(i: number, color: string, px = 16): HTMLCanvasElement | null {
  if (i < 0 || i >= ICONS.length) return null;
  px = Math.max(8, Math.min(256, Math.round(px)));
  const key = `v|${i}|${color}|${px}`; let c = cache.get(key); if (c) return c;
  c = document.createElement("canvas"); c.width = c.height = px; const g = c.getContext("2d")!;
  g.scale(px / 16, px / 16);
  if (!drawItemIcon(g, i, color)) return null;
  if (cache.size > 400) cache.clear();
  cache.set(key, c); return c;
}
