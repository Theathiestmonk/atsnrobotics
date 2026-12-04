"use client";

/* 8. Search Race: Dijkstra and A* run side by side on the same grid.
   A* adds a guess (distance still to go) so it explores toward the goal. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useLoop } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED } from "../core/rng";
import { C, clear, text, roundRect } from "../core/draw";
import { Slider, Btn, Group, Segmented } from "../core/ui";

export const META: SimMeta = {
  id: "search-race",
  title: "Search Race",
  tagline: "Dijkstra searches in every direction. A* makes a guess toward the goal. Who does less work?",
  tutorial: [
    "Both grids are the same map. Left: Dijkstra, which spreads out evenly like a ripple. Right: A*, which also uses a guess of the distance still left to the goal.",
    "Press Start and watch the shaded cells: those are cells each search had to check. The gold line is the path found. Compare 'cells explored'.",
    "Now paint walls (or slow mud) and move the start and goal. Try to build a map where A*'s guess does not help much.",
  ],
  predict: {
    question: "On this map, how many cells will A* explore compared with Dijkstra?",
    options: ["About the same", "About half", "Far fewer (under a third)"],
  },
  challenge: "Build a map where A* (guess weight ≤ 1) still explores at least 80% as many cells as Dijkstra, then explain why.",
  xp: { challenge: 60, explain: 25 },
};

const COLS = 30;
const ROWS = 18;
const FREE = 0;
const WALL = 1;
const MUD = 2;
const MUD_COST = 5;

type Tool = "wall" | "mud" | "erase" | "start" | "goal";

interface Search {
  name: string;
  weight: number;
  g: Float64Array;
  came: Int32Array;
  closed: Uint8Array;
  open: { k: number; f: number; g: number }[];
  explored: number;
  done: boolean;
  found: boolean;
  path: number[];
  cost: number;
}

const idx = (c: number, r: number) => r * COLS + c;

/* ---------- binary heap on f (ties: larger g first, then FIFO) ---------- */
function less(a: { f: number; g: number }, b: { f: number; g: number }) {
  return a.f < b.f - 1e-9 || (Math.abs(a.f - b.f) <= 1e-9 && a.g > b.g);
}
function push(h: Search["open"], n: Search["open"][number]) {
  h.push(n);
  let i = h.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!less(h[i], h[p])) break;
    [h[i], h[p]] = [h[p], h[i]];
    i = p;
  }
}
function pop(h: Search["open"]) {
  const top = h[0];
  const last = h.pop()!;
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < h.length && less(h[l], h[m])) m = l;
      if (r < h.length && less(h[r], h[m])) m = r;
      if (m === i) break;
      [h[i], h[m]] = [h[m], h[i]];
      i = m;
    }
  }
  return top;
}

function makeSearch(name: string, weight: number, start: number, goal: number): Search {
  const n = COLS * ROWS;
  const s: Search = {
    name,
    weight,
    g: new Float64Array(n).fill(Infinity),
    came: new Int32Array(n).fill(-1),
    closed: new Uint8Array(n),
    open: [],
    explored: 0,
    done: false,
    found: false,
    path: [],
    cost: 0,
  };
  s.g[start] = 0;
  push(s.open, { k: start, f: weight * heur(start, goal), g: 0 });
  return s;
}

function heur(a: number, b: number) {
  return Math.abs((a % COLS) - (b % COLS)) + Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS));
}

/** Expand one cell. Returns false when finished. */
function expand(s: Search, grid: Uint8Array, goal: number): boolean {
  if (s.done) return false;
  while (s.open.length) {
    const cur = pop(s.open);
    if (s.closed[cur.k]) continue;
    s.closed[cur.k] = 1;
    s.explored++;
    if (cur.k === goal) {
      s.done = true;
      s.found = true;
      s.cost = s.g[goal];
      let k = goal;
      while (k !== -1) {
        s.path.push(k);
        k = s.came[k];
      }
      s.path.reverse();
      return false;
    }
    const c = cur.k % COLS;
    const r = Math.floor(cur.k / COLS);
    const nb = [
      [c + 1, r],
      [c - 1, r],
      [c, r + 1],
      [c, r - 1],
    ];
    for (const [nc, nr] of nb) {
      if (nc < 0 || nr < 0 || nc >= COLS || nr >= ROWS) continue;
      const k = idx(nc, nr);
      if (grid[k] === WALL || s.closed[k]) continue;
      const g = s.g[cur.k] + (grid[k] === MUD ? MUD_COST : 1);
      if (g < s.g[k]) {
        s.g[k] = g;
        s.came[k] = cur.k;
        push(s.open, { k, f: g + s.weight * heur(k, goal), g });
      }
    }
    return true;
  }
  s.done = true;
  return false;
}

interface World {
  grid: Uint8Array;
  start: number;
  goal: number;
}

function defaultWorld(seed: number): World {
  const rng = makeRng(seed);
  const grid = new Uint8Array(COLS * ROWS);
  // a few random wall bars and a mud patch
  const bars = 6;
  for (let b = 0; b < bars; b++) {
    const vertical = rng.next() < 0.5;
    const len = rng.int(4, 9);
    const c0 = rng.int(4, COLS - 6);
    const r0 = rng.int(1, ROWS - 2);
    for (let i = 0; i < len; i++) {
      const c = vertical ? c0 : c0 + i;
      const r = vertical ? r0 + i : r0;
      if (c < COLS && r < ROWS) grid[idx(c, r)] = WALL;
    }
  }
  const mc = rng.int(8, COLS - 10);
  const mr = rng.int(2, ROWS - 6);
  for (let c = mc; c < mc + 4; c++) for (let r = mr; r < mr + 4; r++) if (grid[idx(c, r)] === FREE) grid[idx(c, r)] = MUD;
  const start = idx(2, Math.floor(ROWS / 2));
  const goal = idx(COLS - 3, Math.floor(ROWS / 2) - 2);
  grid[start] = FREE;
  grid[goal] = FREE;
  return { grid, start, goal };
}

/** Random maze (recursive backtracker on odd cells). */
function mazeWorld(seed: number): World {
  const rng = makeRng(seed);
  const grid = new Uint8Array(COLS * ROWS).fill(WALL);
  const stack: [number, number][] = [[1, 1]];
  grid[idx(1, 1)] = FREE;
  while (stack.length) {
    const [c, r] = stack[stack.length - 1];
    const opts = [
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
    ].filter(([dc, dr]) => {
      const nc = c + dc;
      const nr = r + dr;
      return nc > 0 && nr > 0 && nc < COLS - 1 && nr < ROWS - 1 && grid[idx(nc, nr)] === WALL;
    });
    if (!opts.length) {
      stack.pop();
      continue;
    }
    const [dc, dr] = rng.pick(opts);
    grid[idx(c + dc / 2, r + dr / 2)] = FREE;
    grid[idx(c + dc, r + dr)] = FREE;
    stack.push([c + dc, r + dr]);
  }
  const start = idx(1, 1);
  const goal = idx(COLS - 3, ROWS - 3);
  grid[goal] = FREE;
  return { grid, start, goal };
}

export default function SearchRace() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [weight, setWeight] = useState(1);
  const [speed, setSpeed] = useState(6);
  const [tool, setTool] = useState<Tool>("wall");
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const world = useRef<World>(defaultWorld(seed));
  const dij = useRef<Search>(makeSearch("Dijkstra", 0, world.current.start, world.current.goal));
  const ast = useRef<Search>(makeSearch("A*", weight, world.current.start, world.current.goal));
  const painting = useRef<number | null>(null);
  const layout = useRef<{ cell: number; boxes: { x: number; y: number }[] }>({ cell: 10, boxes: [] });
  const { ref, view, local } = useCanvas();
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const weightRef = useRef(weight);
  weightRef.current = weight;

  /* ---------------- model ---------------- */
  const restartSearch = useCallback((keepRunning = false) => {
    const w = world.current;
    dij.current = makeSearch("Dijkstra", 0, w.start, w.goal);
    ast.current = makeSearch("A*", weightRef.current, w.start, w.goal);
    if (!keepRunning) setRunning(false);
    setOutcome(null);
    setStatus(s => (s === "pass" ? "pass" : "idle"));
    setDetail(undefined);
  }, []);

  const finish = useCallback(() => {
    const d = dij.current;
    const a = ast.current;
    if (!d.done || !a.done) return;
    setRunning(false);
    if (!d.found) {
      setDetail("no path exists: open a gap in the walls");
      setStatus("fail");
      return;
    }
    const ratio = a.explored / d.explored;
    setOutcome(ratio >= 0.75 ? 0 : ratio >= 0.33 ? 1 : 2);
    const fair = weightRef.current <= 1;
    if (ratio >= 0.8 && fair) {
      setStatus("pass");
      setDetail(`A* explored ${Math.round(ratio * 100)}% as many cells`);
    } else {
      setStatus("fail");
      setDetail(fair ? `A* explored only ${Math.round(ratio * 100)}% as many cells` : "set the guess weight to 1 or less for the challenge");
    }
  }, []);

  const stepBoth = useCallback(() => {
    const w = world.current;
    expand(dij.current, w.grid, w.goal);
    expand(ast.current, w.grid, w.goal);
    if (dij.current.done && ast.current.done) finish();
  }, [finish]);

  /* ---------------- drawing ---------------- */
  const drawGrid = (ctx: CanvasRenderingContext2D, ox: number, oy: number, cell: number, s: Search, tint: string) => {
    const w = world.current;
    ctx.fillStyle = C.paper;
    ctx.fillRect(ox, oy, COLS * cell, ROWS * cell);
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const k = idx(c, r);
        const x = ox + c * cell;
        const y = oy + r * cell;
        if (w.grid[k] === WALL) {
          ctx.fillStyle = C.ink;
          ctx.fillRect(x, y, cell, cell);
          continue;
        }
        if (w.grid[k] === MUD) {
          ctx.fillStyle = "#e3d5b0";
          ctx.fillRect(x, y, cell, cell);
        }
        if (s.closed[k]) {
          ctx.fillStyle = tint;
          ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        } else if (s.g[k] < Infinity) {
          ctx.strokeStyle = tint;
          ctx.strokeRect(x + 1.5, y + 1.5, cell - 3, cell - 3);
        }
      }
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= COLS; c++) {
      ctx.moveTo(ox + c * cell + 0.5, oy);
      ctx.lineTo(ox + c * cell + 0.5, oy + ROWS * cell);
    }
    for (let r = 0; r <= ROWS; r++) {
      ctx.moveTo(ox, oy + r * cell + 0.5);
      ctx.lineTo(ox + COLS * cell, oy + r * cell + 0.5);
    }
    ctx.stroke();
    if (s.path.length > 1) {
      ctx.strokeStyle = C.gold;
      ctx.lineWidth = Math.max(3, cell * 0.3);
      ctx.lineJoin = "round";
      ctx.beginPath();
      s.path.forEach((k, i) => {
        const x = ox + (k % COLS) * cell + cell / 2;
        const y = oy + Math.floor(k / COLS) * cell + cell / 2;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
    }
    const dot = (k: number, color: string, label: string) => {
      const x = ox + (k % COLS) * cell + cell / 2;
      const y = oy + Math.floor(k / COLS) * cell + cell / 2;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, cell * 0.42, 0, Math.PI * 2);
      ctx.fill();
      text(ctx, label, x, y + 4, { size: Math.max(9, cell * 0.5), color: "#fff", align: "center", weight: 700 });
    };
    dot(w.start, C.green, "S");
    dot(w.goal, C.red, "G");
  };

  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    clear(ctx, w, h);
    const side = w / h > 1.25;
    const headH = 40;
    const pad = 12;
    const cell = side
      ? Math.floor(Math.min((w / 2 - pad * 2) / COLS, (h - headH - pad * 2) / ROWS))
      : Math.floor(Math.min((w - pad * 2) / COLS, (h / 2 - headH - pad * 2) / ROWS));
    const gw = COLS * cell;
    const gh = ROWS * cell;
    const boxes = side
      ? [
          { x: (w / 2 - gw) / 2, y: (h - gh) / 2 + headH / 2 },
          { x: w / 2 + (w / 2 - gw) / 2, y: (h - gh) / 2 + headH / 2 },
        ]
      : [
          { x: (w - gw) / 2, y: headH },
          { x: (w - gw) / 2, y: h / 2 + headH },
        ];
    layout.current = { cell, boxes };
    const searches = [dij.current, ast.current];
    const tints = ["rgba(47,111,181,0.22)", "rgba(201,162,39,0.32)"];
    searches.forEach((s, i) => {
      const b = boxes[i];
      drawGrid(ctx, b.x, b.y, cell, s, tints[i]);
      const title = i === 0 ? "Dijkstra (no guess)" : `A* (guess weight ${weightRef.current.toFixed(1)})`;
      text(ctx, title, b.x, b.y - 22, { size: 13, weight: 700 });
      const info = `explored ${s.explored}${s.found ? ` · path cost ${s.cost}` : s.done ? " · no path" : ""}`;
      text(ctx, info, b.x, b.y - 7, { size: 11, color: C.muted });
    });
    const a = ast.current;
    const d = dij.current;
    if (a.done && d.done && a.found && d.found && a.cost > d.cost) {
      const b = boxes[1];
      ctx.fillStyle = C.redSoft;
      roundRect(ctx, b.x + gw - 230, b.y - 30, 230, 22, 11);
      ctx.fill();
      text(ctx, `A* path is ${a.cost - d.cost} longer than the best!`, b.x + gw - 115, b.y - 15, { size: 11, color: C.red, align: "center", weight: 500 });
    }
  }, [view]);

  useLoop(() => {
    if (running) for (let i = 0; i < speedRef.current; i++) stepBoth();
    draw();
  });

  /* ---------------- editing ---------------- */
  const cellAt = (px: number, py: number): number | null => {
    const { cell, boxes } = layout.current;
    for (const b of boxes) {
      const c = Math.floor((px - b.x) / cell);
      const r = Math.floor((py - b.y) / cell);
      if (c >= 0 && r >= 0 && c < COLS && r < ROWS) return idx(c, r);
    }
    return null;
  };

  const paint = (k: number) => {
    const w = world.current;
    if (tool === "start") {
      if (w.grid[k] !== WALL && k !== w.goal) w.start = k;
    } else if (tool === "goal") {
      if (w.grid[k] !== WALL && k !== w.start) w.goal = k;
    } else if (k !== w.start && k !== w.goal) {
      w.grid[k] = tool === "wall" ? WALL : tool === "mud" ? MUD : FREE;
    }
    restartSearch();
  };

  const onDown = (e: React.PointerEvent) => {
    const p = local(e);
    const k = cellAt(p.x, p.y);
    if (k === null) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    painting.current = k;
    paint(k);
  };
  const onMove = (e: React.PointerEvent) => {
    if (painting.current === null) return;
    const p = local(e);
    const k = cellAt(p.x, p.y);
    if (k === null || k === painting.current) return;
    painting.current = k;
    paint(k);
  };

  const d = dij.current;
  const a = ast.current;
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        if (d.done && a.done) restartSearch(true);
        setRunning(true);
        setStatus(s => (s === "pass" ? s : "running"));
      }}
      onPause={() => setRunning(false)}
      onStep={() => {
        if (d.done && a.done) restartSearch();
        stepBoth();
      }}
      onReset={() => {
        world.current = defaultWorld(seed);
        restartSearch();
      }}
      seed={seed}
      onNewScenario={() => {
        const n = newSeed();
        setSeed(n);
        world.current = defaultWorld(n);
        restartSearch();
      }}
      stage={
        <canvas
          ref={ref}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={() => (painting.current = null)}
          onPointerCancel={() => (painting.current = null)}
          style={{ touchAction: "none", cursor: "crosshair" }}
        />
      }
      stageHint="Click or drag on either grid to paint"
      challenge={{ status, detail }}
      outcome={outcome}
      readouts={[
        { label: "Dijkstra explored", value: `${d.explored}` },
        { label: "A* explored", value: `${a.explored}`, tone: "gold" },
        { label: "A* / Dijkstra", value: d.explored ? `${Math.round((a.explored / d.explored) * 100)}%` : "–" },
        { label: "Path cost (D / A*)", value: `${d.found ? d.cost : "–"} / ${a.found ? a.cost : "–"}` },
      ]}
      math={
        <>
          <p>Both pick the open cell with the smallest score f next.</p>
          <p><b>Dijkstra</b>: f = g, the cost travelled so far.</p>
          <p><b>A*</b>: f = g + w·h, where h = |dx| + |dy| is a guess of the cost still to go (it never over-estimates, because every step costs at least 1).</p>
          <p>With w ≤ 1 A* still finds the cheapest path. With w &gt; 1 it rushes toward the goal and may miss it.</p>
        </>
      }
    >
      <Group title="Paint tool">
        <Segmented
          value={tool}
          onChange={setTool}
          options={[
            { value: "wall", label: "Wall" },
            { value: "mud", label: "Mud ×5" },
            { value: "erase", label: "Erase" },
            { value: "start", label: "Start" },
            { value: "goal", label: "Goal" },
          ]}
        />
        <div className="al-row">
          <Btn
            onClick={() => {
              world.current.grid.fill(FREE);
              restartSearch();
            }}
          >
            Clear map
          </Btn>
          <Btn
            onClick={() => {
              world.current = mazeWorld(seed);
              restartSearch();
            }}
          >
            Random maze
          </Btn>
        </div>
      </Group>
      <Group title="Search">
        <Slider
          label="A* guess weight"
          value={weight}
          min={0}
          max={3}
          step={0.1}
          onChange={v => {
            setWeight(v);
            weightRef.current = v;
            restartSearch();
          }}
          format={v => v.toFixed(1)}
          hint={weight === 0 ? "Weight 0 = A* behaves exactly like Dijkstra" : undefined}
        />
        {weight > 1 && <p className="al-warn-box">Weight above 1: the guess can over-estimate, so A* may not find the shortest path.</p>}
        <Slider label="Animation speed" value={speed} min={1} max={40} step={1} onChange={setSpeed} format={v => `${v} cells/frame`} />
      </Group>
    </SimShell>
  );
}
