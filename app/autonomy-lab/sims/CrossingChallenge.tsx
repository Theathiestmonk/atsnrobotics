"use client";

/* 11. Crossing Challenge: a campus shuttle loops past a pedestrian crossing.
   People cross, wait, hesitate or turn back; some step out from behind a
   parked bus. The shuttle predicts where people may go and picks the highest
   speed that keeps every likely future clear. Visuals stay non-graphic. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useLoop } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED, type Rng } from "../core/rng";
import { C, clear, text, tag, roundRect, vehicle } from "../core/draw";
import { clamp } from "../core/math";
import { Slider, Group, Segmented } from "../core/ui";

export const META: SimMeta = {
  id: "crossing",
  title: "Crossing Challenge",
  tagline: "Balance caution and progress when people might step into the road.",
  tutorial: [
    "The shuttle (black) loops past a crossing. People appear on both pavements. Some cross straight away, some wait, some hesitate halfway and some turn back.",
    "The coloured cones show where the shuttle thinks each person might be in the next few seconds. The shuttle picks the fastest speed that keeps every likely cone clear. Read its reason at the top.",
    "Watch the parked bus: people behind it are hidden. Try both prediction styles and change the safety margin. Too careful and you run out of time; too bold and you get a near miss.",
  ],
  predict: {
    question: "With your current settings, will the shuttle get past all 20 people with zero collisions?",
    options: ["Yes, zero collisions", "No, there will be a collision"],
  },
  challenge: "Get past 20 pedestrians (5 laps) with zero collisions in under 140 seconds.",
  xp: { challenge: 70, explain: 25 },
};

/* ---------------- world constants (metres, seconds) ---------------- */
const LAP = 90;
const LAPS = 5;
const GROUPS = [3, 4, 4, 5, 4]; // people per lap = 20
const TIME_LIMIT = 140;
const CROSS_X = 50;
const LANE_Y = -1.75;
const ROAD_TOP = 3.5;
const ROAD_BOT = -5.5;
const SH_LEN = 5;
const SH_WID = 2.2;
const BUS = { x0: 34, x1: 46, y0: -5.4, y1: -3.0 };
const SENSOR_RANGE = 45;
const HORIZON = 4;
const FIXED_DT = 1 / 60;

type Beh = "cross" | "wait" | "hesitate" | "turnback";
type Phase = "waiting" | "walking" | "pausing" | "returning" | "done";

interface Ped {
  id: number;
  x: number;
  y: number;
  dir: number; // +1 walks up (toward +y), -1 walks down
  speed: number;
  beh: Beh;
  phase: Phase;
  timer: number;
  startY: number;
  targetY: number;
  walked: number;
  turnAt: number;
  vy: number; // current true velocity
  minGap: number;
  blocked: number; // seconds spent waiting for a stopped shuttle
}

interface Seen {
  id: number;
  x: number;
  y: number;
  vy: number;
}

interface Future {
  pts: { t: number; x: number; y: number; r: number }[];
  w: number;
  label: string;
}

interface Frame {
  sx: number;
  peds: { x: number; y: number }[];
}

interface Model {
  rng: Rng;
  t: number;
  sx: number; // shuttle x within lap
  v: number;
  a: number;
  lap: number;
  peds: Ped[];
  spawnQueue: { at: number; ped: Ped }[];
  spawnedThisLap: boolean;
  nextId: number;
  seenBuf: { t: number; seen: Seen[] }[];
  futures: Map<number, Future[]>;
  target: number;
  reason: string;
  planAcc: number;
  collisions: number;
  nearMisses: number;
  harsh: number;
  freeze: number;
  done: number;
  finished: boolean;
  frames: Frame[];
  replay: Frame[] | null;
  replayI: number;
}

function initModel(seed: number): Model {
  return {
    rng: makeRng(seed),
    t: 0,
    sx: 0,
    v: 0,
    a: 0,
    lap: 0,
    peds: [],
    spawnQueue: [],
    spawnedThisLap: false,
    nextId: 1,
    seenBuf: [],
    futures: new Map(),
    target: 0,
    reason: "starting",
    planAcc: 0,
    collisions: 0,
    nearMisses: 0,
    harsh: 0,
    freeze: 0,
    done: 0,
    finished: false,
    frames: [],
    replay: null,
    replayI: 0,
  };
}

/** Does the segment a-b pass through the bus rectangle? (occlusion) */
function blockedByBus(ax: number, ay: number, bx: number, by: number) {
  const steps = 24;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    if (x > BUS.x0 && x < BUS.x1 && y > BUS.y0 && y < BUS.y1) return true;
  }
  return false;
}

function makePed(rng: Rng, id: number): Ped {
  const top = rng.next() < 0.5;
  const startY = top ? 6.3 : -6.8;
  const targetY = top ? -6.8 : 6.3;
  const r = rng.next();
  const beh: Beh = r < 0.35 ? "cross" : r < 0.6 ? "wait" : r < 0.82 ? "hesitate" : "turnback";
  // bottom-side people often appear right beside the bus (hidden)
  const x = top ? rng.range(CROSS_X - 1.6, CROSS_X + 1.6) : rng.range(CROSS_X - 2.6, CROSS_X + 0.8);
  return {
    id,
    x,
    y: startY,
    dir: top ? -1 : 1,
    speed: rng.range(1.0, 1.6),
    beh,
    phase: beh === "wait" ? "waiting" : "walking",
    timer: beh === "wait" ? rng.range(1, 4) : 0,
    startY,
    targetY,
    walked: 0,
    turnAt: beh === "hesitate" ? rng.range(2.2, 4) : beh === "turnback" ? rng.range(1.5, 3) : 99,
    vy: 0,
    minGap: 99,
    blocked: 0,
  };
}

/** Shuttle footprint test with an extra margin. */
function inShuttle(px: number, py: number, sx: number, margin: number) {
  return Math.abs(px - sx) < SH_LEN / 2 + margin && Math.abs(py - LANE_Y) < SH_WID / 2 + margin;
}

export default function CrossingChallenge() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [mode, setMode] = useState<"cv" | "multi">("multi");
  const [margin, setMargin] = useState(0.8);
  const [noise, setNoise] = useState(0.15);
  const [delay, setDelay] = useState(0.3);
  const [vmax, setVmax] = useState(7);
  const [simSpeed, setSimSpeed] = useState(1);
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const m = useRef<Model>(initModel(seed));
  const stepAcc = useRef(0);
  const { ref, view } = useCanvas();
  const P = useRef({ mode, margin, noise, delay, vmax });
  P.current = { mode, margin, noise, delay, vmax };

  /* ---------------- prediction ---------------- */
  const predict = (s: Seen, kind: "cv" | "multi"): Future[] => {
    const T = HORIZON;
    const line = (vy: number, spread: number, label: string, w: number, delayStart = 0): Future => {
      const pts = [];
      for (let t = 0; t <= T + 1e-9; t += 0.25) {
        const tt = Math.max(0, t - delayStart);
        pts.push({ t, x: s.x, y: s.y + vy * tt, r: 0.3 + spread * t });
      }
      return { pts, w, label };
    };
    if (kind === "cv") return [line(s.vy, 0.15, "keeps going", 1)];
    const onKerb = Math.abs(s.vy) < 0.2;
    const towardRoad = s.y > 0 ? -1 : 1;
    if (onKerb) {
      return [line(0, 0.1, "stays", 0.5), line(towardRoad * 1.3, 0.2, "may cross", 0.5, 0.5)];
    }
    return [line(s.vy, 0.2, "keeps going", 0.55), line(0, 0.15, "stops", 0.25), line(-s.vy, 0.2, "turns back", 0.2)];
  };

  /* ---------------- planning: highest safe speed ---------------- */
  const plan = (s: Model, seen: Seen[]) => {
    const p = P.current;
    s.futures.clear();
    for (const ps of seen) s.futures.set(ps.id, predict(ps, p.mode));
    const cands = [1, 0.8, 0.6, 0.4, 0.25, 0.12, 0].map(f => f * p.vmax);
    let firstBlock = "";
    const check = (vc: number, decel: number) => {
      let sx = s.sx;
      let v = s.v;
      for (let t = 0.25; t <= HORIZON + 1e-9; t += 0.25) {
        const dv = vc - v;
        v += clamp(dv, -decel * 0.25, 1.5 * 0.25);
        sx += v * 0.25;
        if (v < 0.3) continue; // a stopped shuttle cannot hit anyone
        for (const [, fs] of s.futures) {
          for (const f of fs) {
            if (f.w < 0.15) continue;
            const pt = f.pts[Math.round(t / 0.25)];
            if (pt && inShuttle(pt.x, pt.y, sx, p.margin + pt.r)) return f.label;
          }
        }
      }
      return "";
    };
    let chosen = 0;
    let decel = 3;
    for (const vc of cands) {
      const why = check(vc, 3);
      if (!why) {
        chosen = vc;
        break;
      }
      if (!firstBlock) firstBlock = why;
    }
    if (chosen === 0 && check(0, 3)) {
      decel = 6;
      if (check(0, 6)) firstBlock = "emergency";
    }
    // hidden area behind the bus: careful mode slows down near it
    const nearHidden = p.mode === "multi" && s.sx > BUS.x0 - 25 && s.sx < CROSS_X;
    let reason = chosen >= p.vmax - 1e-6 ? "cruising: road clear" : "";
    if (nearHidden && chosen > 3.5) {
      chosen = 3.5;
      reason = "slowing: can't see behind the bus";
    }
    if (!reason) {
      if (firstBlock === "emergency" || decel === 6) reason = "emergency brake!";
      else if (chosen === 0) reason = "stopping: person in or near the crossing";
      else if (firstBlock === "may cross") reason = "slowing: person may cross";
      else if (firstBlock === "turns back" || firstBlock === "stops") reason = "slowing: person may stop or turn back";
      else reason = "slowing: person crossing ahead";
    }
    s.target = chosen;
    s.reason = reason;
    return decel;
  };

  /* ---------------- one physics tick ---------------- */
  const decelRef = useRef(3);
  const tick = useCallback((dt: number) => {
    const s = m.current;
    const p = P.current;
    if (s.finished || s.replay) return;
    s.t += dt;

    // spawn the next group as the shuttle approaches the crossing
    if (!s.spawnedThisLap && s.sx > 15 && s.lap < LAPS) {
      s.spawnedThisLap = true;
      const n = GROUPS[s.lap];
      for (let i = 0; i < n; i++) s.spawnQueue.push({ at: s.t + s.rng.range(0, 4.5), ped: makePed(s.rng, s.nextId++) });
    }
    s.spawnQueue = s.spawnQueue.filter(q => {
      if (q.at <= s.t) {
        s.peds.push(q.ped);
        return false;
      }
      return true;
    });

    // pedestrians
    for (const pd of s.peds) {
      if (pd.phase === "done") continue;
      let vy = 0;
      if (pd.phase === "waiting") {
        pd.timer -= dt;
        if (pd.timer <= 0) pd.phase = "walking";
      } else if (pd.phase === "pausing") {
        pd.timer -= dt;
        if (pd.timer <= 0) pd.phase = "walking";
      } else if (pd.phase === "walking") {
        vy = pd.dir * pd.speed;
        if (pd.walked >= pd.turnAt) {
          if (pd.beh === "hesitate") {
            pd.phase = "pausing";
            pd.timer = s.rng.range(1, 2.2);
            pd.turnAt = 99;
            vy = 0;
          } else if (pd.beh === "turnback") {
            pd.phase = "returning";
            pd.turnAt = 99;
          }
        }
      } else if (pd.phase === "returning") {
        vy = -pd.dir * pd.speed;
      }
      // people do not walk into a stopped shuttle; after a moment they walk round behind it
      const ny = pd.y + vy * dt;
      if (vy !== 0 && s.v < 0.3 && inShuttle(pd.x, ny, s.sx, 0.3)) {
        vy = 0;
        pd.blocked += dt;
        if (pd.blocked > 1.5) pd.x = Math.max(s.sx - SH_LEN / 2 - 1.2, pd.x - 1.2 * dt);
      } else pd.blocked = 0;
      pd.y += vy * dt;
      pd.walked += Math.abs(vy) * dt;
      pd.vy = vy;
      if (pd.phase === "walking" && (pd.y - pd.targetY) * pd.dir >= 0) {
        pd.phase = "done";
        s.done++;
      }
      if (pd.phase === "returning" && (pd.y - pd.startY) * pd.dir <= 0) {
        pd.phase = "done";
        s.done++;
      }
      // safety bookkeeping
      const gapX = Math.max(0, Math.abs(pd.x - s.sx) - SH_LEN / 2);
      const gapY = Math.max(0, Math.abs(pd.y - LANE_Y) - SH_WID / 2);
      const gap = Math.hypot(gapX, gapY);
      if (s.v > 0.3) {
        if (gap < 0.05) {
          s.collisions++;
          s.replay = s.frames.slice();
          s.replayI = 0;
          setRunning(false);
          setStatus("fail");
          setDetail("contact with a pedestrian. Watch the replay.");
          setOutcome(1);
          return;
        }
        if (gap < 1.0 && pd.minGap >= 1.0) s.nearMisses++;
        pd.minGap = Math.min(pd.minGap, gap);
      }
    }

    // perception (what the shuttle sees now), with noise and occlusion
    const eye = { x: s.sx + SH_LEN / 2, y: LANE_Y };
    const seenNow: Seen[] = [];
    for (const pd of s.peds) {
      if (pd.phase === "done") continue;
      if (Math.abs(pd.x - eye.x) > SENSOR_RANGE) continue;
      if (pd.x < s.sx - SH_LEN) continue;
      if (blockedByBus(eye.x, eye.y, pd.x, pd.y)) continue;
      seenNow.push({ id: pd.id, x: pd.x + s.rng.gauss() * p.noise, y: pd.y + s.rng.gauss() * p.noise, vy: pd.vy + s.rng.gauss() * p.noise * 0.5 });
    }
    s.seenBuf.push({ t: s.t, seen: seenNow });
    while (s.seenBuf.length > 2 && s.seenBuf[1].t <= s.t - p.delay) s.seenBuf.shift();

    // plan at 10 Hz using the delayed view
    s.planAcc += dt;
    if (s.planAcc >= 0.1) {
      s.planAcc = 0;
      decelRef.current = plan(s, s.seenBuf[0].seen);
    }

    // shuttle dynamics
    const dv = s.target - s.v;
    const a = clamp(dv / dt, -decelRef.current, 1.5);
    s.v = Math.max(0, s.v + a * dt);
    s.a = a;
    // only braking harder than normal (emergency) feels uncomfortable
    if (Math.abs(a) > 3.2) s.harsh += dt;
    const anyoneNear = s.peds.some(pd => pd.phase !== "done" && Math.abs(pd.x - s.sx) < 12 && Math.abs(pd.y - LANE_Y) < 3.5);
    if (s.v < 0.3 && !anyoneNear && s.target < 0.3) s.freeze += dt;
    s.sx += s.v * dt;
    if (s.sx >= LAP) {
      s.sx -= LAP;
      s.lap++;
      s.spawnedThisLap = false;
      s.peds = s.peds.filter(pd => pd.phase !== "done" || pd.x > s.sx);
    }

    // replay buffer: last 6 seconds
    s.frames.push({ sx: s.sx, peds: s.peds.filter(pd => pd.phase !== "done").map(pd => ({ x: pd.x, y: pd.y })) });
    if (s.frames.length > 360) s.frames.shift();

    // finish
    if (s.lap >= LAPS) {
      s.finished = true;
      setRunning(false);
      const ok = s.collisions === 0 && s.t <= TIME_LIMIT;
      setStatus(ok ? "pass" : "fail");
      setDetail(ok ? `finished in ${s.t.toFixed(0)} s` : `took ${s.t.toFixed(0)} s (limit ${TIME_LIMIT} s)`);
      setOutcome(s.collisions === 0 ? 0 : 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    const s = m.current;
    clear(ctx, w, h, "#e9efe4");
    const frame: Frame | null = s.replay ? s.replay[Math.min(s.replay.length - 1, Math.floor(s.replayI))] : null;
    const sx = frame ? frame.sx : s.sx;
    const viewW = 40;
    const scale = Math.min(w / viewW, (h - 70) / 18);
    const camX = sx - 14;
    const cy = 50 + (h - 50) / 2;
    const X = (x: number) => {
      let dx = x - camX;
      if (dx < -10) dx += LAP;
      if (dx > LAP - 10) dx -= LAP;
      return dx * scale;
    };
    const Y = (y: number) => cy - y * scale;

    // pavements, road, parking lane
    ctx.fillStyle = "#dcdad3";
    ctx.fillRect(0, Y(9), w, (9 - ROAD_TOP) * scale);
    ctx.fillRect(0, Y(ROAD_BOT), w, (ROAD_BOT + 9) * scale);
    ctx.fillStyle = "#4a4a4a";
    ctx.fillRect(0, Y(ROAD_TOP), w, (ROAD_TOP - ROAD_BOT) * scale);
    ctx.strokeStyle = "#f1f1f1";
    ctx.lineWidth = 2;
    ctx.setLineDash([14, 12]);
    ctx.beginPath();
    ctx.moveTo(0, Y(0));
    ctx.lineTo(w, Y(0));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(255,255,255,0.4)";
    ctx.beginPath();
    ctx.moveTo(0, Y(-3.5));
    ctx.lineTo(w, Y(-3.5));
    ctx.stroke();
    // crossing stripes
    const cx = X(CROSS_X);
    ctx.fillStyle = "#f5f5f0";
    for (let y = ROAD_BOT + 0.3; y < ROAD_TOP - 0.2; y += 0.9) ctx.fillRect(cx - 2 * scale, Y(y + 0.5), 4 * scale, 0.5 * scale);
    // bus
    ctx.fillStyle = "#d8b13a";
    roundRect(ctx, X(BUS.x0), Y(BUS.y1), (BUS.x1 - BUS.x0) * scale, (BUS.y1 - BUS.y0) * scale, 6);
    ctx.fill();
    text(ctx, "PARKED BUS", X((BUS.x0 + BUS.x1) / 2), Y((BUS.y0 + BUS.y1) / 2) + 4, { size: 11, weight: 700, color: C.ink, align: "center" });

    // predicted futures (cones)
    if (!frame) {
      for (const [, fs] of s.futures) {
        for (const f of fs) {
          const col = f.label === "may cross" ? "201,162,39" : f.label === "keeps going" ? "196,69,58" : "47,111,181";
          ctx.fillStyle = `rgba(${col},${0.1 + f.w * 0.25})`;
          ctx.beginPath();
          const pts = f.pts;
          pts.forEach((pt, i) => (i ? ctx.lineTo(X(pt.x - pt.r), Y(pt.y)) : ctx.moveTo(X(pt.x - pt.r), Y(pt.y))));
          for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(X(pts[i].x + pts[i].r), Y(pts[i].y));
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // pedestrians
    const peds = frame ? frame.peds : s.peds.filter(pd => pd.phase !== "done");
    const eye = { x: sx + SH_LEN / 2, y: LANE_Y };
    for (const pd of peds) {
      const hidden = blockedByBus(eye.x, eye.y, pd.x, pd.y);
      ctx.fillStyle = hidden ? "rgba(17,17,17,0.35)" : C.blue;
      ctx.beginPath();
      ctx.arc(X(pd.x), Y(pd.y), Math.max(4, 0.32 * scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (hidden && !frame) tag(ctx, "hidden", X(pd.x), Y(pd.y) - 16, C.muted);
    }

    // shuttle and its safety box
    ctx.strokeStyle = "rgba(201,162,39,0.8)";
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    const mg = P.current.margin;
    ctx.strokeRect(X(sx - SH_LEN / 2 - mg), Y(LANE_Y + SH_WID / 2 + mg), (SH_LEN + 2 * mg) * scale, (SH_WID + 2 * mg) * scale);
    ctx.setLineDash([]);
    vehicle(ctx, X(sx), Y(LANE_Y), 0, SH_LEN * scale, SH_WID * scale, C.ink, C.gold);

    // banner
    ctx.fillStyle = "rgba(255,255,255,0.94)";
    roundRect(ctx, 10, 10, w - 20, 36, 10);
    ctx.fill();
    if (frame) {
      text(ctx, "Replay of the last seconds before contact. Press Reset to try again.", 22, 33, { size: 13, weight: 700, color: C.red });
    } else {
      const col = s.reason.startsWith("cruising") ? C.green : s.reason.startsWith("emergency") ? C.red : C.goldDeep;
      text(ctx, s.reason, 22, 33, { size: 14, weight: 700, color: col });
      text(ctx, `${(s.v * 3.6).toFixed(0)} km/h · lap ${Math.min(LAPS, s.lap + 1)}/${LAPS} · ${s.t.toFixed(0)} s`, w - 22, 33, { size: 12, color: C.muted, align: "right" });
    }
  }, [view]);

  useLoop(dt => {
    const s = m.current;
    if (s.replay) {
      s.replayI += dt * 30;
      if (s.replayI >= s.replay.length + 30) s.replayI = 0;
    } else if (running) {
      // fixed 1/60 s physics steps so the same scenario number always gives the same run
      stepAcc.current += dt * simSpeed;
      let n = 0;
      while (stepAcc.current >= FIXED_DT && n < 16) {
        stepAcc.current -= FIXED_DT;
        tick(FIXED_DT);
        n++;
      }
    }
    draw();
  });

  const reset = (sd = seed) => {
    m.current = initModel(sd);
    stepAcc.current = 0;
    setRunning(false);
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
  };

  const s = m.current;
  const comfort = Math.round(clamp(100 - s.harsh * 12, 0, 100));
  const safety = Math.round(clamp(100 - s.nearMisses * 15 - s.collisions * 100, 0, 100));
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        if (s.finished || s.replay) reset();
        setRunning(true);
        setStatus("running");
      }}
      onPause={() => setRunning(false)}
      onStep={() => {
        for (let i = 0; i < 10; i++) tick(1 / 60);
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
      readouts={[
        { label: "People passed", value: `${s.done} / 20` },
        { label: "Time", value: `${s.t.toFixed(0)} / ${TIME_LIMIT} s`, tone: s.t > TIME_LIMIT ? "bad" : undefined },
        { label: "Near misses (< 1 m)", value: `${s.nearMisses}`, tone: s.nearMisses ? "bad" : "good" },
        { label: "Freezing time", value: `${s.freeze.toFixed(1)} s` },
        { label: "Safety score", value: `${safety}`, tone: safety > 80 ? "good" : "bad" },
        { label: "Comfort score", value: `${comfort}`, tone: "gold" },
      ]}
      math={
        <>
          <p>Every 0.1 s the shuttle tries speeds from fastest to stopped. For each one it simulates the next {HORIZON} s and checks whether its box (plus the safety margin) overlaps any predicted cone.</p>
          <p><b>Constant velocity</b>: position(t) = position + velocity × t. A person standing still is predicted to stay still.</p>
          <p><b>Several futures</b>: keeps going / stops / turns back, or for someone waiting: stays / may cross, each with a weight. Futures with weight ≥ 15% must be kept clear.</p>
          <p>The cones widen with time because the further ahead you predict, the less sure you are. Reaction delay means the planner uses what it saw a moment ago.</p>
        </>
      }
    >
      <Group title="Prediction">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "cv", label: "Constant velocity" },
            { value: "multi", label: "Several futures" },
          ]}
        />
      </Group>
      <Group title="Shuttle">
        <Slider label="Safety margin" value={margin} min={0} max={2.5} step={0.1} onChange={setMargin} format={v => `${v.toFixed(1)} m`} />
        <Slider label="Max speed" value={vmax} min={2} max={12} step={0.5} onChange={setVmax} format={v => `${(v * 3.6).toFixed(0)} km/h`} />
        <Slider label="Reaction delay" value={delay} min={0} max={1.5} step={0.05} onChange={setDelay} format={v => `${v.toFixed(2)} s`} />
        <Slider label="Sensor noise" value={noise} min={0} max={1} step={0.05} onChange={setNoise} format={v => `${v.toFixed(2)} m`} />
        <Slider label="Simulation speed" value={simSpeed} min={0.5} max={4} step={0.5} onChange={setSimSpeed} format={v => `${v}×`} />
      </Group>
    </SimShell>
  );
}
