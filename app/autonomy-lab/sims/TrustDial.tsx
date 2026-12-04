"use client";

/* 5. Trust Dial: a correct 1D Kalman filter for a car on a straight road.
   The filter blends a motion prediction with noisy GPS. The student can take
   over the trust dial (the gain) and is scored against the filter. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useLoop } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED, type Rng } from "../core/rng";
import { C, clear, text, tag, lineChart, roundRect, vehicle } from "../core/draw";
import { gaussPdf } from "../core/math";
import { Slider, Btn, Group, Segmented } from "../core/ui";

export const META: SimMeta = {
  id: "trust-dial",
  title: "Trust Dial",
  tagline: "How a Kalman filter decides how much to trust its own guess versus the GPS.",
  tutorial: [
    "The black car is where the car really is. The gold marker is the filter's best guess. Blue dots are GPS readings, which jump around.",
    "Every step the filter first predicts where the car moved (grey curve gets wider), then blends in the GPS (blue curve). The gold curve is the blend. The trust meter shows how much it leaned on GPS.",
    "Switch to Manual, set the trust dial yourself and run 30 steps. Then press Tunnel and watch what happens when GPS disappears.",
  ],
  predict: {
    question: "During a tunnel with no GPS, what happens to the filter's uncertainty (the width of the gold curve)?",
    options: ["It shrinks", "It stays the same", "It grows"],
  },
  challenge: "In Manual mode, run 30 steps with an error within 10% of the filter's (or better). Then explain the tunnel in one sentence.",
  xp: { challenge: 60, explain: 25 },
};

const STEPS = 30;
const SPEED = 2; // m per step (commanded)

interface Model {
  rng: Rng;
  step: number;
  x: number; // true position
  xh: number; // filter estimate
  P: number; // filter variance
  xm: number; // manual estimate
  prior: { mu: number; v: number };
  z: number | null; // last GPS reading this step
  K: number; // last gain
  tunnel: number; // steps of tunnel left
  jump: boolean; // next GPS reading is an outlier
  errF: number[];
  errM: number[];
  gpsHist: { x: number; z: number }[];
  trail: number[];
  tunnelStartP: number | null;
}

function initModel(seed: number): Model {
  return {
    rng: makeRng(seed),
    step: 0,
    x: 0,
    xh: 0,
    P: 1,
    xm: 0,
    prior: { mu: 0, v: 1 },
    z: null,
    K: 0,
    tunnel: 0,
    jump: false,
    errF: [],
    errM: [],
    gpsHist: [],
    trail: [],
    tunnelStartP: null,
  };
}

const rms = (a: number[]) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / Math.max(1, a.length));

export default function TrustDial() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [motionNoise, setMotionNoise] = useState(0.6);
  const [gpsNoise, setGpsNoise] = useState(2.5);
  const [gpsEvery, setGpsEvery] = useState(1);
  const [mode, setMode] = useState<"filter" | "manual">("filter");
  const [manualGain, setManualGain] = useState(0.5);
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const [outcomeText, setOutcomeText] = useState<string | undefined>();
  const m = useRef<Model>(initModel(seed));
  const acc = useRef(0);
  const { ref, view } = useCanvas();

  // Keep latest slider values readable inside the loop without re-creating it.
  const params = useRef({ motionNoise, gpsNoise, gpsEvery, manualGain, mode });
  params.current = { motionNoise, gpsNoise, gpsEvery, manualGain, mode };

  /* ---------------- model: one Kalman step ---------------- */
  const stepModel = useCallback(() => {
    const s = m.current;
    const pr = params.current;
    if (s.step >= STEPS) return;
    const q = pr.motionNoise * pr.motionNoise;
    const r = pr.gpsNoise * pr.gpsNoise;

    // 1. the world: car moves SPEED plus random wobble
    s.x += SPEED + s.rng.gauss() * pr.motionNoise;

    // 2. predict: move the guess by the command, uncertainty grows by q
    s.xh += SPEED;
    s.P += q;
    s.xm += SPEED;
    s.prior = { mu: s.xh, v: s.P };

    // 3. measure: GPS (if not in a tunnel and it is a GPS step)
    s.z = null;
    const gpsStep = (s.step + 1) % pr.gpsEvery === 0;
    if (s.tunnel > 0) {
      s.tunnel -= 1;
      if (s.tunnel === 0 && s.tunnelStartP !== null) {
        setOutcome(s.P > s.tunnelStartP ? 2 : s.P < s.tunnelStartP ? 0 : 1);
        setOutcomeText(
          `Uncertainty went from ±${Math.sqrt(s.tunnelStartP).toFixed(1)} m to ±${Math.sqrt(s.P).toFixed(1)} m with no GPS to correct it.`,
        );
        s.tunnelStartP = null;
      }
    } else if (gpsStep) {
      let z = s.x + s.rng.gauss() * pr.gpsNoise;
      if (s.jump) {
        z += 15;
        s.jump = false;
      }
      s.z = z;
      s.gpsHist.push({ x: s.x, z });
      // 4. update: the Kalman gain is the trust in GPS
      const K = s.P / (s.P + r);
      s.xh += K * (z - s.xh);
      s.P = (1 - K) * s.P;
      s.K = K;
      s.xm += pr.manualGain * (z - s.xm);
    }
    s.step += 1;
    s.errF.push(Math.abs(s.xh - s.x));
    s.errM.push(Math.abs(s.xm - s.x));
    s.trail.push(s.x);

    if (s.step >= STEPS) {
      setRunning(false);
      const f = rms(s.errF);
      const man = rms(s.errM);
      if (pr.mode === "manual") {
        const ok = man <= f * 1.1;
        setStatus(ok ? "pass" : "fail");
        setDetail(`your error ${man.toFixed(2)} m vs filter ${f.toFixed(2)} m`);
      } else {
        setStatus("idle");
        setDetail(`filter error ${f.toFixed(2)} m. Switch to Manual to compete.`);
      }
    }
  }, []);

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    const s = m.current;
    const pr = params.current;
    clear(ctx, w, h);
    const roadH = Math.min(150, h * 0.28);
    const curveTop = roadH + 10;
    const curveH = Math.min(220, h * 0.38);
    const chartTop = curveTop + curveH + 10;
    const half = 18; // metres shown either side
    const cx = s.x;
    const X = (x: number) => w / 2 + ((x - cx) / half) * (w / 2 - 20);

    // road
    ctx.fillStyle = "#e9e7e0";
    ctx.fillRect(0, 20, w, roadH - 30);
    ctx.strokeStyle = "#fff";
    ctx.setLineDash([16, 14]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 20 + (roadH - 30) / 2);
    ctx.lineTo(w, 20 + (roadH - 30) / 2);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let mk = Math.floor((cx - half) / 5) * 5; mk <= cx + half; mk += 5) {
      text(ctx, `${mk} m`, X(mk), 14, { size: 10, color: C.muted, align: "center" });
      ctx.fillStyle = C.silverDark;
      ctx.fillRect(X(mk), 18, 1, 6);
    }
    if (s.tunnel > 0) {
      ctx.fillStyle = "rgba(17,17,17,0.55)";
      ctx.fillRect(0, 20, w, roadH - 30);
      tag(ctx, `Tunnel: no GPS for ${s.tunnel} more steps`, w / 2, 38, C.ink);
    }
    const laneY = 20 + (roadH - 30) * 0.7;
    // GPS history dots
    for (const g of s.gpsHist.slice(-12)) {
      ctx.fillStyle = C.blueSoft;
      ctx.beginPath();
      ctx.arc(X(g.z), laneY - 26, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (s.z !== null) {
      ctx.fillStyle = C.blue;
      ctx.beginPath();
      ctx.arc(X(s.z), laneY - 26, 6, 0, Math.PI * 2);
      ctx.fill();
      tag(ctx, "GPS", X(s.z), laneY - 44, C.blue);
    }
    vehicle(ctx, X(s.x), laneY, 0, 46, 22, C.ink, C.silver);
    // estimates
    const mark = (x: number, color: string, label: string, dy: number) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(X(x), laneY + 16);
      ctx.lineTo(X(x) - 7, laneY + 28);
      ctx.lineTo(X(x) + 7, laneY + 28);
      ctx.fill();
      text(ctx, label, X(x), laneY + 40 + dy, { size: 10, color, align: "center", weight: 500 });
    };
    mark(s.xh, C.goldDeep, "filter", 0);
    if (pr.mode === "manual") mark(s.xm, C.green, "you", 12);

    // bell curves
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    roundRect(ctx, 10, curveTop, w - 20, curveH, 10);
    ctx.fill();
    ctx.strokeStyle = C.silver;
    ctx.stroke();
    text(ctx, "Belief about the car's position", 22, curveTop + 18, { size: 11, color: C.muted, weight: 500 });
    const base = curveTop + curveH - 18;
    const r = pr.gpsNoise;
    const curves: { mu: number; sd: number; color: string; label: string; dash?: number[] }[] = [
      { mu: s.prior.mu, sd: Math.sqrt(s.prior.v), color: C.faint, label: "prediction", dash: [5, 4] },
    ];
    if (s.z !== null) curves.push({ mu: s.z, sd: r, color: C.blue, label: "GPS" });
    curves.push({ mu: s.xh, sd: Math.sqrt(s.P), color: C.gold, label: "blend" });
    let peak = 0;
    for (const c of curves) peak = Math.max(peak, gaussPdf(c.mu, c.mu, Math.max(0.15, c.sd)));
    const yS = (curveH - 50) / peak;
    for (const c of curves) {
      const sd = Math.max(0.15, c.sd);
      ctx.strokeStyle = c.color;
      ctx.lineWidth = c.label === "blend" ? 3 : 2;
      ctx.setLineDash(c.dash ?? []);
      ctx.beginPath();
      for (let px = 10; px <= w - 10; px += 2) {
        const xm = cx + ((px - w / 2) / (w / 2 - 20)) * half;
        const y = base - gaussPdf(xm, c.mu, sd) * yS;
        if (px === 10) ctx.moveTo(px, y);
        else ctx.lineTo(px, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      if (c.label === "blend") {
        ctx.fillStyle = C.goldSoft;
        ctx.lineTo(w - 10, base);
        ctx.lineTo(10, base);
        ctx.fill();
      }
    }
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(X(s.x), base + 4);
    ctx.lineTo(X(s.x), curveTop + 28);
    ctx.stroke();
    text(ctx, "true", X(s.x) + 4, curveTop + 36, { size: 10, color: C.ink });
    let lx = w - 24;
    for (const c of [...curves].reverse()) {
      ctx.font = `400 11px Roboto`;
      lx -= ctx.measureText(c.label).width;
      text(ctx, c.label, lx, curveTop + 18, { size: 11, color: C.muted });
      ctx.fillStyle = c.color;
      ctx.fillRect(lx - 14, curveTop + 13, 10, 3);
      lx -= 26;
    }

    // error chart
    const ch = h - chartTop - 10;
    if (ch > 60) {
      const series = [{ data: s.errF, color: C.gold, label: "filter error" }];
      if (pr.mode === "manual") series.push({ data: s.errM, color: C.green, label: "your error" });
      lineChart(ctx, 10, chartTop, w - 20, ch, series, { title: "Position error (m) per step", xLabel: `step ${s.step}/${STEPS}` });
    }
  }, [view]);

  useLoop(dt => {
    if (running) {
      acc.current += dt;
      if (acc.current > 0.45) {
        acc.current = 0;
        stepModel();
      }
    }
    draw();
  });

  const reset = (sd = seed) => {
    m.current = initModel(sd);
    setRunning(false);
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
    setOutcomeText(undefined);
  };

  const start = () => {
    if (m.current.step >= STEPS) reset();
    setStatus(params.current.mode === "manual" ? "running" : "idle");
    setRunning(true);
  };

  const s = m.current;
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={start}
      onPause={() => setRunning(false)}
      onStep={() => {
        if (s.step >= STEPS) reset();
        stepModel();
      }}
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
      outcomeText={outcomeText}
      readouts={[
        { label: "Step", value: `${s.step} / ${STEPS}` },
        { label: "Trust in GPS (gain)", value: mode === "manual" ? `${(manualGain * 100).toFixed(0)}% (you)` : `${(s.K * 100).toFixed(0)}%`, tone: "gold" },
        { label: "Filter uncertainty", value: `±${Math.sqrt(s.P).toFixed(2)} m` },
        { label: "Filter error (avg)", value: `${rms(s.errF).toFixed(2)} m` },
        ...(mode === "manual" ? [{ label: "Your error (avg)", value: `${rms(s.errM).toFixed(2)} m`, tone: (rms(s.errM) <= rms(s.errF) * 1.1 ? "good" : "bad") as "good" | "bad" }] : []),
      ]}
      math={
        (
          <>
            <p><b>Predict</b>: x̂ ← x̂ + u, P ← P + Q (Q = motion noise²)</p>
            <p><b>Gain</b>: K = P / (P + R) (R = GPS noise²)</p>
            <p><b>Update</b>: x̂ ← x̂ + K (z − x̂), P ← (1 − K) P</p>
            <p>K near 0 means “trust my prediction”, K near 1 means “trust the GPS”. With no GPS there is no update step, so P only grows.</p>
          </>
        )
      }
    >
      <Group title="Mode">
        <Segmented
          value={mode}
          onChange={v => {
            setMode(v);
            reset();
          }}
          options={[
            { value: "filter", label: "Watch the filter" },
            { value: "manual", label: "Manual (you vs filter)" },
          ]}
        />
        {mode === "manual" && (
          <Slider label="Your trust in GPS" value={manualGain} min={0} max={1} step={0.01} onChange={setManualGain} format={v => `${Math.round(v * 100)}%`} hint="0% = ignore GPS, 100% = jump to every GPS reading" />
        )}
      </Group>
      <Group title="Noise">
        <Slider label="Motion noise (wheel wobble)" value={motionNoise} min={0.05} max={3} step={0.05} onChange={setMotionNoise} format={v => `${v.toFixed(2)} m`} />
        <Slider label="GPS noise" value={gpsNoise} min={0.2} max={8} step={0.1} onChange={setGpsNoise} format={v => `${v.toFixed(1)} m`} />
        <Slider label="GPS reading every" value={gpsEvery} min={1} max={5} step={1} onChange={setGpsEvery} format={v => (v === 1 ? "step" : `${v} steps`)} />
      </Group>
      <Group title="Events">
        <div className="al-row">
          <Btn
            onClick={() => {
              s.tunnel = 10;
              s.tunnelStartP = s.P;
            }}
            variant="dark"
          >
            Tunnel (10 steps)
          </Btn>
          <Btn onClick={() => (s.jump = true)}>GPS jump (+15 m)</Btn>
        </div>
      </Group>
    </SimShell>
  );
}
