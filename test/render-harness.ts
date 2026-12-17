// Offline-render harness (bundled by test/audio-render.mjs, run in headless Chrome): renders scenarios through the real AudioEngine
// into an OfflineAudioContext and returns level metrics. No speakers, no real time.
import { AUDIO_IDLE, AudioEngine, BounceTracker, beamLevel, resolveAudioPack, createCombatSfxState, SERVER_SOUND_NAMES, serverSoundToken,
  deriveAudioSignals, deriveCombatSignals, combatGate, serverShipContact, type AudioPackManifest } from "../client/src/audio";

const SR = 48000;
type Step = [number, (e: AudioEngine) => void, number?];   // [time s, action, real ms to wait before resuming (lets setTimeout holds run)]
type Codec = "opus" | "mp3";
async function manifest(id: string) {
  const r = await fetch(`/audio/${id}/pack.json`); if (!r.ok) throw new Error(`/audio/${id}/pack.json: HTTP ${r.status}`);
  return await r.json() as AudioPackManifest;
}
async function render(sec: number, steps: Step[], codec: Codec = "opus", variant?: { token: string; index: number }, packId = "vector-arcade") {
  const ctx = new OfflineAudioContext(2, Math.round(sec * SR), SR);
  let voices = 0, oscillators = 0, firstVoice = Infinity; const durations: number[] = [];
  const trackStart = <T extends AudioScheduledSourceNode>(source: T): T => {
    const start = source.start;
    source.start = (...args) => {
      Reflect.apply(start, source, args);
      firstVoice = Math.min(firstVoice, ctx.currentTime);
      voices++;
      if (source instanceof OscillatorNode) oscillators++;
      else if (source instanceof AudioBufferSourceNode && source.buffer) durations.push(source.buffer.duration);
    };
    return source;
  };
  const bufferSource = ctx.createBufferSource.bind(ctx), oscillator = ctx.createOscillator.bind(ctx);
  ctx.createBufferSource = () => trackStart(bufferSource());
  ctx.createOscillator = () => trackStart(oscillator());
  (globalThis as any).AudioContext = function () { return ctx; };
  const packs: Record<string, AudioPackManifest> = { "vector-arcade": await manifest("vector-arcade") };
  if (packId !== "vector-arcade") packs[packId] = await manifest(packId);
  const pack = packs[packId];
  if (variant) {
    const token = pack.tokens[variant.token], source = token?.srcs[variant.index];
    if (!source) throw new Error(`Missing cue ${variant.token} variant ${variant.index + 1}`);
    token.srcs = [source];
  }
  const e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, location.origin + "/audio/");
  e.assetVersion = ""; e.opus = codec === "opus";
  e.setPack(resolveAudioPack(pack.id, packs)); e.unlock();
  await Promise.all([...(e as any).loading.values()]);
  let seed = 10;
  for (const [t, f, wait] of steps) void ctx.suspend(t).then(async () => {
    const random = Math.random;
    Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    try { f(e); } finally { Math.random = random; }
    if (wait) await new Promise(r => setTimeout(r, wait));
    return ctx.resume();
  });
  const buf = await ctx.startRendering();
  const L = buf.getChannelData(0), Rr = buf.getChannelData(1), w = SR / 20, db: number[] = []; let peak = 0;
  for (let i = 0; i + w <= L.length; i += w) { let s = 0; for (let j = i; j < i + w; j++) { const v = (L[j] + Rr[j]) / 2; s += v * v; peak = Math.max(peak, Math.abs(L[j]), Math.abs(Rr[j])); } db.push(10 * Math.log10(s / w + 1e-12)); }
  let end = 0; db.forEach((d, i) => { if (d > -50) end = (i + 1) / 20; });
  const span = (a: number, b: number) => db.slice(Math.round(a * 20), Math.round(b * 20));
  const std = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };
  const energy = 10 * Math.log10(db.reduce((a, d) => a + 10 ** (d / 10), 0) + 1e-12);
  return { end, peakDb: 20 * Math.log10(peak + 1e-12), energy, voices, oscillators, firstVoice, durations, samples: L,
    std: (a: number, b: number) => std(span(a, b)), at: (t: number) => db[Math.round(t * 20)] ?? -120 };
}

const audible = 10 ** (-50 / 20);

// Hann-windowed power spectrum, evaluated with a radix-2 FFT.
function spectrum(samples: Float32Array, start: number, size: number) {
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0, index = 0; i < size; i++) {
    re[index] = (samples[start + i] ?? 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1)));
    let bit = size >> 1;
    while (index & bit) { index ^= bit; bit >>= 1; }
    index ^= bit;
  }
  for (let width = 2; width <= size; width *= 2) {
    const half = width / 2;
    for (let bin = 0; bin < half; bin++) {
      const angle = -2 * Math.PI * bin / width;
      const cosine = Math.cos(angle), sine = Math.sin(angle);
      for (let low = bin; low < size; low += width) {
        const high = low + half, x = cosine * re[high] - sine * im[high], y = sine * re[high] + cosine * im[high];
        re[high] = re[low] - x; im[high] = im[low] - y;
        re[low] += x; im[low] += y;
      }
    }
  }
  return re.slice(0, size / 2).map((value, bin) => value ** 2 + im[bin] ** 2);
}

function audibleEnd(samples: Float32Array, start: number) {
  for (let i = samples.length - 1; i >= start; i--) {
    if (Math.abs(samples[i]) > audible) return i;
  }
  return start;
}

function cannonSpectrum(samples: Float32Array, start: number) {
  const size = 4096, step = 1024, end = audibleEnd(samples, start);
  let weighted = 0, headPower = 0, lowPeakShare = 0;
  for (let at = start; at + size <= start + SR * 0.2; at += step) {
    spectrum(samples, at, size).forEach((power, bin) => { headPower += power; weighted += power * bin * SR / size; });
  }
  const lowBins = Math.ceil(300 * size / SR);
  for (let at = start + SR * 0.1; at < end; at += step) {
    if (!samples.subarray(at, at + size).some(value => Math.abs(value) > audible)) continue;
    const power = spectrum(samples, at, size);
    const total = power.reduce((sum, value) => sum + value, 0);
    lowPeakShare = Math.max(lowPeakShare, Math.max(...power.subarray(0, lowBins)) / total);
  }
  return { centroidHz: weighted / headPower, lowPeakShare, tailSec: (end - start) / SR };
}

function dominantHz(samples: Float32Array, start: number, size: number) {
  const power = spectrum(samples, start, size);
  let peakBin = 0;
  power.forEach((value, bin) => { if (value > power[peakBin]) peakBin = bin; });
  return peakBin * SR / size;
}

function springSpectrum(samples: Float32Array, start: number) {
  const pitchHz = [0.004, 0.028, 0.052, 0.076].map(sec => dominantHz(samples, start + Math.round(sec * SR), 2048));
  const { flatness } = drumProfile(samples, start);
  return { dominantHz: dominantHz(samples, start, 8192), pitchHz, flatness, durationSec: (audibleEnd(samples, start) - start) / SR };
}

function drumProfile(samples: Float32Array, start: number) {
  if (!Number.isFinite(start)) throw new Error("Audited cue produced no voice");
  const size = 2048, bins = new Float64Array(size / 2);
  const end = audibleEnd(samples, start), head = Math.min(end, start + SR * 0.15);
  for (let at = start; at < head; at += size / 2) {
    spectrum(samples, at, size).forEach((power, bin) => { bins[bin] += power; });
  }
  let total = 0, weighted = 0, low = 0;
  let noise = 0, logNoise = 0, noiseBins = 0;
  bins.forEach((power, index) => {
    const hz = index * SR / size;
    total += power;
    weighted += power * hz;
    if (hz < 350) low += power;
    if (hz >= 150 && hz <= 5000) {
      noise += power;
      logNoise += Math.log(Math.max(power, 1e-20));
      noiseBins++;
    }
  });
  const block = SR / 100, envelope: number[] = [];
  for (let at = start; at <= end; at += block) {
    let power = 0;
    for (let i = at; i < Math.min(at + block, samples.length); i++) power += samples[i] ** 2;
    envelope.push(power);
  }
  const peak = Math.max(...envelope), threshold = peak * 0.01;
  let last = envelope.length - 1;
  while (last > 0 && envelope[last] < threshold) last--;
  const decay = last - envelope.indexOf(peak);
  const lowShare = low / total, flatness = Math.exp(logNoise / noiseBins) / (noise / noiseBins);
  // Flag a broadband onset carried by a bass body, including a bass note dominant enough to mask its crack.
  const drumLike = lowShare >= 0.25 && (flatness >= 0.08 || lowShare >= 0.65);
  return { centroidHz: weighted / total, lowShare, flatness, drumLike, decayMs: (decay + 1) * 10,
    durationMs: 1000 * (end - start) / SR };
}

const frame = (o: any = {}) => ({ self: { x: 500, y: 500, vx: 0, vy: 0, viewW: 1024, viewH: 768, fuelSum: 500, fuelMax: 1000, lockId: -1 },
  ships: [], items: [], balls: [], mines: [], connector: [], fastshots: [], debris: [], missiles: [], lasers: [], wreckage: [], damaged: 0, recvAt: 0, ...o });
(globalThis as any).scenarios = async () => {
  const out: Record<string, unknown> = {};
  const parked = frame();
  const players = new Map(), bounces = new BounceTracker();
  let audioState = AUDIO_IDLE;
  let idleState = createCombatSfxState();
  const idleSteps = Array.from({ length: 20 }, (_, second): Step => [second + 0.025, e => {
    const now = 1000 * (second + 1);
    const signals = deriveAudioSignals(parked, players, audioState, 7);
    audioState = signals.state;
    for (const token of signals.tokens) e.play(token);
    const events = deriveCombatSignals(parked, parked, 7, idleState, now);
    idleState = events.state;
    for (const event of events.tokens) e.play(event.token, event.scale);
    e.setBeam(beamLevel(parked));
    e.setCrackle(0);
    for (const bounce of bounces.update(parked, now)) e.playBounce(bounce.scale);
    if (signals.snapshot !== e.snapshot) e.setSnapshot(signals.snapshot);
  }]);
  const idle = await render(20, idleSteps);
  out.idle = { voices: idle.voices, peakDb: idle.peakDb };
  let previous = parked, restState = createCombatSfxState();
  const resting = await render(10, Array.from({ length: 100 }, (_, i): Step => [i / 10 + 0.025, e => {
    const now = 1000 + i * 100, current = frame({ self: { ...parked.self, vx: i % 2 ? -1 : 1 }, recvAt: now });
    const contact = serverShipContact(restState, "player_bounced", 100, "ship.bounce", previous, current, now);
    if (contact) e.play(contact.token, contact.scale);
    const derived = deriveCombatSignals(previous, current, 7, restState, now);
    for (const event of derived.tokens) e.play(event.token, event.scale);
    previous = current;
    restState = derived.state;
  }]));
  out.resting = { voices: resting.voices, peakDb: resting.peakDb };
  const thrust = await render(3.6, [[0.1, e => e.setThrust(true)], [2.6, e => e.setThrust(false)]]);
  out.thrust = { steadyStdDb: thrust.std(0.6, 2.5), levelDb: thrust.at(1.5), after: thrust.at(3.3), peakDb: thrust.peakDb };
  for (const [k, tok] of [["ship", "ship.explode"], ["cannon", "explode.cannon"], ["small", "explode.small"]] as const) {
    const r = await render(7.5, [[0.1, e => e.play(tok, 1)]]); out["death." + k] = { tailEnd: r.end - 0.1, peakDb: r.peakDb };
  }
  for (const codec of ["opus", "mp3"] as const) {
    for (const variant of [0, 1]) {
      const r = await render(3.2, [[0.1, e => e.play("explode.cannon", 1)]], codec, { token: "explode.cannon", index: variant });
      out[`cannon.${codec}.${variant + 1}`] = { ...cannonSpectrum(r.samples, Math.round(r.firstVoice * SR)), peakDb: r.peakDb,
        voices: r.voices, oscillators: r.oscillators };
    }
    for (const order of ["server-first", "derived-first"] as const) {
      const r = await render(0.35, [[0.1, e => {
        const hit = frame({ self: { ...parked.self, vx: 82 }, recvAt: 1000 });
        let state = { ...createCombatSfxState(), seeded: true };
        const server = () => {
          const contact = serverShipContact(state, "player_bounced", 100, "ship.bounce", parked, hit, 1000);
          if (contact) e.play(contact.token, contact.scale);
        };
        const derive = () => {
          const derived = deriveCombatSignals(parked, hit, 7, state, 1000);
          for (const event of derived.tokens) e.play(event.token, event.scale);
          state = derived.state;
        };
        if (order === "server-first") { server(); derive(); } else { derive(); server(); }
      }]], codec);
      out[`spring.${codec}.${order}`] = { ...springSpectrum(r.samples, Math.round(r.firstVoice * SR)),
        voices: r.voices, oscillators: r.oscillators };
    }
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
  const pack = await (await fetch("/audio/vector-arcade/pack.json")).json() as AudioPackManifest;
  const audit: Record<string, ReturnType<typeof drumProfile> & { peakDb: number; energyDb: number; pitchHz?: number[] }> = {};
  for (const token of ["weapon.cannon", "explode.small", "ship.hit", "ship.wall_hit", "explode.cannon", "weapon.fire",
    "weapon.missile", "ball.enemy_pickup", "ball.lost", "device.ecm", "ship.explode"]) {
    const sources = pack.tokens[token].srcs;
    for (let index = 0; index < sources.length; index++) {
      for (const codec of ["opus", "mp3"] as const) {
        const r = await render(7.2, [[0.1, e => e.play(token)]], codec, { token, index });
        const source = codec === "opus" ? sources[index] : sources[index].replace(/\.ogg$/, ".mp3");
        const start = Math.round(r.firstVoice * SR);
        const pitchTimes = token.startsWith("ball.") ? [0.04, 0.20, 0.36] :
          token === "weapon.cannon" || token === "weapon.fire" ? [0.004, 0.030, 0.060] : [];
        const pitchHz = pitchTimes.length ? pitchTimes.map(sec => dominantHz(r.samples, start + Math.round(sec * SR), 2048)) : undefined;
        audit[source] = { ...drumProfile(r.samples, start), pitchHz, peakDb: r.peakDb, energyDb: r.energy };
      }
    }
  }
  const spark = await render(1, [[0.05, e => e.setCrackle(80)], [0.55, e => e.resetCrackle()]]);
  audit["spark crackle"] = { ...drumProfile(spark.samples, Math.round(spark.firstVoice * SR)), peakDb: spark.peakDb, energyDb: spark.energy };
  out.drumAudit = audit;
  try { out.classic = await classicScenarios(); } catch (error) { out.classic = { error: String(error) }; }
  try { out.elevenlabs = await elevenlabsScenarios(); } catch (error) { out.elevenlabs = { error: String(error) }; }
  return out;
};

/** A pack that extends Vector Arcade: every resolved sample decodes in both codecs (and its channel counts), and every server event
 *  Vector Arcade plays starts a decoded sample (no synth fallback). */
async function coverage(id: string) {
  const packs = { "vector-arcade": await manifest("vector-arcade"), [id]: await manifest(id) };
  const pack = resolveAudioPack(id, packs)!, plain = resolveAudioPack("vector-arcade", packs)!, decoded: Record<string, unknown> = {};
  for (const codec of ["opus", "mp3"] as const) {
    const ctx = new OfflineAudioContext(1, SR, SR), e = new AudioEngine({ enabled: true, muted: false, volume: 1 }, location.origin + "/audio/");
    e.assetVersion = ""; e.opus = codec === "opus";
    const srcs = [...new Set(Object.values(pack.tokens).flatMap(t => t.srcs))], failed: string[] = [], channels = new Set<number>();
    for (const src of srcs) {
      const url = e.resolveAssetUrl(src, pack);
      try { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); const b = await ctx.decodeAudioData(await r.arrayBuffer()); if (!src.startsWith("../")) channels.add(b.numberOfChannels); } catch { failed.push(new URL(url).pathname); }
    }
    decoded[codec] = { total: srcs.length, own: srcs.filter(src => !src.startsWith("../")).length, failed, channels: [...channels] };
  }
  const events = SERVER_SOUND_NAMES.map((name, i) => ({ name, va: serverSoundToken(i, plain), token: serverSoundToken(i, pack) })).filter(x => x.va);
  const tokens = [...new Set(events.map(x => x.token).filter((t): t is string => !!t))], silent = events.filter(x => !x.token).map(x => x.name);
  const sweep = await render(tokens.length * 0.3 + 7, tokens.map((token, i): Step => [0.1 + i * 0.3, e => {
    const tok = e.pack?.tokens[token], buffers = (e as any).buffers as Map<string, AudioBuffer | null>;
    if (!tok?.srcs.length || !tok.srcs.every(src => buffers.get(e.resolveAssetUrl(src)))) silent.push(token);
    e.play(token);
  }]), "opus", undefined, id);
  if (sweep.oscillators) silent.push(`${sweep.oscillators} synth fallbacks`);
  return { decoded, events: events.length, tokens: tokens.length, silent, peakDb: sweep.peakDb };
}

/** Classic pack (0.5.32): coverage, and thrust.au / beep_robotic.au drive the continuous engine and beam voices. */
async function classicScenarios() {
  const out: Record<string, unknown> = await coverage("classic");
  for (const codec of ["opus", "mp3"] as const) {
    let sample = false;
    const thrust = await render(3.6, [[0.1, e => e.setThrust(true)], [1.5, e => { sample = (e as any).thrustVoice?.sample === true; }], [2.6, e => e.setThrust(false)]], codec, undefined, "classic");
    out[`thrust.${codec}`] = { steadyStdDb: thrust.std(0.6, 2.5), levelDb: thrust.at(1.5), after: thrust.at(3.3), peakDb: thrust.peakDb, sample };
    let beam = false;
    const tractor = await render(5, [[0.1, e => e.setBeam({ active: true, own: true, level: 1 })], [2, e => { beam = (e as any).beam?.sample === true; }],
      [4.1, e => e.setBeam({ active: false, own: false, level: 0 }), 600]], codec, undefined, "classic");
    const steady = Array.from({ length: 68 }, (_, i) => tractor.at(0.6 + i * 0.05));
    out[`tractor.${codec}`] = { steadyStdDb: tractor.std(0.6, 4.0), levelDb: tractor.at(2), dipDb: Math.max(...steady) - Math.min(...steady), after: tractor.at(4.9), sample: beam };
  }
  return out;
}

/** ElevenLabs pack (0.5.33): coverage, and four shots in a row play the three shot files in turn, then the first again (60 real ms apart: cooldownMs runs on the wall clock). */
async function elevenlabsScenarios() {
  const out: Record<string, unknown> = await coverage("elevenlabs");
  for (const codec of ["opus", "mp3"] as const) {
    const shots = await render(2.4, [0.1, 0.6, 1.1, 1.6].map((t): Step => [t, e => e.play("weapon.fire"), 60]), codec, undefined, "elevenlabs");
    out[`shots.${codec}`] = { durations: shots.durations, oscillators: shots.oscillators, peakDb: shots.peakDb };
  }
  return out;
}
