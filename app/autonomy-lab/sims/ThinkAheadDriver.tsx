"use client";

/* 9. Think-Ahead Driver: sampling-based receding-horizon control (MPC).
   Every 0.1 s: try many steering/speed plans over the horizon, score them,
   apply only the first step of the best one, then plan again. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useLoop } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED } from "../core/rng";
import { C, clear, text, roundRect, vehicle } from "../core/draw";
import { clamp } from "../core/math";
import { Slider, Group } from "../core/ui";

export const META: SimMeta = {
  id: "mpc-driver",
  title: "Think-Ahead Driver",
  tagline: "Plan a few seconds ahead, take one small step, then plan again.",
  tutorial: [
    "Every tenth of a second the car imagines about 480 possible plans (the grey lines). Plans that would hit something or leave the road are red. The gold line is the winner.",
    "The car only follows the first step of the winning plan, then plans again from wherever it ended up. That is the 'receding horizon'.",
    "Parked vans block the lane and a scooter comes the other way. Tune the horizon, safety margin and comfort. A short horizon notices problems too late.",
  ],
  predict: {
    question: "With the current settings, will the car finish with no collision and a comfort score above 80?",
    options: ["Yes", "No"],
  },
  challenge: "Complete the course with no collision and a comfort score above 80.",
  xp: { challenge: 70, explain: 25 },
};

const L = 2.7; // wheelbase
const DT = 0.1;
const FINISH = 210;
const LANE_W = 3.5;
const ROAD_MIN = -LANE_W / 2;
const ROAD_MAX = LANE_W * 1.5;
const V_TARGET = 9;
const CAR_LEN = 4.4;
const CAR_WID = 1.8;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  baseVx?: number;
  name: string;
}
interface State {
  x: number;
  y: number;
  psi: number;
  v: number;
}
interface Plan {
  pts: { x: number; y: number }[];
  feasible: boolean;
  cost: number;
  parts: { lane: number; comfort: number; progress: number; clearance: number };
  d0: number;
  a0: number;
}

/** Obstacles predicted `ahead` seconds from now (constant velocity). */
function obstaclesAt(obs: Rect[], ahead: number): Rect[] {
  return obs.map(o => ({ ...o, x: o.x + o.vx * ahead }));
}

/** Clearance between the car (two circles) and a rectangle. */
function clearance(s: State, o: Rect): number {
  let best = Infinity;
  for (const off of [-1.2, 1.2]) {
    const cx = s.x + Math.cos(s.psi) * off;
    const cy = s.y + Math.sin(s.psi) * off;
    const dx = Math.max(o.x - o.w / 2 - cx, 0, cx - (o.x + o.w / 2));
    const dy = Math.max(o.y - o.h / 2 - cy, 0, cy - (o.y + o.h / 2));
    best = Math.min(best, Math.hypot(dx, dy) - 1.0);
  }
  return best;
}

function stepModel(s: State, delta: number, a: number): State {
  const v = Math.max(0, s.v + a * DT);
  return {
    x: s.x + v * Math.cos(s.psi) * DT,
    y: s.y + v * Math.sin(s.psi) * DT,
    psi: s.psi + (v / L) * Math.tan(delta) * DT,
    v,
  };
}

const STEERS = [-0.25, -0.15, -0.1, -0.06, -0.03, 0, 0.03, 0.06, 0.1, 0.15, 0.25];
const ACCELS = [-3, -1, 0, 1.2];

export default function ThinkAheadDriver() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [horizon, setHorizon] = useState(3);
  const [margin, setMargin] = useState(0.6);
  const [comfortW, setComfortW] = useState(1);
  const [delay, setDelay] = useState(0.1);
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const { ref, view } = useCanvas();
  const P = useRef({ horizon, margin, comfortW, delay });
  P.current = { horizon, margin, comfortW, delay };

  const makeWorld = (sd: number) => {
    const rng = makeRng(sd);
    const vans: Rect[] = [40, 95, 150].map((x, i) => ({ x: x + rng.range(-5, 5), y: -0.55, w: 6, h: 2.2, vx: 0, name: `van ${i + 1}` }));
    const sv = -rng.range(5, 7);
    const scooter: Rect = { x: rng.range(160, 185), y: LANE_W * 0.9, w: 1.8, h: 0.8, vx: sv, baseVx: sv, name: "scooter" };
    return {
      obs: [...vans, scooter],
      car: { x: 0, y: 0, psi: 0, v: 6 } as State,
      t: 0,
      plans: [] as Plan[],
      best: null as Plan | null,
      queue: [] as { d: number; a: number }[],
      lastD: 0,
      lastA: 0,
      latAcc: [] as number[],
      jerk: [] as number[],
      trail: [] as { x: number; y: number }[],
      done: false,
      stuckTime: 0,
      braking: false,
      planAcc: 0,
    };
  };
  const w = useRef(makeWorld(seed));

  /* ---------------- planner ---------------- */
  const plan = useCallback(() => {
    const W = w.current;
    const p = P.current;
    const steps = Math.max(2, Math.round(p.horizon / DT));
    const half = Math.floor(steps / 2);
    const plans: Plan[] = [];
    for (const d1 of STEERS)
      for (const d2 of STEERS)
        for (const a of ACCELS) {
          let s = { ...W.car };
          const pts = [{ x: s.x, y: s.y }];
          let feasible = true;
          let lane = 0, comfort = 0, clear = 0;
          let prevD = W.lastD;
          for (let k = 0; k < steps; k++) {
            const d = k < half ? d1 : d2;
            s = stepModel(s, d, a);
            pts.push({ x: s.x, y: s.y });
            if (s.y - CAR_WID / 2 < ROAD_MIN || s.y + CAR_WID / 2 > ROAD_MAX) feasible = false;
            const obsT = obstaclesAt(W.obs, (k + 1) * DT);
            for (const o of obsT) {
              const c = clearance(s, o);
              if (c < p.margin) feasible = false;
              clear += Math.exp(-Math.max(0, c - p.margin) * 1.5);
            }
            lane += s.y * s.y + 3 * s.psi * s.psi;
            const lat = (s.v * s.v * Math.tan(d)) / L;
            comfort += lat * lat * 0.05 + (d - prevD) * (d - prevD) * 40 + a * a * 0.05;
            prevD = d;
          }
          // reward distance covered, penalise ending far from the target speed
          const progress = -(s.x - W.car.x) + Math.abs(s.v - V_TARGET) * 2;
          const parts = { lane: lane * 0.08, comfort: comfort * p.comfortW, progress: progress * 1.5, clearance: clear * 2 };
          const cost = parts.lane + parts.comfort + parts.progress + parts.clearance;
          plans.push({ pts, feasible, cost, parts, d0: d1, a0: a });
        }
    const feas = plans.filter(pl => pl.feasible).sort((a, b) => a.cost - b.cost);
    W.plans = plans;
    W.best = feas[0] ?? null;
    W.braking = !W.best;
    return W.best ? { d: W.best.d0, a: W.best.a0, runnerUp: feas[1] ?? null } : { d: 0, a: -6, runnerUp: null };
  }, []);

  const runnerUp = useRef<Plan | null>(null);

  const tick = useCallback(() => {
    const W = w.current;
    if (W.done) return;
    const res = plan();
    runnerUp.current = res.runnerUp;
    // compute delay: the car executes a command decided a moment ago
    W.queue.push({ d: res.d, a: res.a });
    const lag = Math.round(P.current.delay / DT);
    const cmd = W.queue.length > lag ? W.queue.shift()! : { d: W.lastD, a: W.lastA };
    const prevV = W.car.v;
    W.car = stepModel(W.car, cmd.d, cmd.a);
    W.t += DT;
    // the scooter rider brakes if the car is stopped or slow in their lane just ahead
    for (const o of W.obs) {
      if (!o.vx) continue;
      const ahead = o.x - W.car.x;
      const sameLane = Math.abs(W.car.y - o.y) < 1.8;
      o.vx = sameLane && ahead > 0 && ahead < 9 ? Math.min(0, o.vx + 4 * DT) : Math.max(o.baseVx ?? o.vx, o.vx - 3 * DT);
      o.x += o.vx * DT;
    }
    W.latAcc.push(Math.abs((W.car.v * W.car.v * Math.tan(cmd.d)) / L));
    W.jerk.push(Math.abs((W.car.v - prevV) / DT - W.lastA) / DT);
    W.lastD = cmd.d;
    W.lastA = cmd.a;
    W.trail.push({ x: W.car.x, y: W.car.y });
    // real collision check (no margin)
    for (const o of obstaclesAt(W.obs, 0)) {
      if (clearance(W.car, o) < 0) {
        W.done = true;
        setRunning(false);
        setStatus("fail");
        setDetail(`hit the ${o.name}`);
        setOutcome(1);
        return;
      }
    }
    if (W.car.y - CAR_WID / 2 < ROAD_MIN - 0.3 || W.car.y + CAR_WID / 2 > ROAD_MAX + 0.3) {
      W.done = true;
      setRunning(false);
      setStatus("fail");
      setDetail("left the road");
      setOutcome(1);
      return;
    }
    // a planner can trap itself: stopped with no safe way forward
    W.stuckTime = W.car.v < 0.1 ? W.stuckTime + DT : 0;
    if (W.stuckTime > 4) {
      W.done = true;
      setRunning(false);
      setStatus("fail");
      setDetail("stuck: no safe plan to get past. Try a longer horizon or a smaller margin.");
      setOutcome(1);
      return;
    }
    if (W.car.x >= FINISH) {
      W.done = true;
      setRunning(false);
      const cs = comfortScore();
      const ok = cs > 80;
      setStatus(ok ? "pass" : "fail");
      setDetail(`comfort ${cs.toFixed(0)}, time ${W.t.toFixed(1)} s`);
      setOutcome(ok ? 0 : 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  const comfortScore = () => {
    const W = w.current;
    if (!W.latAcc.length) return 100;
    const rms = (a: number[]) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
    return clamp(100 - rms(W.latAcc) * 9 - rms(W.jerk.slice(1)) * 1.2, 0, 100);
  };

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w: cw, h } = v;
    const W = w.current;
    clear(ctx, cw, h, "#e9efe4");
    const viewLen = 60;
    const s = Math.min(cw / viewLen, (h - 60) / 12);
    const cam = W.car.x - 12;
    const midY = 40 + (h - 40) / 2 + LANE_W * 0.5 * s;
    const X = (x: number) => (x - cam) * s;
    const Y = (y: number) => midY - y * s;
    ctx.fillStyle = "#4a4a4a";
    ctx.fillRect(0, Y(ROAD_MAX), cw, (ROAD_MAX - ROAD_MIN) * s);
    ctx.strokeStyle = "#f2d16b";
    ctx.lineWidth = 2;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.moveTo(0, Y(LANE_W / 2));
    ctx.lineTo(cw, Y(LANE_W / 2));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = "#fff";
    for (const y of [ROAD_MIN, ROAD_MAX]) {
      ctx.beginPath();
      ctx.moveTo(0, Y(y));
      ctx.lineTo(cw, Y(y));
      ctx.stroke();
    }
    // finish line
    if (X(FINISH) < cw) {
      ctx.fillStyle = "#fff";
      for (let i = 0; i < 8; i++) if (i % 2 === 0) ctx.fillRect(X(FINISH), Y(ROAD_MAX) + (i * (ROAD_MAX - ROAD_MIN) * s) / 8, 8, ((ROAD_MAX - ROAD_MIN) * s) / 8);
    }
    // candidate plans
    for (const pl of W.plans) {
      if (pl === W.best) continue;
      ctx.strokeStyle = pl.feasible ? "rgba(240,240,240,0.35)" : "rgba(196,69,58,0.18)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      pl.pts.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
      ctx.stroke();
    }
    if (W.best) {
      ctx.strokeStyle = C.gold;
      ctx.lineWidth = 4;
      ctx.beginPath();
      W.best.pts.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
      ctx.stroke();
    }
    // trail
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    W.trail.slice(-300).forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
    ctx.stroke();
    // obstacles with their safety margin
    for (const o of obstaclesAt(W.obs, 0)) {
      const m = P.current.margin;
      ctx.strokeStyle = "rgba(196,69,58,0.7)";
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(X(o.x - o.w / 2 - m), Y(o.y + o.h / 2 + m), (o.w + 2 * m) * s, (o.h + 2 * m) * s);
      ctx.setLineDash([]);
      ctx.fillStyle = o.vx ? C.blue : "#e8e6df";
      roundRect(ctx, X(o.x - o.w / 2), Y(o.y + o.h / 2), o.w * s, o.h * s, 4);
      ctx.fill();
      text(ctx, o.name, X(o.x), Y(o.y) + 4, { size: 10, align: "center", weight: 700, color: o.vx ? "#fff" : C.ink });
    }
    vehicle(ctx, X(W.car.x), Y(W.car.y), W.car.psi, CAR_LEN * s, CAR_WID * s, C.ink, C.gold);
    // banner
    ctx.fillStyle = "rgba(255,255,255,0.94)";
    roundRect(ctx, 10, 8, cw - 20, 30, 10);
    ctx.fill();
    const feasN = W.plans.filter(p => p.feasible).length;
    text(ctx, W.braking ? "No safe plan: braking" : `${W.plans.length} plans tried · ${feasN} safe · gold = winner`, 22, 28, { size: 13, weight: 700, color: W.braking ? C.red : C.ink });
    text(ctx, `${(W.car.v * 3.6).toFixed(0)} km/h · ${W.car.x.toFixed(0)} / ${FINISH} m`, cw - 22, 28, { size: 12, color: C.muted, align: "right" });
  }, [view]);

  useLoop(dt => {
    if (running) {
      w.current.planAcc += dt;
      let n = 0;
      while (w.current.planAcc >= DT && n < 3) {
        w.current.planAcc -= DT;
        tick();
        n++;
      }
    }
    draw();
  });

  const reset = (sd = seed) => {
    w.current = makeWorld(sd);
    setRunning(false);
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
  };

  const W = w.current;
  const best = W.best;
  const ru = runnerUp.current;
  const cs = comfortScore();
  const fmt = (n: number) => n.toFixed(1);
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        if (W.done) reset();
        setRunning(true);
        setStatus("running");
      }}
      onPause={() => setRunning(false)}
      onStep={() => tick()}
      stepLabel="Plan + 1 step"
      onReset={() => reset()}
      seed={seed}
      onNewScenario={() => {
        const n = newSeed();
        setSeed(n);
        reset(n);
      }}
      stage={<canvas ref={ref} />}
      challenge={{ status, detail }}
      outcome={outcome}
      readouts={[
        { label: "Speed", value: `${(W.car.v * 3.6).toFixed(0)} km/h` },
        { label: "Comfort score", value: cs.toFixed(0), tone: cs > 80 ? "good" : "bad" },
        { label: "Steering now", value: `${((W.lastD * 180) / Math.PI).toFixed(0)}°` },
        { label: "Safe plans", value: `${W.plans.filter(p => p.feasible).length} / ${W.plans.length}`, tone: "gold" },
      ]}
      math={
        <>
          <p>Each plan is two steering values (first half, second half of the horizon) and one acceleration: {STEERS.length} × {STEERS.length} × {ACCELS.length} = {STEERS.length * STEERS.length * ACCELS.length} plans.</p>
          <p>Cost = lane keeping (distance from lane centre²) + comfort weight × (sideways acceleration² + steering changes²) − progress + clearance penalty.</p>
          <p>Plans that leave the road or come closer than the safety margin are thrown out. If none are left, the car brakes.</p>
          <p>Bicycle model: x′ = v cos ψ, y′ = v sin ψ, ψ′ = v tan δ / L.</p>
        </>
      }
    >
      <Group title="Planner">
        <Slider label="Horizon" value={horizon} min={0.5} max={5} step={0.1} onChange={setHorizon} format={v => `${v.toFixed(1)} s`} />
        <Slider label="Safety margin" value={margin} min={0} max={2} step={0.05} onChange={setMargin} format={v => `${v.toFixed(2)} m`} />
        <Slider label="Comfort weight" value={comfortW} min={0} max={5} step={0.1} onChange={setComfortW} format={v => v.toFixed(1)} />
        <Slider label="Compute delay" value={delay} min={0} max={1} step={0.1} onChange={setDelay} format={v => `${v.toFixed(1)} s`} />
      </Group>
      <Group title="Why the winner won">
        {best ? (
          <table className="al-table">
            <thead>
              <tr><th /><th>Winner</th><th>Runner-up</th></tr>
            </thead>
            <tbody>
              {(["lane", "comfort", "progress", "clearance"] as const).map(k => (
                <tr key={k}>
                  <td>{k}</td>
                  <td>{fmt(best.parts[k])}</td>
                  <td>{ru ? fmt(ru.parts[k]) : "–"}</td>
                </tr>
              ))}
              <tr>
                <td><b>total</b></td>
                <td><b>{fmt(best.cost)}</b></td>
                <td>{ru ? fmt(ru.cost) : "–"}</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="al-note">{W.plans.length ? "No safe plan: braking." : "Press Start or Step to plan."}</p>
        )}
        <p className="al-note">Lower is better. Progress is negative because moving forward is good.</p>
      </Group>
    </SimShell>
  );
}
