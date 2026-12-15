// Classic XPilot key bindings (client/default.c), with arrow keys added for the web.
import { KEY } from "./net/proto";
import { GAMEPAD_HELP } from "./gamepad";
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
export type BindingMap = Record<string, number[]>;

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

const CODE_LABEL: Record<string, string> = {
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
  ShiftLeft: "Shift", ShiftRight: "Shift", ControlLeft: "Ctrl", ControlRight: "Ctrl",
  AltLeft: "Alt", AltRight: "Alt", MetaLeft: "Meta", MetaRight: "Meta",
  Enter: "Enter", NumpadEnter: "NumEnter", Space: "Space", CapsLock: "Caps", Tab: "Tab",
  Backslash: "\\", Quote: "'", Semicolon: ";", Slash: "/",
  BracketLeft: "[", BracketRight: "]", Equal: "=", Minus: "−",
  PageDown: "PgDn", PageUp: "PgUp", Home: "Home", End: "End", Delete: "Del", Backspace: "Backspace",
  Escape: "Esc", Pause: "Pause", Comma: ",", Period: ".", Backquote: "`",
  NumpadAdd: "Num+", NumpadSubtract: "Num−", NumpadMultiply: "Num*", NumpadDivide: "Num÷",
};
/** Short label for a KeyboardEvent.code, used by the Controls overlay. */
export function codeLabel(code: string): string {
  if (CODE_LABEL[code]) return CODE_LABEL[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return code;
}
/** Keycap text for the tuning strip: the live SWAP_SETTINGS key, and each bar's [decrease, increase] keys (tuneKey). */
export function tuneKeycaps(bindings: BindingMap): { swap: string; power: [string, string]; turnspeed: [string, string]; turnresistance: [string, string] } {
  const swap = rowLabel(Object.keys(bindings).filter(c => bindings[c].includes(K.SWAP_SETTINGS)));
  return { swap, power: ["Shift −", "Shift ="], turnspeed: ["−", "="], turnresistance: ["", ""] };
}
const sig = (keys: number[]) => keys.slice().sort((a, b) => a - b).join(",");
/** Keydown takes these before the binding map (fullscreen, talk, zoom), so a pref cannot retarget them.
 *  Tune keys stay: the plain press tunes the ship and Ctrl reaches the binding, which the legend shows as a chord. */
const CLAIMED = new Set(["F11", "F9", "KeyM", "Digit0", "Digit8", "Digit9"]);
/** Copy `base`, then apply pilot overrides. An empty list removes that code. Claimed codes are left as the client handles them. */
export function applyBindings(base: BindingMap, overrides?: BindingMap | null): BindingMap {
  const out: BindingMap = {};
  for (const [code, keys] of Object.entries(base)) if (!CLAIMED.has(code)) out[code] = keys.slice();
  if (!overrides) return out;
  for (const [code, keys] of Object.entries(overrides)) {
    if (CLAIMED.has(code)) continue;
    if (!keys.length) delete out[code];
    else out[code] = keys.slice();
  }
  return out;
}
/** Plain "=" / "−" are ship tuning, so the protocol binding (detonate) is the Ctrl chord. */
function needsChord(code: string): boolean {
  return tuneKey({ key: "", code, shiftKey: false }) !== null;
}
function rowLabel(codes: string[]): string {
  const out: string[] = [], seen = new Set<string>();
  for (const code of codes) {
    const base = codeLabel(code);
    const label = needsChord(code) ? `Ctrl ${base}` : base;
    if (seen.has(label)) continue;
    seen.add(label); out.push(label);
  }
  return out.join(" / ");
}

type Spec = { section: string; phrase: string; sets?: number[][]; keys?: string };
const SECTION_ORDER = ["Flight & Combat", "View & Game", "Specials & Items", "Ship Tuning", "Gamepad"];
/** Curated phrases. Keycaps are filled from the live binding map (`sets`), except client-only rows (`keys`). */
const SPECS: Spec[] = [
  { section: "Flight & Combat", phrase: "turn left", sets: [[K.TURN_LEFT]] },
  { section: "Flight & Combat", phrase: "turn right", sets: [[K.TURN_RIGHT]] },
  { section: "Flight & Combat", phrase: "thrust", sets: [[K.THRUST]] },
  { section: "Flight & Combat", phrase: "fire", sets: [[K.FIRE_SHOT]] },
  { section: "Flight & Combat", phrase: "shield", sets: [[K.SHIELD]] },
  { section: "Flight & Combat", phrase: "refuel, repair, connect ball", sets: [[K.REFUEL, K.REPAIR, K.CONNECTOR], [K.REFUEL, K.CONNECTOR]] },
  { section: "Flight & Combat", phrase: "drop mine", sets: [[K.DROP_MINE]] },
  { section: "Flight & Combat", phrase: "drop ball", sets: [[K.DROP_BALL]] },
  { section: "Flight & Combat", phrase: "missile", sets: [[K.FIRE_MISSILE]] },
  { section: "Flight & Combat", phrase: "torpedo", sets: [[K.FIRE_TORPEDO]] },
  { section: "Flight & Combat", phrase: "heat seeker", sets: [[K.FIRE_HEAT]] },
  { section: "Flight & Combat", phrase: "laser", sets: [[K.FIRE_LASER]] },
  { section: "Flight & Combat", phrase: "cloak", sets: [[K.CLOAK]] },
  { section: "Flight & Combat", phrase: "lock next", sets: [[K.LOCK_NEXT]] },
  { section: "Flight & Combat", phrase: "lock previous", sets: [[K.LOCK_PREV]] },
  { section: "Flight & Combat", phrase: "lock closest", sets: [[K.LOCK_NEXT_CLOSE]] },
  { section: "View & Game", keys: "0 / 9 / 8", phrase: "zoom in / out / reset" },
  { section: "View & Game", keys: "Wheel / pinch", phrase: "zoom" },
  { section: "View & Game", keys: "F11 / ⛶", phrase: "full screen" },
  { section: "View & Game", keys: "M", phrase: "talk" },
  { section: "View & Game", keys: "F9", phrase: "mute / unmute sound" },
  { section: "View & Game", phrase: "close this · swap settings", sets: [[K.SWAP_SETTINGS]] },
  { section: "View & Game", phrase: "self destruct", sets: [[K.SELF_DESTRUCT]] },
  { section: "View & Game", phrase: "pause", sets: [[K.PAUSE]] },
  { section: "Specials & Items", phrase: "ECM", sets: [[K.ECM]] },
  { section: "Specials & Items", phrase: "detach mine", sets: [[K.DETACH_MINE]] },
  { section: "Specials & Items", phrase: "detonate mines", sets: [[K.DETONATE_MINES]] },
  { section: "Specials & Items", phrase: "transporter", sets: [[K.TRANSPORTER]] },
  { section: "Specials & Items", phrase: "deflector", sets: [[K.DEFLECTOR]] },
  { section: "Specials & Items", phrase: "hyperjump", sets: [[K.HYPERJUMP]] },
  { section: "Specials & Items", phrase: "phasing", sets: [[K.PHASING]] },
  { section: "Specials & Items", phrase: "emergency thrust", sets: [[K.EMERGENCY_THRUST]] },
  { section: "Specials & Items", phrase: "emergency shield", sets: [[K.EMERGENCY_SHIELD]] },
  { section: "Specials & Items", phrase: "change home base", sets: [[K.CHANGE_HOME]] },
  { section: "Specials & Items", phrase: "next tank", sets: [[K.TANK_NEXT]] },
  { section: "Specials & Items", phrase: "previous tank", sets: [[K.TANK_PREV]] },
  { section: "Specials & Items", phrase: "detach tank", sets: [[K.TANK_DETACH]] },
  { section: "Specials & Items", phrase: "nuclear", sets: [[K.TOGGLE_NUCLEAR]] },
  { section: "Specials & Items", phrase: "cluster", sets: [[K.TOGGLE_CLUSTER]] },
  { section: "Specials & Items", phrase: "implosion", sets: [[K.TOGGLE_IMPLOSION]] },
  { section: "Specials & Items", phrase: "velocity", sets: [[K.TOGGLE_VELOCITY]] },
  { section: "Specials & Items", phrase: "mini shot", sets: [[K.TOGGLE_MINI]] },
  { section: "Specials & Items", phrase: "spread", sets: [[K.TOGGLE_SPREAD]] },
  { section: "Specials & Items", phrase: "power toggle", sets: [[K.TOGGLE_POWER]] },
  { section: "Specials & Items", phrase: "laser toggle", sets: [[K.TOGGLE_LASER]] },
  { section: "Specials & Items", phrase: "tractor beam", sets: [[K.TRACTOR_BEAM]] },
  { section: "Specials & Items", phrase: "pressor beam", sets: [[K.PRESSOR_BEAM]] },
  { section: "Specials & Items", phrase: "clear modifiers", sets: [[K.CLEAR_MODIFIERS]] },
  { section: "Specials & Items", phrase: "reprogram", sets: [[K.REPROGRAM]] },
  { section: "Ship Tuning", keys: "= / −", phrase: "turn speed faster / slower" },
  { section: "Ship Tuning", keys: "Shift = / Shift −", phrase: "power more / less" },
  { section: "Ship Tuning", keys: "< >", phrase: "step the tuning bars" },
  { section: "Ship Tuning", keys: "Esc", phrase: "swap the other bank" },
];

/** Grouped Controls overlay. Keycaps are read from `bindings` (defaults, then any pref overrides). */
export function buildHelp(bindings: BindingMap = BINDINGS): HelpSection[] {
  const used = new Set<string>();
  const rows = new Map<string, [string, string][]>();
  const add = (section: string, row: [string, string]) => {
    const list = rows.get(section) || [];
    list.push(row); rows.set(section, list);
  };
  for (const spec of SPECS) {
    if (spec.keys) { add(spec.section, [spec.keys, spec.phrase]); continue; }
    const want = new Set((spec.sets || []).map(sig));
    const codes: string[] = [];
    for (const code of Object.keys(bindings)) {
      const keys = bindings[code];
      if (!keys?.length || used.has(code) || !want.has(sig(keys))) continue;
      used.add(code); codes.push(code);
    }
    const label = rowLabel(codes);
    if (label) add(spec.section, [label, spec.phrase]);
  }
  for (const row of GAMEPAD_HELP) add("Gamepad", row);
  const extra = new Map<string, string[]>();
  for (const code of Object.keys(bindings)) {
    const keys = bindings[code];
    if (!keys?.length || used.has(code)) continue;
    const id = sig(keys);
    const list = extra.get(id) || [];
    list.push(code); extra.set(id, list);
  }
  for (const codes of extra.values()) {
    const keys = bindings[codes[0]];
    add("Specials & Items", [rowLabel(codes), keys.map(k => `key ${k}`).join(", ")]);
  }
  return SECTION_ORDER.filter(title => rows.has(title)).map(title => ({ title, rows: rows.get(title)! }));
}
/** Default legend: the real `BINDINGS` table, not a second copy of the keys. */
export const HELP: HelpSection[] = buildHelp(BINDINGS);

/** Markup for the Controls overlay: sectioned two-column list of keycaps + descriptions. */
export function helpHTML(bindings: BindingMap = BINDINGS): string {
  return buildHelp(bindings).map(sec => `<section><h3>${esc(sec.title)}</h3><ul>${sec.rows.map(([k, v]) =>
    `<li><span class="kc">${keycaps(k)}</span><span class="kd">${esc(v)}</span></li>`).join("")}</ul></section>`).join("");
}

export type HelpKey = { key?: string; code?: string; shiftKey?: boolean; repeat?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean };
type TypingEl = { tagName?: string; type?: string; isContentEditable?: boolean; getAttribute?: (name: string) => string | null } | null | undefined;
const TEXTLESS = new Set(["button", "checkbox", "radio", "submit", "reset", "file", "range", "color", "image"]);
/** True when keyboard focus is a text field, so `?` must type instead of toggling help. */
export function isTypingTarget(el: TypingEl): boolean {
  if (!el) return false;
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return !TEXTLESS.has((el.type || "text").toLowerCase());
  if (el.isContentEditable) return true;
  const role = (el.getAttribute?.("role") || "").toLowerCase();
  return role === "textbox" || role === "searchbox" || role === "combobox";
}
const CONTROL_ROLES = new Set(["button", "checkbox", "switch", "slider", "radio", "spinbutton", "menuitem", "tab", "option", "listbox"]);
/** Native non-text control (button, checkbox, range, select, ARIA widget): it owns arrows / Space / Enter natively. */
export function isControlTarget(el: TypingEl): boolean {
  if (!el) return false;
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "BUTTON" || tag === "SELECT") return true;
  if (tag === "INPUT") return TEXTLESS.has((el.type || "text").toLowerCase());
  return CONTROL_ROLES.has((el.getAttribute?.("role") || "").toLowerCase());
}
export type KeyFocus = "typing" | "control" | "game";
/** Who owns keys for these focused elements (event target, activeElement). A text field or chat beats a control. */
export function keyFocus(els: TypingEl[], chatting = false): KeyFocus {
  if (chatting || els.some(el => isTypingTarget(el) && !isControlTarget(el))) return "typing";
  return els.some(isControlTarget) ? "control" : "game";
}
/** Keydown for the active in-game chat (`hud.talk`). It beats a focused control (Enter must not press the mute button,
 *  Space must not toggle a checkbox); only a real text field keeps its keys. `null`: chat inactive or a text field owns it. */
export function chatKey(focus: KeyFocus, chatting: boolean, key: string, talkLen = 0): "submit" | "cancel" | "erase" | "type" | "swallow" | null {
  if (!chatting || focus === "typing") return null;
  if (key === "Enter") return "submit";
  if (key === "Escape") return "cancel";
  if (key === "Backspace") return "erase";
  return key.length === 1 && talkLen < 79 ? "type" : "swallow";
}
/** Game routing for a key event. `handle`: the ship may take it (and preventDefault). `release`: only drop bits a key
 *  already asserted, never preventDefault (so focus moving mid-press cannot leave a key stuck). `ignore`: hands off.
 *  F9 mute and Esc dismissal are checked separately, before this. */
export function shouldIgnoreGameKey(focus: KeyFocus, type: "keydown" | "keyup"): "handle" | "release" | "ignore" {
  if (focus === "game") return "handle";
  return type === "keyup" ? "release" : "ignore";
}
/** Text field or the in-game chat composer (`hud.talk`) — both swallow the help shortcut. */
export function blocksHelpShortcut(el: TypingEl, chatting = false): boolean {
  return chatting || isTypingTarget(el);
}
/** `?` that is not a ship-tuning chord. Nordic/German Shift+Minus types "?" and must stay power-down. */
function isHelpKey(e: HelpKey): boolean {
  if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (!e.code) return true;
  return tuneKey({ key: e.key, code: e.code, shiftKey: !!e.shiftKey, ctrlKey: !!e.ctrlKey, metaKey: !!e.metaKey, altKey: !!e.altKey }) === null;
}
/** `?` toggles the overlay. Ignored while typing, on key-repeat, and when the chord tunes the ship. */
export function wantsHelpToggle(e: HelpKey, blocked: boolean): boolean {
  if (blocked || e.repeat) return false;
  return isHelpKey(e);
}
/** Keydown result for the Controls overlay. `ignore` swallows a repeat of the help key so it cannot fall through to tuning or fire. `null` leaves the event to the game or the text field. */
export function helpGesture(e: HelpKey, blocked: boolean): "toggle" | "dismiss" | "ignore" | null {
  if (!blocked && isHelpKey(e)) return e.repeat ? "ignore" : "toggle";
  if (!blocked && e.key === "Escape") return "dismiss";
  return null;
}
/** Next open state. Toggle flips; Esc, the close button, and a click outside dismiss. */
export function helpOpenAfter(open: boolean, gesture: "toggle" | "dismiss"): boolean {
  return gesture === "toggle" ? !open : false;
}
