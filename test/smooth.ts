// Render clock (loops-driven playout, bounded extrapolation), turn prediction, robot tags, nav lights, item glyphs.
import test from "node:test"; import assert from "node:assert/strict";
import { PlayoutClock, TurnPredictor, softcap, lerpDir, EXTRAP_MAX } from "../client/src/clock";
import { scale2x, itemMask16, itemMask64, itemCoverage, drawItemIcon, cutStairs, maskContours, maskComponents, SMOOTH_ITEMS, NUM_ITEMS } from "../client/src/items";
import { wrapDelta } from "../client/src/util";

/** deterministic jittery arrivals: server ticks every `ms`, one-way delay base + jitter (seeded) */
function arrivals(n: number, ms: number, jitter: number, seed = 1, base = 40) {
  let s = seed; const r = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const out: { loops: number; recvAt: number }[] = [];
  for (let i = 0; i < n; i++) out.push({ loops: 1000 + i, recvAt: 5000 + i * ms + base + r() * jitter });
  out.sort((a, b) => a.recvAt - b.recvAt);   // (reordering is dropped by the client; arrivals are in order here)
  return out.filter((f, i, a) => i === 0 || f.loops > a[i - 1].loops);
}
/** simulate: render at 120 Hz, return the render-time loops position (A.loops + alpha·span) per draw */
function simulate(frames: { loops: number; recvAt: number }[], ms: number, hz = 120) {
  const c = new PlayoutClock(); let fi = 0; const pos: number[] = [], alphas: number[] = [];
  const t0 = frames[0].recvAt, t1 = frames[frames.length - 1].recvAt;
  for (let now = t0; now < t1; now += 1000 / hz) {
    while (fi < frames.length && frames[fi].recvAt <= now) c.push({ ...frames[fi++] }, ms);
    const [B, A, al] = c.pick(now); if (!B || !A) continue;
    pos.push(A.loops + al * (B.loops - A.loops)); alphas.push(al);
  }
  return { c, pos, alphas };
}

test("clock: timestamps come from the loops counter, not arrival time", () => {
  const c = new PlayoutClock();
  const fr = arrivals(200, 20, 15);
  for (const f of fr) c.push(f as any, 20);
  const h = c.hist; for (let i = 1; i < h.length; i++) {
    const d = h[i].ts! - h[i - 1].ts!, dl = h[i].loops - h[i - 1].loops;
    assert.ok(Math.abs(d - 20 * dl) < 1.5, `evenly spaced on the server clock: Δts ${d.toFixed(2)} for ${dl} loops`);
  }
  assert.ok(Math.abs(c.msPerLoop - 20) < 0.5, `tick estimate ${c.msPerLoop}`);
  assert.ok(c.jitter > 1 && c.jitter < 10, `jitter measured ${c.jitter}`);
});

test("clock: motion is uniform at 120 Hz on a jittery 50 Hz stream (no fast-slow-fast)", () => {
  const { pos, c } = simulate(arrivals(500, 20, 18, 7), 20);
  const steps = pos.slice(240).map((p, i, a) => i ? p - a[i - 1] : NaN).slice(1);   // after ~2 s of settling
  const want = (1000 / 120) / 20, worst = Math.max(...steps.map(s => Math.abs(s - want)));
  const back = steps.filter(s => s < 0).length;
  assert.equal(back, 0, "never moves backwards");
  assert.ok(worst < want * 0.35, `per-draw advance stays within 35% of ${want.toFixed(3)} loops (worst error ${worst.toFixed(3)})`);
  assert.ok(c.delay >= 30 && c.delay <= 60, `adaptive delay ${c.delay.toFixed(1)} ms ≈ 1.5–3 ticks`);
});

test("clock: old arrival-time clock would have stuttered on the same stream (regression guard)", () => {
  // the 0.5.4 scheme: ts from arrivals, a fixed ~22 ms margin, alpha hard-clamped at 1 → stalls on late packets
  const fr = arrivals(500, 20, 18, 7); let stalls = 0; const c = new PlayoutClock();
  let fi = 0, lastPos = -1, same = 0;
  for (let now = fr[0].recvAt; now < fr[fr.length - 1].recvAt; now += 1000 / 120) {
    while (fi < fr.length && fr[fi].recvAt <= now) c.push({ ...fr[fi++] }, 20);
    const [B, A, al] = c.pick(now); if (!B || !A) continue; const p = A.loops + al * (B.loops - A.loops);
    if (Math.abs(p - lastPos) < 1e-9) { if (++same === 2) stalls++; } else same = 0; lastPos = p;
  }
  assert.equal(stalls, 0, "new clock never holds the same position for 2+ draws");
});

test("clock: a late frame extrapolates smoothly and boundedly, then resumes without a jump", () => {
  const c = new PlayoutClock();
  for (let i = 0; i < 100; i++) c.push({ loops: i, recvAt: 1000 + i * 20 }, 20);
  const last = c.hist[c.hist.length - 1];
  const pos = (now: number) => { const [B, A, al] = c.pick(now); return A!.loops + al * (B!.loops - A!.loops); };
  const now0 = last.ts! + c.delay;   // exactly at the latest frame
  assert.ok(Math.abs(pos(now0) - 99) < 1e-6);
  const p1 = pos(now0 + 10), p2 = pos(now0 + 20), p3 = pos(now0 + 200);
  assert.ok(p1 > 99 && p2 > p1, "keeps moving past the latest frame");
  assert.ok(p3 < 99 + EXTRAP_MAX + 1e-9, `bounded: ${p3.toFixed(3)} ≤ 99 + ${EXTRAP_MAX}`);
  assert.ok(c.extrapolating);
  // frame 100 arrives 15 ms late: the render position barely moves when it lands
  const before = pos(now0 + 15); c.push({ loops: 100, recvAt: 1000 + 100 * 20 + 15 }, 20); const after = pos(now0 + 15);
  assert.ok(Math.abs(after - before) < 0.1, `continuous across the late arrival (${before.toFixed(3)} → ${after.toFixed(3)})`);
});

test("clock: softcap is ~identity near 0 and never exceeds the cap", () => {
  assert.ok(Math.abs(softcap(0.05) - 0.05) < 0.002); assert.ok(softcap(100) <= EXTRAP_MAX && softcap(3) < EXTRAP_MAX); assert.equal(softcap(-0.5), -0.5);
  for (let e = 0; e < 5; e += 0.1) assert.ok(softcap(e + 0.1) >= softcap(e), "monotonic");
});

test("clock: resync after a long gap, and frames with skipped loops keep their spacing", () => {
  const c = new PlayoutClock();
  for (let i = 0; i < 50; i++) c.push({ loops: 2 * i, recvAt: 1000 + i * 40 }, 20);   // server sends every 2nd tick
  assert.ok(Math.abs(c.span - 2) < 0.6, `span ${c.span}`); assert.ok(c.frameMs > 30, `frame ${c.frameMs}`);
  c.push({ loops: 100, recvAt: 9000 }, 20);   // 5 s later (tab hidden): resync, no giant extrapolation
  assert.equal(c.resyncs, 1); assert.equal(c.hist[c.hist.length - 1].ts, 9000);
  c.reset(); assert.equal(c.hist.length, 0);
});

test("lerpDir interpolates headings the short way across the wrap, and cuts on big jumps", () => {
  assert.equal(lerpDir(120, 4, 0.5, 128), 126); assert.equal(lerpDir(124, 4, 0.5, 128), 0);
  assert.equal(lerpDir(10, 20, 0.5, 128), 15);
  assert.equal(lerpDir(10, 20, 1.2, 128), 22);
  assert.equal(lerpDir(0, 64, 0.5, 128), 64);
});

test("turn prediction: the nose turns at once, matches the server once it catches up, settles on release", () => {
  const RES = 128, lag = 140, rate = 0.12;   // server turns 0.12 units/ms after `lag`
  const tp = new TurnPredictor(RES);
  let srv = 0; const inputs: { t: number; turn: number }[] = [];
  const turnAt = (t: number) => (t >= 1000 && t < 2500) || (t >= 4000 && t < 4600) ? 1 : 0;
  const out: { t: number; d: number; auth: number }[] = [];
  for (let t = 0; t < 6000; t += 1000 / 120) {
    inputs.push({ t, turn: turnAt(t) });
    const tin = t - lag, tr = tin >= 0 ? turnAt(tin) : 0; srv = ((srv + tr * rate * (1000 / 120)) % RES + RES) % RES;
    out.push({ t, d: tp.step(t, turnAt(t), srv, lag), auth: srv });
  }
  assert.ok(tp.rate > 0.1 && tp.rate < 0.14, `learned rate ${tp.rate}`);
  // second turn (rate learned): within 30 ms of pressing, the predicted nose has moved, the server's has not
  const at = (t: number) => out.find(o => o.t >= t)!;
  const p = at(4030); assert.ok(wrapDelta(p.d - at(4000).d, RES) > 1.5, "predicted heading moved immediately");
  assert.ok(Math.abs(wrapDelta(p.auth - at(4000).auth, RES)) < 1e-9, "server heading still waiting for the round trip");
  // mid-turn, prediction ≈ server heading + lag·rate (it is ahead by the latency it hides)
  const mid = at(4450), ahead = wrapDelta(mid.d - mid.auth, RES);
  assert.ok(Math.abs(ahead - lag * rate) < 4, `ahead by ${ahead.toFixed(2)} ≈ ${(lag * rate).toFixed(2)}`);
  // after release and the server catching up, prediction converges onto the authoritative heading
  const end = at(5900); assert.ok(Math.abs(wrapDelta(end.d - end.auth, RES)) < 0.2, `converged (${wrapDelta(end.d - end.auth, RES)})`);
  // a server snap (respawn) is followed at once
  const d2 = tp.step(6000, 0, (end.auth + 64) % RES, lag); assert.ok(Math.abs(wrapDelta(d2 - (end.auth + 64), RES)) < 1e-6);
});

test("turn prediction: no backward snap after releasing A/S at 80–120 ms RTT (TNG-like physics)", () => {
  // game1-like: 50 Hz, timeStep 0.25 (gameSpeed/FPS), turnspeed 40, turnresistance 0.22. The authoritative heading
  // the client sees is the server's heading delayed by keyRtt + playout (the same lagMs we pass the predictor).
  const RES = 128, tickMs = 20, timeStep = 0.25, turnspeed = 40, resist = 0.22;
  const press = (rtt: number, delay: number) => {
    const lagMs = rtt + delay, tp = new TurnPredictor(RES);
    let sdir = 0, svel = 0, nextTick = 0;
    const turnAt = (t: number) => (t >= 1000 && t < 1600) || (t >= 2800 && t < 3400) ? 1 : 0;
    const out: { t: number; d: number; auth: number }[] = [];
    for (let t = 0; t < 5000; t += 1000 / 120) {
      while (nextTick <= t) {
        const keys = turnAt(nextTick - lagMs);
        svel += keys * turnspeed * timeStep; if (resist) svel *= resist;
        sdir += svel; while (sdir < 0) sdir += RES; while (sdir >= RES) sdir -= RES;
        if (!resist) svel = 0;
        nextTick += tickMs;
      }
      out.push({ t, d: tp.step(t, turnAt(t), sdir, lagMs), auth: sdir });
    }
    const at = (t: number) => out.find(o => o.t >= t)!;
    // second turn (rate already learned): the nose must move at once, then never go backward after release
    assert.ok(wrapDelta(at(2830).d - at(2800).d, RES) > 1.5, `rtt ${rtt}: immediate turn`);
    let u = at(3390).d, peak = u, back = 0;
    for (const e of out.filter(o => o.t >= 3400 && o.t <= 4800)) {
      const du = wrapDelta(e.d - u, RES); u = e.d;
      if (du > 0) peak += du;
      if (du < -0.15) back = Math.min(back, du);
    }
    assert.ok(back === 0, `rtt ${rtt}: no backward snap after release (worst ${back.toFixed(3)} units)`);
    const end = at(4800);
    const ahead = wrapDelta(end.d - end.auth, RES);
    assert.ok(ahead >= -0.5 && ahead < 3, `rtt ${rtt}: ended on or slightly ahead of the server (${ahead.toFixed(2)}), not behind or wildly over`);
    return { rate: tp.rate, back, ahead };
  };
  const a = press(80, 30), b = press(120, 30);
  assert.ok(a.rate > 0.1 && a.rate < 0.18 && b.rate > 0.1 && b.rate < 0.18, `learned rates ${a.rate}, ${b.rate}`);
});

test("marking lights default to the leftmost / rightmost hull points (Parse_shape_str)", async () => {
  const { shipLights } = await import("../client/src/render");
  const l = shipLights([[15, 0], [-9, 8], [-9, -8]]);
  assert.deepEqual(l, { l: [[-9, 8]], r: [[-9, -8]] });
  assert.deepEqual(shipLights([[15, 0], [-9, 8], [-9, -8]], [[1, 2]], [[3, -4]]), { l: [[1, 2]], r: [[3, -4]] });
});

test("item glyphs: Scale2x keeps every block, smooths diagonals; HiDPI coverage is exact at 1× and anti-aliased at 2×", () => {
  // a solid staircase gets its inner corner rounded; a sparse diagonal (dots) is left as dots
  const st = scale2x(new Uint8Array([1, 1, 1, 0]), 2, 2);   // 4×4 out; the empty pixel's block starts at (2,2)
  assert.equal(st[2 * 4 + 2], 1, "inner corner of the L filled"); assert.equal(st[3 * 4 + 3], 0, "far corner stays empty");
  assert.equal(st[1 * 4 + 1], 1, "solid interior stays solid");
  const dots = scale2x(new Uint8Array([1, 0, 0, 1]), 2, 2);
  assert.deepEqual([...dots], [1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1]);
  for (let i = 0; i < NUM_ITEMS; i++) {
    const m16 = itemMask16(i)!, m64 = itemMask64(i)!;
    let on16 = 0, on64 = 0; for (const v of m16) on16 += v; for (const v of m64) on64 += v;
    assert.ok(Math.abs(on64 / 16 - on16) <= Math.max(4, on16 * 0.25), `item ${i}: area within 25% (never eroded) (${on16} vs ${on64 / 16})`);
    for (let j = 0; j < 256; j++) if (m16[j]) { const x = j % 16, y = j >> 4; assert.equal(m64[(4 * y + 1) * 64 + 4 * x + 1], 1, `item ${i}: pixel ${x},${y} kept`); }
    const c16 = itemCoverage(i, 16)!; assert.deepEqual([...c16].map(v => v ? 1 : 0), [...m16], `item ${i}: 1× is the classic bitmap`);
    const c32 = itemCoverage(i, 32)!; assert.equal(c32.length, 1024);
    assert.ok(c32.some(v => v === 255) && c32.every(v => v >= 0 && v <= 255));
  }
});

test("item icons: proposed vectors match the 0.5.11 set; the rest stay classic bitmaps", () => {
  // proposed HiDPI vectors, faithful to ITEM_BITS; Fuel, Rearshot, etc. stay 16×16 XBM
  for (let i = 0; i < NUM_ITEMS; i++) assert.ok(SMOOTH_ITEMS.has(i), `item ${i} is a vector icon`);
  const ops: string[] = [];
  const rec = (name: string) => (..._a: unknown[]) => { ops.push(name); };
  const g = {
    save: rec("save"), restore: rec("restore"),
    beginPath: rec("beginPath"), closePath: rec("closePath"),
    moveTo: rec("moveTo"), lineTo: rec("lineTo"),
    quadraticCurveTo: rec("quadraticCurveTo"), bezierCurveTo: rec("bezierCurveTo"),
    arc: rec("arc"), ellipse: rec("ellipse"), arcTo: rec("arcTo"),
    rect: rec("rect"), fillRect: rec("fillRect"), roundRect: rec("roundRect"),
    fill: rec("fill"), stroke: rec("stroke"),
    setLineDash: rec("setLineDash"), scale: rec("scale"), translate: rec("translate"), rotate: rec("rotate"),
    clip: rec("clip"),
    set fillStyle(_v: string) { ops.push("fillStyle"); },
    set strokeStyle(_v: string) { ops.push("strokeStyle"); },
    set lineWidth(_v: number) { ops.push("lineWidth"); },
    set lineCap(_v: string) { ops.push("lineCap"); },
    set lineJoin(_v: string) { ops.push("lineJoin"); },
    set miterLimit(_v: number) { ops.push("miterLimit"); },
    set globalAlpha(_v: number) { ops.push("globalAlpha"); },
    set globalCompositeOperation(_v: string) { ops.push("globalCompositeOperation"); },
  } as unknown as CanvasRenderingContext2D;
  for (let i = 0; i < NUM_ITEMS; i++) {
    ops.length = 0;
    assert.equal(drawItemIcon(g, i, "#ff3a27"), SMOOTH_ITEMS.has(i), `drawItemIcon(${i})`);
    if (SMOOTH_ITEMS.has(i)) assert.ok(ops.includes("fill") || ops.includes("stroke"), `item ${i} paints`);
  }
  ops.length = 0; drawItemIcon(g, 8, "#fff");
  assert.ok(ops.includes("ellipse"), "mine is a smooth oval of the classic 16×6 proportions");
  // Wideangle / Laser: open chevron (no closing stern bar)
  for (const i of [1, 11]) {
    ops.length = 0; drawItemIcon(g, i, "#fff");
    assert.ok(ops.includes("moveTo") && ops.includes("lineTo") && ops.includes("stroke"), `item ${i} draws an open ship-V`);
    assert.ok(!ops.includes("closePath"), `item ${i} has no closing stern bar`);
  }
  // Closed triangles / dashed triangles / H / capsule
  for (const i of [4, 6, 7, 12, 13, 15, 20]) {
    ops.length = 0; drawItemIcon(g, i, "#fff");
    assert.ok(ops.includes("moveTo") && ops.includes("lineTo") && ops.includes("closePath"), `item ${i} draws a closed path`);
    assert.ok(!ops.includes("roundRect") || i === 19, `item ${i} is not a rounded box`);
  }
  ops.length = 0; drawItemIcon(g, 13, "#fff");
  assert.ok(!ops.includes("roundRect"), "tractor top-right is a triangle, not a square");
  assert.equal(ops.filter(o => o === "closePath").length >= 2, true, "tractor draws two triangle ships");
  ops.length = 0; drawItemIcon(g, 14, "#fff");
  assert.ok(ops.includes("arc") && ops.includes("fill"), "autopilot is a ring + disc, not a triangle ship");
  ops.length = 0; drawItemIcon(g, 10, "#fff");
  assert.ok(ops.includes("arc"), "ECM uses circular arcs");
  ops.length = 0; drawItemIcon(g, 18, "#fff");
  assert.ok(ops.includes("clip") && ops.includes("stroke"), "phasing is a ship sliced by diagonal stripes");
  for (let i = 0; i < NUM_ITEMS; i++) { ops.length = 0; drawItemIcon(g, i, "#fff"); assert.ok(!ops.includes("globalAlpha"), `item ${i}: mono, no opacity fade`); }
  // a closed rectangle's long sides stay; a closed 1-pixel staircase loses its jaggies
  const rect: [number, number][] = [[0, 0], [4, 0], [4, 2], [0, 2]];
  assert.deepEqual(cutStairs(rect), rect);
  const stair: [number, number][] = [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [0, 2]];
  const cut = cutStairs(stair);
  assert.ok(cut.length < stair.length, "unit stairs are removed");
  assert.ok(cut.some(p => p[0] === 0 && p[1] === 0) && cut.some(p => p[0] === 0 && p[1] === 2));
  const ship = itemMask16(12)!;
  const big = maskComponents(ship, true).sort((a, b) => b.reduce((s, v) => s + v, 0) - a.reduce((s, v) => s + v, 0))[0];
  assert.ok(big.reduce((s, v) => s + v, 0) >= 20, "emergency thrust ship is one 8-connected piece");
  assert.ok(maskContours(big).some(l => cutStairs(l).length >= 3));
  assert.equal(drawItemIcon(g, 99, "#fff"), false);
});


test("feed text: fresh lines take a name-style outline; faded lines do not keep a halo", async () => {
  const {
    messageFillAlpha, messageOutlineAlpha, messageOutlineWidth, paintFeedText,
    OUTLINE_ALPHA, FEED_OUTLINE_HOLD, FEED_OUTLINE_GONE, FEED_OUTLINE_WIDTH, MESSAGE_LIFE_MS,
  } = await import("../client/src/render");
  assert.equal(MESSAGE_LIFE_MS, 30_000);
  assert.equal(messageFillAlpha(0), 1);
  assert.equal(messageFillAlpha(0.5), 0.75);
  assert.equal(messageFillAlpha(1), 0.15);
  assert.equal(messageFillAlpha(1, 0.2), 0.2);   // chat lines hold a slightly higher floor
  assert.equal(messageFillAlpha(-1), 1);
  assert.equal(messageOutlineAlpha(1), OUTLINE_ALPHA);
  assert.equal(messageOutlineAlpha(FEED_OUTLINE_HOLD), OUTLINE_ALPHA);
  assert.equal(messageOutlineAlpha(FEED_OUTLINE_GONE), 0);
  assert.equal(messageOutlineAlpha(0.15), 0);
  assert.equal(messageOutlineAlpha(0.5), 0);
  const mid = (FEED_OUTLINE_HOLD + FEED_OUTLINE_GONE) / 2;
  assert.ok(messageOutlineAlpha(mid) < OUTLINE_ALPHA * 0.5, "outline collapses ahead of the fill, not in step with it");
  let prev = OUTLINE_ALPHA;
  for (let i = 0; i <= 100; i++) {
    const fill = 1 - i / 100, o = messageOutlineAlpha(fill);
    assert.ok(o <= prev + 1e-9 && o <= OUTLINE_ALPHA, `outline rises at fill ${fill}: ${o} > ${prev}`);
    prev = o;
  }
  assert.equal(messageOutlineWidth(0), 0);
  const full = messageOutlineWidth(OUTLINE_ALPHA);
  assert.equal(full, FEED_OUTLINE_WIDTH);
  assert.ok(full >= 2.4 && full <= 3.2, `feed stroke ${full}px stays in the ship-name range`);
  assert.ok(messageOutlineWidth(OUTLINE_ALPHA * 0.4) < full, "a fading stroke is thinner than a fresh one");

  const ops: { op: string; v?: unknown; a?: unknown[] }[] = [];
  const g = {
    save() { ops.push({ op: "save" }); },
    restore() { ops.push({ op: "restore" }); },
    strokeText(...a: unknown[]) { ops.push({ op: "strokeText", a }); },
    fillText(...a: unknown[]) { ops.push({ op: "fillText", a }); },
  } as unknown as CanvasRenderingContext2D;
  const ctx = new Proxy(g, {
    set(_t, k, v) { ops.push({ op: "set", v: [String(k), v] }); return true; },
    get(t, k) { const f = (t as unknown as Record<string, unknown>)[String(k)]; return f ?? undefined; },
  });
  const sets = (from: number) => ops.slice(from).filter(o => o.op === "set").map(o => o.v as [string, unknown]);
  const freshAt = ops.length;
  paintFeedText(ctx, "Capone hit a modified mini bomb.", 16, 40, "214,236,255", 1);
  const fresh = sets(freshAt);
  assert.deepEqual(fresh.find(s => s[0] === "strokeStyle")?.[1], `rgba(4, 8, 16, ${OUTLINE_ALPHA})`);
  assert.equal(fresh.find(s => s[0] === "lineJoin")?.[1], "round");
  assert.equal(fresh.find(s => s[0] === "miterLimit")?.[1], 2);
  assert.equal(fresh.find(s => s[0] === "lineWidth")?.[1], full);
  assert.equal(fresh.find(s => s[0] === "shadowBlur")?.[1], 0);
  assert.equal(fresh.find(s => s[0] === "globalAlpha")?.[1], 1);
  assert.equal(fresh.find(s => s[0] === "fillStyle")?.[1], "rgba(214,236,255,1)");
  const drawn = ops.slice(freshAt).filter(o => o.op === "strokeText" || o.op === "fillText").map(o => o.op);
  assert.deepEqual(drawn, ["strokeText", "fillText"]);

  const fadedAt = ops.length;
  paintFeedText(ctx, "Capone succumbed to an explosion.", 16, 80, "214,236,255", messageFillAlpha(1));
  assert.equal(ops.slice(fadedAt).some(o => o.op === "strokeText"), false, "a ghost line is fill only");
  assert.equal(sets(fadedAt).find(s => s[0] === "fillStyle")?.[1], "rgba(214,236,255,0.15)");
  assert.equal(sets(fadedAt).some(s => s[0] === "strokeStyle"), false);

  const easingAt = ops.length;
  paintFeedText(ctx, "Capone hit a modified mini bomb.", 16, 60, "150,200,255", mid);
  const easing = sets(easingAt);
  const stroke = easing.find(s => s[0] === "strokeStyle")?.[1];
  if (messageOutlineAlpha(mid) === 0) assert.equal(stroke, undefined);
  else {
    assert.equal(stroke, `rgba(4, 8, 16, ${messageOutlineAlpha(mid)})`);
    assert.ok((easing.find(s => s[0] === "lineWidth")?.[1] as number) < full);
  }
});

test("chat name badges: deterministic per name, varied, and high contrast against the dark ink", async () => {
  const { nameColor, NAME_PALETTE } = await import("../client/src/render");
  assert.equal(nameColor("ZeroComet46"), nameColor("zerocomet46 "));
  const names = ["Bjorn", "ZeroComet46", "AlphaPilot", "Boson", "Wimpy", "Psycho", "Blackie", "Cortana", "SolarComet42", "Ken"];
  assert.ok(new Set(names.map(nameColor)).size >= 6, "different pilots mostly get different colours");
  const lum = (hex: string) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ink = lum("#04140a");
  for (const p of NAME_PALETTE) assert.ok((lum(p) + 0.05) / (ink + 0.05) >= 7, `${p} contrast ${((lum(p) + 0.05) / (ink + 0.05)).toFixed(1)}`);
});
