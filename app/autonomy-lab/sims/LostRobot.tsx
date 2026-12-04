"use client";

/* 6. Lost Robot: Monte Carlo localization (particle filter).
   Each particle is a guess of the robot pose. Every cycle:
   move all guesses with the odometry (plus noise), weight them by how well
   their imagined range readings match the real ones, then resample. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useKeys, useLoop, fitView } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED, type Rng } from "../core/rng";
import { C, clear, robotDisc, tag, text, roundRect } from "../core/draw";
import { castRay, raySeg, rectSegs, wrap, type Pose, type Seg } from "../core/math";
import { Slider, Toggle, Btn, Group, Segmented, DrivePad } from "../core/ui";

export const META: SimMeta = {
  id: "lost-robot",
  title: "Lost Robot",
  tagline: "Hundreds of guesses compete. The ones that match what the robot sees survive.",
  tutorial: [
    "The robot has no idea where it starts. Every gold dot is one guess of where it might be, spread over the whole building.",
    "Press Start. The robot drives and measures distances to walls with 12 beams. Guesses that would see the same distances get stronger and the rest die out. Use Step to see move, weight and resample one at a time.",
    "Rooms look alike, so the cloud often splits into groups first. Then press Kidnap and see if it can recover. The random-guess slider is the key.",
  ],
  predict: {
    question: "After you kidnap the robot, will the cloud of guesses recover within 20 seconds?",
    options: ["Yes, it will recover", "No, it stays lost"],
  },
  challenge: "Stay within 0.5 m of the true position for 10 seconds. Fewer particles = better score.",
  xp: { challenge: 60, explain: 20 },
};

const W = 20;
const H = 12;
const BEAMS = 12;
const MAX_R = 8;
const R_ROBOT = 0.25;

/* ---------------- world: look-alike rooms on a corridor ---------------- */
function buildWalls(): Seg[] {
  const s: Seg[] = [...rectSegs(0, 0, W, H)];
  const seg = (x1: number, y1: number, x2: number, y2: number) => s.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
  // corridor walls (y=5 and y=7) with a 1.2 m door in the middle of every room
  for (const y of [5, 7]) {
    for (let r = 0; r < 4; r++) {
      const x0 = r * 5;
      // top-right room has no door from the corridor at its centre (breaks symmetry)
      if (y === 7 && r === 3) {
        seg(x0, y, x0 + 3.6, y);
        seg(x0 + 4.4, y, x0 + 5, y);
        continue;
      }
      seg(x0, y, x0 + 1.9, y);
      seg(x0 + 3.1, y, x0 + 5, y);
    }
  }
  // room dividers
  for (const x of [5, 10, 15]) {
    seg(x, 0, x, 5);
    if (x !== 15) seg(x, 7, x, H);
  }
  // pillar in the bottom-left room and a cabinet in the top-left room
  s.push(...rectSegs(1.2, 1.2, 0.8, 0.8));
  s.push(...rectSegs(6.0, 10.6, 2.2, 0.6));
  return s;
}
const WALLS = buildWalls();
const BLOCKS = [
  { x: 1.2, y: 1.2, w: 0.8, h: 0.8 },
  { x: 6.0, y: 10.6, w: 2.2, h: 0.6 },
];

function freePoint(rng: Rng): { x: number; y: number } {
  for (let i = 0; i < 50; i++) {
    const x = rng.range(0.3, W - 0.3);
    const y = rng.range(0.3, H - 0.3);
    if (!BLOCKS.some(b => x > b.x - 0.1 && x < b.x + b.w + 0.1 && y > b.y - 0.1 && y < b.y + b.h + 0.1)) return { x, y };
  }
  return { x: 3, y: 6 };
}

/** True if moving from a to b crosses any wall. */
function crosses(ax: number, ay: number, bx: number, by: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return false;
  const ux = dx / len;
  const uy = dy / len;
  for (let i = 0; i < WALLS.length; i++) if (raySeg(ax, ay, ux, uy, WALLS[i]) < len) return true;
  return false;
}

function scan(p: Pose, noise: number, rng: Rng | null): number[] {
  const out: number[] = [];
  for (let i = 0; i < BEAMS; i++) {
    const a = p.th + (i * 2 * Math.PI) / BEAMS;
    let d = castRay(p, a, WALLS, MAX_R);
    if (rng) d = Math.max(0, Math.min(MAX_R, d + rng.gauss() * noise));
    out.push(d);
  }
  return out;
}

type Stage = "move" | "weight" | "resample";

interface Particle extends Pose {
  w: number;
}

interface Model {
  rng: Rng;
  robot: Pose;
  parts: Particle[];
  stage: Stage;
  pendingMove: { d: number; dth: number };
  reading: number[];
  est: Pose;
  conf: number;
  err: number;
  goodTime: number;
  time: number;
  kidnapAt: number | null;
  recovered: boolean | null;
  wanderTurn: number;
  wSlow: number; // long-term average of how well guesses match (augmented MCL)
  wFast: number; // short-term average
  injected: number; // fraction of random guesses added last resample
}

function scatter(rng: Rng, n: number): Particle[] {
  const out: Particle[] = [];
  for (let i = 0; i < n; i++) {
    const p = freePoint(rng);
    out.push({ ...p, th: rng.range(-Math.PI, Math.PI), w: 1 / n });
  }
  return out;
}

function initModel(seed: number, n: number): Model {
  const rng = makeRng(seed);
  const start = freePoint(rng);
  return {
    rng,
    robot: { ...start, th: rng.range(-Math.PI, Math.PI) },
    parts: scatter(rng, n),
    stage: "move",
    pendingMove: { d: 0, dth: 0 },
    reading: [],
    est: { x: W / 2, y: H / 2, th: 0 },
    conf: 0,
    err: 99,
    goodTime: 0,
    time: 0,
    kidnapAt: null,
    recovered: null,
    wanderTurn: 0,
    wSlow: 0,
    wFast: 0,
    injected: 0,
  };
}

/** Best estimate: mean of the particles near the densest 1 m cell. */
function estimate(parts: Particle[]): { est: Pose; conf: number } {
  const counts = new Map<number, number>();
  let best = -1;
  let bestKey = 0;
  for (const p of parts) {
    const k = Math.floor(p.x) * 100 + Math.floor(p.y);
    const c = (counts.get(k) ?? 0) + 1;
    counts.set(k, c);
    if (c > best) {
      best = c;
      bestKey = k;
    }
  }
  const cx = Math.floor(bestKey / 100) + 0.5;
  const cy = (bestKey % 100) + 0.5;
  let sx = 0, sy = 0, sc = 0, ss = 0, n = 0;
  for (const p of parts) {
    if (Math.hypot(p.x - cx, p.y - cy) < 1.3) {
      sx += p.x;
      sy += p.y;
      sc += Math.cos(p.th);
      ss += Math.sin(p.th);
      n++;
    }
  }
  if (!n) return { est: { x: cx, y: cy, th: 0 }, conf: 0 };
  const est = { x: sx / n, y: sy / n, th: Math.atan2(ss, sc) };
  let near = 0;
  for (const p of parts) if (Math.hypot(p.x - est.x, p.y - est.y) < 1) near++;
  return { est, conf: near / parts.length };
}

export default function LostRobot() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [count, setCount] = useState(1000);
  const [motionNoise, setMotionNoise] = useState(0.1);
  const [sensorNoise, setSensorNoise] = useState(0.3);
  const [randFrac, setRandFrac] = useState(0.02);
  const [showTruth, setShowTruth] = useState(true);
  const [drive, setDrive] = useState<"auto" | "manual">("auto");
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const [best, setBest] = useState<number | null>(null);
  const m = useRef<Model>(initModel(seed, count));
  const keys = useKeys();
  const travel = useRef(0);
  const stepAcc = useRef(0);
  const { ref, view } = useCanvas();
  const P = useRef({ count, motionNoise, sensorNoise, randFrac, drive });
  P.current = { count, motionNoise, sensorNoise, randFrac, drive };

  /* ---------------- model ---------------- */

  /** Move the real robot by distance d and turn dth (blocked by walls). */
  const moveRobot = (s: Model, d: number, dth: number) => {
    const r = s.robot;
    const th = wrap(r.th + dth);
    const nx = r.x + Math.cos(th) * d;
    const ny = r.y + Math.sin(th) * d;
    const ahead = castRay(r, d >= 0 ? th : th + Math.PI, WALLS, MAX_R);
    if (ahead > Math.abs(d) + R_ROBOT && !crosses(r.x, r.y, nx, ny)) {
      r.x = nx;
      r.y = ny;
      s.pendingMove.d += d;
    }
    r.th = th;
    s.pendingMove.dth += dth;
  };

  const doMove = (s: Model) => {
    const { d, dth } = s.pendingMove;
    const mn = P.current.motionNoise;
    for (const p of s.parts) {
      const th = wrap(p.th + dth + s.rng.gauss() * mn * 0.5 * (Math.abs(dth) + 0.05));
      const dd = d + s.rng.gauss() * mn * (Math.abs(d) + 0.02);
      const nx = p.x + Math.cos(th) * dd;
      const ny = p.y + Math.sin(th) * dd;
      if (crosses(p.x, p.y, nx, ny) || nx < 0 || ny < 0 || nx > W || ny > H) p.w = 0;
      else {
        p.x = nx;
        p.y = ny;
      }
      p.th = th;
    }
    s.pendingMove = { d: 0, dth: 0 };
  };

  const doWeight = (s: Model) => {
    const sn = Math.max(0.05, P.current.sensorNoise);
    s.reading = scan(s.robot, sn, s.rng);
    // Robust beam model: a Gaussian around the expected range plus a small
    // constant for surprises (people, glitches). The model sigma is a bit
    // wider than the real noise so look-alike places are not killed too early.
    const sigma = sn + 0.35;
    const inv2s2 = 1 / (2 * sigma * sigma);
    let maxL = -Infinity;
    let matchSum = 0;
    let matchN = 0;
    const ll: number[] = new Array(s.parts.length);
    for (let i = 0; i < s.parts.length; i++) {
      const p = s.parts[i];
      if (p.w === 0) {
        ll[i] = -Infinity;
        continue;
      }
      const z = scan(p, 0, null);
      let l = 0;
      for (let b = 0; b < BEAMS; b++) {
        const e = z[b] - s.reading[b];
        l += Math.log(Math.exp(-e * e * inv2s2) + 0.05);
      }
      matchSum += Math.exp(l / BEAMS);
      matchN++;
      // keep the previous weight (we do not resample every cycle)
      ll[i] = l + Math.log(p.w);
      if (ll[i] > maxL) maxL = ll[i];
    }
    let sum = 0;
    for (let i = 0; i < s.parts.length; i++) {
      const w = isFinite(ll[i]) ? Math.exp(ll[i] - maxL) : 0;
      s.parts[i].w = w;
      sum += w;
    }
    if (sum <= 0) s.parts = scatter(s.rng, s.parts.length);
    else for (const p of s.parts) p.w /= sum;
    // Augmented MCL: if guesses suddenly match worse than usual, we may be
    // wrong (or kidnapped), so the next resample adds more random guesses.
    const avg = matchN ? matchSum / matchN : 0;
    if (s.wSlow === 0) s.wSlow = s.wFast = avg;
    s.wSlow += 0.02 * (avg - s.wSlow);
    s.wFast += 0.3 * (avg - s.wFast);
  };

  /** Share of random guesses for the next resample (slider value is the minimum). */
  const injectFrac = (s: Model) => {
    const boost = s.wSlow > 0 ? 1 - s.wFast / s.wSlow : 0;
    return Math.max(P.current.randFrac, Math.min(0.25, boost));
  };

  /** Effective number of particles: low when a few particles hold all the weight. */
  const ess = (s: Model) => 1 / s.parts.reduce((a, p) => a + p.w * p.w, 0);

  /** Low-variance resampling plus a fraction of brand-new random guesses. */
  const doResample = (s: Model) => {
    const n = P.current.count;
    const frac = injectFrac(s);
    s.injected = frac;
    const nRand = Math.floor(n * frac);
    const nKeep = n - nRand;
    const out: Particle[] = [];
    const src = s.parts;
    const step = 1 / nKeep;
    let r = s.rng.next() * step;
    let c = src[0]?.w ?? 0;
    let i = 0;
    for (let k = 0; k < nKeep; k++) {
      const u = r + k * step;
      while (u > c && i < src.length - 1) {
        i++;
        c += src[i].w;
      }
      const p = src[i];
      // tiny jitter keeps copies of the same particle from being identical
      out.push({ x: p.x + s.rng.gauss() * 0.03, y: p.y + s.rng.gauss() * 0.03, th: wrap(p.th + s.rng.gauss() * 0.02), w: 1 / n });
    }
    out.push(...scatter(s.rng, nRand).map(p => ({ ...p, w: 1 / n })));
    s.parts = out;
    updateEstimate(s);
  };

  const updateEstimate = (s: Model) => {
    const e = estimate(s.parts);
    s.est = e.est;
    s.conf = e.conf;
    s.err = Math.hypot(e.est.x - s.robot.x, e.est.y - s.robot.y);
  };

  const runStage = (s: Model) => {
    if (s.stage === "move") {
      doMove(s);
      s.stage = "weight";
    } else if (s.stage === "weight") {
      doWeight(s);
      s.stage = "resample";
    } else {
      doResample(s);
      s.stage = "move";
    }
  };

  /** Simple wandering: drive forward, turn away from walls. */
  const autoDrive = (s: Model, dt: number) => {
    const r = s.robot;
    const front = castRay(r, r.th, WALLS, MAX_R);
    const left = castRay(r, r.th + 0.6, WALLS, MAX_R);
    const right = castRay(r, r.th - 0.6, WALLS, MAX_R);
    if (front < 1.0 || s.wanderTurn !== 0) {
      if (s.wanderTurn === 0) s.wanderTurn = left > right ? 1 : -1;
      moveRobot(s, 0, s.wanderTurn * 1.6 * dt);
      if (castRay(r, r.th, WALLS, MAX_R) > 2.2) s.wanderTurn = 0;
      return 0;
    }
    const bias = (left - right) * 0.15 + s.rng.gauss() * 0.4;
    moveRobot(s, 0.9 * dt, bias * dt);
    return 0.9 * dt;
  };

  const tick = useCallback((dt: number) => {
    const s = m.current;
    s.time += dt;
    let moved = 0;
    if (P.current.drive === "auto") moved = autoDrive(s, dt) + 0.2 * dt;
    else {
      const k = keys.current;
      const v = (k.ArrowUp ? 1 : 0) - (k.ArrowDown ? 1 : 0);
      const w = (k.ArrowLeft ? 1 : 0) - (k.ArrowRight ? 1 : 0);
      moveRobot(s, v * 1.0 * dt, w * 1.6 * dt);
      moved = Math.abs(v) * dt + Math.abs(w) * 0.3 * dt;
    }
    travel.current += moved;
    if (travel.current > 0.25) {
      travel.current = 0;
      doMove(s);
      doWeight(s);
      if (ess(s) < s.parts.length * 0.5 || injectFrac(s) > P.current.randFrac || s.parts.length !== P.current.count) doResample(s);
      else updateEstimate(s);
      s.stage = "move";
    }
    // challenge: 10 s inside 0.5 m
    if (s.err < 0.5) s.goodTime += dt;
    else s.goodTime = 0;
    if (s.goodTime >= 10) {
      const n = P.current.count;
      setStatus("pass");
      setDetail(`held 10 s with ${n} particles`);
      setBest(b => (b === null || n < b ? n : b));
      s.goodTime = -1e9; // only once per run
    }
    if (s.kidnapAt !== null && s.recovered === null) {
      if (s.err < 0.5 && s.time - s.kidnapAt > 1) {
        s.recovered = true;
        setOutcome(0);
      } else if (s.time - s.kidnapAt > 20) {
        s.recovered = false;
        setOutcome(1);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    const s = m.current;
    clear(ctx, w, h);
    const wv = fitView(0, 0, w, h - 34, 0, 0, W, H, 16);
    // floor
    const o = wv.px(0, H);
    ctx.fillStyle = C.paper;
    ctx.fillRect(o.x, o.y, W * wv.s, H * wv.s);
    ctx.fillStyle = "#cfcfca";
    for (const b of BLOCKS) {
      const q = wv.px(b.x, b.y + b.h);
      ctx.fillRect(q.x, q.y, b.w * wv.s, b.h * wv.s);
    }
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (const sg of WALLS) {
      const a = wv.px(sg.a.x, sg.a.y);
      const b = wv.px(sg.b.x, sg.b.y);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
    // particles (size grows with weight during the weight stage)
    const n = s.parts.length;
    const showW = s.stage === "resample";
    for (const p of s.parts) {
      const q = wv.px(p.x, p.y);
      const r = showW ? Math.min(6, 1.2 + Math.sqrt(p.w * n) * 1.4) : 1.6;
      ctx.fillStyle = showW && p.w * n < 0.2 ? "rgba(143,112,22,0.18)" : "rgba(201,162,39,0.75)";
      ctx.beginPath();
      ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // beams
    if (showTruth && s.reading.length) {
      ctx.strokeStyle = "rgba(47,111,181,0.35)";
      ctx.lineWidth = 1;
      const rp = wv.px(s.robot.x, s.robot.y);
      for (let i = 0; i < BEAMS; i++) {
        const a = s.robot.th + (i * 2 * Math.PI) / BEAMS;
        const e = wv.px(s.robot.x + Math.cos(a) * s.reading[i], s.robot.y + Math.sin(a) * s.reading[i]);
        ctx.beginPath();
        ctx.moveTo(rp.x, rp.y);
        ctx.lineTo(e.x, e.y);
        ctx.stroke();
      }
    }
    if (showTruth) {
      const rp = wv.px(s.robot.x, s.robot.y);
      robotDisc(ctx, rp.x, rp.y, s.robot.th, R_ROBOT * wv.s * 1.3);
      tag(ctx, "true robot", rp.x, rp.y - R_ROBOT * wv.s * 1.3 - 12);
    }
    // estimate ring
    const ep = wv.px(s.est.x, s.est.y);
    ctx.strokeStyle = s.err < 0.5 ? C.green : C.red;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(ep.x, ep.y, 0.5 * wv.s, 0, Math.PI * 2);
    ctx.stroke();
    // bottom bar: stage + confidence
    const by = h - 28;
    const stages: Stage[] = ["move", "weight", "resample"];
    stages.forEach((st, i) => {
      const x = 16 + i * 92;
      const active = s.stage === st;
      ctx.fillStyle = active ? C.gold : C.silver;
      roundRect(ctx, x, by, 84, 20, 10);
      ctx.fill();
      text(ctx, `${i + 1}. ${st}`, x + 42, by + 14, { size: 11, align: "center", weight: 500, color: C.ink });
    });
    text(ctx, "next stage", 16 + 3 * 92, by + 14, { size: 10, color: C.muted });
    const mx = Math.max(16 + 3 * 92 + 70, w - 220);
    text(ctx, "Confidence", mx, by + 14, { size: 11, color: C.muted });
    ctx.fillStyle = C.silver;
    roundRect(ctx, mx + 70, by + 4, 130, 12, 6);
    ctx.fill();
    ctx.fillStyle = C.gold;
    roundRect(ctx, mx + 70, by + 4, Math.max(6, 130 * s.conf), 12, 6);
    ctx.fill();
  }, [view, showTruth]);

  useLoop(dt => {
    if (running) {
      // fixed 1/60 s steps so the same scenario number always gives the same run
      stepAcc.current += dt;
      let n = 0;
      while (stepAcc.current >= 1 / 60 && n < 4) {
        stepAcc.current -= 1 / 60;
        tick(1 / 60);
        n++;
      }
    }
    draw();
  });

  const reset = (sd = seed, n = count) => {
    m.current = initModel(sd, n);
    stepAcc.current = 0;
    travel.current = 0;
    setRunning(false);
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
  };

  const s = m.current;
  const stageNames: Record<Stage, string> = { move: "Move", weight: "Weight", resample: "Resample" };
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        setRunning(true);
        if (status === "idle") setStatus("running");
      }}
      onPause={() => setRunning(false)}
      onStep={() => {
        if (s.stage === "move") {
          // drive a little so there is a motion to apply
          for (let i = 0; i < 10; i++) autoDrive(s, 0.04);
        }
        runStage(s);
      }}
      stepLabel={`Step: ${stageNames[s.stage]}`}
      onReset={() => reset()}
      seed={seed}
      onNewScenario={() => {
        const n = newSeed();
        setSeed(n);
        reset(n);
      }}
      stage={<canvas ref={ref} />}
      stageHint={drive === "manual" ? "Drive with the arrow keys" : undefined}
      challenge={{ status, detail: detail ?? (status === "running" ? `inside 0.5 m for ${Math.max(0, s.goodTime).toFixed(1)} s` : undefined) }}
      outcome={outcome}
      readouts={[
        { label: "Particles", value: `${s.parts.length}` },
        { label: "Error", value: s.err > 50 ? "–" : `${s.err.toFixed(2)} m`, tone: s.err < 0.5 ? "good" : "bad" },
        { label: "Confidence", value: `${Math.round(s.conf * 100)}%`, tone: "gold" },
        { label: "Random guesses now", value: `${Math.round(s.injected * 100)}%` },
        { label: "Fewest particles (passed)", value: best === null ? "–" : `${best}` },
      ]}
      math={
        <>
          <p><b>Move</b>: every particle applies the robot's motion plus random noise.</p>
          <p><b>Weight</b>: w ∝ exp(−Σ (expected beam − measured beam)² / 2σ²). Particles inside walls get w = 0.</p>
          <p><b>Resample</b>: draw N new particles in proportion to w (low-variance sampling). Some are fresh random guesses so the filter can recover from a kidnap.</p>
          <p><b>Augmented MCL</b>: compare the short-term and long-term average match. If matches suddenly get worse (1 − fast/slow &gt; 0), add that share of random guesses, up to 25%.</p>
        </>
      }
    >
      <Group title="Particles">
        <Slider label="Particle count" value={count} min={50} max={3000} step={50} onChange={v => { setCount(v); reset(seed, v); }} hint="Changing this restarts the run" />
        <Slider label="Minimum random guesses" value={randFrac} min={0} max={0.2} step={0.01} onChange={setRandFrac} format={v => `${Math.round(v * 100)}%`} />
      </Group>
      <Group title="Noise">
        <Slider label="Motion noise" value={motionNoise} min={0.01} max={0.5} step={0.01} onChange={setMotionNoise} format={v => v.toFixed(2)} />
        <Slider label="Sensor noise" value={sensorNoise} min={0.05} max={1.5} step={0.05} onChange={setSensorNoise} format={v => `${v.toFixed(2)} m`} />
      </Group>
      <Group title="Robot">
        <Segmented value={drive} onChange={setDrive} options={[{ value: "auto", label: "Auto wander" }, { value: "manual", label: "Drive myself" }]} />
        {drive === "manual" && <DrivePad keys={keys} />}
        <div className="al-row">
          <Btn
            variant="dark"
            onClick={() => {
              const p = freePoint(s.rng);
              s.robot = { ...p, th: s.rng.range(-Math.PI, Math.PI) };
              s.kidnapAt = s.time;
              s.recovered = null;
              s.goodTime = Math.min(0, s.goodTime) < -1 ? s.goodTime : 0;
              setOutcome(null);
            }}
          >
            Kidnap robot
          </Btn>
        </div>
        <Toggle label="Teacher: show true robot" checked={showTruth} onChange={setShowTruth} />
      </Group>
    </SimShell>
  );
}
