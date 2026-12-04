"use client";

/* 1. Frame Detective: the same obstacle has different coordinates in the
   LiDAR frame, the car frame and the map frame. Animates the chain
   sensor -> car centre -> car heading -> map. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useLoop, fitView, type WorldView } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED, type Rng } from "../core/rng";
import { C, clear, text, tag, arrow, vehicle, worldGrid, roundRect } from "../core/draw";
import { deg, rad, rot, toLocal, toWorld, wrap, type Pose, type Vec } from "../core/math";
import { Slider, Toggle, Btn, Group, Segmented } from "../core/ui";

export const META: SimMeta = {
  id: "frame-detective",
  title: "Frame Detective",
  tagline: "One obstacle, three sets of coordinates. It all depends on where you stand.",
  tutorial: [
    "Left is the map seen from above. Right is the same scene from the car's point of view: the car always points up. Drag the car to move it; drag the gold handle in front of it to turn it.",
    "Click the map to place an obstacle. Before you look, type where you think it appears in the car view (metres ahead and to the left), then press Reveal.",
    "Press Start to watch the chain: the LiDAR sees it, we shift to the car centre, turn to the car's heading, then place it on the map. Then try the quiz.",
  ],
  predict: {
    question: "The LiDAR sits 1 m in front of the car centre. Compared with the LiDAR's reading, the obstacle's distance ahead of the car centre is…",
    options: ["1 m less", "The same", "1 m more"],
  },
  challenge: "Quiz: 5 random placements. Click where the obstacle is on the map. Pass with 4 of 5 within 0.5 m.",
  xp: { challenge: 50, explain: 20 },
};

const MAP_W = 20;
const MAP_H = 14;
const LIDAR_OFF = 1;
const CAR_L = 4.2;
const CAR_W = 1.9;
const CAR_VIEW = 9; // metres shown around the car in car view
const STEP_TIME = 1.4;
const STEP_TITLES = ["1. LiDAR sees it", "2. Shift to the car centre", "3. Turn to the car's heading", "4. Place on the map"];

interface Quiz {
  round: number;
  hits: number;
  answer: Vec | null;
  lastErr: number | null;
  results: boolean[];
}

const fmt = (v: number) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(1);

function randomScene(rng: Rng): { car: Pose; obs: Vec } {
  const car = { x: rng.range(5, 15), y: rng.range(4, 10), th: rng.range(-Math.PI, Math.PI) };
  for (let i = 0; i < 50; i++) {
    const local = { x: rng.range(-3, 7), y: rng.range(-5, 5) };
    if (Math.abs(local.x) < 2.6 && Math.abs(local.y) < 1.4) continue;
    const w = toWorld(car, local);
    if (w.x > 0.5 && w.y > 0.5 && w.x < MAP_W - 0.5 && w.y < MAP_H - 0.5) return { car, obs: w };
  }
  return { car, obs: toWorld(car, { x: 4, y: 1 }) };
}

export default function FrameDetective() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [showAxes, setShowAxes] = useState(true);
  const [showChain, setShowChain] = useState(true);
  const [mode, setMode] = useState<"explore" | "quiz">("explore");
  const [hideCarView, setHideCarView] = useState(true);
  const [guessF, setGuessF] = useState("");
  const [guessL, setGuessL] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [revealMsg, setRevealMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const [, bump] = useState(0);

  const car = useRef<Pose>({ x: 7, y: 5, th: rad(30) });
  const obs = useRef<Vec | null>({ x: 12, y: 9 });
  const chain = useRef({ step: -1, t: 0 }); // step -1 = idle, 0..3 animating, 4 = done
  const rng = useRef<Rng>(makeRng(seed));
  const quiz = useRef<Quiz>({ round: 0, hits: 0, answer: null, lastErr: null, results: [] });
  const drag = useRef<null | "move" | "rotate">(null);
  const dragOff = useRef<Vec>({ x: 0, y: 0 });
  const mapView = useRef<WorldView | null>(null);
  const { ref, view, local } = useCanvas();

  /* ---------------- model ---------------- */
  const lidar = (): Pose => {
    const c = car.current;
    return { ...toWorld(c, { x: LIDAR_OFF, y: 0 }), th: c.th };
  };
  const carLocal = (): Vec | null => (obs.current ? toLocal(car.current, obs.current) : null);

  // During a quiz round the chain would give the answer away.
  const quizHidesAnswer = () => mode === "quiz" && quiz.current.results.length < 5 && quiz.current.answer === null;

  const advanceChain = () => {
    const ch = chain.current;
    if (!obs.current || quizHidesAnswer()) return;
    if (ch.step >= 3 || ch.step < 0) {
      ch.step = 0;
      ch.t = 0;
    } else {
      ch.step += 1;
      ch.t = 0;
    }
    if (ch.step >= 1) setOutcome(2);
  };

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    clear(ctx, w, h);
    const side = w > h * 1.1;
    const mapBox = side ? { x: 0, y: 30, w: w * 0.58, h: h - 30 } : { x: 0, y: 30, w, h: h * 0.55 - 30 };
    const carBox = side ? { x: w * 0.58, y: 30, w: w * 0.42, h: h - 30 } : { x: 0, y: h * 0.55 + 24, w, h: h * 0.45 - 24 };
    const c = car.current;
    const o = obs.current;
    const ch = chain.current;
    const q = quiz.current;
    const inQuiz = mode === "quiz" && q.round < 5;

    /* ---- map view ---- */
    const mv = fitView(mapBox.x, mapBox.y, mapBox.w, mapBox.h, 0, 0, MAP_W, MAP_H, 14);
    mapView.current = mv;
    const p0 = mv.px(0, MAP_H);
    ctx.fillStyle = C.paper;
    ctx.fillRect(p0.x, p0.y, MAP_W * mv.s, MAP_H * mv.s);
    worldGrid(ctx, mv, 0, 0, MAP_W, MAP_H, 1, 5);
    text(ctx, "MAP VIEW (fixed to the ground)", mapBox.x + 14, 20, { size: 12, weight: 700 });
    const origin = mv.px(0, 0);
    if (showAxes) {
      arrow(ctx, origin.x, origin.y, origin.x + 2 * mv.s, origin.y, C.red, 2);
      arrow(ctx, origin.x, origin.y, origin.x, origin.y - 2 * mv.s, C.green, 2);
      text(ctx, "map x", origin.x + 2 * mv.s + 4, origin.y - 4, { size: 10, color: C.red });
      text(ctx, "map y", origin.x + 4, origin.y - 2 * mv.s - 4, { size: 10, color: C.green });
    }
    const cp = mv.px(c.x, c.y);
    vehicle(ctx, cp.x, cp.y, c.th, CAR_L * mv.s, CAR_W * mv.s, C.ink, C.gold);
    const lp = mv.px(lidar().x, lidar().y);
    ctx.fillStyle = C.blue;
    ctx.beginPath();
    ctx.arc(lp.x, lp.y, 4, 0, Math.PI * 2);
    ctx.fill();
    if (showAxes) {
      const fx = toWorld(c, { x: 2.6, y: 0 });
      const ly = toWorld(c, { x: 0, y: 2 });
      const a = mv.px(fx.x, fx.y);
      const b = mv.px(ly.x, ly.y);
      arrow(ctx, cp.x, cp.y, a.x, a.y, C.red, 1.5, 7, [4, 3]);
      arrow(ctx, cp.x, cp.y, b.x, b.y, C.green, 1.5, 7, [4, 3]);
    }
    // rotate handle
    const hd = toWorld(c, { x: 3.4, y: 0 });
    const hp = mv.px(hd.x, hd.y);
    ctx.fillStyle = C.gold;
    ctx.beginPath();
    ctx.arc(hp.x, hp.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const showObsOnMap = o && !(inQuiz && q.answer === null);
    if (o && showObsOnMap) {
      const op = mv.px(o.x, o.y);
      ctx.fillStyle = C.red;
      ctx.fillRect(op.x - 7, op.y - 7, 14, 14);
    }
    if (inQuiz || (mode === "quiz" && q.answer)) {
      if (q.answer) {
        const ap = mv.px(q.answer.x, q.answer.y);
        ctx.strokeStyle = q.lastErr !== null && q.lastErr <= 0.5 ? C.green : C.red;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(ap.x, ap.y, 0.5 * mv.s, 0, Math.PI * 2);
        ctx.stroke();
        tag(ctx, `your click: ${q.lastErr?.toFixed(2)} m off`, ap.x, ap.y - 0.5 * mv.s - 12);
      } else tag(ctx, "Click where the obstacle is", mapBox.x + mapBox.w / 2, mapBox.y + 18, C.goldDeep);
    }

    // chain animation on the map
    if (o && showChain && ch.step >= 0) {
      const L = toLocal(c, o);
      const k = Math.min(1, ch.t / (STEP_TIME * 0.7));
      if (ch.step === 0) {
        const e = mv.px(o.x, o.y);
        arrow(ctx, lp.x, lp.y, lp.x + (e.x - lp.x) * k, lp.y + (e.y - lp.y) * k, C.blue, 3);
      } else if (ch.step === 1) {
        const e = mv.px(o.x, o.y);
        arrow(ctx, lp.x, lp.y, e.x, e.y, "rgba(47,111,181,0.35)", 2);
        arrow(ctx, cp.x, cp.y, lp.x, lp.y, C.goldDeep, 3, 7);
        arrow(ctx, cp.x, cp.y, cp.x + (e.x - cp.x) * k, cp.y + (e.y - cp.y) * k, C.gold, 3);
      } else if (ch.step === 2) {
        // vector drawn from the map origin, rotating from "car axes" to the real heading
        const ang = c.th * k;
        const r = rot(L, ang);
        const e = mv.px(r.x, r.y);
        arrow(ctx, origin.x, origin.y, e.x, e.y, C.gold, 3);
        tag(ctx, `turned ${deg(ang).toFixed(0)}°`, (origin.x + e.x) / 2, (origin.y + e.y) / 2 - 12, C.goldDeep);
      } else {
        const r = rot(L, c.th);
        const off = { x: c.x * k, y: c.y * k };
        const s0 = mv.px(off.x, off.y);
        const e = mv.px(off.x + r.x, off.y + r.y);
        arrow(ctx, origin.x, origin.y, s0.x, s0.y, C.ink, 2, 7, [5, 4]);
        arrow(ctx, s0.x, s0.y, e.x, e.y, C.gold, 3);
      }
    }

    /* ---- car view ---- */
    ctx.fillStyle = "#f3f1ea";
    ctx.fillRect(carBox.x, carBox.y - 30, carBox.w, carBox.h + 30);
    text(ctx, "CAR VIEW (the car always points up)", carBox.x + 14, carBox.y - 10, { size: 12, weight: 700 });
    const cv = fitView(carBox.x, carBox.y, carBox.w, carBox.h, -CAR_VIEW, -CAR_VIEW * 0.6, CAR_VIEW, CAR_VIEW, 14);
    // car frame: forward = screen up, left = screen left -> screen x = -left, screen y = forward
    const CP = (f: number, l: number) => cv.px(-l, f);
    const tl = CP(CAR_VIEW, CAR_VIEW);
    const br = CP(-CAR_VIEW * 0.6, -CAR_VIEW);
    ctx.fillStyle = C.paper;
    ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    for (let f = -5; f <= CAR_VIEW; f++) {
      const a = CP(f, CAR_VIEW);
      const b = CP(f, -CAR_VIEW);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let l = -CAR_VIEW; l <= CAR_VIEW; l++) {
      const a = CP(-CAR_VIEW * 0.6, l);
      const b = CP(CAR_VIEW, l);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    const cc = CP(0, 0);
    vehicle(ctx, cc.x, cc.y, Math.PI / 2, CAR_L * cv.s, CAR_W * cv.s, C.ink, C.gold);
    const cl = CP(LIDAR_OFF, 0);
    ctx.fillStyle = C.blue;
    ctx.beginPath();
    ctx.arc(cl.x, cl.y, 4, 0, Math.PI * 2);
    ctx.fill();
    if (showAxes) {
      const a = CP(2.6, 0);
      const b = CP(0, 2);
      arrow(ctx, cc.x, cc.y, a.x, a.y, C.red, 2);
      arrow(ctx, cc.x, cc.y, b.x, b.y, C.green, 2);
      text(ctx, "ahead", a.x + 5, a.y + 4, { size: 10, color: C.red });
      text(ctx, "left", b.x - 4, b.y - 6, { size: 10, color: C.green, align: "right" });
    }
    const L = carLocal();
    const hideIt = mode === "explore" && hideCarView && !revealed;
    if (L) {
      const op = CP(L.x, L.y);
      if (hideIt) {
        tag(ctx, "Hidden until you predict and press Reveal", cc.x, carBox.y + 16, C.goldDeep);
      } else {
        ctx.fillStyle = C.red;
        ctx.fillRect(op.x - 7, op.y - 7, 14, 14);
        if (showChain && ch.step === 0) arrow(ctx, cl.x, cl.y, op.x, op.y, C.blue, 3);
        if (showChain && ch.step >= 1) arrow(ctx, cc.x, cc.y, op.x, op.y, C.gold, 3);
        tag(ctx, `${L.x.toFixed(1)} m ahead, ${Math.abs(L.y).toFixed(1)} m ${L.y >= 0 ? "left" : "right"}`, op.x, op.y - 18);
      }
      if (mode === "explore" && guessF !== "" && guessL !== "" && !isNaN(+guessF) && !isNaN(+guessL)) {
        const gp = CP(+guessF, +guessL);
        ctx.strokeStyle = C.goldDeep;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(gp.x - 7, gp.y - 7);
        ctx.lineTo(gp.x + 7, gp.y + 7);
        ctx.moveTo(gp.x + 7, gp.y - 7);
        ctx.lineTo(gp.x - 7, gp.y + 7);
        ctx.stroke();
        text(ctx, "your guess", gp.x + 9, gp.y + 4, { size: 10, color: C.goldDeep });
      }
    }

    // chain step panel with numbers
    if (o && ch.step >= 0 && showChain) {
      const Lc = toLocal(c, o);
      const sensor = { x: Lc.x - LIDAR_OFF, y: Lc.y };
      const r = rot(Lc, c.th);
      const lines = [
        `LiDAR frame: ${fmt(sensor.x)} ahead, ${fmt(sensor.y)} left`,
        `Car frame: ${fmt(Lc.x)} ahead, ${fmt(Lc.y)} left   (added 1 m)`,
        `Turned by ${deg(c.th).toFixed(0)}°: ${fmt(r.x)} map-x, ${fmt(r.y)} map-y`,
        `Map: (${o.x.toFixed(1)}, ${o.y.toFixed(1)})   (added car position)`,
      ];
      const bw = Math.min(360, mapBox.w - 28);
      const bx = mapBox.x + 14;
      const by = mapBox.y + mapBox.h - 104;
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      roundRect(ctx, bx, by, bw, 94, 10);
      ctx.fill();
      ctx.strokeStyle = C.silver;
      ctx.stroke();
      text(ctx, STEP_TITLES[Math.min(3, ch.step)], bx + 12, by + 18, { size: 12, weight: 700, color: C.goldDeep });
      lines.forEach((ln, i) => {
        text(ctx, ln, bx + 12, by + 36 + i * 15, { size: 11, color: i <= ch.step ? C.ink : C.faint, weight: i === ch.step ? 700 : 400 });
      });
    }
  }, [view, showAxes, showChain, mode, hideCarView, revealed, guessF, guessL]);

  useLoop(dt => {
    const ch = chain.current;
    if (running && ch.step >= 0) {
      ch.t += dt;
      if (ch.t > STEP_TIME) {
        if (ch.step < 3) {
          ch.step++;
          ch.t = 0;
          if (ch.step >= 1) setOutcome(2);
        } else setRunning(false);
      }
    }
    draw();
  });

  /* ---------------- controls: drag, rotate, place ---------------- */
  const sceneChanged = () => {
    chain.current = { step: -1, t: 0 };
    setRevealed(false);
    setRevealMsg(null);
    setRunning(false);
  };

  const onDown = (e: React.PointerEvent) => {
    const mv = mapView.current;
    if (!mv) return;
    const p = local(e);
    const wpt = mv.world(p.x, p.y);
    if (wpt.x < 0 || wpt.y < 0 || wpt.x > MAP_W || wpt.y > MAP_H) return;
    const c = car.current;
    const q = quiz.current;
    if (mode === "quiz") {
      if (q.round < 5 && q.answer === null && obs.current) {
        const err = Math.hypot(wpt.x - obs.current.x, wpt.y - obs.current.y);
        q.answer = wpt;
        q.lastErr = err;
        q.results.push(err <= 0.5);
        if (err <= 0.5) q.hits++;
        bump(x => x + 1);
        if (q.results.length >= 5) {
          const pass = q.hits >= 4;
          setStatus(pass ? "pass" : "fail");
          setDetail(`${q.hits} of 5 within 0.5 m`);
        } else setDetail(`round ${q.results.length}/5 · ${q.hits} correct so far`);
      }
      return;
    }
    const hd = toWorld(c, { x: 3.4, y: 0 });
    const loc = toLocal(c, wpt);
    if (Math.hypot(wpt.x - hd.x, wpt.y - hd.y) < 0.8) drag.current = "rotate";
    else if (Math.abs(loc.x) < CAR_L / 2 && Math.abs(loc.y) < CAR_W / 2) {
      drag.current = "move";
      dragOff.current = { x: wpt.x - c.x, y: wpt.y - c.y };
    } else {
      obs.current = wpt;
      sceneChanged();
      return;
    }
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const mv = mapView.current;
    if (!drag.current || !mv) return;
    const p = local(e);
    const wpt = mv.world(p.x, p.y);
    const c = car.current;
    if (drag.current === "move") {
      c.x = Math.min(MAP_W - 1, Math.max(1, wpt.x - dragOff.current.x));
      c.y = Math.min(MAP_H - 1, Math.max(1, wpt.y - dragOff.current.y));
    } else c.th = Math.atan2(wpt.y - c.y, wpt.x - c.x);
    sceneChanged();
    bump(x => x + 1);
  };

  const nextQuizRound = () => {
    const q = quiz.current;
    if (q.results.length >= 5) return;
    const sc = randomScene(rng.current);
    car.current = sc.car;
    obs.current = sc.obs;
    q.round = q.results.length;
    q.answer = null;
    q.lastErr = null;
    chain.current = { step: -1, t: 0 };
    bump(x => x + 1);
  };

  const startQuiz = () => {
    rng.current = makeRng(seed);
    quiz.current = { round: 0, hits: 0, answer: null, lastErr: null, results: [] };
    setStatus("running");
    setDetail("round 1/5");
    nextQuizRound();
  };

  const reset = (sd = seed) => {
    rng.current = makeRng(sd);
    car.current = { x: 7, y: 5, th: rad(30) };
    obs.current = { x: 12, y: 9 };
    quiz.current = { round: 0, hits: 0, answer: null, lastErr: null, results: [] };
    setMode("explore");
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
    setGuessF("");
    setGuessL("");
    sceneChanged();
  };

  const reveal = () => {
    setRevealed(true);
    const L = carLocal();
    if (!L) return;
    if (guessF === "" || guessL === "" || isNaN(+guessF) || isNaN(+guessL)) {
      setRevealMsg(`It is ${L.x.toFixed(1)} m ahead and ${L.y.toFixed(1)} m left. Type a guess first next time.`);
      return;
    }
    const err = Math.hypot(+guessF - L.x, +guessL - L.y);
    setRevealMsg(`Actual: ${L.x.toFixed(1)} m ahead, ${L.y.toFixed(1)} m left. You were ${err.toFixed(2)} m off${err <= 0.5 ? ". Excellent!" : "."}`);
  };

  const c = car.current;
  const L = carLocal();
  const q = quiz.current;
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        if (!obs.current || quizHidesAnswer()) return;
        if (chain.current.step < 0 || chain.current.step >= 3) chain.current = { step: 0, t: 0 };
        setRunning(true);
      }}
      startLabel="Play the chain"
      onPause={() => setRunning(false)}
      onStep={advanceChain}
      stepLabel="Next chain step"
      onReset={() => reset()}
      seed={seed}
      onNewScenario={() => {
        const n = newSeed();
        setSeed(n);
        rng.current = makeRng(n);
        const sc = randomScene(rng.current);
        car.current = sc.car;
        obs.current = sc.obs;
        sceneChanged();
      }}
      stage={
        <canvas
          ref={ref}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          style={{ touchAction: "none" }}
        />
      }
      stageHint="Drag the car · drag the gold handle to turn · click to place the obstacle"
      challenge={{ status, detail }}
      outcome={outcome}
      outcomeText="The car centre is 1 m behind the LiDAR, so the obstacle is always 1 m further ahead of the centre than the LiDAR says."
      readouts={[
        { label: "Car position (map)", value: `(${c.x.toFixed(1)}, ${c.y.toFixed(1)})` },
        { label: "Car heading", value: `${deg(wrap(c.th)).toFixed(0)}°` },
        { label: "Obstacle (map)", value: obs.current && !(mode === "quiz" && q.answer === null) ? `(${obs.current.x.toFixed(1)}, ${obs.current.y.toFixed(1)})` : "?" },
        { label: "Obstacle (car view)", value: L && (mode === "quiz" || revealed || !hideCarView) ? `${L.x.toFixed(1)} ahead, ${L.y.toFixed(1)} left` : "?" , tone: "gold" },
      ]}
      math={
        <>
          <p>LiDAR reading (s<sub>x</sub>, s<sub>y</sub>). Car frame: c = (s<sub>x</sub> + 1, s<sub>y</sub>).</p>
          <p>Turn by heading θ: r<sub>x</sub> = c<sub>x</sub>cosθ − c<sub>y</sub>sinθ, r<sub>y</sub> = c<sub>x</sub>sinθ + c<sub>y</sub>cosθ.</p>
          <p>Map: (x, y) = (car<sub>x</sub> + r<sub>x</sub>, car<sub>y</sub> + r<sub>y</sub>). Going the other way you subtract first, then turn by −θ.</p>
        </>
      }
    >
      <Group title="Mode">
        <Segmented
          value={mode}
          onChange={v => {
            setMode(v);
            if (v === "quiz") startQuiz();
            else {
              setStatus(s => (s === "pass" ? s : "idle"));
              sceneChanged();
            }
          }}
          options={[
            { value: "explore", label: "Explore" },
            { value: "quiz", label: "Quiz (5 rounds)" },
          ]}
        />
      </Group>
      {mode === "explore" ? (
        <Group title="Predict the car view">
          <div className="al-row al-row--inputs">
            <label className="al-num">
              <span>Metres ahead</span>
              <input inputMode="decimal" value={guessF} onChange={e => setGuessF(e.target.value)} placeholder="e.g. 4.5" />
            </label>
            <label className="al-num">
              <span>Metres left (− = right)</span>
              <input inputMode="decimal" value={guessL} onChange={e => setGuessL(e.target.value)} placeholder="e.g. −2" />
            </label>
          </div>
          <div className="al-row">
            <Btn variant="gold" onClick={reveal}>Reveal</Btn>
            <Toggle label="Hide car view until reveal" checked={hideCarView} onChange={setHideCarView} />
          </div>
          {revealMsg && <p className="al-note">{revealMsg}</p>}
          <Slider label="Car heading" value={Math.round(deg(wrap(c.th)))} min={-180} max={180} step={1} onChange={v => { c.th = rad(v); sceneChanged(); bump(x => x + 1); }} format={v => `${v}°`} />
        </Group>
      ) : (
        <Group title="Quiz">
          <p className="al-note">The car view shows where the LiDAR found the obstacle. Work out where that is on the map and click there.</p>
          <div className="al-quiz-dots">
            {[0, 1, 2, 3, 4].map(i => (
              <span key={i} className={q.results[i] === undefined ? "" : q.results[i] ? "is-good" : "is-bad"}>{i + 1}</span>
            ))}
          </div>
          <div className="al-row">
            <Btn variant="gold" onClick={nextQuizRound} disabled={q.answer === null || q.results.length >= 5}>Next placement</Btn>
            <Btn onClick={startQuiz}>Restart quiz</Btn>
          </div>
        </Group>
      )}
      <Group title="Show">
        <Toggle label="Axes" checked={showAxes} onChange={setShowAxes} />
        <Toggle label="Chain of steps" checked={showChain} onChange={setShowChain} />
      </Group>
    </SimShell>
  );
}
