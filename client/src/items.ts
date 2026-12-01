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

/** Items whose classic 16×16 XBM has a mine oval or a ship silhouette: those parts are traced
 *  as HiDPI vectors (same composition as the bitmap, stairs smoothed). Everything else is the
 *  authentic classic pixels, nearest-neighbour, integer-aligned. */
export const SMOOTH_ITEMS: ReadonlySet<number> = new Set([
  1,   // Wideangle: outlined ship-V
  8,   // Mine
  11,  // Laser: outlined ship-V
  12,  // Emergency thrust: ship + exhaust
  13,  // Tractor beam: ship pulling a target (the "transporter, thrust, etc." family)
  14,  // Autopilot: ship in a circle
  15,  // Emergency shield: ship in a shield
]);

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
/** One Chaikin pass: lightly rounds corners without collapsing 1-px holes. */
function chaikin(loop: [number, number][]): [number, number][] {
  const n = loop.length, out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
    out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
  }
  return out;
}


function loopArea(loop: [number, number][]) {
  let a = 0;
  for (let i = 0, n = loop.length; i < n; i++) {
    const [x0, y0] = loop[i], [x1, y1] = loop[(i + 1) % n]; a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}
function pathLoops(g: CanvasRenderingContext2D, loops: [number, number][][], mode: "stairs" | "chaikin" | "none" = "stairs") {
  // the outer silhouette has the largest |area| (a hole can have more vertices)
  let best = 0;
  for (const l of loops) { const a = Math.abs(loopArea(l)); if (a > best) best = a; }
  g.beginPath();
  for (const raw of loops) {
    const isOuter = Math.abs(loopArea(raw)) === best && best > 0;
    const loop = !isOuter || mode === "none" ? raw : mode === "chaikin" ? chaikin(raw) : cutStairs(raw);
    g.moveTo(loop[0][0], loop[0][1]);
    for (let i = 1; i < loop.length; i++) g.lineTo(loop[i][0], loop[i][1]);
    g.closePath();
  }
}

function dotsOf(g: CanvasRenderingContext2D, m: Uint8Array) {
  g.beginPath();
  for (let i = 0; i < 256; i++) if (m[i]) {
    const x = (i % 16) + 0.5, y = (i >> 4) + 0.5;
    g.moveTo(x + 0.55, y); g.arc(x, y, 0.55, 0, TAU);
  }
  g.fill();
}

function componentSize(m: Uint8Array) { let n = 0; for (const v of m) n += v; return n; }

/** Filled pixels 4-adjacent to the exterior (the outer ring of a circle, etc.). */
function outerRing(m: Uint8Array): { ring: Uint8Array; inner: Uint8Array } {
  const ext = new Uint8Array(256), q: number[] = [];
  const pushEmpty = (x: number, y: number) => {
    if (x < 0 || y < 0 || x > 15 || y > 15) return;
    const j = y * 16 + x; if (m[j] || ext[j]) return; ext[j] = 1; q.push(j);
  };
  for (let i = 0; i < 16; i++) { pushEmpty(i, 0); pushEmpty(i, 15); pushEmpty(0, i); pushEmpty(15, i); }
  while (q.length) {
    const p = q.pop()!, x = p % 16, y = p >> 4;
    pushEmpty(x + 1, y); pushEmpty(x - 1, y); pushEmpty(x, y + 1); pushEmpty(x, y - 1);
  }
  const ring = new Uint8Array(256), inner = new Uint8Array(256);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const i = y * 16 + x; if (!m[i]) continue;
    let extN = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx > 15 || ny > 15 || ext[ny * 16 + nx]) { extN = true; break; }
    }
    (extN ? ring : inner)[i] = 1;
  }
  return { ring, inner };
}

function fillMask(g: CanvasRenderingContext2D, m: Uint8Array) {
  const loops = maskContours(m);
  // solid silhouettes: cut stair jaggies into diagonals. Holed shapes (autopilot ship): a light
  // Chaikin on the outer only — omitting stair vertices collapses the 1-px cockpit/wing slots.
  pathLoops(g, loops, loops.length === 1 ? "stairs" : "chaikin");
  g.fill("evenodd");
}

/** Trace a classic 16×16 mask into smooth filled paths (large shapes) and small circles (1–4 px exhaust/dots). */
function drawTraced(g: CanvasRenderingContext2D, m: Uint8Array, minShape = 6) {
  for (const c of maskComponents(m, true)) {
    if (componentSize(c) < minShape) dotsOf(g, c);
    else fillMask(g, c);
  }
}

function drawMine(g: CanvasRenderingContext2D) {
  // Classic itemMinePack: a 16×6 disc (rows 5–10, full width in the middle). Bounding ellipse.
  g.beginPath(); g.ellipse(8, 8, 8, 3, 0, 0, TAU); g.fill();
}

function drawAutopilot(g: CanvasRenderingContext2D) {
  const m = itemMask16(14)!;
  const { ring, inner } = outerRing(m);
  // Fitted to the classic pixel circle (touches x=0..16, y=0..16).
  g.beginPath(); g.arc(8, 8, 7.15, 0, TAU); g.lineWidth = 1.25; g.stroke();
  void ring;
  fillMask(g, inner);
}

function drawShield(g: CanvasRenderingContext2D) {
  // Classic emergency-shield XBM is a sparse octagonal outline + a hollow ship. Stroke the intended
  // shapes (a heater shield and an outlined dart) so they stay sharp and smooth at 16–20 CSS px.
  g.lineWidth = 1.15;
  g.beginPath();
  g.moveTo(8, 1.2);
  g.bezierCurveTo(12.4, 1.35, 14.55, 4.1, 14.55, 7.6);
  g.bezierCurveTo(14.55, 11.0, 12.2, 13.35, 8, 13.85);
  g.bezierCurveTo(3.8, 13.35, 1.45, 11.0, 1.45, 7.6);
  g.bezierCurveTo(1.45, 4.1, 3.6, 1.35, 8, 1.2);
  g.closePath(); g.stroke();
  g.beginPath();
  g.moveTo(8, 3.05); g.lineTo(5.15, 10.7); g.lineTo(10.85, 10.7); g.closePath();
  g.stroke();
}


function largest4(m: Uint8Array): Uint8Array {
  let best = new Uint8Array(256), nBest = 0;
  for (const c of maskComponents(m, false)) {
    const n = componentSize(c); if (n > nBest) { best = new Uint8Array(c); nBest = n; }
  }
  return best;
}
function leftoverDots(g: CanvasRenderingContext2D, m: Uint8Array, used: Uint8Array) {
  const rest = new Uint8Array(256);
  for (let i = 0; i < 256; i++) if (m[i] && !used[i]) rest[i] = 1;
  dotsOf(g, rest);
}
function drawTractor(g: CanvasRenderingContext2D) {
  const m = itemMask16(13)!;
  // classic: a hollow box in the top-right, a solid ship lower-left, a dotted beam between
  g.lineWidth = 1.15;
  g.beginPath(); g.roundRect(9.2, 0.35, 6.45, 5.25, 0.4); g.stroke();
  const ship = largest4(m);
  fillMask(g, ship);
  const used = new Uint8Array(256);
  for (let i = 0; i < 256; i++) if (ship[i]) used[i] = 1;
  // don't also paint the box pixels as dots
  for (let y = 0; y <= 6; y++) for (let x = 9; x < 16; x++) used[y * 16 + x] = 1;
  leftoverDots(g, m, used);
}
function drawWideangle(g: CanvasRenderingContext2D) {
  const m = itemMask16(1)!;
  // ticks: every 4-connected piece except the lower ship-V
  const comps = maskComponents(m, false);
  const v = comps.reduce((a, b) => componentSize(b) > componentSize(a) ? b : a);
  for (const c of comps) if (c !== v) {
    // exact pixel rectangles, slightly rounded so they don't look harsher than the V
    let x0 = 16, y0 = 16, x1 = 0, y1 = 0;
    for (let i = 0; i < 256; i++) if (c[i]) {
      const x = i % 16, y = i >> 4; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x + 1 > x1) x1 = x + 1; if (y + 1 > y1) y1 = y + 1;
    }
    g.beginPath(); g.roundRect(x0 + 0.1, y0 + 0.1, x1 - x0 - 0.2, y1 - y0 - 0.2, 0.35); g.fill();
  }
  // outlined ship-V, open at the stern — same pose as the XBM
  g.lineWidth = 1.15;
  g.beginPath(); g.moveTo(5.15, 15.6); g.lineTo(8, 9.15); g.lineTo(10.85, 15.6); g.stroke();
}
function drawLaser(g: CanvasRenderingContext2D) {
  // 2-px beam with a 1-px gap, then the same outlined ship-V as wideangle, smaller
  g.lineWidth = 1.7; g.lineCap = "butt";
  g.beginPath(); g.moveTo(8, 0.3); g.lineTo(8, 9.85); g.stroke();
  g.beginPath(); g.moveTo(8, 11.15); g.lineTo(8, 12.0); g.stroke();
  g.lineWidth = 1.15; g.lineCap = "round";
  g.beginPath(); g.moveTo(5.4, 15.6); g.lineTo(8, 11.35); g.lineTo(10.6, 15.6); g.stroke();
}

/** Draw a smoothed classic icon in 16×16 design space, or return false to use the 16×16 bitmap. */
export function drawItemIcon(g: CanvasRenderingContext2D, i: number, color: string): boolean {
  if (!SMOOTH_ITEMS.has(i)) return false;
  g.save();
  g.fillStyle = g.strokeStyle = color;
  g.lineCap = "round"; g.lineJoin = "round"; g.miterLimit = 2;
  if (i === 8) drawMine(g);
  else if (i === 14) drawAutopilot(g);
  else if (i === 15) drawShield(g);
  else if (i === 13) drawTractor(g);
  else if (i === 1) drawWideangle(g);
  else if (i === 11) drawLaser(g);
  else {
    const m = itemMask16(i);
    if (!m) { g.restore(); return false; }
    drawTraced(g, m);
  }
  g.restore();
  return true;
}

const cache = new Map<string, HTMLCanvasElement>();
/** Sprite of item `i` in `color` ("#rrggbb"), `px` device pixels square (cached). Bitmap icons are the authentic
 *  16×16 XBM, nearest-neighbour (no smoothing). Mine / ship icons are HiDPI vector traces of those same XBMs.
 *  Draw at CSS size (px / devicePixelRatio) on an integer device-pixel, with imageSmoothingEnabled = false. */
export function itemSprite(i: number, color: string, px = 16): HTMLCanvasElement | null {
  if (i < 0 || i >= NUM_ITEMS) return null;
  px = Math.max(8, Math.min(256, Math.round(px)));
  const key = `${SMOOTH_ITEMS.has(i) ? "s" : "b"}|${i}|${color}|${px}`;
  let c = cache.get(key); if (c) return c;
  c = document.createElement("canvas"); c.width = c.height = px; const g = c.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  if (SMOOTH_ITEMS.has(i)) {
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

/** Blit item `i` at CSS top-left (`x`,`y`) and CSS size `size`, snapped to device pixels, unsmoothed. */
export function blitItem(g: CanvasRenderingContext2D, i: number, color: string, x: number, y: number, size: number, dpr: number): boolean {
  const sp = itemSprite(i, color, Math.max(1, Math.round(size * dpr))); if (!sp) return false;
  const prev = g.imageSmoothingEnabled; g.imageSmoothingEnabled = false;
  g.drawImage(sp, Math.round(x * dpr) / dpr, Math.round(y * dpr) / dpr, sp.width / dpr, sp.height / dpr);
  g.imageSmoothingEnabled = prev; return true;
}
