// Gamepad → key bits. DOM-free so the mapping and the press/release logic can be unit tested without a Gamepad API.
// Standard mapping (https://w3c.github.io/gamepad/#remapping): axes[0] = left stick X; buttons 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB,
// 6 LT, 7 RT, 8 Back, 9 Start, 10 L3, 11 R3, 12 D-pad up, 13 down, 14 left, 15 right.
import { KEY } from "./net/proto";

export type GamepadSnapshot = { axes: readonly number[]; buttons: readonly { pressed: boolean }[] };

/** Stick travel (0..1) below which the stick is centred, so a drifting stick does not turn the ship. */
export const DEAD_ZONE = 0.25;
/** Standard-mapping indices of the D-pad left/right buttons (they turn like the stick). */
export const DPAD_LEFT = 14, DPAD_RIGHT = 15;

/** One row per action: which standard-mapping buttons ask for which key bits. Also feeds the Controls overlay. */
export type PadAction = { buttons: number[]; bits: number[]; label: string; phrase: string };
export const PAD_ACTIONS: PadAction[] = [
  { buttons: [0, 7], bits: [KEY.THRUST], label: "A / RT", phrase: "thrust" },
  { buttons: [2, 5], bits: [KEY.FIRE_SHOT], label: "X / RB", phrase: "fire" },
  { buttons: [1, 4], bits: [KEY.SHIELD], label: "B / LB", phrase: "shield" },
  { buttons: [3], bits: [KEY.REFUEL, KEY.REPAIR, KEY.CONNECTOR], label: "Y", phrase: "refuel, repair, connect ball" },
  { buttons: [6], bits: [KEY.FIRE_MISSILE], label: "LT", phrase: "missile" },
  { buttons: [11], bits: [KEY.ECM], label: "R3", phrase: "ECM" },
  { buttons: [8], bits: [KEY.DROP_MINE], label: "Back", phrase: "drop mine" },
  { buttons: [9], bits: [KEY.SWAP_SETTINGS], label: "Start", phrase: "swap settings" },   // routed through localSwap by main.ts, like the Esc key
  { buttons: [12], bits: [KEY.LOCK_NEXT_CLOSE], label: "D-pad ↑", phrase: "lock closest" },
  { buttons: [13], bits: [KEY.CLOAK], label: "D-pad ↓", phrase: "cloak" },
];
/** Rows for the "Gamepad" section of the Controls overlay: [keycaps, description]. */
export const GAMEPAD_HELP: [string, string][] = [["Stick / D-pad", "turn left / right"], ...PAD_ACTIONS.map(a => [a.label, a.phrase] as [string, string])];

const pressed = (gp: GamepadSnapshot, i: number) => !!gp.buttons[i]?.pressed;

/** Key bits a standard-mapping gamepad snapshot asks for (sorted, no duplicates). The caller ORs these with the keyboard's bits. */
export function gamepadBits(gp: GamepadSnapshot | null | undefined): number[] {
  if (!gp) return [];
  const bits = new Set<number>();
  const x = gp.axes[0];
  const sx = typeof x === "number" && Number.isFinite(x) ? x : 0;
  if (sx < -DEAD_ZONE || pressed(gp, DPAD_LEFT)) bits.add(KEY.TURN_LEFT);
  if (sx > DEAD_ZONE || pressed(gp, DPAD_RIGHT)) bits.add(KEY.TURN_RIGHT);
  for (const a of PAD_ACTIONS) if (a.buttons.some(b => pressed(gp, b))) for (const k of a.bits) bits.add(k);
  return [...bits].sort((a, b) => a - b);
}

/** True if bit k appears in any of the given bit-arrays, e.g. another still-held key's bits. */
export function heldByOther(k: number, others: Iterable<number[]>): boolean {
  for (const h of others) if (h.includes(k)) return true;
  return false;
}

/** One poll: which bits to press and which to release given the bits the pad held last poll.
 *  A bit the pad let go of is only released if no keyboard key still holds it (and the other way round, via heldByOther).
 *  Bits in "suppressed" were already held when polling resumed (after chat, blur, joining): they count as down-but-ignored
 *  until the button is let go once, so a held button does not fire press-triggered actions (cloak, lock) again. */
export function gamepadStep(prev: ReadonlySet<number>, gp: GamepadSnapshot | null | undefined, keyboard: Iterable<number[]>, suppressed: ReadonlySet<number> = new Set()): { next: Set<number>; press: number[]; release: number[]; suppressed: Set<number> } {
  const now = gamepadBits(gp);
  const next = new Set(now.filter(k => !suppressed.has(k)));
  const stillSuppressed = new Set(now.filter(k => suppressed.has(k)));
  const kb = [...keyboard];
  const press = [...next].filter(k => !prev.has(k));
  const release = [...prev].filter(k => !next.has(k) && !heldByOther(k, kb));
  return { next, press, release, suppressed: stillSuppressed };
}

/** Short controller name for the connect hint: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e …)" → "Xbox Wireless Controller". */
export function padName(id: string | null | undefined): string {
  const n = (id || "").replace(/\s*\(.*$/, "").replace(/\s+/g, " ").trim().slice(0, 32).trim();
  return n || "controller";
}
export const padConnectedHint = (id: string | null | undefined) => "Gamepad connected: " + padName(id) + " — stick turn · A thrust · X fire · B shield";
export const padDisconnectedHint = (id: string | null | undefined) => "Gamepad disconnected: " + padName(id);

/** First connected standard-mapping pad, or null. */
export function activePad<T extends { mapping?: string; connected?: boolean } | null>(pads: ArrayLike<T> | null | undefined): T | null {
  if (!pads) return null;
  for (let i = 0; i < pads.length; i++) { const p = pads[i]; if (p && p.mapping === "standard" && p.connected !== false) return p; }
  return null;
}
