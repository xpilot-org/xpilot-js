// Classic XPilot key bindings (client/default.c), with arrow keys added for the web.
import { KEY } from "./net/proto";
const K = KEY;
export const BINDINGS: Record<string, number[]> = {
  KeyA: [K.TURN_LEFT], ArrowLeft: [K.TURN_LEFT], KeyS: [K.TURN_RIGHT], ArrowRight: [K.TURN_RIGHT],
  ShiftLeft: [K.THRUST], ShiftRight: [K.THRUST], ArrowUp: [K.THRUST],
  Enter: [K.FIRE_SHOT], NumpadEnter: [K.FIRE_SHOT], Space: [K.SHIELD], CapsLock: [K.SHIELD],
  KeyF: [K.REFUEL, K.REPAIR, K.CONNECTOR], ControlLeft: [K.REFUEL, K.CONNECTOR], ControlRight: [K.REFUEL, K.CONNECTOR],
  Backslash: [K.FIRE_MISSILE], Quote: [K.FIRE_TORPEDO], Semicolon: [K.FIRE_HEAT], Slash: [K.FIRE_LASER],
  Tab: [K.DROP_MINE], BracketRight: [K.DETACH_MINE], Equal: [K.DETONATE_MINES], KeyD: [K.DROP_BALL],
  PageDown: [K.LOCK_NEXT], PageUp: [K.LOCK_PREV], ArrowDown: [K.LOCK_NEXT_CLOSE], Home: [K.CHANGE_HOME], KeyH: [K.CHANGE_HOME],
  Delete: [K.CLOAK], Backspace: [K.CLOAK], BracketLeft: [K.ECM], End: [K.SELF_DESTRUCT], Escape: [K.SWAP_SETTINGS],
  KeyE: [K.TANK_NEXT], KeyW: [K.TANK_PREV], KeyR: [K.TANK_DETACH], KeyT: [K.TRANSPORTER], KeyO: [K.DEFLECTOR],
  KeyQ: [K.HYPERJUMP], KeyP: [K.PHASING], KeyN: [K.TOGGLE_NUCLEAR], KeyC: [K.TOGGLE_CLUSTER], KeyI: [K.TOGGLE_IMPLOSION],
  KeyV: [K.TOGGLE_VELOCITY], KeyX: [K.TOGGLE_MINI], KeyZ: [K.TOGGLE_SPREAD], KeyB: [K.TOGGLE_POWER], KeyL: [K.TOGGLE_LASER],
  KeyJ: [K.EMERGENCY_THRUST], KeyG: [K.EMERGENCY_SHIELD], Comma: [K.TRACTOR_BEAM], Period: [K.PRESSOR_BEAM],
  KeyK: [K.CLEAR_MODIFIERS], Pause: [K.PAUSE], Backquote: [K.REPROGRAM],
};
export type HelpSection = { title: string; rows: [string, string][] };
/** Grouped key list for the Keys overlay. Every label matches a real binding in BINDINGS or main.ts. */
export const HELP: HelpSection[] = [
  { title: "Flight & Combat", rows: [
    ["A / ←", "turn left"], ["S / →", "turn right"], ["Shift / ↑", "thrust"],
    ["Enter", "fire"], ["Space", "shield"], ["F / Ctrl", "refuel, repair, connect ball"],
    ["Tab", "drop mine"], ["D", "drop ball"], ["\\", "missile"], ["'", "torpedo"],
    [";", "heat seeker"], ["/", "laser"], ["Del", "cloak"],
    ["PgDn / PgUp / ↓", "lock next / prev / closest"],
  ]},
  { title: "Specials & Items", rows: [
    ["[", "ECM"], ["]", "detach mine"], ["Ctrl =", "detonate mines"],
    ["T", "transporter"], ["O", "deflector"], ["Q", "hyperjump"], ["P", "phasing"],
    ["J", "emergency thrust"], ["G", "emergency shield"], ["H / Home", "change home base"],
  ]},
  { title: "Ship Tuning", rows: [
    ["= / −", "turn speed faster / slower"],
    ["Shift = / Shift −", "power more / less"],
    ["< >", "step the tuning bars"],
    ["Esc", "swap the other bank"],
  ]},
  { title: "View & Game", rows: [
    ["0 / 9 / 8", "zoom in / out / reset"],
    ["Wheel / pinch", "zoom"],
    ["F11 / ⛶", "full screen"], ["M", "talk"],
    ["Esc", "close this · swap settings"], ["End", "self destruct"], ["Pause", "pause"],
  ]},
];

/** Starter keys for the bottom-right hint card. */
export const STARTER: [string, string][] = [["Shift", "thrust"], ["A S", "turn"], ["Enter", "fire"], ["Space", "shield"], ["F", "refuel"], ["M", "talk"]];

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as Record<string, string>)[c]);
/** "A / ←" → <kbd>A</kbd><i>/</i><kbd>←</kbd>; "Shift −" → two keycaps (a chord); "T · O" → keycaps with a dot between. */
export function keycaps(keys: string): string {
  // capturing split: odd parts are " / " or " · " separators; a lone "/" (laser) is a keycap, not "or"
  return keys.split(/(\s+[\/·]\s+)/).map((part, i) => {
    if (i % 2 === 1) return `<i class="ksep">${part.trim() === "/" ? "or" : "·"}</i>`;
    return part.split(/\s+/).filter(Boolean).map(k => `<kbd>${esc(k)}</kbd>`).join("");
  }).join("");
}

/** Ship tuning from a keyboard event: [Δturnspeed, Δpower], or null if this key is not a tuning key.
 *  Laptop (no numpad):  = / −  turn faster / slower;  Shift = / Shift −  power more / less.
 *  Numpad (classic):  + / −  turn;  * / ÷  power;  Shift + / Shift −  also power.
 *  Ctrl/Meta/Alt are left alone so Ctrl = can still detonate mines. */
export function tuneKey(e: { key: string; code: string; shiftKey: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): [number, number] | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const sh = e.shiftKey, c = e.code, k = e.key;
  if (c === "NumpadMultiply" || (sh && (c === "Equal" || c === "NumpadAdd" || k === "+"))) return [0, 5];
  if (c === "NumpadDivide" || (sh && (c === "Minus" || c === "NumpadSubtract"))) return [0, -5];
  if (c === "Equal" || c === "NumpadAdd" || k === "+") return [4, 0];
  if (c === "Minus" || c === "NumpadSubtract") return [-4, 0];
  return null;
}

/** Markup for the Keys overlay: sectioned two-column list of keycaps + descriptions. */
export function helpHTML(): string {
  return HELP.map(sec => `<section><h3>${esc(sec.title)}</h3><ul>${sec.rows.map(([k, v]) =>
    `<li><span class="kc">${keycaps(k)}</span><span class="kd">${esc(v)}</span></li>`).join("")}</ul></section>`).join("");
}
