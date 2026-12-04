"use client";

/* 7. Loop Closer: simplified 2D pose-graph SLAM.
   Poses are beads, odometry links are springs. When the robot recognises a
   place it has seen before, a new spring joins the two poses and the graph
   is optimised (Gauss-Newton). Look-alike corridors create false matches. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useLoop, fitView } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED, type Rng } from "../core/rng";
import { C, clear, text, tag } from "../core/draw";
import { mean, wrap, type Pose, type Vec } from "../core/math";
import { Slider, Toggle, Btn, Group } from "../core/ui";

export const META: SimMeta = {
  id: "loop-closer",
  title: "Loop Closer",
  tagline: "Recognising a familiar place pulls a drifted map back into shape, unless the match is wrong.",
  tutorial: [
    "The robot drives around a block. Each gold bead is a pose it remembers; the springs between them are its wheel odometry. Small errors make the map bend.",
    "When it thinks it recognises a place, a match appears in the list. Accepting it adds a spring between the two beads and the whole map is pulled together.",
    "Careful: corridors look alike. A wrong match twists the map. Use Undo, and try changing how stiff (trusted) the match springs are.",
  ],
  predict: {
    question: "When you accept the correct match back at the start, what happens to the map?",
    options: ["Only the last few beads move", "The whole loop bends into shape", "Nothing changes"],
  },
  challenge: "Drive the whole route and close the loop using only correct matches, ending with map error under 0.4 m.",
  xp: { challenge: 70, explain: 25 },
};

/* ---------------- 2D pose helpers ---------------- */
type P3 = [number, number, number];
function compose(a: P3, b: P3): P3 {
  const c = Math.cos(a[2]);
  const s = Math.sin(a[2]);
  return [a[0] + c * b[0] - s * b[1], a[1] + s * b[0] + c * b[1], wrap(a[2] + b[2])];
}
function between(a: P3, b: P3): P3 {
  const c = Math.cos(a[2]);
  const s = Math.sin(a[2]);
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return [c * dx + s * dy, -s * dx + c * dy, wrap(b[2] - a[2])];
}

/* ---------------- world: corridor around a block ---------------- */
const BW = 12;
const BH = 8;
function truePath(): P3[] {
  const pts: P3[] = [];
  const legs: [number, number, number][] = [
    [BW, 0, 0],
    [BH, 0, Math.PI / 2],
    [BW, 0, Math.PI],
    [BH, 0, -Math.PI / 2],
  ];
  let x = 0;
  let y = 0;
  pts.push([0, 0, 0]);
  for (const [len, , th] of legs) {
    for (let i = 0; i < len; i++) {
      x += Math.cos(th);
      y += Math.sin(th);
      pts.push([Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6, th]);
    }
  }
  // drive part of the first corridor again (revisit)
  for (let i = 0; i < 6; i++) {
    x += 1;
    pts.push([x, 0, 0]);
  }
  // fix headings so each pose faces its direction of travel, corners face the new leg
  for (let i = 0; i < pts.length - 1; i++) pts[i][2] = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
  pts[pts.length - 1][2] = 0;
  return pts;
}
const TRUTH = truePath();
const N = TRUTH.length; // 47

/** Wall points (inner block and outer wall), stored per pose in its own frame. */
function wallPoints(): Vec[] {
  const out: Vec[] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    for (let x = x0; x <= x1; x += 0.25) out.push({ x, y: y0 }, { x, y: y1 });
    for (let y = y0; y <= y1; y += 0.25) out.push({ x: x0, y }, { x: x1, y });
  };
  rect(1, 1, BW - 1, BH - 1);
  rect(-1, -1, BW + 1, BH + 1);
  return out;
}
const WALLS = wallPoints();

interface Edge {
  i: number;
  j: number;
  z: P3;
  loop: boolean;
}
interface Candidate {
  id: number;
  i: number;
  j: number;
  z: P3;
  correct: boolean;
  sim: number;
  state: "pending" | "accepted" | "rejected";
}

interface Model {
  rng: Rng;
  odo: Edge[];
  init: P3[];
  est: P3[];
  scans: Vec[][];
  cands: Candidate[];
  revealed: number;
  history: { id: number; prev: Candidate["state"] }[];
  dirty: boolean;
  errBefore: number;
}

function build(seed: number): Model {
  const rng = makeRng(seed);
  const odo: Edge[] = [];
  const headingBias = rng.range(0.012, 0.022) * (rng.next() < 0.5 ? -1 : 1);
  for (let k = 0; k < N - 1; k++) {
    const t = between(TRUTH[k], TRUTH[k + 1]);
    odo.push({ i: k, j: k + 1, z: [t[0] * (1 + rng.gauss() * 0.02), t[1] + rng.gauss() * 0.02, wrap(t[2] + headingBias + rng.gauss() * 0.01)], loop: false });
  }
  const init: P3[] = [[0, 0, 0]];
  for (const e of odo) init.push(compose(init[init.length - 1], e.z));
  const scans = TRUTH.map(p => {
    const pts: Vec[] = [];
    for (const w of WALLS) {
      const b = between(p, [w.x, w.y, 0]);
      if (Math.hypot(b[0], b[1]) < 2.6) pts.push({ x: b[0] + rng.gauss() * 0.03, y: b[1] + rng.gauss() * 0.03 });
    }
    return pts;
  });
  // loop closure candidates: true revisits and look-alike corridors
  const cands: Candidate[] = [];
  const trueMatch = (i: number, j: number) => {
    const t = between(TRUTH[i], TRUTH[j]);
    return [t[0] + rng.gauss() * 0.03, t[1] + rng.gauss() * 0.03, wrap(t[2] + rng.gauss() * 0.01)] as P3;
  };
  const revisitStart = 4 * 0 + BW * 2 + BH * 2 + 1; // first revisit pose index = 41
  cands.push({ id: 1, i: 0, j: revisitStart - 1, z: trueMatch(0, revisitStart - 1), correct: true, sim: 0.93, state: "pending" });
  // false: top corridor looks like bottom corridor
  cands.push({ id: 2, i: 4, j: BW + BH + 6, z: [0, 0, 0], correct: false, sim: 0.9, state: "pending" });
  cands.push({ id: 3, i: 2, j: revisitStart + 1, z: trueMatch(2, revisitStart + 1), correct: true, sim: 0.88, state: "pending" });
  // false: left corridor looks like right corridor
  cands.push({ id: 4, i: BW + 3, j: 2 * BW + BH + 4, z: [0, 0, 0], correct: false, sim: 0.91, state: "pending" });
  cands.push({ id: 5, i: 4, j: revisitStart + 3, z: trueMatch(4, revisitStart + 3), correct: true, sim: 0.9, state: "pending" });
  cands.sort((a, b) => a.j - b.j);
  const est = init.map(p => [...p] as P3);
  return { rng, odo, init, est, scans, cands, revealed: 1, history: [], dirty: false, errBefore: mapError(init, N) };
}

function mapError(est: P3[], n: number) {
  const e: number[] = [];
  for (let k = 0; k < n; k++) e.push(Math.hypot(est[k][0] - TRUTH[k][0], est[k][1] - TRUTH[k][1]));
  return mean(e);
}

/* ---------------- Gauss-Newton on the revealed part of the graph ---------------- */
function solve(H: number[][], b: number[]): number[] {
  const n = b.length;
  const A = H.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c] || 1e-9;
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r][n];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / (A[r][r] || 1e-9);
  }
  return x;
}

function gnStep(est: P3[], edges: (Edge & { w: number })[], n: number, damping: number): number {
  const D = 3 * n;
  const H = Array.from({ length: D }, () => new Array(D).fill(0));
  const b = new Array(D).fill(0);
  for (const e of edges) {
    if (e.i >= n || e.j >= n) continue;
    const xi = est[e.i];
    const xj = est[e.j];
    const ci = Math.cos(xi[2]);
    const si = Math.sin(xi[2]);
    const cz = Math.cos(e.z[2]);
    const sz = Math.sin(e.z[2]);
    const dx = xj[0] - xi[0];
    const dy = xj[1] - xi[1];
    // Ri^T (tj - ti)
    const lx = ci * dx + si * dy;
    const ly = -si * dx + ci * dy;
    const ex = cz * (lx - e.z[0]) + sz * (ly - e.z[1]);
    const ey = -sz * (lx - e.z[0]) + cz * (ly - e.z[1]);
    const et = wrap(xj[2] - xi[2] - e.z[2]);
    const err = [ex, ey, et];
    // d(lx,ly)/d(xi): translation part = -Ri^T, angle part = dRi^T/dθ (tj - ti)
    const dlx_dth = -si * dx + ci * dy;
    const dly_dth = -ci * dx - si * dy;
    const rot = (ax: number, ay: number) => [cz * ax + sz * ay, -sz * ax + cz * ay];
    const A: number[][] = [
      [...rot(-ci, si).slice(0, 1), ...rot(-si, -ci).slice(0, 1), rot(dlx_dth, dly_dth)[0]],
      [rot(-ci, si)[1], rot(-si, -ci)[1], rot(dlx_dth, dly_dth)[1]],
      [0, 0, -1],
    ];
    const B: number[][] = [
      [rot(ci, -si)[0], rot(si, ci)[0], 0],
      [rot(ci, -si)[1], rot(si, ci)[1], 0],
      [0, 0, 1],
    ];
    const w = e.w;
    const blocks: [number, number[][]][] = [
      [e.i, A],
      [e.j, B],
    ];
    for (const [ia, Ja] of blocks)
      for (const [ib, Jb] of blocks)
        for (let r = 0; r < 3; r++)
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (let k = 0; k < 3; k++) sum += Ja[k][r] * w * Jb[k][c];
            H[3 * ia + r][3 * ib + c] += sum;
          }
    for (const [ia, Ja] of blocks)
      for (let r = 0; r < 3; r++) {
        let sum = 0;
        for (let k = 0; k < 3; k++) sum += Ja[k][r] * w * err[k];
        b[3 * ia + r] += sum;
      }
  }
  for (let k = 0; k < 3; k++) H[k][k] += 1e6; // anchor the first pose
  for (let k = 0; k < D; k++) H[k][k] += damping;
  const dx = solve(H, b.map(v => -v));
  let maxStep = 0;
  for (let k = 0; k < n; k++) {
    est[k][0] += dx[3 * k] * 0.5;
    est[k][1] += dx[3 * k + 1] * 0.5;
    est[k][2] = wrap(est[k][2] + dx[3 * k + 2] * 0.5);
    maxStep = Math.max(maxStep, Math.abs(dx[3 * k]), Math.abs(dx[3 * k + 1]));
  }
  return maxStep;
}

export default function LoopCloser() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [stiff, setStiff] = useState(5);
  const [showTruth, setShowTruth] = useState(false);
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const [, bump] = useState(0);
  const m = useRef<Model>(build(seed));
  const acc = useRef(0);
  const { ref, view } = useCanvas();
  const stiffRef = useRef(stiff);
  stiffRef.current = stiff;

  /* ---------------- model ---------------- */
  const edges = (s: Model) => [
    ...s.odo.map(e => ({ ...e, w: 1 })),
    ...s.cands.filter(c => c.state === "accepted").map(c => ({ i: c.i, j: c.j, z: c.z, loop: true, w: stiffRef.current })),
  ];

  /** Rebuild the estimate from odometry for the revealed part, keep the rest. */
  const reinit = (s: Model) => {
    for (let k = 0; k < N; k++) s.est[k] = [...s.init[k]] as P3;
    s.dirty = true;
  };

  const evaluate = useCallback((s: Model) => {
    const visible = s.cands.filter(c => c.j < s.revealed);
    if (s.revealed < N || visible.some(c => c.state === "pending")) {
      setStatus(st => (st === "pass" ? st : "running"));
      setDetail(undefined);
      return;
    }
    const wrong = s.cands.some(c => c.state === "accepted" && !c.correct);
    const missed = s.cands.filter(c => c.correct && c.state !== "accepted").length;
    const err = mapError(s.est, N);
    if (!wrong && missed === 0 && err < 0.4) {
      setStatus("pass");
      setDetail(`map error ${err.toFixed(2)} m`);
    } else {
      setStatus("fail");
      setDetail(wrong ? "a wrong match twisted the map (use Undo)" : missed ? `${missed} correct match(es) rejected` : `map error ${err.toFixed(2)} m`);
    }
  }, []);

  const decide = (c: Candidate, state: "accepted" | "rejected") => {
    const s = m.current;
    s.history.push({ id: c.id, prev: c.state });
    c.state = state;
    if (state === "accepted" && c.correct && outcome === null) setOutcome(1);
    s.dirty = true;
    bump(x => x + 1);
    setTimeout(() => evaluate(s), 1200);
  };

  const undo = () => {
    const s = m.current;
    const h = s.history.pop();
    if (!h) return;
    const c = s.cands.find(x => x.id === h.id);
    if (c) c.state = h.prev;
    reinit(s);
    bump(x => x + 1);
    setStatus("running");
    setDetail(undefined);
  };

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    const s = m.current;
    clear(ctx, w, h);
    const n = s.revealed;
    let minX = -3, minY = -3, maxX = BW + 3, maxY = BH + 3;
    for (let k = 0; k < n; k++) {
      minX = Math.min(minX, s.est[k][0] - 3);
      minY = Math.min(minY, s.est[k][1] - 3);
      maxX = Math.max(maxX, s.est[k][0] + 3);
      maxY = Math.max(maxY, s.est[k][1] + 3);
    }
    const wv = fitView(0, 30, w, h - 30, minX, minY, maxX, maxY, 16);
    text(ctx, "Map built from the robot's remembered poses", 14, 20, { size: 12, weight: 700 });
    // scans drawn through the ESTIMATED poses: this is the map
    ctx.fillStyle = "rgba(17,17,17,0.35)";
    for (let k = 0; k < n; k++) {
      const p = s.est[k];
      const c = Math.cos(p[2]);
      const sn = Math.sin(p[2]);
      for (const q of s.scans[k]) {
        const pt = wv.px(p[0] + c * q.x - sn * q.y, p[1] + sn * q.x + c * q.y);
        ctx.fillRect(pt.x - 1, pt.y - 1, 2, 2);
      }
    }
    if (showTruth) {
      ctx.strokeStyle = "rgba(47,143,78,0.6)";
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const q = wv.px(TRUTH[k][0], TRUTH[k][1]);
        if (k) ctx.lineTo(q.x, q.y);
        else ctx.moveTo(q.x, q.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // odometry springs
    ctx.strokeStyle = C.silverDark;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < n; k++) {
      const q = wv.px(s.est[k][0], s.est[k][1]);
      if (k) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
    }
    ctx.stroke();
    // loop springs and pending suggestions
    for (const c of s.cands) {
      if (c.j >= n || c.state === "rejected") continue;
      const a = wv.px(s.est[c.i][0], s.est[c.i][1]);
      const b = wv.px(s.est[c.j][0], s.est[c.j][1]);
      ctx.strokeStyle = c.state === "accepted" ? C.goldDeep : C.red;
      ctx.lineWidth = c.state === "accepted" ? 3 : 2;
      ctx.setLineDash(c.state === "accepted" ? [] : [6, 5]);
      // draw a zig-zag spring
      const segs = 10;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      for (let i = 1; i < segs; i++) {
        const t = i / segs;
        const off = (i % 2 ? 1 : -1) * Math.min(6, len / 10);
        ctx.lineTo(a.x + dx * t + nx * off, a.y + dy * t + ny * off);
      }
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (c.state === "pending") tag(ctx, `match? #${c.i} ↔ #${c.j}`, (a.x + b.x) / 2, (a.y + b.y) / 2 - 12, C.red);
    }
    // beads
    for (let k = 0; k < n; k++) {
      const q = wv.px(s.est[k][0], s.est[k][1]);
      ctx.fillStyle = k === n - 1 ? C.ink : C.gold;
      ctx.beginPath();
      ctx.arc(q.x, q.y, k === n - 1 ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
    }
    const q0 = wv.px(s.est[0][0], s.est[0][1]);
    tag(ctx, "start #0", q0.x, q0.y + 18, C.green);
  }, [view, showTruth]);

  useLoop(dt => {
    const s = m.current;
    if (running && s.revealed < N) {
      acc.current += dt;
      if (acc.current > 0.18) {
        acc.current = 0;
        s.revealed++;
        if (s.revealed >= N) {
          setRunning(false);
          evaluate(s);
        }
        const fresh = s.cands.find(c => c.j === s.revealed - 1 && c.state === "pending");
        if (fresh) setRunning(false); // pause so the student can decide
      }
    }
    if (s.dirty) {
      // half steps so students can watch the map snap; tiny damping only for numerical safety
      const step = gnStep(s.est, edges(s), s.revealed, 1e-4);
      if (step < 1e-3) s.dirty = false;
    }
    draw();
  });

  const reset = (sd = seed) => {
    m.current = build(sd);
    setRunning(false);
    setStatus("idle");
    setDetail(undefined);
    setOutcome(null);
  };

  const s = m.current;
  const pending = s.cands.filter(c => c.j < s.revealed && c.state === "pending");
  const decided = s.cands.filter(c => c.j < s.revealed && c.state !== "pending");
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        if (s.revealed >= N) return;
        setRunning(true);
        setStatus(st => (st === "pass" ? st : "running"));
      }}
      startLabel={s.revealed >= N ? "Route done" : "Drive"}
      onPause={() => setRunning(false)}
      onStep={() => {
        if (s.revealed < N) s.revealed++;
        if (s.revealed >= N) evaluate(s);
      }}
      stepLabel="Next pose"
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
      outcomeText="One spring at the end pulls on every bead in the chain, so the error is spread around the whole loop."
      readouts={[
        { label: "Poses", value: `${s.revealed} / ${N}` },
        { label: "Map error before", value: `${mapError(s.init, s.revealed).toFixed(2)} m` },
        { label: "Map error now", value: `${mapError(s.est, s.revealed).toFixed(2)} m`, tone: mapError(s.est, s.revealed) < 0.4 ? "good" : "bad" },
        { label: "Matches accepted", value: `${s.cands.filter(c => c.state === "accepted").length}`, tone: "gold" },
      ]}
      math={
        <>
          <p>Each spring says “pose j should be at offset z from pose i”. The error of a spring is e = z⁻¹ ⊖ (x<sub>i</sub>⁻¹ ⊕ x<sub>j</sub>).</p>
          <p>We minimise Σ w·|e|² over all poses with Gauss-Newton: linearise, solve H·Δx = −b, update, repeat. Pose #0 is pinned.</p>
          <p>The stiffness w of match springs is how much you trust a place match compared with odometry (w = 1).</p>
        </>
      }
    >
      <Group title="Suggested matches">
        {pending.length === 0 && <p className="al-note">{s.revealed >= N ? "No more matches. Check the map." : "Drive on. Matches appear when the robot thinks it has been somewhere before."}</p>}
        {pending.map(c => (
          <div key={c.id} className="al-match">
            <div>
              <b>Pose #{c.j} ↔ #{c.i}</b>
              <span>{Math.round(c.sim * 100)}% similar scans</span>
            </div>
            <div className="al-row">
              <Btn variant="gold" onClick={() => decide(c, "accepted")}>Accept</Btn>
              <Btn onClick={() => decide(c, "rejected")}>Reject</Btn>
            </div>
          </div>
        ))}
        {decided.length > 0 && (
          <p className="al-note">
            Decided: {decided.map(c => `#${c.j}↔#${c.i} ${c.state === "accepted" ? "✓" : "✕"}`).join(", ")}
          </p>
        )}
        <div className="al-row">
          <Btn onClick={undo} disabled={s.history.length === 0}>Undo last decision</Btn>
        </div>
      </Group>
      <Group title="Springs">
        <Slider label="Match spring stiffness (trust)" value={stiff} min={0.2} max={30} step={0.2} onChange={v => { setStiff(v); s.dirty = true; }} format={v => `${v.toFixed(1)}×`} />
        <Toggle label="Teacher: show the true path" checked={showTruth} onChange={setShowTruth} />
      </Group>
    </SimShell>
  );
}
