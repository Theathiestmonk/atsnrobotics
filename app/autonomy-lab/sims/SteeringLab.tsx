"use client";

/* 10. Steering Lab: pure pursuit, Stanley and PID steering on the same
   editable track, with actuator delay, ghost laps and a browser leaderboard. */

import { useCallback, useEffect, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useLoop, fitView, type WorldView } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED } from "../core/rng";
import { C, clear, lineChart, tag, vehicle } from "../core/draw";
import { clamp, wrap, type Vec } from "../core/math";
import { Slider, Btn, Group, Segmented } from "../core/ui";

export const META: SimMeta = {
  id: "steering-lab",
  title: "Steering Lab",
  tagline: "Three ways to follow a line. Same track, same car, very different driving.",
  tutorial: [
    "The car must follow the gold centre line. Pure pursuit aims at a point ahead (the blue dot). Stanley fixes its heading and its sideways error at the front wheels. PID only looks at the sideways error.",
    "Press Start for a lap. The red line shows the sideways (cross-track) error, plotted over time below. Finished laps stay as faint ghost trails so you can compare.",
    "Tune each controller. Too eager and it wobbles; too lazy and it cuts corners. Add actuator delay to see why real cars are harder. Drag the white dots to reshape the track.",
  ],
  predict: {
    question: "With your chosen controller and settings, how will the car drive this lap?",
    options: ["It follows smoothly", "It wobbles side to side", "It cuts the corners"],
  },
  challenge: "Finish a lap at 6 m/s or faster with average error under 0.3 m and no wobble.",
  xp: { challenge: 60, explain: 20 },
};

type Ctrl = "pp" | "stanley" | "pid";
const NAMES: Record<Ctrl, string> = { pp: "Pure pursuit", stanley: "Stanley", pid: "PID" };
const WB = 2.6;
const MAX_STEER = 0.55;
const DT = 1 / 60;
const LB_KEY = "atsn-autonomy-steering-leaderboard-v1";
const WOBBLE = 1.0; // steering swings (left-right reversals) per second

interface TrackPt extends Vec {
  s: number;
  th: number;
}

function defaultCtrlPts(seed: number): Vec[] {
  const rng = makeRng(seed);
  const pts: Vec[] = [];
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 18 + rng.range(-5, 6);
    pts.push({ x: 40 + Math.cos(a) * r * 1.5, y: 25 + Math.sin(a) * r });
  }
  return pts;
}

/** Closed Catmull-Rom spline, resampled every ~0.5 m. */
function buildTrack(ctrl: Vec[]): TrackPt[] {
  const raw: Vec[] = [];
  const n = ctrl.length;
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % n];
    const p3 = ctrl[(i + 2) % n];
    for (let t = 0; t < 1; t += 0.02) {
      const t2 = t * t;
      const t3 = t2 * t;
      raw.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  const out: TrackPt[] = [];
  let s = 0;
  let last = raw[0];
  out.push({ ...last, s: 0, th: 0 });
  for (let i = 1; i <= raw.length; i++) {
    const p = raw[i % raw.length];
    const d = Math.hypot(p.x - last.x, p.y - last.y);
    if (d >= 0.5 || i === raw.length) {
      s += d;
      if (i < raw.length) out.push({ ...p, s, th: 0 });
      last = p;
    }
  }
  for (let i = 0; i < out.length; i++) {
    const a = out[i];
    const b = out[(i + 1) % out.length];
    a.th = Math.atan2(b.y - a.y, b.x - a.x);
  }
  (out as TrackPt[] & { total?: number }).total = s;
  return out;
}

interface Car {
  x: number;
  y: number;
  psi: number;
  v: number;
  delta: number;
}

interface LapStats {
  errs: number[];
  ts: number[];
  steerRates: number[];
  t: number;
  progress: number;
  lastIdx: number;
  trail: Vec[];
  integ: number;
  prevE: number;
  swings: number; // steering reversals bigger than ~2 degrees
  dir: number;
  lastTurn: number;
}

interface Entry {
  ctrl: Ctrl;
  err: number;
  speed: number;
  settings: string;
}

export default function SteeringLab() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [ctrl, setCtrl] = useState<Ctrl>("pp");
  const [speed, setSpeed] = useState(7);
  const [delay, setDelay] = useState(0.05);
  const [ld, setLd] = useState(5);
  const [kStan, setKStan] = useState(1.2);
  const [kp, setKp] = useState(0.35);
  const [ki, setKi] = useState(0.0);
  const [kd, setKd] = useState(0.25);
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const [board, setBoard] = useState<Entry[]>([]);
  const [lastLap, setLastLap] = useState<{ err: number; wobble: number } | null>(null);
  const ctrlPts = useRef<Vec[]>(defaultCtrlPts(seed));
  const track = useRef<TrackPt[]>(buildTrack(ctrlPts.current));
  const ghosts = useRef<{ pts: Vec[]; ctrl: Ctrl }[]>([]);
  const car = useRef<Car>({ x: 0, y: 0, psi: 0, v: 0, delta: 0 });
  const lap = useRef<LapStats | null>(null);
  const queue = useRef<number[]>([]);
  const look = useRef<Vec | null>(null);
  const near = useRef<Vec | null>(null);
  const wvRef = useRef<WorldView | null>(null);
  const dragIdx = useRef<number | null>(null);
  const { ref, view, local } = useCanvas();
  const P = useRef({ ctrl, speed, delay, ld, kStan, kp, ki, kd });
  P.current = { ctrl, speed, delay, ld, kStan, kp, ki, kd };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LB_KEY);
      if (raw) setBoard(JSON.parse(raw));
    } catch {
      /* ignore */
    }
  }, []);

  const total = () => (track.current as TrackPt[] & { total?: number }).total ?? 1;

  const placeCar = useCallback(() => {
    const t = track.current;
    car.current = { x: t[0].x, y: t[0].y, psi: t[0].th, v: P.current.speed * 0.6, delta: 0 };
    lap.current = { errs: [], ts: [], steerRates: [], t: 0, progress: 0, lastIdx: 0, trail: [], integ: 0, prevE: 0, swings: 0, dir: 0, lastTurn: 0 };
    queue.current = [];
  }, []);

  useEffect(() => {
    placeCar();
  }, [placeCar]);

  /** Nearest track index searched around the previous one (fast, avoids jumping across). */
  const nearest = (x: number, y: number, hint: number) => {
    const t = track.current;
    let best = hint;
    let bd = Infinity;
    for (let k = -40; k <= 40; k++) {
      const i = (hint + k + t.length) % t.length;
      const d = (t[i].x - x) ** 2 + (t[i].y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  };

  /** Signed cross-track error at point (x,y): positive = left of the path. */
  const cte = (x: number, y: number, i: number) => {
    const p = track.current[i];
    return -Math.sin(p.th) * (x - p.x) + Math.cos(p.th) * (y - p.y);
  };

  /* ---------------- model: controllers + bicycle model ---------------- */
  const stepSim = useCallback(() => {
    const c = car.current;
    const L = lap.current;
    const p = P.current;
    if (!L) return;
    const t = track.current;
    const i = nearest(c.x, c.y, L.lastIdx);
    const e = cte(c.x, c.y, i);
    let cmd = 0;
    if (p.ctrl === "pp") {
      const Ld = p.ld;
      let j = i;
      let acc = 0;
      while (acc < Ld) {
        const a = t[j];
        const b = t[(j + 1) % t.length];
        acc += Math.hypot(b.x - a.x, b.y - a.y);
        j = (j + 1) % t.length;
      }
      const g = t[j];
      look.current = g;
      const alpha = wrap(Math.atan2(g.y - c.y, g.x - c.x) - c.psi);
      cmd = Math.atan2(2 * WB * Math.sin(alpha), Ld);
    } else if (p.ctrl === "stanley") {
      const fx = c.x + Math.cos(c.psi) * WB;
      const fy = c.y + Math.sin(c.psi) * WB;
      const fi = nearest(fx, fy, i);
      const ef = cte(fx, fy, fi);
      const he = wrap(t[fi].th - c.psi);
      cmd = he + Math.atan2(-p.kStan * ef, c.v + 1);
      look.current = t[fi];
    } else {
      L.integ = clamp(L.integ + e * DT, -5, 5);
      const de = (e - L.prevE) / DT;
      cmd = -(p.kp * e + p.ki * L.integ + p.kd * de);
      look.current = null;
    }
    L.prevE = e;
    cmd = clamp(cmd, -MAX_STEER, MAX_STEER);
    // actuator delay
    queue.current.push(cmd);
    const lag = Math.round(p.delay / DT);
    const applied = queue.current.length > lag ? queue.current.shift()! : c.delta;
    const prevDelta = c.delta;
    // steering can only turn so fast
    c.delta += clamp(applied - c.delta, -2.5 * DT, 2.5 * DT);
    // speed P-control
    c.v += clamp((p.speed - c.v) * 1.5, -4, 3) * DT;
    c.x += c.v * Math.cos(c.psi) * DT;
    c.y += c.v * Math.sin(c.psi) * DT;
    c.psi = wrap(c.psi + (c.v / WB) * Math.tan(c.delta) * DT);
    near.current = t[i];
    // lap bookkeeping
    let di = i - L.lastIdx;
    if (di < -t.length / 2) di += t.length;
    if (di > t.length / 2) di -= t.length;
    L.progress += di;
    L.lastIdx = i;
    L.t += DT;
    L.errs.push(Math.abs(e));
    L.ts.push(L.t);
    L.steerRates.push((c.delta - prevDelta) / DT);
    // count steering swings: each time the wheel changes direction after moving > 0.04 rad
    const rate = c.delta - prevDelta;
    const dir = Math.abs(rate) < 1e-5 ? 0 : Math.sign(rate);
    if (dir !== 0) {
      if (L.dir !== 0 && dir !== L.dir) {
        if (Math.abs(prevDelta - L.lastTurn) > 0.04) L.swings++;
        L.lastTurn = prevDelta;
      }
      L.dir = dir;
    }
    if (L.errs.length % 4 === 0) L.trail.push({ x: c.x, y: c.y });
    if (Math.abs(e) > 8) {
      setRunning(false);
      setStatus("fail");
      setDetail("the car left the track");
      placeCar();
      return;
    }
    if (L.progress >= t.length) finishLap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeCar]);

  const finishLap = () => {
    const L = lap.current!;
    const p = P.current;
    const err = L.errs.reduce((a, b) => a + b, 0) / L.errs.length;
    const wob = L.swings / Math.max(1, L.t);
    setLastLap({ err, wobble: wob });
    ghosts.current = [{ pts: L.trail.slice(), ctrl: p.ctrl }, ...ghosts.current].slice(0, 3);
    const wobbly = wob > WOBBLE;
    setOutcome(wobbly ? 1 : err > 0.5 ? 2 : 0);
    const ok = !wobbly && err < 0.3 && p.speed >= 6;
    setStatus(ok ? "pass" : "fail");
    setDetail(`avg error ${err.toFixed(2)} m · ${wobbly ? "wobbly" : "smooth"} · ${p.speed} m/s`);
    if (!wobbly) {
      const settings = p.ctrl === "pp" ? `lookahead ${p.ld} m` : p.ctrl === "stanley" ? `k ${p.kStan}` : `P ${p.kp} I ${p.ki} D ${p.kd}`;
      const entry: Entry = { ctrl: p.ctrl, err, speed: p.speed, settings: `${settings}, delay ${p.delay}s` };
      setBoard(b => {
        const next = [...b, entry].sort((x, y) => x.err - y.err).slice(0, 5);
        try {
          localStorage.setItem(LB_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    }
    setRunning(false);
    placeCar();
  };

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    clear(ctx, w, h, "#e9efe4");
    const t = track.current;
    const chartH = Math.min(140, h * 0.26);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of [...t, ...ctrlPts.current]) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const wv = fitView(0, 0, w, h - chartH - 8, minX - 5, minY - 5, maxX + 5, maxY + 5, 10);
    wvRef.current = wv;
    // road
    ctx.strokeStyle = "#555";
    ctx.lineWidth = Math.max(10, 6 * wv.s);
    ctx.lineJoin = "round";
    ctx.beginPath();
    t.forEach((p, i) => {
      const q = wv.px(p.x, p.y);
      if (i) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.strokeStyle = C.gold;
    ctx.lineWidth = 2;
    ctx.stroke();
    // ghosts
    ghosts.current.forEach((g, gi) => {
      ctx.strokeStyle = `rgba(255,255,255,${0.7 - gi * 0.2})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      g.pts.forEach((p, i) => {
        const q = wv.px(p.x, p.y);
        if (i) ctx.lineTo(q.x, q.y);
        else ctx.moveTo(q.x, q.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    });
    // current trail
    const L = lap.current;
    if (L) {
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      L.trail.forEach((p, i) => {
        const q = wv.px(p.x, p.y);
        if (i) ctx.lineTo(q.x, q.y);
        else ctx.moveTo(q.x, q.y);
      });
      ctx.stroke();
    }
    // control points
    for (const p of ctrlPts.current) {
      const q = wv.px(p.x, p.y);
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(q.x, q.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    const c = car.current;
    const cq = wv.px(c.x, c.y);
    if (near.current) {
      const nq = wv.px(near.current.x, near.current.y);
      ctx.strokeStyle = C.red;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cq.x, cq.y);
      ctx.lineTo(nq.x, nq.y);
      ctx.stroke();
    }
    if (look.current) {
      const lq = wv.px(look.current.x, look.current.y);
      ctx.strokeStyle = "rgba(47,111,181,0.7)";
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cq.x, cq.y);
      ctx.lineTo(lq.x, lq.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = C.blue;
      ctx.beginPath();
      ctx.arc(lq.x, lq.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    vehicle(ctx, cq.x, cq.y, c.psi, Math.max(14, 4.2 * wv.s), Math.max(7, 1.8 * wv.s), C.ink, C.gold);
    const start = wv.px(t[0].x, t[0].y);
    tag(ctx, "start / finish", start.x, start.y - 18, C.ink);
    if (L) lineChart(ctx, 10, h - chartH - 4, w - 20, chartH - 4, [{ data: L.errs.filter((_, i) => i % 3 === 0), color: C.red, label: "cross-track error" }], { title: "Error (m) over time this lap", xLabel: `${L.t.toFixed(1)} s` });
  }, [view]);

  useLoop(dt => {
    if (running) {
      const n = Math.max(1, Math.round(dt / DT));
      for (let i = 0; i < n; i++) stepSim();
    }
    draw();
  });

  /* ---------------- track editing ---------------- */
  const onDown = (e: React.PointerEvent) => {
    const wv = wvRef.current;
    if (!wv) return;
    const p = local(e);
    const idx = ctrlPts.current.findIndex(c => {
      const q = wv.px(c.x, c.y);
      return Math.hypot(q.x - p.x, q.y - p.y) < 12;
    });
    if (idx >= 0) {
      dragIdx.current = idx;
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      setRunning(false);
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const wv = wvRef.current;
    if (dragIdx.current === null || !wv) return;
    const p = local(e);
    ctrlPts.current[dragIdx.current] = wv.world(p.x, p.y);
    track.current = buildTrack(ctrlPts.current);
    ghosts.current = [];
    placeCar();
  };

  const reset = (sd = seed) => {
    ctrlPts.current = defaultCtrlPts(sd);
    track.current = buildTrack(ctrlPts.current);
    ghosts.current = [];
    placeCar();
    setRunning(false);
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
  };

  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        setRunning(true);
        setStatus("running");
      }}
      startLabel="Drive a lap"
      onPause={() => setRunning(false)}
      onStep={() => {
        for (let i = 0; i < 15; i++) stepSim();
      }}
      onReset={() => reset()}
      seed={seed}
      onNewScenario={() => {
        const n = newSeed();
        setSeed(n);
        reset(n);
      }}
      stage={<canvas ref={ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (dragIdx.current = null)} style={{ touchAction: "none" }} />}
      stageHint="Drag the white dots to reshape the track"
      challenge={{ status, detail }}
      outcome={outcome}
      readouts={[
        { label: "Lap progress", value: `${Math.round(((lap.current?.progress ?? 0) / track.current.length) * 100)}%` },
        { label: "Error now", value: `${(lap.current?.errs.at(-1) ?? 0).toFixed(2)} m` },
        { label: "Last lap error", value: lastLap ? `${lastLap.err.toFixed(2)} m` : "–", tone: lastLap ? (lastLap.err < 0.3 ? "good" : "bad") : undefined },
        { label: "Last lap wobble", value: lastLap ? `${lastLap.wobble.toFixed(1)} swings/s ${lastLap.wobble > WOBBLE ? "(wobbly)" : "(smooth)"}` : "–", tone: lastLap ? (lastLap.wobble > WOBBLE ? "bad" : "good") : undefined },
      ]}
      math={
        <>
          <p><b>Pure pursuit</b>: pick a point L<sub>d</sub> ahead on the path at angle α. Steer δ = atan(2 · wheelbase · sin α / L<sub>d</sub>).</p>
          <p><b>Stanley</b>: δ = heading error + atan(k · e / (v + 1)), where e is the sideways error at the front axle.</p>
          <p><b>PID</b>: δ = −(K<sub>p</sub>e + K<sub>i</sub>∫e + K<sub>d</sub>de/dt). It does not know where the road is going, only how far off it is now.</p>
          <p>Wobble = how often the steering wheel swings back and forth (direction changes bigger than about 2°, per second). More than {WOBBLE} per second counts as wobbly. Track length ≈ {total().toFixed(0)} m.</p>
        </>
      }
    >
      <Group title="Controller">
        <Segmented value={ctrl} onChange={v => { setCtrl(v); placeCar(); setRunning(false); }} options={(["pp", "stanley", "pid"] as Ctrl[]).map(k => ({ value: k, label: NAMES[k] }))} />
        {ctrl === "pp" && <Slider label="Lookahead distance" value={ld} min={1} max={15} step={0.5} onChange={setLd} format={v => `${v} m`} />}
        {ctrl === "stanley" && <Slider label="Gain k" value={kStan} min={0.1} max={6} step={0.1} onChange={setKStan} format={v => v.toFixed(1)} />}
        {ctrl === "pid" && (
          <>
            <Slider label="Kp (react to error)" value={kp} min={0} max={2} step={0.05} onChange={setKp} format={v => v.toFixed(2)} />
            <Slider label="Ki (fix steady error)" value={ki} min={0} max={0.5} step={0.01} onChange={setKi} format={v => v.toFixed(2)} />
            <Slider label="Kd (damp wobble)" value={kd} min={0} max={1.5} step={0.05} onChange={setKd} format={v => v.toFixed(2)} />
          </>
        )}
      </Group>
      <Group title="Car">
        <Slider label="Speed" value={speed} min={2} max={16} step={0.5} onChange={setSpeed} format={v => `${v} m/s`} />
        <Slider label="Actuator delay" value={delay} min={0} max={0.6} step={0.05} onChange={setDelay} format={v => `${v.toFixed(2)} s`} />
      </Group>
      <Group title="Leaderboard (this browser)">
        {board.length === 0 ? (
          <p className="al-note">Finish a smooth lap to get on the board.</p>
        ) : (
          <ol className="al-board">
            {board.map((b, i) => (
              <li key={i}>
                <b>{b.err.toFixed(3)} m</b> {NAMES[b.ctrl]} · {b.speed} m/s · <span>{b.settings}</span>
              </li>
            ))}
          </ol>
        )}
        <Btn
          onClick={() => {
            setBoard([]);
            try {
              localStorage.removeItem(LB_KEY);
            } catch {
              /* ignore */
            }
          }}
          disabled={board.length === 0}
        >
          Clear leaderboard
        </Btn>
      </Group>
    </SimShell>
  );
}
