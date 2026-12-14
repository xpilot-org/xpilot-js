import { KEYBOARD_SIZE } from "./net/proto";
/** User overrides shared across xpilot.org: a compact JSON cookie `xpilot` (Domain=.xpilot.org, 1 year) mirrored in
 *  localStorage. Only settings the pilot actually changed are stored, so defaults can evolve; play.xpilot.org reads and
 *  writes the same cookie (pilot name). */
export type Prefs = {
  name?: string; neon?: boolean; scenery?: boolean; zoom?: number; hint?: boolean;
  turnspeed?: number; power?: number; turnresistance?: number;
  turnspeedS?: number; powerS?: number; turnresistanceS?: number;
  /** alternate ship-tuning bank is the one in use */
  tuneAlt?: boolean;
  /** false hides the tuning bars (default: shown) */
  tunehud?: boolean;
  /** pilot key overrides (`code` → key-bit list) */
  bindings?: Record<string, number[]>;
  /** sound: opt-in effects (default undefined = off), muted (default false), master volume 0..1 (default 0.7), pack id override */
  audioEnabled?: boolean; audioMuted?: boolean; audioVolume?: number; audioPack?: string;
  [k: string]: unknown;
};
/** Pilot key overrides (`code` → key-bit list). An empty list clears that code. Junk entries are dropped. */
export function prefBindings(raw: unknown): Record<string, number[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number[]> = {};
  for (const [code, keys] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(keys) || keys.some(n => typeof n !== "number" || !Number.isInteger(n) || n < 0 || n >= KEYBOARD_SIZE * 8)) continue;
    out[code] = keys as number[];
  }
  return out;
}
const KEY = "xpilot";
function readCookie(): Prefs {
  const m = document.cookie.match(/(?:^|;\s*)xpilot=([^;]*)/);
  try { const v = m ? JSON.parse(decodeURIComponent(m[1])) : null; return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
function readLocal(): Prefs { try { const v = JSON.parse(localStorage.getItem("xpilot.prefs") || "null"); return v && typeof v === "object" ? v : {}; } catch { return {}; } }
let cache: Prefs | null = null;
export function prefs(): Prefs { return cache || (cache = { ...readLocal(), ...readCookie() }); }
export function getPref<K extends keyof Prefs>(k: K): Prefs[K] | undefined { return prefs()[k]; }
/** set (or with undefined: forget) one override and persist everything */
export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K] | undefined) {
  const p = { ...prefs(), ...readCookie() }; if (v === undefined) delete p[k]; else p[k] = v; cache = p;
  const s = JSON.stringify(p);
  try { localStorage.setItem("xpilot.prefs", s); } catch {}
  const dom = /(^|\.)xpilot\.org$/.test(location.hostname) ? "Domain=.xpilot.org; " : "";
  document.cookie = `${KEY}=${encodeURIComponent(s)}; ${dom}Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}
const ADJ = ["Swift", "Neon", "Iron", "Solar", "Lunar", "Rogue", "Silent", "Crimson", "Cosmic", "Turbo", "Atomic", "Wild", "Lucky", "Stellar", "Nova", "Quantum"];
const NOUN = ["Falcon", "Viper", "Raven", "Comet", "Hawk", "Ace", "Ghost", "Fox", "Wolf", "Jet", "Spark", "Blade", "Nomad", "Lynx", "Orca", "Wasp",
  "Kite", "Rocket", "Hornet", "Cobra", "Valkyrie", "Thrust", "Pulsar", "Quasar"];
const rnd = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
/** a fresh, fairly unique ASCII callsign like "SolarComet42" (≤ 15 chars) */
export function callsign(): string {
  for (;;) { const a = ADJ[rnd(ADJ.length)], b = NOUN[rnd(NOUN.length)], n = a + b + (10 + rnd(90)); if (n.length <= 15) return n; }
}
