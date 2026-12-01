// Render clock and local turn prediction. Pure and DOM-free so the unit tests can drive them with synthetic packets.
//
// PlayoutClock: every server frame carries the server's authoritative tick counter (`loops`). Frames are placed on a
// timeline by that counter (ts = ref + Δloops · msPerLoop), not by when their packet happened to arrive, so network
// jitter never leaks into motion speed. Arrival times only (1) nudge the timeline's offset slowly (PLL-style, ~1 s), and
// (2) measure jitter, which sizes the playout delay. Rendering happens at now − delay, interpolating between the two
// frames around that time; if the next frame is late, motion continues by bounded, smoothly saturating extrapolation
// (≤ EXTRAP_MAX frame spans) instead of freezing at the last frame and surging when the late one lands.
import { clamp, wrapDelta } from "./util";

export interface Timed { loops: number; recvAt: number; ts?: number }

/** most a late frame is extrapolated past the latest real one, in frame spans (a soft limit, see softcap) */
export const EXTRAP_MAX = 1.25;
const KNEE = 0.5;
/** smooth saturating map [0, ∞) → [0, M]: identity up to ½ frame (a slightly late frame lands exactly where we already
 *  are), then an exponential approach to M (C¹-continuous at the knee) */
export const softcap = (e: number, M = EXTRAP_MAX) => e <= KNEE ? e : KNEE + (M - KNEE) * (1 - Math.exp(-(e - KNEE) / (M - KNEE)));

export class PlayoutClock<F extends Timed = Timed> {
  hist: F[] = [];
  msPerLoop = 0;            // estimated server tick length (ms per `loops` step)
  span = 1;                 // loops between consecutive frames (EMA; 1 when the server sends every tick)
  jitter = 0;               // mean absolute arrival error vs the timeline (ms, EMA)
  private refLoops = 0; private refTs = 0; private nominal = 0;
  resyncs = 0; extrapolating = false; lastAlpha = 0;
  constructor(public maxHist = 16) {}

  reset() { this.hist.length = 0; this.msPerLoop = 0; this.span = 1; this.jitter = 0; this.refTs = 0; this.refLoops = 0; this.extrapolating = false; }

  /** add a server frame; `nominalMs` = 1000 / setup.fps */
  push(f: F, nominalMs: number) {
    nominalMs = nominalMs > 0 ? nominalMs : 1000 / 14;
    if (!(this.msPerLoop > 0) || Math.abs(nominalMs / this.nominal - 1) > 0.05) { this.msPerLoop = nominalMs; this.nominal = nominalMs; }
    const last = this.hist[this.hist.length - 1];
    const dl = last ? f.loops - this.refLoops : 0;
    let resync = !last || dl <= 0 || dl > 500;
    if (!resync) {
      const pred = this.refTs + dl * this.msPerLoop, e = f.recvAt - pred;
      if (Math.abs(e) > Math.max(250, 6 * this.frameMs)) resync = true;   // tab was hidden, server paused, route change
      else {
        this.jitter += (Math.abs(e) - this.jitter) * 0.05;
        this.span += (clamp(dl, 1, 8) - this.span) * 0.05;
        // frequency: tiny correction proportional to the phase error, bounded to ±50% of nominal
        this.msPerLoop = clamp(this.msPerLoop * (1 + 0.0004 * clamp(e / this.msPerLoop, -2, 2)), this.nominal * 0.5, this.nominal * 2);
        // phase: drift toward arrivals with a ~1 s time constant (k per frame ≈ frame / 1000 ms)
        const k = clamp(this.frameMs / 1000, 0.005, 0.08);
        f.ts = pred + k * e;
      }
    }
    if (resync) {
      if (last) this.resyncs++;
      f.ts = f.recvAt; if (!last || dl <= 0) this.hist.length = 0;
    }
    this.refLoops = f.loops; this.refTs = f.ts!;
    this.hist.push(f); if (this.hist.length > this.maxHist) this.hist.shift();
  }
  /** time between frames on the timeline (ms) */
  get frameMs() { return Math.max(1, this.span * this.msPerLoop); }
  /** playout delay: one frame + jitter headroom (≥ ½ frame, ~2.5× mean jitter, ≤ 2 frames) */
  get delay() { const fm = this.frameMs; return fm + clamp(2.5 * this.jitter + 2, 0.5 * fm, 2 * fm); }

  /** frames to draw at `now`: [newer B, older A, alpha] (alpha in A→B frame spans; > 1 = bounded extrapolation past B) */
  pick(now: number): [F | null, F | null, number] {
    const h = this.hist; if (!h.length) return [null, null, 1];
    if (h.length === 1) { this.extrapolating = false; return [h[0], null, 1]; }
    const t = now - this.delay, B = h[h.length - 1], A = h[h.length - 2];
    if (t >= B.ts!) {   // the next frame is late: continue A→B motion, softly capped
      const sp = Math.max(1, B.ts! - A.ts!), e = (t - B.ts!) / sp;
      this.extrapolating = e > 0.02; return [B, A, this.lastAlpha = 1 + softcap(e)];
    }
    this.extrapolating = false;
    for (let i = h.length - 1; i > 0; i--) {
      const a = h[i - 1], b = h[i];
      if (a.ts! <= t) return [b, a, this.lastAlpha = clamp((t - a.ts!) / Math.max(1, b.ts! - a.ts!), 0, 1)];
    }
    return [h[1], h[0], this.lastAlpha = 0];   // before our oldest pair: hold the oldest
  }
}

/** interpolate a heading on the 0..res ring the short way (alpha may exceed 1 for extrapolation) */
export function lerpDir(a: number, b: number, alpha: number, res: number) {
  const d = wrapDelta(b - a, res); if (Math.abs(d) > res / 4) return b;   // a jump (respawn, warp): don't sweep through
  const v = a + d * alpha; return ((v % res) + res) % res;
}

// TurnPredictor: the pilot's own heading responds to A/S at once instead of one round trip + playout delay later.
// A local heading is integrated from the turn keys at a learned turn rate, recorded over time, and continuously
// reconciled: the authoritative (rendered) heading corresponds to inputs sent `lagMs` ago, so it is compared with what
// we predicted back then and the difference is eased into the present (and into the history, so it is not re-applied).
// Large disagreements (respawn, server-forced turns) snap to the server.
//
// On key-up the nose STOPS (it does not keep coasting locally). XPilot's server coast is tiny at the default
// turnresistance 0.22 (~1 unit over a couple of 50 Hz ticks) and is eased in forward-only. The previous 30 ms local
// decay kept turning ~4 units after release, then the 110 ms reconcile pulled the nose back — the "turns back a bit
// after I stop" bug. After release, backward corrections are absorbed into the history only, so prediction never
// visibly reverses; any leftover server heading is approached only forward. Lead is capped at ~1 RTT so a slightly
// high rate cannot run away.
export class TurnPredictor {
  dir = NaN;                 // predicted heading (0..res)
  rate = 0;                  // learned steady turn rate (res units per ms); 0 = unknown, no prediction yet
  private w = 0;             // current local turn velocity (res units / ms)
  private h: { t: number; d: number }[] = [];   // unwrapped local headings over time
  private u = 0;             // unwrapped local heading
  private lastAuth = NaN; private lastT = 0; private heldSince = 0; private heldDir = 0; private authW = 0;
  private lastSign = 0;      // last non-zero turn direction, used to reject backward snaps after release
  constructor(public res = 128, public riseMs = 30, public reconcileMs = 110) {}
  reset() { this.dir = NaN; this.w = 0; this.h.length = 0; this.lastAuth = NaN; this.lastT = 0; this.heldSince = 0; this.heldDir = 0; this.authW = 0; this.lastSign = 0; }

  /** advance to `now` with turn input `turn` (+1 left / counter-clockwise, −1 right, 0 none); returns the heading to draw */
  step(now: number, turn: number, auth: number, lagMs: number): number {
    const R = this.res, dt = this.lastT ? clamp(now - this.lastT, 0, 100) : 0; this.lastT = now;
    if (!Number.isFinite(auth)) return this.dir;
    // learn the server's steady turn rate from the authoritative heading while a key has been held long enough
    if (Number.isFinite(this.lastAuth) && dt > 0) {
      const wa = wrapDelta(auth - this.lastAuth, R) / dt; this.authW += (wa - this.authW) * (1 - Math.exp(-dt / 60));
    }
    this.lastAuth = auth;
    if (turn !== this.heldDir) { this.heldDir = turn; this.heldSince = now; }
    if (turn) this.lastSign = turn;
    if (turn && now - this.heldSince > lagMs + 150 && Math.sign(this.authW) === turn && Math.abs(this.authW) > 1e-4) {
      const r = Math.abs(this.authW); this.rate = this.rate > 0 ? this.rate + (r - this.rate) * (1 - Math.exp(-dt / 300)) : r;
    }
    if (!Number.isFinite(this.dir) || this.rate <= 0) {   // nothing learned yet: just follow the server
      this.dir = auth; this.u = auth; this.w = 0; this.h.length = 0; this.h.push({ t: now, d: this.u }); return auth;
    }
    if (turn) {
      // rise toward ±rate with a short time constant (the server with turnresistance 0.22 also spins up in ~1–2 ticks)
      this.w += (turn * this.rate - this.w) * (1 - Math.exp(-dt / this.riseMs));
      this.u += this.w * dt;
      const authU = this.u - wrapDelta(this.u - auth, R), maxLead = Math.max(lagMs, 40) * this.rate + 1;
      if ((this.u - authU) * turn > maxLead) this.u = authU + turn * maxLead;
    } else {
      this.w = 0;   // stop at once on release: no local coast (that is what overshot and then snapped back)
    }
    this.h.push({ t: now, d: this.u });
    while (this.h.length > 2 && this.h[1].t < now - 1500) this.h.shift();
    // reconcile against what we predicted lagMs ago
    const past = this.at(now - lagMs), err = wrapDelta(auth - past, R);
    if (Math.abs(err) > R / 8) {   // respawn / bounce / server turned us: trust the server
      this.u = auth; this.w = 0; this.h.length = 0; this.h.push({ t: now, d: auth });
    } else {
      const c = err * (1 - Math.exp(-dt / this.reconcileMs));
      for (const p of this.h) p.d += c;
      // after release, never pull the visible nose backward against the last turn; leftover error is written off
      // in the history (so it is not re-applied) and any server heading still ahead is eased in forward
      if (!(turn === 0 && this.lastSign && c * this.lastSign < 0)) this.u += c;
    }
    if (Math.abs(this.u) > 1e6) { const s = this.u - (((this.u % R) + R) % R); this.u -= s; for (const p of this.h) p.d -= s; }
    return this.dir = ((this.u % R) + R) % R;
  }
  /** local (unwrapped) heading at time t, linearly interpolated from the history */
  private at(t: number): number {
    const h = this.h; if (!h.length) return this.u;
    if (t <= h[0].t) return h[0].d;
    for (let i = h.length - 1; i > 0; i--) if (h[i - 1].t <= t) { const a = h[i - 1], b = h[i]; return a.d + (b.d - a.d) * clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1); }
    return h[h.length - 1].d;
  }
}
