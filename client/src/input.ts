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
export const HELP: [string, string][] = [
  ["A / ←", "turn left"], ["S / →", "turn right"], ["Shift / ↑", "thrust"], ["Enter", "fire"], ["Space", "shield"],
  ["F / Ctrl", "refuel · repair · connect ball"], ["Tab", "drop mine"], ["\\ ' ; /", "missile · torpedo · heat · laser"],
  ["PgDn / PgUp / ↓", "lock next / prev / closest"], ["D", "drop ball"], ["Del", "cloak"], ["[", "ECM"],
  ["T · O · Q · P", "transporter · deflector · hyperjump · phasing"], ["J · G", "emergency thrust · shield"],
  ["H / Home", "change home base"], ["+ / −", "turn speed faster / slower"], ["Shift −", "less power"], ["Esc", "close this · swap settings in game"], ["End", "self destruct"], ["Pause", "pause"], ["M", "talk"], ["F11 / ⛶", "full screen"], ["0 · 9 · 8", "zoom in · out · reset (or mouse wheel / pinch)"],
];

/** Starter keys for the bottom-right hint card. */
export const STARTER: [string, string][] = [["Shift", "thrust"], ["A S", "turn"], ["Enter", "fire"], ["Space", "shield"], ["F", "refuel"], ["M", "talk"]];

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as Record<string, string>)[c]);
/** "A / ←" → <kbd>A</kbd><i>/</i><kbd>←</kbd>; "Shift −" → two keycaps (a chord); "T · O" → keycaps with a dot between. */
export function keycaps(keys: string): string {
  return keys.split(/(\s+[\/·]\s+)/).map(part => {
    const sep = part.trim(); if (sep === "/" || sep === "·") return `<i class="ksep">${sep === "/" ? "or" : "·"}</i>`;
    return part.split(/\s+/).filter(Boolean).map(k => `<kbd>${esc(k)}</kbd>`).join("");
  }).join("");
}
