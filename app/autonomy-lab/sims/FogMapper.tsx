"use client";

/* 3. Fog-of-War Mapper: occupancy grid mapping with LiDAR.
   Every ray says "free" along the way and "occupied" where it hits.
   Evidence accumulates (log-odds), so unknown stays different from free. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useKeys, useLoop, fitView, type WorldView } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED, type Rng } from "../core/rng";
import { C, clear, robotDisc, text, tag, roundRect } from "../core/draw";
import { castRay, pointSegDist, rectSegs, wrap, type Pose, type Seg } from "../core/math";
import { Slider, Toggle, Group, DrivePad } from "../core/ui";

export const META: SimMeta = {
  id: "fog-mapper",
  title: "Fog-of-War Mapper",
  tagline: "Unknown is not the same as empty. Build a map one LiDAR ray at a time.",
  tutorial: [
    "The robot starts in a room it has never seen. Grey cells are unknown, white cells have been seen empty and black cells have been seen as walls or objects.",
    "Drive with the arrow keys (or the pad). Each ray clears cells along its way and marks the cell it hits. Cells get more certain each time they are seen. Click any cell to see how its certainty changed.",
    "Watch the person walking around: they leave a faint trail of doubt. Map 90% of the room before the battery runs out, without touching anything.",
  ],
  predict: {
    question: "With these LiDAR settings, will you map 90% of the room before the battery runs out?",
    options: ["Yes", "No"],
  },
  challenge: "Map 90% of the room with zero collisions before the battery runs out.",
  xp: { challenge: 60, explain: 20 },
};

const RW = 16;
const RH = 12;
const R_ROBOT = 0.3;
const L_FREE = -0.4;
const L_OCC = 0.9;
const L_MAX = 4;
const KNOWN = 0.6;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface World {
  walls: Seg[];
  boxes: Box[];
  person: { a: { x: number; y: number }; b: { x: number; y: number }; t: number };
}

function buildWorld(rng: Rng): World {
  const walls: Seg[] = [...rectSegs(0, 0, RW, RH)];
  // interior wall with a doorway
  const doorY = rng.range(3, 8);
  walls.push({ a: { x: 9, y: 0 }, b: { x: 9, y: doorY } }, { a: { x: 9, y: doorY + 1.6 }, b: { x: 9, y: RH } });
  const boxes: Box[] = [];
  const tries = [
    [2, 7, 2, 1.2],
    [4.5, 2, 1.4, 1.4],
    [11, 8.5, 2.5, 1],
    [12.5, 2.5, 1.2, 2],
  ];
  for (const [x, y, w, h] of tries) boxes.push({ x: x + rng.range(-0.8, 0.8), y: y + rng.range(-0.8, 0.8), w, h });
  return {
    walls,
    boxes,
    person: { a: { x: 11, y: 6 }, b: { x: 15, y: 6 }, t: 0 },
  };
}

function personPos(w: World) {
  const p = w.person;
  const u = (Math.sin(p.t * 0.25) + 1) / 2;
  return { x: p.a.x + (p.b.x - p.a.x) * u, y: p.a.y + (p.b.y - p.a.y) * u };
}

function allSegs(w: World): Seg[] {
  const segs = [...w.walls];
  for (const b of w.boxes) segs.push(...rectSegs(b.x, b.y, b.w, b.h));
  const p = personPos(w);
  segs.push(...rectSegs(p.x - 0.25, p.y - 0.25, 0.5, 0.5));
  return segs;
}

function solidAt(w: World, x: number, y: number) {
  return w.boxes.some(b => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
}

interface Model {
  rng: Rng;
  world: World;
  robot: Pose;
  cell: number;
  cols: number;
  rows: number;
  logodds: Float32Array;
  target: Uint8Array;
  targetCount: number;
  history: Map<number, number[]>;
  battery: number;
  collisions: number;
  coverage: number;
  scanAcc: number;
  rays: { a: number; d: number }[];
  over: boolean;
}

function initModel(seed: number, cell: number): Model {
  const rng = makeRng(seed);
  const world = buildWorld(rng);
  const cols = Math.ceil(RW / cell);
  const rows = Math.ceil(RH / cell);
  const target = new Uint8Array(cols * rows);
  let tc = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * cell;
      const y = (r + 0.5) * cell;
      if (x < RW && y < RH && !solidAt(world, x, y)) {
        target[r * cols + c] = 1;
        tc++;
      }
    }
  return {
    rng,
    world,
    robot: { x: 2, y: 2.5, th: 0.3 },
    cell,
    cols,
    rows,
    logodds: new Float32Array(cols * rows),
    target,
    targetCount: tc,
    history: new Map(),
    battery: 100,
    collisions: 0,
    coverage: 0,
    scanAcc: 0,
    rays: [],
    over: false,
  };
}

export default function FogMapper() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [nRays, setNRays] = useState(60);
  const [range, setRange] = useState(5);
  const [noise, setNoise] = useState(0.05);
  const [cell, setCell] = useState(0.4);
  const [teacher, setTeacher] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const m = useRef<Model>(initModel(seed, cell));
  const keys = useKeys();
  const views = useRef<{ map: WorldView | null }>({ map: null });
  const { ref, view, local } = useCanvas();
  const P = useRef({ nRays, range, noise });
  P.current = { nRays, range, noise };

  /* ---------------- model ---------------- */
  const scan = (s: Model) => {
    const p = P.current;
    const segs = allSegs(s.world);
    s.rays = [];
    const touched = new Set<number>();
    for (let i = 0; i < p.nRays; i++) {
      const a = s.robot.th + (i / p.nRays) * Math.PI * 2;
      const trueD = castRay(s.robot, a, segs, p.range);
      const hit = trueD < p.range - 1e-6;
      const d = Math.max(0, trueD + s.rng.gauss() * p.noise);
      s.rays.push({ a, d });
      // walk along the ray in half-cell steps, marking free cells
      const step = s.cell / 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const freeTo = hit ? d - s.cell * 0.5 : d;
      const seen = new Set<number>();
      for (let t = 0; t < freeTo; t += step) {
        const k = cellIndex(s, s.robot.x + ca * t, s.robot.y + sa * t);
        if (k < 0 || seen.has(k)) continue;
        seen.add(k);
        s.logodds[k] = Math.max(-L_MAX, s.logodds[k] + L_FREE);
        touched.add(k);
      }
      if (hit) {
        const k = cellIndex(s, s.robot.x + ca * d, s.robot.y + sa * d);
        if (k >= 0) {
          s.logodds[k] = Math.min(L_MAX, s.logodds[k] + L_OCC);
          touched.add(k);
        }
      }
    }
    for (const k of touched) {
      let hst = s.history.get(k);
      if (!hst) {
        hst = [0];
        s.history.set(k, hst);
      }
      hst.push(s.logodds[k]);
      if (hst.length > 80) hst.shift();
    }
    let known = 0;
    for (let k = 0; k < s.target.length; k++) if (s.target[k] && Math.abs(s.logodds[k]) > KNOWN) known++;
    s.coverage = known / s.targetCount;
  };

  const cellIndex = (s: Model, x: number, y: number) => {
    const c = Math.floor(x / s.cell);
    const r = Math.floor(y / s.cell);
    if (c < 0 || r < 0 || c >= s.cols || r >= s.rows) return -1;
    return r * s.cols + c;
  };

  const endRun = (s: Model, ok: boolean, why: string) => {
    s.over = true;
    setRunning(false);
    setStatus(ok ? "pass" : "fail");
    setDetail(why);
    setOutcome(s.coverage >= 0.9 ? 0 : 1);
  };

  const tick = useCallback((dt: number) => {
    const s = m.current;
    if (s.over) return;
    s.world.person.t += dt;
    const k = keys.current;
    const v = ((k.ArrowUp ? 1 : 0) - (k.ArrowDown ? 0.6 : 0)) * 1.2;
    const w = ((k.ArrowLeft ? 1 : 0) - (k.ArrowRight ? 1 : 0)) * 1.8;
    const r = s.robot;
    r.th = wrap(r.th + w * dt);
    const nx = r.x + Math.cos(r.th) * v * dt;
    const ny = r.y + Math.sin(r.th) * v * dt;
    // collision with walls, boxes or the person
    const segs = allSegs(s.world);
    const hitSomething = segs.some(sg => pointSegDist({ x: nx, y: ny }, sg) < R_ROBOT) || solidAt(s.world, nx, ny);
    if (hitSomething && v !== 0) {
      s.collisions++;
      r.x -= Math.cos(r.th) * 0.15 * Math.sign(v);
      r.y -= Math.sin(r.th) * 0.15 * Math.sign(v);
      keys.current = {};
      setStatus("fail");
      setDetail("bumped into something");
    } else {
      r.x = nx;
      r.y = ny;
    }
    // battery: time plus a little extra for more rays
    s.battery -= dt * (0.45 + P.current.nRays / 400 + Math.abs(v) * 0.15);
    s.scanAcc += dt;
    if (s.scanAcc > 0.12) {
      s.scanAcc = 0;
      scan(s);
    }
    if (s.coverage >= 0.9) endRun(s, s.collisions === 0, s.collisions === 0 ? `90% mapped with ${s.battery.toFixed(0)}% battery left` : "mapped 90%, but there was a collision");
    else if (s.battery <= 0) {
      s.battery = 0;
      endRun(s, false, `battery empty at ${(s.coverage * 100).toFixed(0)}% coverage`);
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
    const side = w > h * 1.3;
    const twoUp = teacher;
    const mapBox = !twoUp ? { x: 0, y: 24, w, h: h - 24 } : side ? { x: 0, y: 24, w: w / 2, h: h - 24 } : { x: 0, y: 24, w, h: h / 2 - 24 };
    const trueBox = side ? { x: w / 2, y: 24, w: w / 2, h: h - 24 } : { x: 0, y: h / 2 + 24, w, h: h / 2 - 24 };

    const mv = fitView(mapBox.x, mapBox.y, mapBox.w, mapBox.h, 0, 0, RW, RH, 12);
    views.current.map = mv;
    text(ctx, "ROBOT'S MAP", mapBox.x + 12, 17, { size: 12, weight: 700 });
    // cells
    const cs = s.cell * mv.s;
    for (let r = 0; r < s.rows; r++)
      for (let c = 0; c < s.cols; c++) {
        const k = r * s.cols + c;
        const l = s.logodds[k];
        // unknown = mid grey, more "free" evidence -> white, more "occupied" -> black
        const g = l < 0 ? 180 + 75 * Math.min(1, -l / 2) : 180 - 170 * Math.min(1, l / 2);
        const gi = Math.round(g);
        ctx.fillStyle = `rgb(${gi},${gi},${Math.max(0, gi - 6)})`;
        const q = mv.px(c * s.cell, (r + 1) * s.cell);
        ctx.fillRect(q.x, q.y, cs + 0.6, cs + 0.6);
      }
    // rays
    ctx.strokeStyle = "rgba(201,162,39,0.35)";
    ctx.lineWidth = 1;
    const rp = mv.px(s.robot.x, s.robot.y);
    ctx.beginPath();
    for (const ray of s.rays) {
      const e = mv.px(s.robot.x + Math.cos(ray.a) * ray.d, s.robot.y + Math.sin(ray.a) * ray.d);
      ctx.moveTo(rp.x, rp.y);
      ctx.lineTo(e.x, e.y);
    }
    ctx.stroke();
    robotDisc(ctx, rp.x, rp.y, s.robot.th, R_ROBOT * mv.s + 2, C.gold, C.ink);
    if (selected !== null && selected < s.logodds.length) {
      const c = selected % s.cols;
      const r = Math.floor(selected / s.cols);
      const q = mv.px(c * s.cell, (r + 1) * s.cell);
      ctx.strokeStyle = C.red;
      ctx.lineWidth = 2;
      ctx.strokeRect(q.x - 1, q.y - 1, cs + 2, cs + 2);
      // history sparkline
      const hst = s.history.get(selected) ?? [0];
      const bw = 210;
      const bh = 84;
      const bx = Math.min(mapBox.x + mapBox.w - bw - 10, Math.max(mapBox.x + 10, q.x - bw / 2));
      const by = q.y > mapBox.y + bh + 30 ? q.y - bh - 14 : q.y + cs + 14;
      ctx.fillStyle = "rgba(255,255,255,0.96)";
      roundRect(ctx, bx, by, bw, bh, 10);
      ctx.fill();
      ctx.strokeStyle = C.silver;
      ctx.stroke();
      const prob = 1 / (1 + Math.exp(-s.logodds[selected]));
      const lbl = Math.abs(s.logodds[selected]) <= KNOWN ? "unknown" : s.logodds[selected] > 0 ? "occupied" : "free";
      text(ctx, `Cell: ${lbl} · ${(prob * 100).toFixed(0)}% occupied · ${hst.length - 1} looks`, bx + 10, by + 16, { size: 11, weight: 500 });
      const gx = bx + 10;
      const gy = by + 24;
      const gw = bw - 20;
      const gh = bh - 34;
      ctx.strokeStyle = C.silver;
      ctx.beginPath();
      ctx.moveTo(gx, gy + gh / 2);
      ctx.lineTo(gx + gw, gy + gh / 2);
      ctx.stroke();
      ctx.strokeStyle = C.goldDeep;
      ctx.lineWidth = 2;
      ctx.beginPath();
      hst.forEach((l, i) => {
        const x = gx + (i / Math.max(1, hst.length - 1)) * gw;
        const y = gy + gh / 2 - (l / L_MAX) * (gh / 2);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
      text(ctx, "occupied", gx + gw, gy + 8, { size: 9, color: C.muted, align: "right" });
      text(ctx, "free", gx + gw, gy + gh, { size: 9, color: C.muted, align: "right" });
    }
    // HUD
    tag(ctx, `coverage ${(s.coverage * 100).toFixed(0)}% · battery ${Math.max(0, s.battery).toFixed(0)}%`, mapBox.x + mapBox.w - 110, 14, s.battery < 20 ? C.red : C.ink);

    if (twoUp) {
      const tv = fitView(trueBox.x, trueBox.y, trueBox.w, trueBox.h, 0, 0, RW, RH, 12);
      text(ctx, "TRUE WORLD (teacher view)", trueBox.x + 12, trueBox.y - 7, { size: 12, weight: 700 });
      const o = tv.px(0, RH);
      ctx.fillStyle = C.paper;
      ctx.fillRect(o.x, o.y, RW * tv.s, RH * tv.s);
      ctx.fillStyle = C.ink;
      for (const b of s.world.boxes) {
        const q = tv.px(b.x, b.y + b.h);
        ctx.fillRect(q.x, q.y, b.w * tv.s, b.h * tv.s);
      }
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (const sg of s.world.walls) {
        const a = tv.px(sg.a.x, sg.a.y);
        const b = tv.px(sg.b.x, sg.b.y);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      const pp = personPos(s.world);
      const q = tv.px(pp.x, pp.y);
      ctx.fillStyle = C.blue;
      ctx.beginPath();
      ctx.arc(q.x, q.y, 0.3 * tv.s, 0, Math.PI * 2);
      ctx.fill();
      tag(ctx, "person", q.x, q.y - 0.3 * tv.s - 12, C.blue);
      const rq = tv.px(s.robot.x, s.robot.y);
      robotDisc(ctx, rq.x, rq.y, s.robot.th, R_ROBOT * tv.s + 2, C.gold, C.ink);
    }
  }, [view, teacher, selected]);

  useLoop(dt => {
    if (running) tick(dt);
    draw();
  });

  const reset = (sd = seed, cs = cell) => {
    m.current = initModel(sd, cs);
    setRunning(false);
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
    setSelected(null);
  };

  const onDown = (e: React.PointerEvent) => {
    const mv = views.current.map;
    if (!mv) return;
    const p = local(e);
    const wp = mv.world(p.x, p.y);
    const k = cellIndex(m.current, wp.x, wp.y);
    setSelected(k >= 0 ? (k === selected ? null : k) : null);
  };

  const s = m.current;
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        if (s.over) reset();
        setRunning(true);
        if (status !== "fail") setStatus("running");
      }}
      onPause={() => setRunning(false)}
      onStep={() => scan(s)}
      stepLabel="Scan once"
      onReset={() => reset()}
      seed={seed}
      onNewScenario={() => {
        const n = newSeed();
        setSeed(n);
        reset(n);
      }}
      stage={<canvas ref={ref} onPointerDown={onDown} />}
      stageHint="Arrow keys to drive · click a cell to see its history"
      challenge={{ status, detail }}
      outcome={outcome}
      readouts={[
        { label: "Coverage", value: `${(s.coverage * 100).toFixed(0)}%`, tone: s.coverage >= 0.9 ? "good" : "gold" },
        { label: "Battery", value: `${Math.max(0, s.battery).toFixed(0)}%`, tone: s.battery < 20 ? "bad" : undefined },
        { label: "Collisions", value: `${s.collisions}`, tone: s.collisions ? "bad" : "good" },
        { label: "Grid cells", value: `${s.cols} × ${s.rows}` },
      ]}
      math={
        <>
          <p>Each cell stores evidence as log-odds l. Unknown: l = 0 (50%).</p>
          <p>Ray passes through: l ← l {L_FREE}. Ray ends here: l ← l + {L_OCC}. Kept between −{L_MAX} and +{L_MAX}.</p>
          <p>Probability occupied = 1 / (1 + e<sup>−l</sup>). A cell counts as known when |l| &gt; {KNOWN}, so one glance is not always enough.</p>
        </>
      }
    >
      <Group title="Drive">
        <DrivePad keys={keys} />
      </Group>
      <Group title="LiDAR">
        <Slider label="Number of rays" value={nRays} min={4} max={240} step={4} onChange={setNRays} hint="More rays use more battery" />
        <Slider label="Range" value={range} min={1} max={12} step={0.5} onChange={setRange} format={v => `${v} m`} />
        <Slider label="Noise" value={noise} min={0} max={0.5} step={0.01} onChange={setNoise} format={v => `${v.toFixed(2)} m`} />
        <Slider label="Cell size" value={cell} min={0.2} max={1} step={0.1} onChange={v => { setCell(v); reset(seed, v); }} format={v => `${v.toFixed(1)} m`} hint="Changing this restarts the map" />
      </Group>
      <Group title="Teacher">
        <Toggle label="Show the true world beside the map" checked={teacher} onChange={setTeacher} />
      </Group>
    </SimShell>
  );
}
