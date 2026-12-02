/** Ship tuning shared by the keyboard, the on-screen bars, prefs and the packets sent to the server.
 *  Two banks: the main one, and the alt one Esc (SWAP_SETTINGS) makes active. Ranges match setTuning. */

export type TuneId = "power" | "turnspeed" | "turnresistance";
export type TuneField = TuneId | "powerS" | "turnspeedS" | "turnresistanceS";

export interface TuneSpec {
  id: TuneId;
  alt: "powerS" | "turnspeedS" | "turnresistanceS";
  /** short label drawn on the bar */
  label: string;
  /** sentence-case name used in the message log */
  title: string;
  min: number;
  max: number;
  step: number;
  def: number;
  altDef: number;
  /** digits shown and stored (0 = integer) */
  digits: number;
}

export const TUNE_SPECS: readonly TuneSpec[] = [
  { id: "power", alt: "powerS", label: "PWR", title: "Power", min: 5, max: 55, step: 5, def: 45, altDef: 35, digits: 0 },
  { id: "turnspeed", alt: "turnspeedS", label: "TURN", title: "Turn speed", min: 4, max: 64, step: 4, def: 40, altDef: 35, digits: 0 },
  { id: "turnresistance", alt: "turnresistanceS", label: "RES", title: "Turn resistance", min: 0, max: 1, step: 0.02, def: 0.22, altDef: 0.22, digits: 2 },
];

export interface TuneState {
  power: number; powerS: number;
  turnspeed: number; turnspeedS: number;
  turnresistance: number; turnresistanceS: number;
  /** 0 = main bank, 1 = alt bank */
  bank: 0 | 1;
}

export type TuneAction =
  | { kind: "step"; id: TuneId; dir: number }
  | { kind: "fraction"; id: TuneId; frac: number }
  | { kind: "swap" };

export interface TuneChange {
  state: TuneState;
  /** set when a numeric field actually changed */
  field?: TuneField;
  value?: number;
  /** message-log line; absent when the value did not move (already at the stop) */
  announce?: string;
}

export interface Rect { x: number; y: number; w: number; h: number }

export interface TuneRow {
  id: TuneId;
  label: string;
  value: string;
  frac: number;
  dec: Rect;
  inc: Rect;
  /** hit target for the bar (taller than the painted track) */
  bar: Rect;
  labelX: number;
  valueRight: number;
}

export interface TuneLayout {
  panel: Rect | null;
  rows: TuneRow[];
  swap: Rect | null;
  bank: 0 | 1;
}

export const NO_TUNE: TuneLayout = { panel: null, rows: [], swap: null, bank: 0 };

const specById = (id: TuneId) => TUNE_SPECS.find(s => s.id === id)!;
export const specFor = (field: TuneField) => TUNE_SPECS.find(s => s.id === field || s.alt === field)!;

export function fieldOf(spec: TuneSpec, bank: 0 | 1): TuneField {
  return bank === 0 ? spec.id : spec.alt;
}

function clampRange(spec: TuneSpec, v: number) {
  if (!Number.isFinite(v)) return spec.def;
  return v < spec.min ? spec.min : v > spec.max ? spec.max : v;
}

/** Clamp into range and round to the spec's displayed precision. Does not snap to the step grid, so a
 *  keyboard step that starts off-grid (a `?power=` override) stays off-grid. */
export function quantize(spec: TuneSpec, v: number) {
  const c = clampRange(spec, v);
  return spec.digits ? +c.toFixed(spec.digits) : Math.round(c);
}

/** 0..1 along the bar → the nearest step, clamped to the ends. */
export function valueFromFraction(spec: TuneSpec, frac: number) {
  const f = frac < 0 ? 0 : frac > 1 ? 1 : frac;
  const steps = Math.round((spec.max - spec.min) / spec.step);
  const n = Math.round((f * (spec.max - spec.min)) / spec.step);
  const k = n < 0 ? 0 : n > steps ? steps : n;
  return quantize(spec, spec.min + k * spec.step);
}

export function fractionOf(spec: TuneSpec, v: number) {
  const f = (v - spec.min) / (spec.max - spec.min);
  return f < 0 ? 0 : f > 1 ? 1 : f;
}

export function formatTune(spec: TuneSpec, v: number) {
  return spec.digits ? v.toFixed(spec.digits) : String(Math.round(v));
}

/** undefined at the default, so a saved override can be forgotten and the default can change later. */
export function tunePref(spec: TuneSpec, field: TuneField, value: number): number | undefined {
  const d = field === spec.id ? spec.def : spec.altDef;
  return Math.abs(value - d) < 1e-6 ? undefined : value;
}

export function tuneText(state: TuneState, id: TuneId) {
  const spec = specById(id), field = fieldOf(spec, state.bank);
  const name = state.bank ? `Alt ${spec.title.toLowerCase()}` : spec.title;
  return `${name} ${formatTune(spec, state[field])}`;
}

function readNum(q: string | null, p: unknown, fallback: number, spec: TuneSpec) {
  const fromQ = q != null && q !== "" ? +q : NaN;
  const fromP = typeof p === "number" ? p : typeof p === "string" && p !== "" ? +p : NaN;
  const raw = Number.isFinite(fromQ) ? fromQ : Number.isFinite(fromP) ? fromP : fallback;
  return quantize(spec, raw);
}

/** `?power=` / `?turnspeed=` / `?turnresistance=` override prefs; alt values come from prefs only. */
export function initialTune(q: (k: string) => string | null, pref: (k: string) => unknown): TuneState {
  const s = { power: 0, powerS: 0, turnspeed: 0, turnspeedS: 0, turnresistance: 0, turnresistanceS: 0, bank: 0 as const };
  for (const spec of TUNE_SPECS) {
    s[spec.id] = readNum(q(spec.id), pref(spec.id), spec.def, spec);
    s[spec.alt] = readNum(null, pref(spec.alt), spec.altDef, spec);
  }
  return s;
}

export function reduceTune(state: TuneState, action: TuneAction): TuneChange {
  if (action.kind === "swap") {
    const bank = state.bank === 0 ? 1 : 0;
    return { state: { ...state, bank }, announce: bank ? "Alt ship settings" : "Main ship settings" };
  }
  const spec = specById(action.id), field = fieldOf(spec, state.bank);
  const value = action.kind === "step"
    ? quantize(spec, clampRange(spec, state[field] + Math.sign(action.dir) * spec.step))
    : valueFromFraction(spec, action.frac);
  if (value === state[field]) return { state };
  const name = state.bank ? `Alt ${spec.title.toLowerCase()}` : spec.title;
  return { state: { ...state, [field]: value }, field, value, announce: `${name} ${formatTune(spec, value)}` };
}

/** Byte the server will echo. Power and turn speed are rounded integers; resistance is `round(stored * 255)` after the `v/256` store. */
function wireInt(v: number) { return Math.trunc(Math.trunc(v * 256) / 256 + 0.5); }
function wireRes(v: number) { return Math.trunc(Math.trunc(v * 256) / 256 * 255 + 0.5); }
function sameWire(spec: TuneSpec, local: number, echoed: number) {
  return spec.id === "turnresistance" ? wireRes(local) === Math.round(echoed * 255) : wireInt(local) === echoed;
}

function mismatches(state: TuneState, bank: 0 | 1, self: ShipTuneEcho) {
  let n = 0;
  for (const spec of TUNE_SPECS) if (!sameWire(spec, state[fieldOf(spec, bank)], self[spec.id])) n++;
  return n;
}

export interface ShipTuneEcho { power: number; turnspeed: number; turnresistance: number }

/** Which bank the server's SELF echo matches, when exactly one of them does. A tie (both banks equal, or
 *  neither matches) returns null so the visible bank is left alone. */
export function bankFromSelf(state: TuneState, self: ShipTuneEcho): 0 | 1 | null {
  const a = mismatches(state, 0, self), b = mismatches(state, 1, self);
  if (a === 0 && b > 0) return 0;
  if (b === 0 && a > 0) return 1;
  return null;
}

const echoOf = (s: ShipTuneEcho): ShipTuneEcho => ({ power: s.power, turnspeed: s.turnspeed, turnresistance: s.turnresistance });
const nearEcho = (a: ShipTuneEcho, b: ShipTuneEcho) => a.power === b.power && a.turnspeed === b.turnspeed && Math.round(a.turnresistance * 255) === Math.round(b.turnresistance * 255);

/** Which packet slot currently holds this preset. `power` writes the live slot and `powerS` the spare; a swap exchanges
 *  the values in those slots and does not change which packet writes which slot. */
export function tuneSlot(field: TuneField, bank: 0 | 1): TuneField {
  const spec = specFor(field);
  return (field === spec.alt) === (bank === 1) ? spec.id : spec.alt;
}

/** Packets that put these presets in the slots the current bank uses. A swap exchanges the server's slots without
 *  changing which packet writes which slot, so the live packet has to carry the preset the ship is flying. */
export function tuneWirePatch(state: TuneState): Record<TuneField, number> {
  const patch = {} as Record<TuneField, number>;
  for (const spec of TUNE_SPECS) {
    patch[tuneSlot(spec.id, state.bank)] = state[spec.id];
    patch[tuneSlot(spec.alt, state.bank)] = state[spec.alt];
  }
  return patch;
}

export function presetEcho(state: TuneState, bank: 0 | 1): ShipTuneEcho {
  return {
    power: state[fieldOf(TUNE_SPECS[0], bank)],
    turnspeed: state[fieldOf(TUNE_SPECS[1], bank)],
    turnresistance: state[fieldOf(TUNE_SPECS[2], bank)],
  };
}
export interface SwapBasis { from: 0 | 1; live: ShipTuneEcho; spare: ShipTuneEcho }
export function swapBasisFrom(state: TuneState): SwapBasis {
  const from = state.bank, other: 0 | 1 = from === 0 ? 1 : 0;
  return { from, live: presetEcho(state, from), spare: presetEcho(state, other) };
}
const samePreset = (local: ShipTuneEcho, echoed: ShipTuneEcho) => TUNE_SPECS.every(spec => sameWire(spec, local[spec.id], echoed[spec.id]));
export type SwapJudgment = "ok" | "revert" | "same" | "wait";
/** How a SELF relates to the values from the moment of a swap. Later edits must not matter: the echo is compared with
 *  that snapshot. `acked` is the last live bank the server confirmed. If the echo is still that bank, the swap did
 *  not land, even when the snapshot already includes an edit the server has not shown yet. */
export function judgeSwap(basis: SwapBasis, self: ShipTuneEcho, acked?: ShipTuneEcho | null): SwapJudgment {
  const live = samePreset(basis.live, self), spare = samePreset(basis.spare, self);
  const held = !!acked && nearEcho(acked, self);
  if (live && spare) return "same";
  // The old live echo can equal the spare snapshot after an edit. That is the bank the server already confirmed, not a swap.
  if (spare && !held) return "ok";
  if (live || held) return "revert";
  return "wait";
}
/** A spare-bank echo settles at once. So does an echo that matches both presets: they were equal, so either bank shows
 *  the numbers the ship is using. `due` means this SELF arrived after the deadline, not that the clock ran out with
 *  no echo. A due echo of the old live bank sends the strip back. A due echo that matches neither snapshot is not a
 *  rejection: the old bank would still be visible if the swap had failed, so the optimistic bank stays and the queue can drain. */
export function settleSwap(j: SwapJudgment, due: boolean): { revert: boolean; settle: boolean } {
  if (j === "ok" || j === "same" || (j === "wait" && due)) return { revert: false, settle: true };
  if (j === "revert" && due) return { revert: true, settle: true };
  return { revert: false, settle: false };
}

export interface ReconcileOpts {
  state: TuneState;
  self: ShipTuneEcho;
  /** last SELF that matched the bank being edited; null until one does */
  acked: ShipTuneEcho | null;
  /** a frame from after an optimistic swap has had time to come back and still shows the old bank */
  revertSwap: boolean;
}
export interface ReconcileOut { state: TuneState; acked: ShipTuneEcho | null; confirmed: boolean }

/** Follow a real server bank change. A SELF from before a local edit still carries the old numbers, and when the
 *  two banks were equal those numbers match the *other* bank — switching then would make the next step edit the
 *  wrong one. That stale echo is ignored. A swap the server never applied is undone only once `revertSwap` is set. */
export function reconcileTune(o: ReconcileOpts): ReconcileOut {
  const guessed = bankFromSelf(o.state, o.self);
  if (guessed === o.state.bank) return { state: o.state, acked: echoOf(o.self), confirmed: true };
  if (guessed === null) return { state: o.state, acked: o.acked, confirmed: false };
  const stale = o.acked !== null && nearEcho(o.acked, o.self);
  if (stale && !o.revertSwap) return { state: o.state, acked: o.acked, confirmed: false };
  // No snapshot yet: don't follow a startup echo. A swap that is already due may still be undone by one.
  if (!o.acked && !o.revertSwap) return { state: o.state, acked: o.acked, confirmed: false };
  return { state: { ...o.state, bank: guessed }, acked: echoOf(o.self), confirmed: true };
}

/** A new game starts on the main bank. The alt values stay, but the strip must not keep editing them: with no
 *  acked echo yet, reconcileTune will not follow the server onto the other bank. */
export function tuneForNewSession(state: TuneState): TuneState {
  if (state.bank === 0) return state;
  return { ...state, bank: 0 };
}

const PAD_X = 8, PAD_Y = 5, BTN = 14, GAP = 4, LABEL_W = 36, VALUE_W = 30, SWAP_W = 38, MIN_BAR = 40, MAX_W = 360;

/** The strip sits in the gap between the ship panel and the radar, the same height as the ship panel.
 *  A scoreboard that sticks out past a short radar counts too. Too narrow a gap hides it. */
export function layoutTune(o: { viewW: number; player: Rect; map: Rect | null; score: Rect | null; state: TuneState; show: boolean }): TuneLayout {
  const empty: TuneLayout = { panel: null, rows: [], swap: null, bank: o.state.bank };
  if (!o.show || !o.map) return empty;
  const y = o.player.y, h = o.player.h;
  const left = o.player.x + o.player.w + 8;
  let right = o.map.x - 8;
  const hits = (r: Rect | null) => !!r && y < r.y + r.h && y + h > r.y;
  if (hits(o.score)) right = Math.min(right, o.score!.x - 8);
  const gap = right - left;
  const minW = PAD_X + BTN + GAP + LABEL_W + GAP + MIN_BAR + GAP + VALUE_W + GAP + BTN + GAP + SWAP_W + PAD_X;
  if (!(gap >= minW) || right > o.viewW + 1) return empty;
  const w = Math.min(gap, MAX_W), x = left + (gap - w) / 2, panel: Rect = { x, y, w, h };
  const inner = h - PAD_Y * 2, n = TUNE_SPECS.length, rowH = inner / n;
  const swap: Rect = { x: x + w - PAD_X - SWAP_W, y: y + PAD_Y, w: SWAP_W, h: inner };
  const rows: TuneRow[] = TUNE_SPECS.map((spec, i) => {
    const ry = y + PAD_Y + i * rowH, by = ry + (rowH - BTN) / 2;
    const dec: Rect = { x: x + PAD_X, y: by, w: BTN, h: BTN };
    const inc: Rect = { x: swap.x - GAP - BTN, y: by, w: BTN, h: BTN };
    const labelX = dec.x + BTN + GAP;
    const barX = labelX + LABEL_W + GAP;
    const valueRight = inc.x - GAP;
    const bar: Rect = { x: barX, y: ry, w: valueRight - VALUE_W - GAP - barX, h: rowH };
    const field = fieldOf(spec, o.state.bank), value = o.state[field];
    return { id: spec.id, label: spec.label, value: formatTune(spec, value), frac: fractionOf(spec, value), dec, inc, bar, labelX, valueRight };
  });
  return { panel, rows, swap, bank: o.state.bank };
}

export function inside(r: Rect | null, x: number, y: number) {
  return !!r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

export type TuneHit =
  | { kind: "step"; id: TuneId; dir: -1 | 1 }
  | { kind: "bar"; id: TuneId; frac: number }
  | { kind: "swap" }
  | { kind: "panel" };

export function hitTune(layout: TuneLayout, x: number, y: number): TuneHit | null {
  if (!layout.panel || !inside(layout.panel, x, y)) return null;
  if (inside(layout.swap, x, y)) return { kind: "swap" };
  for (const row of layout.rows) {
    if (inside(row.dec, x, y)) return { kind: "step", id: row.id, dir: -1 };
    if (inside(row.inc, x, y)) return { kind: "step", id: row.id, dir: 1 };
    if (inside(row.bar, x, y)) return { kind: "bar", id: row.id, frac: (x - row.bar.x) / row.bar.w };
  }
  return { kind: "panel" };
}
