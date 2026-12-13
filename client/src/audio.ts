// Thin Web Audio engine: semantic sound tokens from a pack.json manifest, world/HUD buses, mix snapshots, and
// adaptive game-state signals. Pure helpers are DOM-free (unit-tested); AudioEngine no-ops without an AudioContext.
import type { Setup } from "./net/map";
import type { Frame, Player } from "./net/classic";

export type AudioToken = { srcs: string[]; bus: "world" | "hud"; gain?: number; pitchJitter?: number; gainJitter?: number;
  cooldownMs?: number; synth?: { wave: OscillatorType; freq: number; dur: number } };
export type AudioSnapshot = { worldGain: number; hudGain: number; stemGain?: number };
export type AudioPackManifest = { id: string; name: string; extends?: string;
  match?: { namePattern?: string; authorPattern?: string; modeMask?: number };
  snapshots?: Record<string, AudioSnapshot>; stems?: Record<string, { src: string; loop?: boolean }>;
  tokens: Record<string, AudioToken> };
export const DEFAULT_PACK = "vector-arcade";

/** Flatten the `extends` chain (cycle-safe); a child's entries override its bases'. Unknown id → the default pack. */
export function resolveAudioPack(id: string, packs: Record<string, AudioPackManifest>): AudioPackManifest | null {
  const chain: AudioPackManifest[] = [];
  for (let p: AudioPackManifest | undefined = packs[id] ?? packs[DEFAULT_PACK]; p && !chain.includes(p); p = p.extends ? packs[p.extends] : undefined) chain.push(p);
  if (!chain.length) return null;
  const out: AudioPackManifest = { ...chain[0], tokens: {}, snapshots: {}, stems: {} };
  for (const p of chain.reverse()) { Object.assign(out.tokens, p.tokens); Object.assign(out.snapshots!, p.snapshots); Object.assign(out.stems!, p.stems); }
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

export type AudioPrefs = { muted: boolean; volume: number; pack?: string };
/** [0, 1]; NaN / non-finite / non-numbers fall back to `dflt`. */
export const clampVolume = (v: unknown, dflt = 0.7) => typeof v === "number" && isFinite(v) ? Math.min(1, Math.max(0, v)) : dflt;
export function readAudioPrefs(get: (k: string) => unknown): AudioPrefs {
  const v = get("audioVolume"), p = get("audioPack");
  return { muted: get("audioMuted") === true, volume: clampVolume(v), pack: typeof p === "string" && p ? p : undefined };
}
export function saveAudioPrefs(set: (k: string, v: unknown) => void, s: AudioPrefs) {
  set("audioMuted", s.muted || undefined); set("audioVolume", clampVolume(s.volume)); set("audioPack", s.pack || undefined);
}

/** UI → prefs → engine: persist, apply live, and re-pick the pack for the current map when the override changes. */
export function audioControls(audio: AudioEngine, packs: Record<string, AudioPackManifest>, save: (k: string, v: unknown) => void, render: (p: AudioPrefs) => void) {
  const ctl = { setup: null as Pick<Setup, "name" | "author" | "mode"> | null,
    update(patch: Partial<AudioPrefs>) {
      const prev = audio.prefs, p: AudioPrefs = { ...prev, ...patch, volume: clampVolume(patch.volume ?? prev.volume, prev.volume) };
      p.pack ||= undefined; saveAudioPrefs(save, p); audio.unlock(); audio.setPrefs(p);
      if (p.pack !== prev.pack && ctl.setup) audio.setPack(resolveAudioPack(selectAudioPack(ctl.setup, packs, p.pack), packs));
      render(p);
    },
    toggleMute() { ctl.update({ muted: !audio.prefs.muted }); } };
  return ctl;
}
/** F9 (unbound everywhere) toggles mute, but never while a text field or the chat composer has the keyboard. */
export const isMuteShortcut = (e: { code: string; repeat?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, typing: boolean) =>
  e.code === "F9" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !typing;

export type AudioState = { ballState: "none" | "team" | "enemy"; lowFuel: boolean; highSpeed: boolean; locked: boolean };
export const AUDIO_IDLE: AudioState = { ballState: "none", lowFuel: false, highSpeed: false, locked: false };
/** Game state → audio state + one-shot tokens on rising edges (steady states never re-fire). */
export function deriveAudioSignals(frame: Pick<Frame, "self" | "balls">, players: Map<number, Pick<Player, "team">>, prev: AudioState, selfId = -1) {
  const s = frame.self, myTeam = players.get(selfId)?.team;
  let ballState: AudioState["ballState"] = "none";
  for (const b of frame.balls) { const t = players.get(b.id)?.team; if (t == null) continue; if (t === myTeam) { ballState = "team"; break; } ballState = "enemy"; }
  const state: AudioState = { ballState, lowFuel: !!s && s.fuelMax > 0 && s.fuelSum / s.fuelMax < 0.2,
    highSpeed: !!s && Math.hypot(s.vx, s.vy) >= 18, locked: !!s && s.lockId >= 0 };
  const tokens: string[] = [];
  if (ballState !== prev.ballState && ballState !== "none") tokens.push(ballState === "team" ? "ball.team_pickup" : "ball.enemy_pickup");
  if (state.lowFuel && !prev.lowFuel) tokens.push("hud.low_fuel");
  if (state.highSpeed && !prev.highSpeed) tokens.push("ship.high_speed");
  if (state.locked && !prev.locked) tokens.push("hud.lock");
  return { state, tokens, snapshot: state.lowFuel ? "low_fuel" : state.locked || ballState !== "none" ? "combat" : "normal" };
}
/** Classic PKT_AUDIO sound ids (server sounds.h order, subset) → semantic tokens. */
const LEGACY: Record<number, string> = { 1: "weapon.fire", 2: "weapon.fire", 3: "weapon.fire", 4: "weapon.fire", 5: "ship.explode", 13: "ship.wall_hit", 23: "ship.thrust" };
export function legacyAudioToken(soundType: number): string | null { return LEGACY[soundType] ?? null; }
/** PKT_AUDIO volume (0–100) → a [0, 1] per-play gain scale. */
export const legacyAudioScale = (vol: number) => Math.min(1, Math.max(0, vol / 100)) || 0;
/** Audio assets sit beside the bundle, so `/join/app.js` → `/join/audio/` and `/app.js` → `/audio/`. */
export const audioBaseUrl = (scriptUrl: string) => new URL("audio/", scriptUrl).href;

/** Web Audio playback: master ← world/HUD buses, snapshots, looping stems, round-robin + jitter, synth fallback. */
export class AudioEngine {
  ctx: AudioContext | null = null; pack: AudioPackManifest | null = null; snapshot = "normal";
  private master?: GainNode; private buses: Record<string, GainNode> = {}; private stemBus?: GainNode;
  private buffers = new Map<string, AudioBuffer | null>(); private rr = new Map<string, number>(); private last = new Map<string, number>();
  private stems: AudioBufferSourceNode[] = []; private stemGen = 0;   // bumped on every stop: late loads must not start
  constructor(public prefs: AudioPrefs, private base = audioBaseUrl(globalThis.location?.href ?? "http://localhost/")) {}
  resolveAssetUrl(src: string, pack = this.pack) { return new URL(`${pack?.id}/${src}`, this.base).href; }
  /** Call from a user gesture: browsers only start audio after one. */
  unlock() {
    const AC = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
    if (!this.ctx && AC) {
      const c = this.ctx = new AC() as AudioContext; this.master = c.createGain(); this.master.connect(c.destination);
      for (const b of ["world", "hud", "stem"]) { const g = c.createGain(); g.connect(this.master); this.buses[b] = g; }
      this.stemBus = this.buses.stem; this.setPrefs(this.prefs); this.setSnapshot(this.snapshot); if (this.pack) this.load();
    }
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }
  setPrefs(p: AudioPrefs) { this.prefs = p; if (this.master) this.master.gain.value = p.muted ? 0 : p.volume; }
  setPack(pack: AudioPackManifest | null) { this.stopStems(); this.pack = pack; this.setSnapshot(this.snapshot); this.load(); }
  stopStems() { for (const s of this.stems) { try { s.stop(); } catch {} s.disconnect(); } this.stems = []; this.stemGen++; }
  setSnapshot(name: string) {
    const s = this.pack?.snapshots?.[name]; this.snapshot = name; if (!s || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.buses.world.gain.setTargetAtTime(s.worldGain, t, 0.15); this.buses.hud.gain.setTargetAtTime(s.hudGain, t, 0.15);
    this.stemBus!.gain.setTargetAtTime(s.stemGain ?? 1, t, 0.15);
  }
  play(name: string, scale = 1) {
    const tok = this.pack?.tokens[name], c = this.ctx; if (!tok || !c || this.prefs.muted) return;
    const now = performance.now(); if (now - (this.last.get(name) ?? -1e9) < (tok.cooldownMs ?? 0)) return; this.last.set(name, now);
    const i = this.rr.get(name) ?? 0; this.rr.set(name, i + 1);
    const g = c.createGain(); g.gain.value = scale * (tok.gain ?? 1) * (1 + (Math.random() * 2 - 1) * (tok.gainJitter ?? 0)); g.connect(this.buses[tok.bus]);
    const rate = 1 + (Math.random() * 2 - 1) * (tok.pitchJitter ?? 0), buf = tok.srcs.length ? this.buffers.get(this.resolveAssetUrl(tok.srcs[i % tok.srcs.length])) : null;
    if (buf) { const s = c.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate; s.connect(g); s.start(); return; }
    if (!tok.synth) return;   // procedural fallback until (or unless) the files load
    const o = c.createOscillator(), t = c.currentTime, d = tok.synth.dur; o.type = tok.synth.wave; o.frequency.value = tok.synth.freq * rate;
    g.gain.setValueAtTime(g.gain.value, t); g.gain.exponentialRampToValueAtTime(1e-4, t + d); o.connect(g); o.start(t); o.stop(t + d);
  }
  private load() {
    const c = this.ctx, p = this.pack, gen = this.stemGen; if (!c || !p) return;
    const fetchBuf = (src: string) => {
      const url = this.resolveAssetUrl(src, p);   // keyed by resolved URL: packs may share relative names
      if (this.buffers.has(url)) return Promise.resolve(this.buffers.get(url) ?? null); this.buffers.set(url, null);
      return fetch(url).then(r => r.arrayBuffer()).then(a => c.decodeAudioData(a))
        .then(b => (this.buffers.set(url, b), b), () => null);
    };
    for (const t of Object.values(p.tokens)) t.srcs.forEach(fetchBuf);
    const stems = Object.values(p.stems ?? {}); if (!stems.length) return;
    Promise.all(stems.map(s => fetchBuf(s.src))).then(bufs => {   // start together so stems stay in sync
      if (this.pack !== p || this.stemGen !== gen) return;   // pack switched or stems stopped (leave) while loading
      const at = c.currentTime + 0.1;
      bufs.forEach((b, k) => { if (!b) return; const s = c.createBufferSource(); s.buffer = b; s.loop = stems[k].loop ?? true; s.connect(this.stemBus!); s.start(at); this.stems.push(s); });
    });
  }
}
