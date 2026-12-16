// Offline-render harness (bundled by test/audio-render.mjs, run in headless Chrome): renders scenarios through the real AudioEngine
// into an OfflineAudioContext and returns level metrics. No speakers, no real time.
import { AudioEngine, resolveAudioPack, createCombatSfxState, deriveCombatSignals, combatGate, type AudioPackManifest } from "../client/src/audio";

const SR = 48000;
type Step = [number, (e: AudioEngine) => void, number?];   // [time s, action, real ms to wait before resuming (lets setTimeout holds run)]
async function render(sec: number, steps: Step[]) {
  const ctx = new OfflineAudioContext(2, Math.round(sec * SR), SR);
  (globalThis as any).AudioContext = function () { return ctx; };
  const pack = await (await fetch("/audio/vector-arcade/pack.json")).json() as AudioPackManifest;
  const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, location.origin + "/audio/");
  e.assetVersion = "";
  e.setPack(resolveAudioPack(pack.id, { [pack.id]: pack })); e.unlock();
  await Promise.all([...(e as any).loading.values()]);
  for (const [t, f, wait] of steps) void ctx.suspend(t).then(async () => { f(e); if (wait) await new Promise(r => setTimeout(r, wait)); return ctx.resume(); });
  const buf = await ctx.startRendering();
  const L = buf.getChannelData(0), Rr = buf.getChannelData(1), w = SR / 20, db: number[] = []; let peak = 0;
  for (let i = 0; i + w <= L.length; i += w) { let s = 0; for (let j = i; j < i + w; j++) { const v = (L[j] + Rr[j]) / 2; s += v * v; peak = Math.max(peak, Math.abs(L[j]), Math.abs(Rr[j])); } db.push(10 * Math.log10(s / w + 1e-12)); }
  let end = 0; db.forEach((d, i) => { if (d > -50) end = (i + 1) / 20; });
  const span = (a: number, b: number) => db.slice(Math.round(a * 20), Math.round(b * 20));
  const std = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };
  const energy = 10 * Math.log10(db.reduce((a, d) => a + 10 ** (d / 10), 0) + 1e-12);
  return { end, peakDb: 20 * Math.log10(peak + 1e-12), energy, std: (a: number, b: number) => std(span(a, b)), at: (t: number) => db[Math.round(t * 20)] ?? -120 };
}
const frame = (o: any = {}) => ({ self: { x: 500, y: 500, vx: 0, vy: 0, viewW: 1024, viewH: 768, fuelSum: 500, fuelMax: 1000, lockId: -1 }, ships: [], fastshots: [], debris: [], missiles: [], lasers: [], wreckage: [], damaged: 0, ...o });
(globalThis as any).scenarios = async () => {
  const out: Record<string, unknown> = {};
  const thrust = await render(3.6, [[0.1, e => e.setThrust(true)], [2.6, e => e.setThrust(false)]]);
  out.thrust = { steadyStdDb: thrust.std(0.6, 2.5), levelDb: thrust.at(1.5), after: thrust.at(3.3), peakDb: thrust.peakDb };
  for (const [k, tok] of [["ship", "ship.explode"], ["cannon", "explode.cannon"], ["small", "explode.small"]] as const) {
    const r = await render(7.5, [[0.1, e => e.play(tok, 1)]]); out["death." + k] = { tailEnd: r.end - 0.1, peakDb: r.peakDb };
  }
  // pickup: the pickup frame also trips the shot / wall-hit / explosion detectors, and a server shot arrives in the quiet window
  const pickup = await render(1.2, [[0.1, e => {
    let st = { ...createCombatSfxState(), seeded: true, pickup: true, pickupPending: true };
    const cs = deriveCombatSignals(frame(), frame({ self: null, damaged: 2 }), 7, st, 1000); st = cs.state as any;
    cs.tokens.forEach(t => e.play(t.token, t.scale));
    if (combatGate(st, "weapon.fire", 1100, "server")) e.play("weapon.fire");
  }]]);
  const alone = await render(1.2, [[0.1, e => e.play("item.pickup")]]);
  out.pickup = { tailEnd: pickup.end - 0.1, energyDb: pickup.energy, aloneEnergyDb: alone.energy };
  const tractor = await render(3.8, [[0.1, e => e.setBeam({ active: true, own: true, level: 1 })], [1.6, e => e.setBeam({ active: true, own: true, level: 1 })], [3.1, e => e.setBeam({ active: false, own: false, level: 0 }), 600]]);
  out.tractor = { steadyStdDb: tractor.std(0.5, 3.0), levelDb: tractor.at(2), after: tractor.at(3.7) };
  return out;
};
