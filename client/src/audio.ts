// Thin Web Audio engine: semantic sound tokens from a pack.json manifest, world/HUD buses, mix snapshots, and
// adaptive game-state signals. Pure helpers are DOM-free (unit-tested); AudioEngine no-ops without an AudioContext.
import type { Setup } from "./net/map";
import type { Frame, Player, Self } from "./net/classic";
import { DEBRIS_TYPES } from "./net/proto";

export type AudioToken = { srcs: string[]; bus: "world" | "hud"; gain?: number; pitchJitter?: number; gainJitter?: number;
  cooldownMs?: number; synth?: { wave: OscillatorType; freq: number; dur: number };
  /** An explosion head: the engine adds a tail that scales with this object's size (see explosionSize). */
  explosion?: ExplosionKind;
  /** Mixer: higher wins a voice when the global cap is full (default TOKEN_PRIORITY / by bus); per-token voice cap (default 4). */
  priority?: number; maxVoices?: number };
export type AudioSnapshot = { worldGain: number; hudGain: number; stemGain?: number };
export type AudioPackManifest = { id: string; name: string; extends?: string;
  match?: { namePattern?: string; authorPattern?: string; modeMask?: number };
  snapshots?: Record<string, AudioSnapshot>; stems?: Record<string, { src: string; loop?: boolean }>;
  tokens: Record<string, AudioToken>;
  /** Classic server sound name (sounds.txt / audio.h, see SERVER_SOUND_NAMES) → token; null = deliberately silent. Missing names use
   *  DEFAULT_SERVER_MAP. A pack is just this mapping plus its samples. A token named `base:variant` (e.g. item.pickup:tank) is a
   *  per-event sample of `base`: the mixer gates, dedupes and prioritises it as `base` (see baseToken). */
  server?: Record<string, string | null> };
export const DEFAULT_PACK = "vector-arcade";
/** Packs the Audio settings offer (each audio/<id>/pack.json), fetched only once sound is enabled. */
export const AUDIO_PACKS = [DEFAULT_PACK, "classic", "elevenlabs"];
/** Release tag appended to audio asset URLs (?v=) so a new release never plays a cached older sample. Keep equal to package.json. */
export const AUDIO_ASSET_VERSION = "0.5.33";
/** The engine meaning of a token: `item.pickup:tank` → `item.pickup`. */
export const baseToken = (name: string) => name.split(":", 1)[0];

/** Flatten the `extends` chain (cycle-safe); a child's entries override its bases'. Unknown id → the default pack. Samples a pack
 *  inherits keep loading from their own pack's folder (`../<base id>/<file>`, resolved against the child's folder). */
export function resolveAudioPack(id: string, packs: Record<string, AudioPackManifest>): AudioPackManifest | null {
  const chain: AudioPackManifest[] = [];
  for (let p: AudioPackManifest | undefined = packs[id] ?? packs[DEFAULT_PACK]; p && !chain.includes(p); p = p.extends ? packs[p.extends] : undefined) chain.push(p);
  if (!chain.length) return null;
  const top = chain[0], out: AudioPackManifest = { ...top, tokens: {}, snapshots: {}, stems: {}, server: {} };
  for (const p of chain.reverse()) {
    const src = (file: string) => p === top ? file : `../${p.id}/${file}`;
    for (const [k, t] of Object.entries(p.tokens)) out.tokens[k] = p === top ? t : { ...t, srcs: t.srcs.map(src) };
    for (const [k, t] of Object.entries(p.stems ?? {})) out.stems![k] = p === top ? t : { ...t, src: src(t.src) };
    Object.assign(out.snapshots!, p.snapshots); Object.assign(out.server!, p.server);
  }
  return out;
}
/** Player override wins; else the first pack whose `match` fits the map's name/author/mode; else the default. */
export function selectAudioPack(setup: Pick<Setup, "name" | "author" | "mode">, packs: Record<string, AudioPackManifest>, overrideId?: string): string {
  if (overrideId && packs[overrideId]) return overrideId;
  const re = (s: string | undefined, v: string) => { try { return !s || new RegExp(s, "i").test(v); } catch { return false; } };
  for (const p of Object.values(packs)) {
    const m = p.match; if (!m) continue;
    if (re(m.namePattern, setup.name) && re(m.authorPattern, setup.author) && (m.modeMask == null || (setup.mode & m.modeMask) !== 0)) return p.id;
  }
  return DEFAULT_PACK;
}
/** The pack to play now: the map's pick (override, match, default) when a map is known, else the override or the default.
 *  Null until a manifest has loaded. */
export function activeAudioPack(setup: Pick<Setup, "name" | "author" | "mode"> | null, packs: Record<string, AudioPackManifest>, overrideId?: string) {
  return resolveAudioPack(setup ? selectAudioPack(setup, packs, overrideId) : overrideId && packs[overrideId] ? overrideId : DEFAULT_PACK, packs);
}

/** Per-category volume buses (0-1), on top of the master volume: Effects (world one-shots), UI (HUD cues), Engine/ambient (thrust,
 *  tractor and the spark crackle). */
export type AudioMix = { effects: number; ui: number; engine: number };
export const MIX_DEFAULT: AudioMix = { effects: 1, ui: 1, engine: 1 };
export type AudioPrefs = { enabled: boolean; muted: boolean; volume: number; pack?: string; mix?: AudioMix };
export function clampMix(m: unknown): AudioMix {
  const o = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
  return { effects: clampVolume(o.effects, 1), ui: clampVolume(o.ui, 1), engine: clampVolume(o.engine, 1) };
}
/** [0, 1]; NaN / non-finite / non-numbers fall back to `dflt`. */
export const clampVolume = (v: unknown, dflt = 0.7) => typeof v === "number" && isFinite(v) ? Math.min(1, Math.max(0, v)) : dflt;
export function readAudioPrefs(get: (k: string) => unknown): AudioPrefs {
  const v = get("audioVolume"), p = get("audioPack");
  return { enabled: get("audioEnabled") === true, muted: get("audioMuted") === true, volume: clampVolume(v), pack: typeof p === "string" && p ? p : undefined, mix: clampMix(get("audioMix")) };
}
export function saveAudioPrefs(set: (k: string, v: unknown) => void, s: AudioPrefs) {
  set("audioEnabled", s.enabled);   // stored explicitly (false too), so the choice is visible in prefs
  set("audioMuted", s.muted || undefined); set("audioVolume", clampVolume(s.volume)); set("audioPack", s.pack || undefined);
  const m = clampMix(s.mix); set("audioMix", m.effects === 1 && m.ui === 1 && m.engine === 1 ? undefined : m);   // default mix is not stored
}

/** Fill the buffer with loopable brown-ish noise (leaky-integrated white noise, normalised). The process is run 60 ms past the end and that
 *  tail is crossfaded into the start, so the last sample flows straight into the first (no click at the loop point). */
export function roarNoise(out: Float32Array, sampleRate = 48000, rnd: () => number = Math.random) {
  const L = out.length, fade = Math.min(Math.floor(sampleRate * 0.06), L >> 1), x = new Float32Array(L + fade);
  let y = 0, peak = 1e-9;
  for (let i = 0; i < x.length; i++) { y = y * 0.985 + (rnd() * 2 - 1) * 0.12; x[i] = y; if (Math.abs(y) > peak) peak = Math.abs(y); }
  for (let i = 0; i < L; i++) out[i] = x[i] / peak;
  for (let i = 0; i < fade; i++) { const w = i / fade; out[i] = (x[i] * Math.sin(w * Math.PI / 2) + x[L + i] * Math.cos(w * Math.PI / 2)) / peak; }
  return out;
}
/** UI → prefs → engine: persist, apply live, and re-pick the pack when the override changes (in a map or outside one). */
export function audioControls(audio: AudioEngine, packs: Record<string, AudioPackManifest>, save: (k: string, v: unknown) => void, render: (p: AudioPrefs) => void) {
  const ctl = { setup: null as Pick<Setup, "name" | "author" | "mode"> | null,
    update(patch: Partial<AudioPrefs>) {
      const prev = audio.prefs, p: AudioPrefs = { ...prev, ...patch, volume: clampVolume(patch.volume ?? prev.volume, prev.volume), mix: clampMix({ ...prev.mix, ...patch.mix }) };
      p.pack ||= undefined; saveAudioPrefs(save, p); audio.setPrefs(p); audio.unlock();
      const pack = p.pack !== prev.pack ? activeAudioPack(ctl.setup, packs, p.pack) : null; if (pack) audio.setPack(pack);
      render(p);
    },
    toggleMute() { ctl.update({ muted: !audio.prefs.muted }); } };
  return ctl;
}
/** F9 (unbound everywhere) toggles mute, but never while effects are off or a text field / the chat composer has the keyboard. */
export const isMuteShortcut = (e: { code: string; repeat?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, typing: boolean, enabled = true) =>
  enabled && e.code === "F9" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !typing;

// alive / everAlive: respawn edge (not the first spawn after joining)
export type AudioState = { ballState: "none" | "team" | "enemy"; lowFuel: boolean; highSpeed: boolean; locked: boolean; alive?: boolean; everAlive?: boolean };
export const AUDIO_IDLE: AudioState = { ballState: "none", lowFuel: false, highSpeed: false, locked: false };
/** Game state → audio state + one-shot tokens on rising edges (steady states never re-fire). */
export function deriveAudioSignals(frame: Pick<Frame, "self" | "balls">, players: Map<number, Pick<Player, "team">>, prev: AudioState, selfId = -1) {
  const s = frame.self, myTeam = players.get(selfId)?.team;
  let ballState: AudioState["ballState"] = "none";
  for (const b of frame.balls) { const t = players.get(b.id)?.team; if (t == null) continue; if (t === myTeam) { ballState = "team"; break; } ballState = "enemy"; }
  const state: AudioState = { ballState, lowFuel: !!s && s.fuelMax > 0 && s.fuelSum / s.fuelMax < 0.2,
    highSpeed: !!s && Math.hypot(s.vx, s.vy) >= 18, locked: !!s && s.lockId >= 0, alive: !!s, everAlive: !!prev.everAlive || !!s };
  const tokens: string[] = [];
  if (s && !prev.alive && prev.everAlive) tokens.push("ship.respawn");   // back after a death (the first spawn after joining stays quiet)
  if (ballState !== prev.ballState && ballState !== "none") tokens.push(ballState === "team" ? "ball.team_pickup" : "ball.enemy_pickup");
  if (prev.ballState === "team" && ballState !== "team") tokens.push("ball.lost");   // our team no longer holds the ball
  if (state.lowFuel && !prev.lowFuel) tokens.push("hud.low_fuel");
  // ship.high_speed is deliberately not played: accelerating on thrust crosses the speed threshold ~0.75 s after every press, and its whoosh
  // was heard as an "explosion" after thrust. The state flag is still tracked.
  if (state.locked && !prev.locked) tokens.push("hud.lock");
  return { state, tokens, snapshot: state.lowFuel ? "low_fuel" : state.locked || ballState !== "none" ? "combat" : "normal" };
}
/** Classic PKT_AUDIO sound ids: index = id (common/audio.h enum, MAX_SOUNDS = 83), value = its sounds.txt name. */
export const SERVER_SOUND_NAMES = ["start", "fire_shot", "fire_torpedo", "fire_heat_shot", "fire_smart_shot", "player_explosion", "player_hit_player",
  "player_hit_cannon", "player_hit_mine", "player_eat_torpedo_shot", "player_eat_heat_shot", "player_eat_smart_shot", "drop_mine", "player_hit_wall",
  "worm_hole", "wideangle_shot_pickup", "sensor_pack_pickup", "back_shot_pickup", "smart_shot_pickup", "cloaking_device_pickup", "energy_pack_pickup",
  "mine_pack_pickup", "refuel", "thrust", "cloak", "change_home", "ecm_pickup", "afterburner_pickup", "tank_pickup", "drop_moving_mine", "mine_explosion",
  "ecm", "tank_detach", "cannon_fire", "player_shot_themself", "declare_war", "player_hit_cannonfire", "object_explosion", "player_eat_shot",
  "transporter_pickup", "transporter_success", "transporter_fail", "deflector_pickup", "deflector", "hyperjump_pickup", "hyperjump",
  "phasing_device_pickup", "phasing_on", "phasing_off", "mirror_pickup", "armor_pickup", "nuke_launch", "nuke_explosion", "player_ran_over_player",
  "laser_pickup", "emergency_thrust_pickup", "autopilot_pickup", "tractor_beam_pickup", "player_bounced", "fire_laser", "autopilot_on", "autopilot_off",
  "emergency_thrust_on", "emergency_thrust_off", "tractor_beam", "pressor_beam", "connect_ball", "drop_ball", "explode_ball", "destroy_ball",
  "destroy_target", "team_win", "team_draw", "player_win", "player_draw", "player_roasted", "player_eat_laser", "emergency_shield_pickup",
  "emergency_shield_on", "emergency_shield_off", "cannon_explosion", "asteroid_hit", "asteroid_break"];
/** Fallback server-name → token map for packs without a `server` section. null = silent on purpose: the client plays these itself
 *  (own thrust loop, tractor/pressor loop, refuel) or the server repeats them every frame. Names not listed are unmapped (silent). */
export const DEFAULT_SERVER_MAP: Record<string, string | null> = {
  start: null, thrust: null, tractor_beam: null, pressor_beam: null, refuel: null,
  fire_shot: "weapon.fire", fire_torpedo: "weapon.fire", fire_heat_shot: "weapon.fire", fire_smart_shot: "weapon.fire", fire_laser: "weapon.fire",
  cannon_fire: "weapon.fire", nuke_launch: "weapon.fire",
  player_explosion: "ship.explode", nuke_explosion: "ship.explode",
  cannon_explosion: "explode.cannon", destroy_target: "explode.cannon",
  mine_explosion: "explode.small", object_explosion: "explode.small", asteroid_break: "explode.small", explode_ball: "explode.small",
  destroy_ball: "explode.small", player_hit_mine: "explode.small",
  player_hit_wall: "ship.wall_hit", player_bounced: "ship.wall_hit", player_hit_player: "ship.wall_hit", player_hit_cannon: "ship.wall_hit",
  player_ran_over_player: "ship.wall_hit",
};
for (const n of SERVER_SOUND_NAMES) if (n.endsWith("_pickup") && !(n in DEFAULT_SERVER_MAP)) DEFAULT_SERVER_MAP[n] = "item.pickup";
/** PKT_AUDIO id → token through the pack's `server` map (falling back to DEFAULT_SERVER_MAP); unknown ids → null. */
export function serverSoundToken(soundType: number, pack?: Pick<AudioPackManifest, "server"> | null): string | null {
  const name = SERVER_SOUND_NAMES[soundType]; if (!name) return null;
  if (pack?.server && name in pack.server) return pack.server[name] ?? null;
  return DEFAULT_SERVER_MAP[name] ?? null;
}
/** Back-compat name for serverSoundToken without a pack. */
export function legacyAudioToken(soundType: number): string | null { return serverSoundToken(soundType); }
/** Explosion size determines the tail. Size comes from the object type (ship > cannon > small) and, where we have it, the server volume (0–1,
 *  which also carries distance) or a debris count. Bigger explosions linger longer and weigh more in the low end. */
export type ExplosionKind = "ship" | "cannon" | "small";
export const EXPLOSION_TAIL: Record<ExplosionKind, { minSec: number; maxSec: number; lowHz: number; gain: number }> = {
  ship: { minSec: 4, maxSec: 6, lowHz: 85, gain: 0.55 }, cannon: { minSec: 2, maxSec: 3, lowHz: 150, gain: 0.32 }, small: { minSec: 0.12, maxSec: 0.22, lowHz: 320, gain: 0.16 } };
export function explosionSize(kind: ExplosionKind, level = 1) {
  const k = EXPLOSION_TAIL[kind] ?? EXPLOSION_TAIL.small, v = Math.min(1, Math.max(0, isFinite(level) ? level : 1));
  return { tailSec: k.minSec + (k.maxSec - k.minSec) * v, lowHz: k.lowHz * (1.15 - 0.3 * v), gain: k.gain * (0.5 + 0.5 * v) };
}
/** Stereo position for a server sound event. PKT_AUDIO carries only a volume: classic sound_play_sensors gives
 *  100 * (1 - max(|dx|, |dy|) / range) (min 10), range = 15 blocks (more with sensors). So the volume gives the distance, and the
 *  on-screen object of the right kind at about that distance is the source. Returns -1 (left) .. 1 (right); 0 when unsure. */
export const SOUND_RANGE = 15 * 35;
export function serverEventPan(name: string, vol: number, f: Pick<Frame, "self" | "ships" | "mines" | "missiles"> | null,
  prev: Pick<Frame, "ships"> | null, cannons: { x: number; y: number }[] = [], mapW = 0, mapH = 0): number {
  const s = f?.self; if (!s || vol >= 95) return 0;   // at our ship (or we can't tell)
  const d = (100 - vol) / 100 * SOUND_RANGE, w = (dx: number) => (mapW > 0 ? dx - mapW * Math.round(dx / mapW) : dx), wy = (dy: number) => (mapH > 0 ? dy - mapH * Math.round(dy / mapH) : dy);
  const ships = f!.ships.filter(o => Math.hypot(o.x - s.x, o.y - s.y) > 8);
  let cand: { x: number; y: number }[];
  if (name === "player_explosion") { const now = new Set(f!.ships.map(o => o.id)); cand = (prev?.ships ?? []).filter(o => !now.has(o.id)); if (!cand.length) cand = ships; }
  else if (name.startsWith("cannon_") || name === "player_hit_cannonfire") cand = cannons;
  else if (/mine|object_explosion|asteroid/.test(name)) cand = [...f!.mines, ...f!.missiles];
  else cand = name === "player_hit_cannon" ? [...ships, ...cannons] : ships;
  let best: { x: number; y: number } | null = null, err = 1e9;
  for (const o of cand) { const e = Math.abs(Math.max(Math.abs(w(o.x - s.x)), Math.abs(wy(o.y - s.y))) - d); if (e < err) { err = e; best = o; } }
  if (!best || err > 90) return 0;
  return Math.max(-1, Math.min(1, w(best.x - s.x) / ((s.viewW || 1024) / 2))) * 0.85;
}
/** Frame-diff tokens a server that sends PKT_AUDIO already covers: once it has, these heuristics are retired for the connection. */
export const SERVER_COVERED_TOKENS = ["weapon.fire", "ship.explode", "ship.wall_hit"];
/** Alternate server and client cues for the same physical event share a dedup key. */
export const DEDUP_KEY: Record<string, string> = { "explode.cannon": "ship.explode", "explode.small": "ship.explode", "ship.bounce": "ship.wall_hit" };
/** PKT_AUDIO volume (0–100) → a [0, 1] per-play gain scale. */
export const legacyAudioScale = (vol: number) => Math.min(1, Math.max(0, vol / 100)) || 0;
/** Client-side combat SFX from Frame deltas (servers without PKT_AUDIO), deduped against server PKT_AUDIO. Priority order: */
export const COMBAT_TOKENS = ["ship.explode", "ship.wall_hit", "ship.shield", "weapon.fire", "item.pickup"];
export const MAX_COMBAT_TOKENS_PER_FRAME = 3;
export const PKT_AUDIO_DEDUP_MS = 200;   // a server and a derived play of one token this close together are one event
/** Minimum gap between derived plays per token (on top of the pack's cooldownMs). Thrust is a continuous voice, not a token. */
export const COMBAT_MIN_INTERVAL_MS: Record<string, number> = { "ship.explode": 500, "ship.wall_hit": 150, "ship.shield": 250, "weapon.fire": 60, "item.pickup": 80 };
// px radius counting as "near self"; |dv| px/frame that only a bounce causes; position jump = respawn/warp; sparks in a burst
const NEAR = 160, WALL_DV = 6, TELEPORT = 100;
const SHIP_CONTACT_COOLDOWN_MS = 400;
const SHIP_CONTACT_HALF_GAIN = 18;
// pickup: an item.pickup queued by onPickup, consumed (capped + gated with the rest) by the next deriveCombatSignals
// serverAudio: this server has sent PKT_AUDIO since the last reset, so SERVER_COVERED_TOKENS come from it only
export type CombatSfxState = {
  seeded: boolean; derived: Record<string, number>; server: Record<string, number>;
  pickup?: boolean; pickupAt?: number; pickupPending?: boolean; serverAudio?: boolean;
  shipContactAt?: number; pendingShipContact?: { token: string; at: number };
};
/** After an item pickup only the pickup cue plays for this long: the pickup frame (and the next few) can also trip the
 *  shot / wall-hit / explosion detectors, which was heard as a "shot/thump" on top of the blip. */
export const PICKUP_QUIET_MS = 250;
export const createCombatSfxState = (): CombatSfxState => ({ seeded: false, derived: {}, server: {} });
/** Shared dedup gate (records into `st`). Server play of T: recorded, dropped if derived T played within PKT_AUDIO_DEDUP_MS.
 *  Derived T: dropped before the first post-reset frame, inside its min interval, or if the server played T within the window. */
export function combatGate(st: CombatSfxState, token: string | null, nowMs: number, from: "server" | "derived"): token is string {
  if (from === "server") st.serverAudio = true;   // any PKT_AUDIO, mapped or not: this server reports sound events
  if (!token) return false;   // unmapped PKT_AUDIO: ignored, dedup state untouched
  const base = baseToken(token);
  if (base !== "item.pickup" && (st.pickupPending || (st.pickupAt !== undefined && nowMs - st.pickupAt < PICKUP_QUIET_MS))) {   // pickup: only the blip
    (from === "server" ? st.server : st.derived)[DEDUP_KEY[base] ?? base] = nowMs; return false;   // remembered, so its dedup partner cannot play right after the window
  }
  const key = DEDUP_KEY[base] ?? base, since = (m: Record<string, number>) => nowMs - (m[key] ?? -1e9);
  if (from === "server") { st.server[key] = nowMs; return since(st.derived) >= PKT_AUDIO_DEDUP_MS; }
  if (!st.seeded || since(st.derived) < (COMBAT_MIN_INTERVAL_MS[token] ?? 0) || since(st.server) < PKT_AUDIO_DEDUP_MS) return false;
  st.derived[token] = nowMs; return true;
}
function shipContactGain(previous: Frame | null, current: Frame | null) {
  const before = previous?.self, after = current?.self;
  if (!before || !after || Math.hypot(after.x - before.x, after.y - before.y) > TELEPORT) return 0;
  const speedChange = Math.hypot(after.vx - before.vx, after.vy - before.vy);
  return speedChange > WALL_DV ? speedChange / (speedChange + SHIP_CONTACT_HALF_GAIN) : 0;
}
function gateShipContact(st: CombatSfxState, token: string, nowMs: number, from: "server" | "derived") {
  if (nowMs - (st.shipContactAt ?? -Infinity) < SHIP_CONTACT_COOLDOWN_MS) return false;
  if (!combatGate(st, from === "derived" ? "ship.wall_hit" : token, nowMs, from)) return false;
  st.shipContactAt = nowMs;
  return true;
}
/** Classic audio packets carry volume and no sender ID. Process full-volume wall contact against our own frames.
 *  Undefined leaves the normal server audio path in charge; null consumes the packet silently or defers it. */
export function serverShipContact(st: CombatSfxState, name: string, volume: number, token: string | null, previous: Frame | null, current: Frame | null, nowMs: number) {
  if (volume < 100 || (name !== "player_bounced" && name !== "player_hit_wall")) return undefined;
  st.serverAudio = true;
  if (!token) return null;
  const cue = baseToken(token) === "ship.wall_hit" ? "ship.bounce" : token;
  const scale = current && nowMs - current.recvAt < PKT_AUDIO_DEDUP_MS
    ? shipContactGain(previous, current)
    : 0;
  if (scale > 0) return gateShipContact(st, cue, nowMs, "server") ? { token: cue, scale } : null;
  // A packet can precede the frame containing the impact. Check it once at the next frame.
  st.pendingShipContact = { token: cue, at: nowMs };
  return null;
}
/** Near-self points; fastshot/debris pts are byte offsets in 256 px areas of the view (origin = self - view/2).
 *  Fastshot types carry a DEBRIS_TYPES team offset (as in render.ts); pass `teamOff` to strip it. */
function nearPts(s: Self, list: { type: number; pts: Uint8Array }[], teamOff = 0) {
  const vw = s.viewW || 1024, vh = s.viewH || 1024, xa = (vw + 255) >> 8, areas = xa * ((vh + 255) >> 8); let n = 0;
  for (const d of list) { const a = (teamOff && d.type >= teamOff ? d.type - teamOff : d.type) % areas;
    for (let j = 0; j < d.pts.length; j += 2) if (Math.hypot((a % xa) * 256 + d.pts[j] - vw / 2, Math.floor(a / xa) * 256 + d.pts[j + 1] - vh / 2) < NEAR) n++; }
  return n;
}
function combatCounts(f: Frame, selfId: number) {
  const s = f.self; if (!s) return null;
  const me = f.ships.find(o => o.id === selfId), near = (o: { x: number; y: number }) => Math.hypot(o.x - s.x, o.y - s.y) < NEAR;
  return { shots: nearPts(s, f.fastshots, DEBRIS_TYPES) + f.missiles.filter(near).length + f.lasers.filter(near).length,
    debris: nearPts(s, f.debris), wreck: f.wreckage.filter(near).length, shield: !!me && (me.shield || me.eshield) };
}
/** Frame delta -> combat tokens (priority-ordered, capped, gated). No prev frame / first frame after reset: baseline, emits nothing. */
export function deriveCombatSignals(prev: Frame | null, curr: Frame, selfId: number, state: CombatSfxState, nowMs: number) {
  const st: CombatSfxState = { seeded: true, derived: { ...state.derived }, server: { ...state.server } }, tokens: { token: string; scale?: number }[] = [];
  if (state.pickupAt !== undefined) st.pickupAt = state.pickupAt;
  if (state.pickupPending) st.pickupPending = true;
  if (state.serverAudio) st.serverAudio = true;
  if (state.shipContactAt !== undefined) st.shipContactAt = state.shipContactAt;
  if (!prev || !state.seeded) return { state: st, tokens };
  if (state.pickup || state.pickupPending) { st.pickupAt = nowMs; delete st.pickupPending; }
  const p = prev.self, s = curr.self, a = combatCounts(prev, selfId), b = combatCounts(curr, selfId);
  const exploded = (!!p && !s) || (!!a && !!b && b.wreck > a.wreck);
  const impactGain = shipContactGain(prev, curr);
  const want: Record<string, boolean> = {
    // death edge, or a new wreck near us
    "ship.explode": exploded,   // death or a new wreck near us. NOT a spark-count burst: our own thrust exhaust is sparks, and it crossed the threshold ~0.1 s after every thrust press
    // damage counter rose, or a velocity snap without a position jump (respawn / wormhole jumps excluded)
    // ...but not on a frame that also explodes: a death / nearby blast jolts our velocity, and the wall-hit thud on top of
    // ship.explode made explosions sound short and high-pitched (logged on the local 4.5.5 server: both fired on the same frame)
    "ship.wall_hit": !exploded && (curr.damaged > prev.damaged || impactGain > 0),
    "ship.shield": !!a && !!b && b.shield && !a.shield,
    "weapon.fire": !!a && !!b && b.shots > a.shots,   // more shots near us: our muzzle (distant enemy fire is out of range)
    "item.pickup": !!state.pickup };   // queued by onPickup; consumed this frame whether or not it wins a slot
  if (state.pickup) {   // a pickup plays only its own cue
    if (combatGate(st, "item.pickup", nowMs, "derived")) tokens.push({ token: "item.pickup" });
    return { state: st, tokens };
  }
  const quiet = st.pickupAt !== undefined && nowMs - st.pickupAt < PICKUP_QUIET_MS;
  for (const token of COMBAT_TOKENS) {
    if (!want[token] || quiet || tokens.length >= MAX_COMBAT_TOKENS_PER_FRAME) continue;
    if (token === "ship.wall_hit" && impactGain > 0) {
      const pending = state.pendingShipContact;
      if (pending && nowMs - pending.at < PKT_AUDIO_DEDUP_MS) {
        if (gateShipContact(st, pending.token, nowMs, "server")) tokens.push({ token: pending.token, scale: impactGain });
      } else if (!st.serverAudio && gateShipContact(st, "ship.bounce", nowMs, "derived")) {
        tokens.push({ token: "ship.bounce", scale: impactGain });
      }
    } else if (!(st.serverAudio && SERVER_COVERED_TOKENS.includes(token)) && combatGate(st, token, nowMs, "derived")) {
      tokens.push({ token });
    }
  }
  return { state: st, tokens };
}
/** Ogg Opus plays everywhere except Safari/WebKit; those get the `.mp3` twin of every `.ogg` asset. Headless (no Audio): keep ogg. */
export function opusSupported(): boolean {
  try { const A = (globalThis as any).Audio; return !A || !!new A().canPlayType('audio/ogg; codecs="opus"'); } catch { return true; }
}
export const assetName = (src: string, opus: boolean) => opus ? src : src.replace(/\.ogg$/i, ".mp3");

/** Once-only lazy loader: nothing runs until the first call; a failed load can be retried. */
export function lazyOnce<T>(load: () => Promise<T>) { let p: Promise<T> | null = null; return () => (p ??= load().catch(e => { p = null; throw e; })); }
/** Audio assets sit beside the bundle, so `/join/app.js` → `/join/audio/` and `/app.js` → `/audio/`. */
export const audioBaseUrl = (scriptUrl: string) => new URL("audio/", scriptUrl).href;

/** Mixer priorities: when MAX_VOICES one-shots are playing, a new sound may replace the lowest-priority (then oldest) voice at or below
 *  its own priority; otherwise it is dropped. Packs can override per token with `priority`. */
export const TOKEN_PRIORITY: Record<string, number> = { "ship.explode": 5, "explode.cannon": 4, "item.pickup": 4, "ship.wall_hit": 3, "ship.shield": 3,
  "explode.small": 2, "weapon.fire": 2, "item.bounce": 1 };
export const tokenPriority = (name: string, tok: Pick<AudioToken, "priority" | "bus">) => tok.priority ?? TOKEN_PRIORITY[baseToken(name)] ?? (tok.bus === "hud" ? 4 : 2);
export const DEFAULT_MAX_VOICES_PER_TOKEN = 4;
export type LiveVoice = { name: string; prio: number; t: number };
/** -1: play (a free slot); >= 0: steal that voice first; -2: drop the new sound. Per-token cap first (steal the oldest of the same
 *  token), then the global cap (steal the lowest priority <= the new one, oldest first). */
export function chooseVoice(live: LiveVoice[], name: string, prio: number, perToken: number, max: number): number {
  let oldestSame = -1, same = 0;
  live.forEach((v, i) => { if (v.name === name) { same++; if (oldestSame < 0 || v.t < live[oldestSame].t) oldestSame = i; } });
  if (same >= perToken) return oldestSame;
  if (live.length < max) return -1;
  let best = -1;
  live.forEach((v, i) => { if (v.prio <= prio && (best < 0 || v.prio < live[best].prio || (v.prio === live[best].prio && v.t < live[best].t))) best = i; });
  return best >= 0 ? best : -2;
}
/** Ducking under big explosions: the other effects and the engine bus dip to this level and recover. */
export const DUCK_LEVEL: Partial<Record<ExplosionKind, number>> = { ship: 0.45, cannon: 0.72 };

/** Spark crackle: sparks touching a wall near us this frame (debris points within 8 px of a solid block), excluding the area around
 *  our own ship while we thrust (our exhaust). Positions are world coordinates from the area-encoded PKT_DEBRIS points. */
export const CRACKLE_EXHAUST_R = 110;
export function sparkWallHits(f: Pick<Frame, "self" | "debris">, solid: (x: number, y: number) => boolean, thrusting: boolean): number {
  const s = f.self; if (!s) return 0;
  const vw = s.viewW || 1024, vh = s.viewH || 768, ox = s.x - Math.floor(vw / 2), oy = s.y - Math.floor(vh / 2);
  const xa = (vw + 255) >> 8, ya = (vh + 255) >> 8, areas = xa * ya; let n = 0;
  for (const d of f.debris) {
    const area = d.type % areas, ax = ox + (area % xa) * 256, ay = oy + (Math.floor(area / xa) % ya) * 256;
    for (let j = 0; j < d.pts.length; j += 2) {
      const x = ax + d.pts[j], y = ay + d.pts[j + 1];
      if (thrusting && Math.hypot(x - s.x, y - s.y) < CRACKLE_EXHAUST_R) continue;
      if (solid(x, y) || solid(x + 8, y) || solid(x - 8, y) || solid(x, y + 8) || solid(x, y - 8)) n++;
      if (n >= 400) return n;
    }
  }
  return n;
}
/** Smoothed, capped crackle level in [0, 1]: fast-ish attack, slower release; CRACKLE_FULL wall sparks = full density. */
export const CRACKLE_FULL = 60;
export function crackleLevel(prev: number, hits: number): number {
  const target = Math.pow(Math.min(1, Math.max(0, hits) / CRACKLE_FULL), 0.6);
  const l = prev + (target - prev) * (target > prev ? 0.3 : 0.1);
  return l < 0.005 ? 0 : Math.min(1, l);
}
/** One-shot sparse crackle grains (2-6 ms decaying high-passed noise clicks), loopable because the grains are sparse. */
export function crackleGrains(out: Float32Array, sampleRate = 48000, rate = 240, rnd: () => number = Math.random) {
  const L = out.length; out.fill(0); const n = Math.round(rate * L / sampleRate);
  for (let k = 0; k < n; k++) {
    const at = Math.floor(rnd() * L), len = Math.floor(sampleRate * (0.002 + rnd() * 0.004)), amp = 0.25 + rnd() * 0.75; let prev = 0;
    for (let i = 0; i < len && at + i < L; i++) { const w = rnd() * 2 - 1, hp = w - prev; prev = w; out[at + i] += amp * hp * Math.exp(-i / (len / 3)); }
  }
  let peak = 1e-9; for (let i = 0; i < L; i++) peak = Math.max(peak, Math.abs(out[i])); for (let i = 0; i < L; i++) out[i] /= peak;
  return out;
}

/** Web Audio playback: master ← world/HUD buses, snapshots, looping stems, round-robin + jitter, synth fallback. */
export class AudioEngine {
  ctx: AudioContext | null = null; pack: AudioPackManifest | null = null; snapshot = "normal";
  private master?: GainNode; private buses: Record<string, GainNode> = {}; private stemBus?: GainNode;
  private buffers = new Map<string, AudioBuffer | null>(); private rr = new Map<string, number>();
  protected readonly loading = new Map<string, Promise<AudioBuffer | null>>();
  protected readonly last = new Map<string, number>();
  private stems: AudioBufferSourceNode[] = []; private stemGen = 0;   // bumped on every stop: late loads must not start
  private voices = new Set<AudioScheduledSourceNode>(); private thrustVoice: { gain: GainNode; nodes: AudioNode[]; sample?: boolean; target: number } | null = null;
  private thrustTail: { voice: { gain: GainNode; nodes: AudioNode[]; sample?: boolean; target: number }; timer: ReturnType<typeof setTimeout> } | null = null;   // released voice still fading out: a re-press resumes it
  private thrustWanted = false;
  private beam: { gain: GainNode; nodes: AudioNode[]; src: AudioScheduledSourceNode; sample: boolean; level: number } | null = null;
  private beamWanted: BeamLevel = { active: false, own: false, level: 0 }; private beamTail: ReturnType<typeof setTimeout> | null = null;
  private beamStarts = 0; beamActive() { return this.beam !== null; } beamStartCount() { return this.beamStarts; }
  opus = opusSupported();   // false → fetch the .mp3 twin of every .ogg
  constructor(public prefs: AudioPrefs, private base = audioBaseUrl(globalThis.location?.href ?? "http://localhost/")) {}
  resolveAssetUrl(src: string, pack = this.pack) { const u = new URL(`${pack?.id}/${assetName(src, this.opus)}`, this.base); if (this.assetVersion) u.searchParams.set("v", this.assetVersion); return u.href; }
  /** Cache-busting tag (the client version) appended to pack asset URLs: audio files keep their names across releases. */
  assetVersion = AUDIO_ASSET_VERSION;
  /** Call from a user gesture: browsers only start audio after one. */
  unlock() {
    if (!this.prefs.enabled) return;   // opt-in: nothing constructs an AudioContext until the pilot enables effects
    const AC = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
    if (!this.ctx && AC) {
      const c = this.ctx = new AC() as AudioContext; this.master = c.createGain(); this.master.connect(c.destination);
      // central mixer: category buses → master; world → (duck) → effects, hud → ui, thrust/tractor → (duck) → engine, crackle → texture
      for (const k of ["effects", "ui", "engine", "texture"]) { const g = c.createGain(); g.connect(this.master); this.cats[k] = g; }
      this.duckFx = c.createGain(); this.duckFx.connect(this.cats.effects); this.duckEng = c.createGain(); this.duckEng.connect(this.cats.engine);
      for (const b of ["world", "hud", "stem"]) { const g = c.createGain(); g.connect(b === "world" ? this.duckFx : b === "hud" ? this.cats.ui : this.master); this.buses[b] = g; }
      this.stemBus = this.buses.stem; this.setPrefs(this.prefs); this.setSnapshot(this.snapshot); if (this.pack) this.load();
      this.startThrustIfReady();
    }
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }
  setPrefs(p: AudioPrefs) {
    const wasEnabled = this.prefs.enabled; this.prefs = p;
    if (!p.enabled) { if (wasEnabled) this.shutdown(); else { this.stopThrust(false); this.stopBeam(false); } return; }
    if (this.master) this.master.gain.value = p.muted ? 0 : p.volume;
    this.applyMix();
    if (p.muted) { this.stopThrust(); this.stopBeam(false); this.stopCrackle(); } else { this.startThrustIfReady(); this.startBeamIfReady(); }
  }
  /** Settings "Test" button: one short sample at the current volume (call from a user gesture). False when nothing can be heard (off, muted, no pack yet). */
  preview(): boolean {
    if (!this.prefs.enabled || this.prefs.muted || !this.pack) return false;
    this.unlock(); const name = this.pack.tokens["weapon.fire"] ? "weapon.fire" : "item.pickup";
    if (!this.pack.tokens[name] || !this.ctx) return false;
    this.last.delete(name); this.play(name); return true;
  }
  setPack(pack: AudioPackManifest | null) { this.stopStems(); this.pack = pack; this.setSnapshot(this.snapshot); this.load(); }
  stopStems() { for (const s of this.stems) { try { s.stop(); } catch {} s.disconnect(); } this.stems = []; this.stemGen++; }
  /** Local thrusting state → one continuous engine voice; never the 3-token combat cap or the dedup gate. */
  setThrust(on: boolean) { this.thrustWanted = on; if (on) this.startThrustIfReady(); else this.stopThrust(); }
  thrustActive() { return this.thrustVoice !== null; }
  /** Attack of the engine voice (s): a smooth swell, no transient. */ private static readonly THRUST_ATTACK_S = 0.16;
  /** Release of the engine voice (s). */
  private static readonly THRUST_RELEASE_S = 0.14;
  private startThrustIfReady() {
    if (this.thrustVoice || !this.thrustWanted || !this.prefs.enabled || this.prefs.muted) return;
    const c = this.ctx, out = this.duckEng ?? this.buses.world; if (!c || !out) return;
    const tok = this.pack?.tokens["ship.thrust"], loop = tok?.srcs.length ? this.buffers.get(this.resolveAssetUrl(tok.srcs[0])) : null;
    const tail = this.thrustTail;
    if (tail && (!loop || tail.voice.sample)) {   // pressed again while the last voice is still fading out: bring that same voice back up
      clearTimeout(tail.timer); this.thrustTail = null; this.thrustVoice = tail.voice;
      const g = tail.voice.gain.gain, t = c.currentTime;
      try { g.cancelScheduledValues(t); g.setValueAtTime(Math.max(0, g.value), t); g.linearRampToValueAtTime(tail.voice.target, t + AudioEngine.THRUST_ATTACK_S); } catch {}
      return;
    }
    if (tail) this.endTail();   // the decoded loop replaces a fading synth voice
    if (loop) {   // pack sample: the seamless engine loop through one gain ramp
      const t0 = c.currentTime, g = c.createGain(), src = c.createBufferSource(), target = tok?.gain ?? 0.55;
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(target, t0 + AudioEngine.THRUST_ATTACK_S); g.connect(out);
      src.buffer = loop; src.loop = true; src.connect(g); this.thrustVoice = { gain: g, nodes: [src], sample: true, target };
      try { src.start(t0); } catch {}
      return;
    }
    // Fallback until the pack loop decodes (or if it never does): a rocket-style roar, i.e. brown-ish noise through a ~600 Hz lowpass
    // whose cutoff breathes slowly. No oscillator is heard directly: a sawtooth/square at 70-100 Hz is exactly the buzz we avoid.
    const t = c.currentTime, gain = c.createGain(), lp = c.createBiquadFilter(), hp = c.createBiquadFilter(), noise = c.createBufferSource();
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(0.55, t + AudioEngine.THRUST_ATTACK_S); gain.connect(out);
    hp.type = "highpass"; hp.frequency.value = 70; hp.connect(gain);
    lp.type = "lowpass"; lp.frequency.value = 600; lp.Q.value = 0.5; lp.connect(hp);
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * 3), c.sampleRate); roarNoise(buf.getChannelData(0), c.sampleRate);
    noise.buffer = buf; noise.loop = true; noise.connect(lp);
    // steady cutoff: the old 0.37 Hz cutoff sweep made the fallback roar swell like waves
    this.thrustVoice = { gain, nodes: [noise, lp, hp], target: 0.55 };
    try { noise.start(t); } catch {}
  }
  private static endVoice(v: { nodes: AudioNode[] }) { for (const n of v.nodes) { try { (n as AudioScheduledSourceNode).stop?.(); } catch {} try { n.disconnect(); } catch {} } }
  private endTail() { const t = this.thrustTail; if (!t) return; clearTimeout(t.timer); this.thrustTail = null; AudioEngine.endVoice(t.voice); }
  /** The loop file finished decoding while a synth voice was already droning: swap to the sample. */
  private upgradeThrust() { if (this.thrustVoice && !this.thrustVoice.sample && this.thrustWanted) { this.stopThrust(false); this.startThrustIfReady(); } else if (!this.thrustVoice && this.thrustTail && !this.thrustTail.voice.sample && this.thrustWanted) { this.endTail(); this.startThrustIfReady(); } }
  private stopThrust(fade = true) {
    const v = this.thrustVoice, c = this.ctx; if (!v) { if (!fade) this.endTail(); return; }
    this.thrustVoice = null;
    if (!c || !fade) { this.endTail(); AudioEngine.endVoice(v); return; }
    this.endTail();   // at most one fading voice
    const t = c.currentTime, g = v.gain.gain;
    try { g.cancelScheduledValues(t); g.setValueAtTime(Math.max(0, g.value), t); g.linearRampToValueAtTime(0, t + AudioEngine.THRUST_RELEASE_S); } catch {}
    const tail = { voice: v, timer: setTimeout(() => { if (this.thrustTail === tail) { this.thrustTail = null; AudioEngine.endVoice(v); } }, (AudioEngine.THRUST_RELEASE_S + 0.06) * 1000) };
    this.thrustTail = tail;
  }
  /** Runtime disable: silence every voice, close the context, and stay off until the pilot enables effects again. */
  private shutdown() {
    this.stopThrust(false); this.stopBeam(false); this.stopStems(); this.stopCrackle();
    for (const v of [...this.voices]) { try { v.stop(); } catch {} try { v.disconnect(); } catch {} }
    this.voices.clear();
    const c = this.ctx; this.ctx = null; this.master = undefined; this.buses = {}; this.stemBus = undefined; this.rumbles = []; this.explosions = []; this.rumbleBuf = null; this.debrisBuf = null;
    this.cats = {}; this.duckFx = undefined; this.duckEng = undefined; this.live = []; this.crackleBuf = null; this.crackleLvl = 0; this.duckUntil = 0; this.duckDepth = 1;
    if (c && c.state !== "closed") { try { void c.close(); } catch {} }
  }
  /** Explosions: at most MAX_EXPLOSION_VOICES overlap; each new one ducks the older ones so a pile-up does not mask everything. */
  private explosions: { src: AudioScheduledSourceNode; duck: GainNode }[] = [];
  private static readonly MAX_EXPLOSION_VOICES = 3;
  /** At most MAX_RUMBLES explosion tails overlap, and a new one ducks the older ones. */
  private rumbles: { src: AudioBufferSourceNode; duck: GainNode }[] = []; private rumbleBuf: AudioBuffer | null = null;
  private debrisBuf: AudioBuffer | null = null;
  static readonly MAX_RUMBLES = 2;
  // ---- central mixer ----
  private cats: Record<string, GainNode> = {}; private duckFx?: GainNode; private duckEng?: GainNode;
  private live: (LiveVoice & { src: AudioScheduledSourceNode; g: GainNode })[] = []; dropped = 0;
  static readonly MAX_VOICES = 20;
  liveVoices() { return this.live.map(v => v.name); }
  catGain(k: string) { return this.cats[k]?.gain.value; }
  private applyMix() {
    const m = clampMix(this.prefs.mix), t = this.ctx?.currentTime ?? 0;
    for (const [k, v] of [["effects", m.effects], ["ui", m.ui], ["engine", m.engine], ["texture", m.engine]] as const) {
      const g = this.cats[k]?.gain; if (!g) continue; try { g.setTargetAtTime(v, t, 0.03); } catch { g.value = v; } }
  }
  private register(src: AudioScheduledSourceNode, g: GainNode, name: string, prio: number, t: number) {
    const v = { src, g, name, prio, t }; this.live.push(v);
    src.addEventListener?.("ended", () => { const i = this.live.indexOf(v); if (i >= 0) this.live.splice(i, 1); });
  }
  private steal(i: number) {
    const c = this.ctx, v = this.live.splice(i, 1)[0]; if (!c || !v) return;
    try { v.g.gain.cancelScheduledValues(c.currentTime); v.g.gain.setTargetAtTime(0, c.currentTime, 0.01); v.src.stop(c.currentTime + 0.05); } catch {}
  }
  private duckUntil = 0; private duckDepth = 1;
  /** Dip the other effects and the engine bus under a big explosion, then recover; a shallower duck never cuts a deeper one short. */
  private duckFor(kind: ExplosionKind) {
    const c = this.ctx, lvl = DUCK_LEVEL[kind]; if (!c || lvl == null) return;
    const t = c.currentTime, now = t < this.duckUntil ? this.duckDepth : 1 - (1 - this.duckDepth) * Math.exp(-(t - this.duckUntil) / 0.5);
    if (lvl > now) return;   // shallower than where the bus is now (holding, or still recovering from a deeper duck); an equal one extends the hold
    this.duckDepth = lvl; this.duckUntil = t + 0.4;
    for (const d of [this.duckFx, this.duckEng]) { if (!d) continue; try { d.gain.cancelScheduledValues(t); d.gain.setTargetAtTime(lvl, t, 0.02); d.gain.setTargetAtTime(1, t + 0.4, 0.5); } catch { d.gain.value = lvl; } }
  }
  // ---- spark crackle (texture bus) ----
  private crackle: { src: AudioBufferSourceNode; g: GainNode } | null = null; private crackleBuf: AudioBuffer | null = null; private crackleLvl = 0; private crackleIdleAt = 0;
  static readonly CRACKLE_GAIN = 0.14;
  crackleActive() { return this.crackle !== null; }
  /** Per frame: number of nearby spark wall hits (sparkWallHits). Smoothed, capped and quiet; starts/stops its loop as needed. */
  setCrackle(hits: number) {
    this.crackleLvl = crackleLevel(this.crackleLvl, hits);
    const c = this.ctx, l = this.crackleLvl; if (!c || !this.prefs.enabled || this.prefs.muted) return;
    if (!this.crackle && l > 0.02) {
      const out = this.cats.texture; if (!out) return;
      if (!this.crackleBuf) { this.crackleBuf = c.createBuffer(1, Math.floor(c.sampleRate * 2), c.sampleRate); crackleGrains(this.crackleBuf.getChannelData(0), c.sampleRate); }
      const src = c.createBufferSource(), g = c.createGain(); src.buffer = this.crackleBuf; src.loop = true; g.gain.value = 0;
      src.connect(g); g.connect(out); try { src.start(); } catch {} this.crackle = { src, g };
    }
    const v = this.crackle; if (!v) return;
    const t = c.currentTime; try { v.g.gain.setTargetAtTime(l * AudioEngine.CRACKLE_GAIN, t, 0.08); v.src.playbackRate.setTargetAtTime(0.7 + 0.8 * l, t, 0.1); } catch { v.g.gain.value = l * AudioEngine.CRACKLE_GAIN; }
    if (l > 0) this.crackleIdleAt = 0; else if (!this.crackleIdleAt) this.crackleIdleAt = performance.now(); else if (performance.now() - this.crackleIdleAt > 1500) this.stopCrackle();
  }
  /** Leave / map change: silence the crackle and forget its level. */
  resetCrackle() { this.crackleLvl = 0; this.stopCrackle(); }
  private stopCrackle() { const v = this.crackle; this.crackle = null; this.crackleIdleAt = 0; if (!v) return; try { v.src.stop(); } catch {} try { v.src.disconnect(); v.g.disconnect(); } catch {} }
  rumbleCount() { return this.rumbles.length; }
  /** A gain whose connect() goes through a StereoPannerNode first; returns the same GainNode, so callers stay unchanged. */
  private static panned(c: AudioContext, g: GainNode, pan: number) {
    const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p);
    const conn = p.connect.bind(p) as (d: AudioNode) => AudioNode; (g as any).connect = (d: AudioNode) => conn(d); (g as any).panner = p; return g;
  }
  private explosionTail(kind: ExplosionKind, scale: number, pan: number) {
    const c = this.ctx; if (!c) return; const bus = this.cats.effects ?? this.buses.world; if (!bus) return;
    const sz = explosionSize(kind, scale);
    const t = c.currentTime, src = c.createBufferSource(), filter = c.createBiquadFilter(), g = c.createGain(), duck = c.createGain();
    let releaseSec = 0.45;
    filter.Q.value = 0.7;
    g.gain.setValueAtTime(1e-4, t);
    if (kind !== "ship") {
      if (!this.debrisBuf) {
        this.debrisBuf = c.createBuffer(1, c.sampleRate * EXPLOSION_TAIL.cannon.maxSec, c.sampleRate);
        crackleGrains(this.debrisBuf.getChannelData(0), c.sampleRate, 34);
      }
      src.buffer = this.debrisBuf;
      filter.type = "bandpass";
      filter.frequency.value = 4_200;
      const cannon = kind === "cannon";
      releaseSec = cannon ? 0.3 : 0;
      g.gain.linearRampToValueAtTime(sz.gain * (cannon ? 2.25 : 0.65), t + (cannon ? 0.15 : 0.02));
      g.gain.exponentialRampToValueAtTime(0.01, t + sz.tailSec - (cannon ? 0.12 : 0.025));
      g.gain.linearRampToValueAtTime(0, t + sz.tailSec);
    } else {
      if (!this.rumbleBuf) {
        this.rumbleBuf = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
        roarNoise(this.rumbleBuf.getChannelData(0), c.sampleRate);
      }
      src.buffer = this.rumbleBuf;
      src.loop = true;
      filter.type = "lowpass";
      filter.frequency.value = sz.lowHz;
      g.gain.linearRampToValueAtTime(sz.gain, t + 0.15);
      // Keep the legacy rumble audible through its size-scaled duration, then fade out.
      const decay = Math.max(0.05, (sz.tailSec - 0.15) / 3.2);
      const fadeStart = t + sz.tailSec;
      g.gain.setTargetAtTime(0, t + 0.15, decay);
      g.gain.setValueAtTime(sz.gain * Math.exp(-(sz.tailSec - 0.15) / decay), fadeStart);
      g.gain.linearRampToValueAtTime(0, fadeStart + 0.4);
      filter.frequency.setValueAtTime(sz.lowHz * 1.6, t);
      filter.frequency.setTargetAtTime(sz.lowHz * 0.6, t + 0.1, sz.tailSec / 3);
    }
    src.connect(filter); filter.connect(g); g.connect(duck);
    if (pan && (c as any).createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; duck.connect(p); p.connect(bus); } else duck.connect(bus);
    this.track(src);
    const live = this.rumbles;
    while (live.length >= AudioEngine.MAX_RUMBLES) { const old = live.shift()!; try { old.duck.gain.setTargetAtTime(0, t, 0.08); old.src.stop(t + 0.5); } catch {} }
    live.forEach(v => { try { v.duck.gain.setTargetAtTime(0.4, t, 0.1); } catch {} });
    const me = { src, duck }; live.push(me);
    src.addEventListener?.("ended", () => { const k = live.indexOf(me); if (k >= 0) live.splice(k, 1); });
    src.start(t); src.stop(t + sz.tailSec + releaseSec);
  }
  private limitExplosions(src: AudioScheduledSourceNode, duck: GainNode) {
    const c = this.ctx; if (!c) return;
    const live = this.explosions;
    while (live.length >= AudioEngine.MAX_EXPLOSION_VOICES) { const old = live.shift()!; try { old.duck.gain.cancelScheduledValues(c.currentTime); old.duck.gain.setTargetAtTime(0, c.currentTime, 0.03); old.src.stop(c.currentTime + 0.15); } catch {} }
    live.forEach((v, i) => {   // older voices step down: newest overlap -> 0.7x, the one before -> 0.5x (a separate duck gain, so a voice's own decay envelope is untouched)
      const f = live.length - i === 1 ? 0.7 : 0.5;
      try { v.duck.gain.setTargetAtTime(f, c.currentTime, 0.04); } catch {}
    });
    const me = { src, duck }; live.push(me);
    src.addEventListener?.("ended", () => { const k = live.indexOf(me); if (k >= 0) live.splice(k, 1); });
  }
  private track(v: AudioScheduledSourceNode) {
    this.voices.add(v); v.onended = () => { this.voices.delete(v); try { v.disconnect(); } catch {} };
  }
  /** Tractor/pressor beam state for this frame (from beamLevel). Starts the looping buzz when a beam appears, follows its level,
   *  and stops it BEAM_HOLD_MS after the last frame that showed a beam (bridges single dropped frames without a restart). */
  setBeam(b: BeamLevel) {
    this.beamWanted = b;
    if (b.active) {
      if (this.beamTail) { clearTimeout(this.beamTail); this.beamTail = null; }
      if (!this.beam) this.startBeamIfReady(); else this.rampBeam(b.level);
    } else if (this.beam && !this.beamTail) {
      this.beamTail = setTimeout(() => { this.beamTail = null; if (!this.beamWanted.active) this.stopBeam(); }, AudioEngine.BEAM_HOLD_MS);
    }
  }
  private static readonly BEAM_HOLD_MS = 120;
  private static readonly BEAM_FADE_S = 0.08;
  private static readonly BEAM_GAIN = 0.5;   // own ship involved; others are scaled by beamLevel()
  private beamTarget(level: number) { const tok = this.pack?.tokens["ship.tractor"]; return AudioEngine.BEAM_GAIN * (tok?.gain ?? 1) * Math.max(0, Math.min(1, level)); }
  private rampBeam(level: number) {
    const v = this.beam, c = this.ctx; if (!v || !c || Math.abs(v.level - level) < 0.01) return;
    v.level = level; const t = c.currentTime, g = v.gain.gain;
    try { g.cancelScheduledValues(t); g.setValueAtTime(Math.max(0, g.value), t); g.linearRampToValueAtTime(this.beamTarget(level), t + 0.06); } catch {}
  }
  private startBeamIfReady() {
    if (this.beam || !this.beamWanted.active || !this.prefs.enabled || this.prefs.muted) return;
    const c = this.ctx, out = this.duckEng ?? this.buses.world; if (!c || !out) return;
    const tok = this.pack?.tokens["ship.tractor"], loop = tok?.srcs.length ? this.buffers.get(this.resolveAssetUrl(tok.srcs[0])) : null;
    const t0 = c.currentTime, g = c.createGain(), target = this.beamTarget(this.beamWanted.level);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(target, t0 + AudioEngine.BEAM_FADE_S); g.connect(out);
    if (loop) {
      const src = c.createBufferSource(); src.buffer = loop; src.loop = true; src.connect(g);
      this.beam = { gain: g, nodes: [src, g], src, sample: true, level: this.beamWanted.level }; try { src.start(t0); } catch {}
    } else {   // fallback: soft 92 Hz buzz (triangle + a quiet fifth) until the loop decodes
      const o = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter(), g2 = c.createGain();
      o.type = "triangle"; o.frequency.value = 92; o2.type = "sine"; o2.frequency.value = 276; g2.gain.value = 0.3;
      lp.type = "lowpass"; lp.frequency.value = 1500;
      o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g);
      this.beam = { gain: g, nodes: [o, o2, g2, lp, g], src: o, sample: false, level: this.beamWanted.level };
      try { o.start(t0); o2.start(t0); } catch {}
    }
    this.beamStarts++;
  }
  private stopBeam(fade = true) {
    if (this.beamTail) { clearTimeout(this.beamTail); this.beamTail = null; }
    const v = this.beam, c = this.ctx; if (!v) return; this.beam = null;
    const end = () => { for (const n of v.nodes) { try { (n as AudioScheduledSourceNode).stop?.(); } catch {} try { n.disconnect(); } catch {} } };
    if (!c || !fade) { end(); return; }
    const t = c.currentTime, g = v.gain.gain;
    try { g.cancelScheduledValues(t); g.setValueAtTime(Math.max(0, g.value), t); g.linearRampToValueAtTime(0, t + AudioEngine.BEAM_FADE_S); } catch {}
    setTimeout(end, (AudioEngine.BEAM_FADE_S + 0.05) * 1000);
  }
  /** Quiet, pitch-jittered tink for a bouncing item/mine/ball; `scale` falls with distance from our ship. */
  playBounce(scale: number, pan = 0) { this.play("item.bounce", Math.max(0, Math.min(1, scale)), pan); }
  setSnapshot(name: string) {
    const s = this.pack?.snapshots?.[name]; this.snapshot = name; if (!s || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.buses.world.gain.setTargetAtTime(s.worldGain, t, 0.15); this.buses.hud.gain.setTargetAtTime(s.hudGain, t, 0.15);
    this.stemBus!.gain.setTargetAtTime(s.stemGain ?? 1, t, 0.15);
  }
  play(name: string, scale = 1, pan = 0) {
    const tok = this.pack?.tokens[name] ?? (name === "ship.bounce" ? this.pack?.tokens["ship.wall_hit"] : undefined);
    const c = this.ctx; if (!tok || !c || !this.prefs.enabled || this.prefs.muted) return;
    if ((name === "ship.thrust" || name === "ship.tractor") && tok.srcs.length) return;   // long loops: only setThrust() / setBeam() drive them, never a one-shot   // the sample is a long engine loop: only setThrust() drives it, never a one-shot
    const now = performance.now(); if (now - (this.last.get(name) ?? -1e9) < (tok.cooldownMs ?? 0)) return;
    const prio = tokenPriority(name, tok), k = chooseVoice(this.live, name, prio, tok.maxVoices ?? DEFAULT_MAX_VOICES_PER_TOKEN, AudioEngine.MAX_VOICES);
    if (k === -2) { this.dropped++; return; }   // global cap full of higher-priority sounds
    if (k >= 0) this.steal(k);
    this.last.set(name, now);
    const i = this.rr.get(name) ?? 0; this.rr.set(name, i + 1);
    const g0 = c.createGain(); g0.gain.value = scale * (tok.gain ?? 1) * (1 + (Math.random() * 2 - 1) * (tok.gainJitter ?? 0));
    // stereo: voice gain → panner → bus (the panner rides along as the gain's output; StereoPanner is missing in old Safari)
    const g = pan && (c as any).createStereoPanner ? AudioEngine.panned(c, g0, pan) : g0;
    if (tok.explosion) { const duck = c.createGain(); duck.gain.value = 1; g.connect(duck); duck.connect(this.cats.effects ?? this.buses[tok.bus]); this.duckFor(tok.explosion); (g as GainNode & { duck?: GainNode }).duck = duck; } else g.connect(this.buses[tok.bus]);
    const rate = 1 + (Math.random() * 2 - 1) * (tok.pitchJitter ?? 0), buf = tok.srcs.length ? this.buffers.get(this.resolveAssetUrl(tok.srcs[i % tok.srcs.length])) : null;
    if (tok.explosion) this.explosionTail(tok.explosion, scale, pan / 2);
    if (buf) { const s = c.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate; s.connect(g); this.track(s); this.register(s, g, name, prio, now); if (tok.explosion) this.limitExplosions(s, (g as GainNode & { duck?: GainNode }).duck ?? g); s.start(); return; }
    if (!tok.synth) return;   // procedural fallback until (or unless) the files load
    const o = c.createOscillator(), t = c.currentTime, d = tok.synth.dur; o.type = tok.synth.wave; o.frequency.value = tok.synth.freq * rate;
    g.gain.setValueAtTime(g.gain.value, t); g.gain.exponentialRampToValueAtTime(1e-4, t + d); o.connect(g); this.track(o); this.register(o, g, name, prio, now); if (tok.explosion) this.limitExplosions(o, (g as GainNode & { duck?: GainNode }).duck ?? g); o.start(t); o.stop(t + d);
  }
  private load() {
    const c = this.ctx, p = this.pack, gen = this.stemGen; if (!c || !p || !this.prefs.enabled) return;
    const fetchBuf = (src: string) => {
      const url = this.resolveAssetUrl(src, p);   // keyed by resolved URL: packs may share relative names
      const hit = this.loading.get(url); if (hit) return hit; this.buffers.set(url, null);
      const pr = fetch(url).then(r => r.arrayBuffer()).then(a => c.decodeAudioData(a))
        .then(b => (this.buffers.set(url, b), b), () => null);
      this.loading.set(url, pr); return pr;
    };
    for (const t of Object.values(p.tokens)) t.srcs.forEach(fetchBuf);
    const th = p.tokens["ship.thrust"]; if (th?.srcs.length) void fetchBuf(th.srcs[0]).then(b => { if (b && this.pack === p) this.upgradeThrust(); });
    const tb = p.tokens["ship.tractor"]; if (tb?.srcs.length) void fetchBuf(tb.srcs[0]).then(b => {   // swap a fallback buzz for the decoded loop
      if (b && this.pack === p && this.beam && !this.beam.sample) { this.stopBeam(false); this.startBeamIfReady(); } });   // a failed load keeps the synth voice running
    const stems = Object.values(p.stems ?? {}); if (!stems.length) return;
    Promise.all(stems.map(s => fetchBuf(s.src))).then(bufs => {   // start together so stems stay in sync
      if (this.pack !== p || this.stemGen !== gen) return;   // pack switched or stems stopped (leave) while loading
      const at = c.currentTime + 0.1;
      bufs.forEach((b, k) => { if (!b) return; const s = c.createBufferSource(); s.buffer = b; s.loop = stems[k].loop ?? true; s.connect(this.stemBus!); s.start(at); this.stems.push(s); });
    });
  }
}

// ---- 0.5.23: tractor/pressor beams and bouncing items (pure detectors, unit-tested) ----
export type BeamLevel = { active: boolean; own: boolean; level: number };
/** Tractor/pressor beams on screen, from PKT_CONNECTOR entries whose 5th field (tractor flag) is set. The server sends three
 *  lines per beam, from the three corners of the target ship to the beam source (a ship, or a cannon). The ball connector uses
 *  the same packet with the flag clear and is ignored. `own`: our ship is the target or the source (an endpoint within ~40 px). */
export function beamLevel(f: Pick<Frame, "connector" | "self">): BeamLevel {
  const beams = f.connector.filter(c => !!c[4]);
  if (!beams.length) return { active: false, own: false, level: 0 };
  const s = f.self; if (!s) return { active: true, own: false, level: 0.25 };
  const vw = s.viewW || 1024, vh = s.viewH || 768, half = Math.hypot(vw, vh) / 2;
  let own = false, best = Infinity;
  for (const c of beams) {
    const d0 = Math.hypot(c[0] - s.x, c[1] - s.y), d1 = Math.hypot(c[2] - s.x, c[3] - s.y);
    if (Math.min(d0, d1) < 40) own = true;
    const mx = (c[0] + c[2]) / 2, my = (c[1] + c[3]) / 2;
    best = Math.min(best, Math.hypot(mx - s.x, my - s.y));
  }
  if (own) return { active: true, own: true, level: 1 };
  const far = Math.min(1, best / half);   // elsewhere on screen: quieter, fading with distance
  return { active: true, own: false, level: 0.45 - 0.25 * far };
}
/** Tracks moving items / mines / balls between frames and reports wall bounces: an object whose velocity along x or y reverses
 *  (sign flip, both speeds at least MIN_SPEED px/frame) or turns sharply. Objects carry no id, so each is matched to the nearest
 *  same-kind object in the previous frame. Rate limits: one sound per object every PER_OBJECT_MS, and at most one every GLOBAL_MS. */
type Obj = { x: number; y: number; k: string };
type Track = { x: number; y: number; vx: number; vy: number; k: string; id: number; seen: number };
export type Bounce = { x: number; y: number; scale: number };
export class BounceTracker {
  static readonly MIN_SPEED = 1.2;
  static readonly PER_OBJECT_MS = 350;
  static readonly GLOBAL_MS = 90;
  private tracks: Track[] = []; private nextId = 1; private lastObj = new Map<number, number>(); private lastAny = -1e9; private t = 0;
  reset() { this.tracks = []; this.lastObj.clear(); this.lastAny = -1e9; }
  update(f: Pick<Frame, "items" | "mines" | "balls" | "self">, nowMs: number): Bounce[] {
    this.t++;
    const objs: Obj[] = [...f.items.map(o => ({ x: o.x, y: o.y, k: "i" + o.type })), ...f.mines.map(o => ({ x: o.x, y: o.y, k: "m" })), ...f.balls.map(o => ({ x: o.x, y: o.y, k: "b" }))];
    const prev = this.tracks, used = new Set<number>(), next: Track[] = [];
    const out: Bounce[] = [];
    const s = f.self;
    for (const o of objs) {
      let bi = -1, bd = 45;   // max px an object can move between frames and still be the same object
      // predicted position, or the previous position itself: after a bounce the velocity reverses, so the object is near
      // where it was, not where the old velocity predicted (fast objects would otherwise start a new track and lose the tink)
      prev.forEach((p, i) => { if (used.has(i) || p.k !== o.k) return; const d = Math.min(Math.hypot(p.x + p.vx - o.x, p.y + p.vy - o.y), Math.hypot(p.x - o.x, p.y - o.y) + 4); if (d < bd) { bd = d; bi = i; } });
      if (bi < 0) { next.push({ x: o.x, y: o.y, vx: 0, vy: 0, k: o.k, id: this.nextId++, seen: this.t }); continue; }
      used.add(bi); const p = prev[bi], vx = o.x - p.x, vy = o.y - p.y;
      const M = BounceTracker.MIN_SPEED;
      const revX = Math.abs(p.vx) >= M && Math.abs(vx) >= M * 0.5 && Math.sign(vx) === -Math.sign(p.vx);
      const revY = Math.abs(p.vy) >= M && Math.abs(vy) >= M * 0.5 && Math.sign(vy) === -Math.sign(p.vy);
      const sp0 = Math.hypot(p.vx, p.vy), sp1 = Math.hypot(vx, vy);
      const turn = sp0 >= M && sp1 >= M && (p.vx * vx + p.vy * vy) / (sp0 * sp1) < 0.3;   // > ~72 degrees
      const jumped = Math.hypot(vx, vy) > 60;   // wrap / teleport, not a bounce
      const tr: Track = { x: o.x, y: o.y, vx, vy, k: o.k, id: p.id, seen: this.t };
      next.push(tr);
      if (!(revX || revY || turn) || jumped || !s) continue;
      const vw = s.viewW || 1024, vh = s.viewH || 768;
      // on screen only: item/mine/ball and self positions are world coordinates, and the view is centred on our ship
      if (Math.abs(o.x - s.x) > vw / 2 || Math.abs(o.y - s.y) > vh / 2) continue;
      if (nowMs - (this.lastObj.get(p.id) ?? -1e9) < BounceTracker.PER_OBJECT_MS || nowMs - this.lastAny < BounceTracker.GLOBAL_MS) continue;
      this.lastObj.set(p.id, nowMs); this.lastAny = nowMs;
      const d = Math.hypot(o.x - s.x, o.y - s.y), half = Math.hypot(vw, vh) / 2;
      out.push({ x: o.x, y: o.y, scale: Math.max(0.15, 1 - 0.85 * Math.min(1, d / half)) });
    }
    this.tracks = next;
    for (const [id, t] of this.lastObj) if (nowMs - t > 5000) this.lastObj.delete(id);
    return out;
  }
}
