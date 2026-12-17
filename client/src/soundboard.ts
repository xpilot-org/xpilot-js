// Soundboard (/join/soundboard.html): audition every token, every classic server event (through the pack's server map, at a chosen
// server volume and inferred pan), and short in-context scenarios, all through the real AudioEngine mixer. Not linked from the game.
// The Pack picker switches between the packs to compare them (Classic and ElevenLabs fall back to Vector Arcade where they have no sound).
import { AudioEngine, AUDIO_ASSET_VERSION, AUDIO_PACKS, SERVER_SOUND_NAMES, audioBaseUrl, resolveAudioPack, serverSoundToken, legacyAudioScale,
  explosionSize, type AudioPackManifest } from "./audio";

const $ = (id: string) => document.getElementById(id)!;
const base = audioBaseUrl(import.meta.url);
class SoundboardAudio extends AudioEngine {
  async audition(run: () => void, token?: string) {
    this.unlock();
    if (!this.ctx) throw new Error("Web Audio is unavailable");
    // Unlock in the click gesture, then audition the decoded cues once they are ready.
    const urls = token ? (this.pack?.tokens[token]?.srcs ?? []).map(src => this.resolveAssetUrl(src)) : [...this.loading.keys()];
    await Promise.all(urls.map(async url => {
      if (!await this.loading.get(url)) throw new Error(`Could not decode ${new URL(url).pathname}`);
    }));
    if (token) this.last.delete(token);
    run();
  }
}
const audio = new SoundboardAudio({ enabled: true, muted: false, volume: 0.7, mix: { effects: 1, ui: 1, engine: 1 } }, base);
const audition = (run: () => void, token?: string) => {
  void audio.audition(run, token).catch(error => { $("ver").textContent = error.message; });
};
const el = (tag: string, attrs: Record<string, string> = {}, text = "") => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.textContent = text; return e; };
const num = (id: string) => Number(($(id) as HTMLInputElement).value);
const pan = () => num("pan") / 100, vol = () => num("svol");
const after = (ms: number, f: () => void) => setTimeout(f, ms);

const SCENES: [string, string, () => void][] = [
  ["Thrust 2.5 s", "own engine loop: attack, steady roar, release", () => { audio.setThrust(true); after(2500, () => audio.setThrust(false)); }],
  ["Ship death", "player explosion: big head plus a 4–6 s rumble tail, with the other effects ducked", () => { audio.setThrust(true); after(600, () => { audio.setThrust(false); audio.play("ship.explode", 1, pan()); }); after(900, () => audio.play("weapon.fire")); }],
  ["Explosion sizes", "small → cannon → ship: the bigger, the longer and deeper the tail", () => { audio.play("explode.small", 1, -0.6); after(1500, () => audio.play("explode.cannon", 1, 0.6)); after(4500, () => audio.play("ship.explode", 1, 0)); }],
  ["Pickup", "only the pickup chime (no thump)", () => audio.play("item.pickup")],
  ["Tractor beam 3 s", "looping buzz, louder when our ship is in the beam", () => { audio.setBeam({ active: true, own: true, level: 1 }); after(3000, () => audio.setBeam({ active: false, own: false, level: 0 })); }],
  ["Spark crackle", "aggregated sizzle ramping up and down with wall sparks", () => { let i = 0; const t = setInterval(() => { const h = i < 40 ? i * 2 : Math.max(0, 160 - i * 2); audio.setCrackle(h); if (++i > 110) { clearInterval(t); audio.setCrackle(0); } }, 50); }],
  ["Firefight", "shots, bounces, hits and a cannon blast from both sides (voice caps and priority)", () => { for (let i = 0; i < 24; i++) after(i * 70, () => audio.play(i % 3 ? "weapon.fire" : "weapon.cannon", 0.5 + Math.random() * 0.5, Math.random() * 2 - 1)); after(500, () => audio.play("ship.hit")); after(800, () => audio.playBounce(0.8, -0.7)); after(1200, () => audio.play("explode.cannon", 0.9, 0.5)); }],
  ["Round end", "win stinger, then respawn and round start", () => { audio.play("round.win"); after(1800, () => audio.play("round.start")); }],
];

const packs: Record<string, AudioPackManifest> = {};
function show(id: string) {
  const resolved = resolveAudioPack(id, packs)!;
  audio.setPack(resolved); $("ver").textContent = "XPilot JS " + AUDIO_ASSET_VERSION + " · " + resolved.name;
  const toks = $("tokens"); toks.replaceChildren();
  for (const [k, t] of Object.entries(resolved.tokens).sort()) {
    const b = el("button", { title: t.srcs.join(", ") + (t.explosion ? " · tail " + explosionSize(t.explosion).tailSec.toFixed(1) + " s" : "") }, k);
    b.onclick = () => audition(() => { if (k === "ship.thrust") { audio.setThrust(true); after(1500, () => audio.setThrust(false)); } else if (k === "ship.tractor") { audio.setBeam({ active: true, own: true, level: 1 }); after(1500, () => audio.setBeam({ active: false, own: false, level: 0 })); } else audio.play(k, 1, pan()); }, k);
    toks.append(b);
  }
  const tb = $("server"); tb.replaceChildren();
  SERVER_SOUND_NAMES.forEach((n, id) => {
    const tok = serverSoundToken(id, resolved), tr = el("tr"); tr.append(el("td", {}, String(id)), el("td", {}, n), el("td", {}, tok ?? "— (client plays it / silent)"));
    const td = el("td"); if (tok) { const b = el("button", {}, "▶"); b.onclick = () => audition(() => audio.play(tok, legacyAudioScale(vol()), pan()), tok); td.append(b); }
    tr.append(td); tb.append(tr);
  });
}

async function init() {
  for (const id of AUDIO_PACKS) {
    const url = new URL(id + "/pack.json?v=" + AUDIO_ASSET_VERSION, base), r = await fetch(url);
    if (!r.ok) throw new Error(`${url.pathname}: HTTP ${r.status}`);
    const pack = await r.json() as AudioPackManifest; packs[pack.id] = pack;
  }
  const picker = $("pack") as HTMLSelectElement;
  picker.replaceChildren(...AUDIO_PACKS.map(id => new Option(packs[id].name, id))); picker.onchange = () => show(picker.value);
  show(picker.value);
  const scenes = $("scenes");
  for (const [name, note, run] of SCENES) { const b = el("button", { title: note }, name); b.onclick = () => audition(run); scenes.append(b); }
  for (const id of ["vol", "fx", "ui", "eng"]) $(id).oninput = () => audio.setPrefs({ ...audio.prefs, volume: num("vol") / 100, mix: { effects: num("fx") / 100, ui: num("ui") / 100, engine: num("eng") / 100 } });
}
init().catch(e => { $("ver").textContent = "Could not load the pack: " + e; });
