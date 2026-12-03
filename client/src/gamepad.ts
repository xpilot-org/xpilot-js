// Gamepad → key bits, DOM-free so it can be unit tested without a Gamepad API.
import { KEY } from "./net/proto";

export type GamepadSnapshot = { axes: readonly number[]; buttons: readonly { pressed: boolean }[] };

const DEAD_ZONE = 0.25;

/** Key bits a standard-mapping gamepad snapshot asks for. The caller ORs these with the keyboard's bits. */
export function gamepadBits(gp: GamepadSnapshot | null | undefined): number[] {
  if (!gp) return [];
  const bits = new Set<number>();
  const x = gp.axes[0] ?? 0;
  if (x < -DEAD_ZONE || gp.buttons[14]?.pressed) bits.add(KEY.TURN_LEFT);
  if (x > DEAD_ZONE || gp.buttons[15]?.pressed) bits.add(KEY.TURN_RIGHT);
  if (gp.buttons[0]?.pressed || gp.buttons[7]?.pressed) bits.add(KEY.THRUST);
  if (gp.buttons[2]?.pressed || gp.buttons[5]?.pressed) bits.add(KEY.FIRE_SHOT);
  return [...bits];
}

/** True if bit k appears in any of the given bit-arrays, e.g. another still-held key's bits. */
export function heldByOther(k: number, others: Iterable<number[]>): boolean {
  for (const h of others) if (h.includes(k)) return true;
  return false;
}
