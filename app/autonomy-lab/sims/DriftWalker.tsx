"use client";

/* 2. Drift Walker: dead reckoning with wheel encoders and a gyro.
   Small errors (slip, wrong wheel size, gyro bias) pile up with distance. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useKeys, useLoop, fitView } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED, type Rng } from "../core/rng";
import { C, clear, robotDisc, tag, worldGrid, lineChart } from "../core/draw";
import { rad, wrap, type Pose } from "../core/math";
import { Slider, Btn, Group, Segmented, DrivePad } from "../core/ui";

export const META: SimMeta = {
  id: "drift-walker",
  title: "Drift Walker",
  tagline: "Tiny measurement errors add up. Watch the robot's belief drift away from reality.",
  tutorial: [
    "Black is where the robot really goes. Gold is where it thinks it is, worked out only from its wheels and its gyro (dead reckoning).",
    "Press Start to drive the preset 8 m square. The robot turns when it thinks it has driven 8 m, so its real path ends up bent. The graph shows the error growing with distance.",
    "Add slip, a wrong wheel size or gyro bias. A Landmark fix tells the robot exactly where it is, but you only get 3. Use them wisely.",
  ],
  predict: {
    question: "With the default settings, how far off will the robot's belief be after one 32 m square?",
    options: ["Less than 0.5 m", "Between 0.5 and 2 m", "More than 2 m"],
  },
  challenge: "Finish one loop with final error under 2 m, using at most 3 landmark fixes.",
  xp: { challenge: 50, explain: 20 },
};

const SIDE = 8;
const BASE = 0.5; // wheel base (m)
const DT = 1 / 60;

interface Model {
  rng: Rng;
  truth: Pose;
  est: Pose;
  dist: number;
  pathT: { x: number; y: number }[];
  pathE: { x: number; y: number }[];
  errs: number[];
  dists: number[];
  fixes: number;
  seg: number; // preset: segment 0..3 driving, then turning
  turning: boolean;
  segStart: { x: number; y: number };
  done: boolean;
  slipL: number;
  slipR: number;
  sampleAcc: number;
}

function initModel(seed: number): Model {
  const start = { x: 0, y: 0, th: 0 };
  return {
    rng: makeRng(seed),
    truth: { ...start },
    est: { ...start },
    dist: 0,
    pathT: [{ x: 0, y: 0 }],
    pathE: [{ x: 0, y: 0 }],
    errs: [0],
    dists: [0],
    fixes: 0,
    seg: 0,
    turning: false,
    segStart: { x: 0, y: 0 },
    done: false,
    slipL: 0,
    slipR: 0,
    sampleAcc: 0,
  };
}

export default function DriftWalker() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [slip, setSlip] = useState(0.08);
  const [radErr, setRadErr] = useState(0.02);
  const [bias, setBias] = useState(1.2);
  const [noise, setNoise] = useState(0.02);
  const [speed, setSpeed] = useState(1);
  const [drive, setDrive] = useState<"preset" | "manual">("preset");
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const m = useRef<Model>(initModel(seed));
  const keys = useKeys();
  const { ref, view } = useCanvas();
  const P = useRef({ slip, radErr, bias, noise, speed, drive });
  P.current = { slip, radErr, bias, noise, speed, drive };

  const finish = useCallback((s: Model) => {
    s.done = true;
    setRunning(false);
    const err = Math.hypot(s.truth.x - s.est.x, s.truth.y - s.est.y);
    setOutcome(err < 0.5 ? 0 : err <= 2 ? 1 : 2);
    const ok = err < 2;
    setStatus(ok ? "pass" : "fail");
    setDetail(`final error ${err.toFixed(2)} m with ${s.fixes} fix${s.fixes === 1 ? "" : "es"}`);
  }, []);

  /* ---------------- model: one physics step ---------------- */
  const physics = useCallback(
    (s: Model, v: number, w: number) => {
      const p = P.current;
      // slip changes slowly and randomly on each wheel (always loses distance)
      s.slipL = 0.98 * s.slipL + 0.02 * Math.abs(s.rng.gauss()) * p.slip * 1.25;
      s.slipR = 0.98 * s.slipR + 0.02 * Math.abs(s.rng.gauss()) * p.slip * 1.25;
      const cmdL = (v - (w * BASE) / 2) * DT;
      const cmdR = (v + (w * BASE) / 2) * DT;
      // the world: what the wheels really do on the ground
      const dL = cmdL * (1 - s.slipL);
      const dR = cmdR * (1 - s.slipR);
      const d = (dL + dR) / 2;
      const dth = (dR - dL) / BASE;
      s.truth.x += d * Math.cos(s.truth.th + dth / 2);
      s.truth.y += d * Math.sin(s.truth.th + dth / 2);
      s.truth.th = wrap(s.truth.th + dth);
      // the robot's belief: encoders (assume the wrong wheel size) + gyro
      const encL = cmdL * (1 + p.radErr) + s.rng.gauss() * p.noise * DT;
      const encR = cmdR * (1 + p.radErr) + s.rng.gauss() * p.noise * DT;
      const dEst = (encL + encR) / 2;
      const gyro = dth / DT + rad(p.bias) + s.rng.gauss() * p.noise * 2;
      const thMid = s.est.th + (gyro * DT) / 2;
      s.est.x += dEst * Math.cos(thMid);
      s.est.y += dEst * Math.sin(thMid);
      s.est.th = wrap(s.est.th + gyro * DT);
      s.dist += Math.abs(d);
      s.sampleAcc += Math.abs(d);
      if (s.sampleAcc > 0.1) {
        s.sampleAcc = 0;
        s.pathT.push({ x: s.truth.x, y: s.truth.y });
        s.pathE.push({ x: s.est.x, y: s.est.y });
        s.errs.push(Math.hypot(s.truth.x - s.est.x, s.truth.y - s.est.y));
        s.dists.push(s.dist);
      }
    },
    [],
  );

  /** Preset square: the robot decides using its OWN belief, like a real robot. */
  const presetCommand = (s: Model): [number, number] => {
    const v = P.current.speed;
    if (s.turning) {
      const target = wrap(((s.seg + 1) * Math.PI) / 2);
      const e = wrap(target - s.est.th);
      if (Math.abs(e) < 0.01) {
        s.turning = false;
        s.seg++;
        s.segStart = { x: s.est.x, y: s.est.y };
        return [0, 0];
      }
      return [0, Math.sign(e) * Math.min(1.2, Math.abs(e) * 4 + 0.15)];
    }
    const driven = Math.hypot(s.est.x - s.segStart.x, s.est.y - s.segStart.y);
    if (driven >= SIDE) {
      if (s.seg >= 3) return [NaN, NaN];
      s.turning = true;
      return [0, 0];
    }
    // steer to hold the believed heading of this side
    const target = wrap((s.seg * Math.PI) / 2);
    return [Math.min(v, (SIDE - driven) * 2 + 0.1), wrap(target - s.est.th) * 2];
  };

  const stepOnce = useCallback(() => {
    const s = m.current;
    if (s.done) return;
    let v = 0;
    let w = 0;
    if (P.current.drive === "preset") {
      [v, w] = presetCommand(s);
      if (isNaN(v)) {
        finish(s);
        return;
      }
    } else {
      const k = keys.current;
      v = ((k.ArrowUp ? 1 : 0) - (k.ArrowDown ? 1 : 0)) * P.current.speed;
      w = ((k.ArrowLeft ? 1 : 0) - (k.ArrowRight ? 1 : 0)) * 1.2;
      // manual loop counts as finished when back near the start after 28 m
      if (s.dist > 28 && Math.hypot(s.truth.x, s.truth.y) < 1.5) {
        finish(s);
        return;
      }
    }
    physics(s, v, w);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [physics, finish]);

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    const s = m.current;
    clear(ctx, w, h);
    const chartH = Math.min(150, h * 0.28);
    const xs = s.pathT.concat(s.pathE);
    let minX = -2, minY = -2, maxX = SIDE + 2, maxY = SIDE + 2;
    for (const p of xs) {
      minX = Math.min(minX, p.x - 1);
      minY = Math.min(minY, p.y - 1);
      maxX = Math.max(maxX, p.x + 1);
      maxY = Math.max(maxY, p.y + 1);
    }
    const wv = fitView(0, 0, w, h - chartH - 10, minX, minY, maxX, maxY, 16);
    worldGrid(ctx, wv, Math.floor(minX), Math.floor(minY), Math.ceil(maxX), Math.ceil(maxY), 1, 4);
    // planned square (dotted)
    ctx.strokeStyle = C.silverDark;
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    [[0, 0], [SIDE, 0], [SIDE, SIDE], [0, SIDE], [0, 0]].forEach(([x, y], i) => {
      const p = wv.px(x, y);
      if (i) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    const path = (pts: { x: number; y: number }[], color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach((p, i) => {
        const q = wv.px(p.x, p.y);
        if (i) ctx.lineTo(q.x, q.y);
        else ctx.moveTo(q.x, q.y);
      });
      ctx.stroke();
    };
    path(s.pathT, C.ink, 2.5);
    path(s.pathE, C.gold, 2.5);
    const st = wv.px(0, 0);
    ctx.fillStyle = C.green;
    ctx.beginPath();
    ctx.arc(st.x, st.y, 6, 0, Math.PI * 2);
    ctx.fill();
    tag(ctx, "start", st.x, st.y + 18, C.green);
    const tp = wv.px(s.truth.x, s.truth.y);
    const ep = wv.px(s.est.x, s.est.y);
    ctx.strokeStyle = C.red;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(tp.x, tp.y);
    ctx.lineTo(ep.x, ep.y);
    ctx.stroke();
    ctx.setLineDash([]);
    robotDisc(ctx, ep.x, ep.y, s.est.th, 0.3 * wv.s + 3, "rgba(201,162,39,0.55)", C.goldDeep);
    robotDisc(ctx, tp.x, tp.y, s.truth.th, 0.3 * wv.s + 3, C.ink, C.gold);
    tag(ctx, "real", tp.x, tp.y - 0.3 * wv.s - 16);
    tag(ctx, "believed", ep.x, ep.y + 0.3 * wv.s + 18, C.goldDeep);
    lineChart(ctx, 10, h - chartH - 4, w - 20, chartH - 4, [{ data: s.errs, color: C.red, label: "position error" }], {
      title: "Error (m) vs distance driven",
      xs: s.dists,
      threshold: 2,
      xLabel: `${s.dist.toFixed(1)} m driven`,
    });
  }, [view]);

  useLoop(dt => {
    if (running) {
      const n = Math.max(1, Math.round(dt / DT));
      for (let i = 0; i < n; i++) stepOnce();
    }
    draw();
  });

  const reset = (sd = seed) => {
    m.current = initModel(sd);
    setRunning(false);
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
  };

  const s = m.current;
  const err = Math.hypot(s.truth.x - s.est.x, s.truth.y - s.est.y);
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        if (s.done) reset();
        setRunning(true);
        setStatus("running");
      }}
      onPause={() => setRunning(false)}
      onStep={() => {
        for (let i = 0; i < 30; i++) stepOnce();
      }}
      onReset={() => reset()}
      seed={seed}
      onNewScenario={() => {
        const n = newSeed();
        setSeed(n);
        reset(n);
      }}
      stage={<canvas ref={ref} />}
      stageHint={drive === "manual" ? "Drive with the arrow keys, come back to the green start" : undefined}
      challenge={{ status, detail }}
      outcome={outcome}
      readouts={[
        { label: "Distance driven", value: `${s.dist.toFixed(1)} m` },
        { label: "Position error", value: `${err.toFixed(2)} m`, tone: err < 2 ? "good" : "bad" },
        { label: "Heading error", value: `${Math.abs((wrap(s.truth.th - s.est.th) * 180) / Math.PI).toFixed(1)}°` },
        { label: "Landmark fixes left", value: `${3 - s.fixes}`, tone: "gold" },
      ]}
      math={
        <>
          <p>Each wheel's distance: d = wheel turns × 2π × radius. If the radius is 2% off, every metre is 2% off.</p>
          <p>Forward motion d = (d<sub>L</sub> + d<sub>R</sub>) / 2. Position: x += d cos θ, y += d sin θ.</p>
          <p>Heading from the gyro: θ += (true turn rate + bias) × Δt. A bias of 0.5°/s becomes 15° after 30 s, and a heading error makes the position error grow with every metre driven.</p>
        </>
      }
    >
      <Group title="Drive">
        <Segmented value={drive} onChange={v => { setDrive(v); reset(); }} options={[{ value: "preset", label: "Preset 8 m square" }, { value: "manual", label: "Drive myself" }]} />
        {drive === "manual" && <DrivePad keys={keys} />}
        <Slider label="Speed" value={speed} min={0.3} max={2} step={0.1} onChange={setSpeed} format={v => `${v.toFixed(1)} m/s`} />
        <Btn
          variant="dark"
          disabled={s.fixes >= 3 || s.done}
          onClick={() => {
            s.est = { x: s.truth.x + s.rng.gauss() * 0.05, y: s.truth.y + s.rng.gauss() * 0.05, th: s.truth.th + s.rng.gauss() * 0.01 };
            s.fixes++;
          }}
        >
          Landmark fix ({3 - s.fixes} left)
        </Btn>
      </Group>
      <Group title="Errors">
        <Slider label="Wheel slip" value={slip} min={0} max={0.3} step={0.01} onChange={setSlip} format={v => `${Math.round(v * 100)}%`} />
        <Slider label="Wheel radius error" value={radErr} min={-0.1} max={0.1} step={0.005} onChange={setRadErr} format={v => `${(v * 100).toFixed(1)}%`} />
        <Slider label="Gyro bias" value={bias} min={-3} max={3} step={0.1} onChange={setBias} format={v => `${v.toFixed(1)}°/s`} />
        <Slider label="Sensor noise" value={noise} min={0} max={0.3} step={0.01} onChange={setNoise} format={v => v.toFixed(2)} />
      </Group>
    </SimShell>
  );
}
