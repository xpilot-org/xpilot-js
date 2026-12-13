// Ship handling the pilot can tweak: power, turn speed and turn resistance, plus the alternate bank
// (Escape swaps banks, here and on the server). Pure — no DOM — so the unit tests drive it directly.
// The message log is not used: `messages` is always empty because the tuning bars are the feedback.
import { clamp } from "./util";

export type TuneId = "power" | "turnspeed" | "turnresistance";

export interface TuneSpec {
  id: TuneId;
  /** short label on the bar */
  label: string;
  /** spoken name (aria, titles) */
  name: string;
  min: number; max: number; step: number;
  def: number; altDef: number;
  /** digits after the decimal in the readout; 0 keeps the value an integer */
  digits: number;
}

export const TUNE_SPECS: readonly TuneSpec[] = [
  { id: "power", label: "Thrust power", name: "Thrust power", min: 5, max: 55, step: 5, def: 45, altDef: 35, digits: 0 },
  { id: "turnspeed", label: "Turn speed", name: "Turn speed", min: 4, max: 64, step: 4, def: 40, altDef: 35, digits: 0 },
  { id: "turnresistance", label: "Turn resistance", name: "Turn resistance", min: 0, max: 1, step: 0.02, def: 0.22, altDef: 0.22, digits: 2 },
];

export const TUNE_BY_ID: Record<TuneId, TuneSpec> = {
  power: TUNE_SPECS[0], turnspeed: TUNE_SPECS[1], turnresistance: TUNE_SPECS[2],
};

/** Active bank in `power` / `turnspeed` / `turnresistance` (what PKT_POWER / TURNSPEED / TURNRESISTANCE send).
 *  The `S` fields are the saved bank. `alt` is which bank is live, so the badge survives a reload. */
export interface ShipTuning {
  power: number; powerS: number;
  turnspeed: number; turnspeedS: number;
  turnresistance: number; turnresistanceS: number;
  alt: boolean;
}

export type TunePatch = Partial<Pick<ShipTuning, "power" | "powerS" | "turnspeed" | "turnspeedS" | "turnresistance" | "turnresistanceS">>;

export interface TuneChange {
  tuning: ShipTuning;
  /** fields to send. Empty when nothing changed, or when the server swaps banks on its own (Escape). */
  patch: TunePatch;
  /** message-log lines. Always empty: the bars show the value. */
  messages: readonly string[];
}

const NO_LOG: readonly string[] = Object.freeze([]);

export function tuneSpec(id: TuneId): TuneSpec { return TUNE_BY_ID[id]; }

/** Snap onto the spec's step grid and clamp. Integer specs stay integers; the rest round to `digits`. */
export function quantizeTune(id: TuneId, value: number): number {
  const s = TUNE_BY_ID[id];
  if (!Number.isFinite(value)) return s.def;
  // Turn speed steps by 4 from whatever the pilot is flying, and the other bank defaults to 35, which is
  // not on a 4-grid. Keep any integer in range. Power and resistance do sit on their step grids.
  if (id === "turnspeed") return clamp(Math.round(value), s.min, s.max);
  const maxN = Math.round((s.max - s.min) / s.step);
  const n = clamp(Math.round((value - s.min) / s.step), 0, maxN);
  const q = s.min + n * s.step;
  return s.digits ? Number(q.toFixed(s.digits)) : Math.round(q);
}

export function defaultTuning(over: Partial<ShipTuning> = {}): ShipTuning {
  return normalizeTuning({
    power: over.power ?? TUNE_BY_ID.power.def, powerS: over.powerS ?? TUNE_BY_ID.power.altDef,
    turnspeed: over.turnspeed ?? TUNE_BY_ID.turnspeed.def, turnspeedS: over.turnspeedS ?? TUNE_BY_ID.turnspeed.altDef,
    turnresistance: over.turnresistance ?? TUNE_BY_ID.turnresistance.def, turnresistanceS: over.turnresistanceS ?? TUNE_BY_ID.turnresistance.altDef,
    alt: over.alt ?? false,
  });
}

export function normalizeTuning(t: ShipTuning): ShipTuning {
  return {
    power: quantizeTune("power", t.power), powerS: quantizeTune("power", t.powerS),
    turnspeed: quantizeTune("turnspeed", t.turnspeed), turnspeedS: quantizeTune("turnspeed", t.turnspeedS),
    turnresistance: quantizeTune("turnresistance", t.turnresistance), turnresistanceS: quantizeTune("turnresistance", t.turnresistanceS),
    alt: !!t.alt,
  };
}

/** The value the ship is using right now (the active bank). */
export function activeValue(t: ShipTuning, id: TuneId): number { return t[id]; }

export function formatTune(id: TuneId, value: number): string {
  const s = TUNE_BY_ID[id];
  return s.digits ? value.toFixed(s.digits) : String(Math.round(value));
}

/** 0 at the minimum, 1 at the maximum. */
export function tuneFraction(id: TuneId, value: number): number {
  const s = TUNE_BY_ID[id];
  return clamp((value - s.min) / (s.max - s.min), 0, 1);
}

/** Value under a click or drag at fraction f (0 = left/min, 1 = right/max), snapped to the step. */
export function tuneFromFraction(id: TuneId, f: number): number {
  const s = TUNE_BY_ID[id];
  return quantizeTune(id, s.min + clamp(f, 0, 1) * (s.max - s.min));
}

export function setActive(t: ShipTuning, id: TuneId, value: number): TuneChange {
  const v = quantizeTune(id, value);
  if (t[id] === v) return { tuning: t, patch: {}, messages: NO_LOG };
  return { tuning: { ...t, [id]: v }, patch: { [id]: v }, messages: NO_LOG };
}

/** One keyboard or button step. `dir` > 0 raises the active value, `dir` < 0 lowers it. */
export function stepTuning(t: ShipTuning, id: TuneId, dir: number): TuneChange {
  if (!dir) return { tuning: t, patch: {}, messages: NO_LOG };
  const s = TUNE_BY_ID[id];
  return setActive(t, id, activeValue(t, id) + Math.sign(dir) * s.step);
}

/** Keyboard tuneKey result: [Δturnspeed, Δpower], already in the spec's step size. */
export function applyTuneDelta(t: ShipTuning, dTurn: number, dPower: number): TuneChange {
  let cur: TuneChange = { tuning: t, patch: {}, messages: NO_LOG };
  if (dPower) cur = merge(cur, setActive(cur.tuning, "power", cur.tuning.power + dPower));
  if (dTurn) cur = merge(cur, setActive(cur.tuning, "turnspeed", cur.tuning.turnspeed + dTurn));
  return cur;
}

function merge(a: TuneChange, b: TuneChange): TuneChange {
  return { tuning: b.tuning, patch: { ...a.patch, ...b.patch }, messages: NO_LOG };
}

/** How long a bank-button press holds SWAP_SETTINGS. The server samples the keyboard bitmap once per tick and
 *  swaps on the rising edge, so a down and an up in the same turn never register. Three ticks, with a floor so a
 *  fast server still sees the bit and a cap so a slow one does not hold the key for a noticeable time. */
export function swapHoldMs(fps: number): number {
  const f = Number.isFinite(fps) && fps >= 8 ? fps : 14;
  return clamp(Math.ceil(3000 / f), 120, 320);
}

/** The bank button's SWAP_SETTINGS edge. A second click during the hold is ignored: a queued swap the server
 *  never sees (the pilot turned, or Escape kept the bit down) would leave the HUD on the other bank. */
export class SwapPulse {
  #down = false;
  get down() { return this.#down; }
  /** A click. True when this call is the one that presses the key. */
  press(): boolean {
    if (this.#down) return false;
    this.#down = true;
    return true;
  }
  /** The hold elapsed. The key may go up; nothing is queued behind it. */
  release() { this.#down = false; }
  reset() { this.#down = false; }
}

/** A bank button: pick bank 2 (`alt`) or bank 1. Choosing the bank already in use changes nothing. */
export function pickBank(t: ShipTuning, alt: boolean): TuneChange {
  return t.alt === alt ? { tuning: t, patch: {}, messages: NO_LOG } : swapTuning(t);
}

export const TUNE_AUTO_HIDE_MS = 5000;
/** When the tuning strip shows: for TUNE_AUTO_HIDE_MS after each poke (join, adjust, swap), and for as long as it is
 *  hovered or dragged, with a fresh countdown once both end. `schedule` returns a cancel, so tests drive a fake clock. */
export class TuneVisibility {
  #shown = false; #hover = false; #drag = false; #cancel: (() => void) | null = null;
  constructor(private onChange: (shown: boolean) => void, private schedule: (fn: () => void, ms: number) => () => void) {}
  get shown() { return this.#shown; }
  poke() { if (!this.#shown) { this.#shown = true; this.onChange(true); } this.#arm(); }
  setHover(on: boolean) { this.#hover = on; this.#arm(); }
  setDrag(on: boolean) { this.#drag = on; this.#arm(); }
  #arm() {
    this.#cancel?.(); this.#cancel = null;
    if (!this.#shown || this.#hover || this.#drag) return;
    this.#cancel = this.schedule(() => { this.#cancel = null; this.#shown = false; this.onChange(false); }, TUNE_AUTO_HIDE_MS);
  }
}

/** Swap the active bank with the saved one. The server does the same when it sees SWAP_SETTINGS, so no patch is sent. */
export function swapTuning(t: ShipTuning): TuneChange {
  return {
    tuning: {
      power: t.powerS, powerS: t.power,
      turnspeed: t.turnspeedS, turnspeedS: t.turnspeed,
      turnresistance: t.turnresistanceS, turnresistanceS: t.turnresistance,
      alt: !t.alt,
    },
    patch: {}, messages: NO_LOG,
  };
}

export interface ReportedTuning { power: number; turnspeed: number; turnresistance: number }

function closeEnough(id: TuneId, a: number, b: number): boolean {
  const s = TUNE_BY_ID[id];
  // integers: the server rounds to the nearest whole number. resistance comes back as u8/255,
  // which is well under half a 0.02 step away from the value we sent.
  const tol = s.digits ? s.step / 2 : 0.51;
  return Math.abs(a - b) <= tol;
}

function bankValue(t: ShipTuning, id: TuneId, saved: boolean): number {
  if (!saved) return t[id];
  if (id === "power") return t.powerS;
  if (id === "turnspeed") return t.turnspeedS;
  return t.turnresistanceS;
}

function matchesBank(t: ShipTuning, reported: ReportedTuning, saved: boolean): boolean {
  return TUNE_SPECS.every(s => closeEnough(s.id, bankValue(t, s.id, saved), reported[s.id]));
}

/** Fold a server SELF report into the local banks.
 *  An echo of what we sent (within tolerance) is a no-op, so the u8 resistance rounding never drifts the bar.
 *  A report that matches the saved bank means the server swapped and we have not: flip banks, send nothing.
 *  Anything else is copied into the active bank (the server clamped or changed it) and not sent back. */
export function reconcileTuning(t: ShipTuning, reported: ReportedTuning): TuneChange {
  if (matchesBank(t, reported, false)) return { tuning: t, patch: {}, messages: NO_LOG };
  if (matchesBank(t, reported, true)) return swapTuning(t);
  let tuning = t;
  for (const s of TUNE_SPECS) {
    if (closeEnough(s.id, tuning[s.id], reported[s.id])) continue;
    const v = quantizeTune(s.id, reported[s.id]);
    if (tuning[s.id] === v) continue;
    tuning = { ...tuning, [s.id]: v };
  }
  return tuning === t ? { tuning: t, patch: {}, messages: NO_LOG } : { tuning, patch: {}, messages: NO_LOG };
}
