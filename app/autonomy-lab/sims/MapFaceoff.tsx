"use client";

/* 4. Map Face-off: one street shown as an occupancy grid, a point cloud and
   an HD map. Events (construction, trucks, repainted lanes, tunnel) change
   reality. Confidence and memory numbers are a TEACHING MODEL, not a benchmark. */

import { useCallback, useRef, useState } from "react";
import { SimShell, type SimMeta, type ChallengeStatus } from "../core/SimShell";
import { useCanvas, useLoop } from "../core/hooks";
import { makeRng, newSeed, DEFAULT_SEED, type Rng } from "../core/rng";
import { C, clear, text, tag, roundRect, vehicle, lineChart } from "../core/draw";
import { Toggle, Btn, Group, Segmented } from "../core/ui";

export const META: SimMeta = {
  id: "map-faceoff",
  title: "Map Face-off",
  tagline: "Grid, point cloud or HD map? Each one knows different things and fails in different ways.",
  tutorial: [
    "The same street is stored three ways. The grid knows what is solid. The point cloud stores millions of 3D points on walls, poles and trees. The HD map stores lanes, the stop line and the crosswalk.",
    "Press Start to drive through. The chart shows how sure each map is about where the car is. Switch the view to see what each map 'sees'.",
    "Turn on events: construction, parked trucks, repainted lanes, a long tunnel. See which map breaks. Then pick map layers for 3 missions.",
  ],
  predict: {
    question: "Inside a long, featureless tunnel, which map keeps the car best localized?",
    options: ["Occupancy grid", "Point cloud", "HD map (lane lines)"],
  },
  challenge: "Choose the right map layers for all 3 missions and justify each choice.",
  xp: { challenge: 60, explain: 20 },
};

type MapKind = "grid" | "cloud" | "hd";
const KINDS: MapKind[] = ["grid", "cloud", "hd"];
const NAMES: Record<MapKind, string> = { grid: "Occupancy grid", cloud: "Point cloud", hd: "HD map" };
const COLORS: Record<MapKind, string> = { grid: C.ink, cloud: C.blue, hd: C.gold };
const LEN = 160;
const CROSS = 70;
const TUNNEL: [number, number] = [110, 150];
const CONSTR: [number, number] = [38, 48];
const TRUCKS: [number, number] = [80, 100];

interface Events {
  construction: boolean;
  trucks: boolean;
  repaint: boolean;
  tunnel: boolean;
}

/* ---------------- teaching model: confidence at position x ---------------- */
function confidence(kind: MapKind, x: number, ev: Events): number {
  const inT = ev.tunnel && x > TUNNEL[0] && x < TUNNEL[1];
  const inC = ev.construction && x > CONSTR[0] - 8 && x < CONSTR[1] + 8;
  const inK = ev.trucks && x > TRUCKS[0] - 5 && x < TRUCKS[1] + 5;
  const inR = ev.repaint && x > 20 && x < 105;
  let c = kind === "grid" ? 0.74 : kind === "cloud" ? 0.93 : 0.86;
  if (inT) c = kind === "grid" ? 0.3 : kind === "cloud" ? 0.34 : 0.62;
  if (inC) c -= kind === "hd" ? 0.18 : kind === "grid" ? 0.12 : 0.06;
  if (inK) c -= kind === "cloud" ? 0.32 : kind === "grid" ? 0.14 : 0.04;
  if (inR && kind === "hd") c -= 0.5;
  return Math.max(0.05, Math.min(0.99, c));
}

const MEMORY: Record<MapKind, string> = { grid: "≈ 3 MB / km", cloud: "≈ 500 MB / km", hd: "≈ 0.2 MB / km (+ a layer to localize against)" };
const KNOWS: Record<MapKind, string[]> = {
  grid: ["Where walls and solid things are", "Free space to drive in"],
  cloud: ["Exact 3D shape of buildings, poles, trees", "Landmarks to match LiDAR against"],
  hd: ["Lanes and their direction", "Stop line, crosswalk, speed limit", "Who has right of way"],
};

function brokenKnowledge(kind: MapKind, x: number, ev: Events): string[] {
  const out: string[] = [];
  if (ev.construction && x > CONSTR[0] - 25 && x < CONSTR[1]) out.push(kind === "hd" ? "Map says the lane is open, but it is blocked" : "Barrier is new: not in the map, but LiDAR sees it live");
  if (ev.trucks && x > TRUCKS[0] - 10 && x < TRUCKS[1]) out.push(kind === "cloud" ? "Trucks hide the walls it matches against" : kind === "grid" ? "Trucks appear as new solid cells" : "Lanes still fine");
  if (ev.repaint && kind === "hd" && x > 20 && x < 105) out.push("Painted lanes moved: map lanes no longer match");
  if (ev.tunnel && x > TUNNEL[0] - 5 && x < TUNNEL[1]) out.push(kind === "hd" ? "Only lane lines to go on: sideways OK, along the road unsure" : "Smooth walls look the same everywhere: can't tell how far along");
  return out;
}

/* ---------------- missions ---------------- */
interface Mission {
  name: string;
  brief: string;
  check(sel: Set<MapKind>): { ok: boolean; why: string };
}
const MISSIONS: Mission[] = [
  {
    name: "Warehouse robot",
    brief: "Indoors, fixed shelves, no painted lanes or traffic rules, small area, cheap computer.",
    check: s =>
      s.has("hd")
        ? { ok: false, why: "There are no lanes or traffic rules indoors, so an HD map adds cost for nothing." }
        : s.has("grid")
          ? { ok: true, why: "A grid of shelves and walls is cheap and enough to localize and plan in a warehouse." }
          : { ok: false, why: "You need something to localize and plan against: a grid is the usual choice." },
  },
  {
    name: "Campus shuttle",
    brief: "Fixed route, slow, many pedestrians and crossings, must stop at the right places.",
    check: s =>
      s.has("cloud") && s.has("hd")
        ? { ok: true, why: "Point cloud for precise position, HD layer for crossings and stop points." }
        : !s.has("hd")
          ? { ok: false, why: "Without an HD layer it does not know where crossings and stop points are." }
          : { ok: false, why: "An HD map alone cannot localize precisely: add a point cloud (or grid) to match sensors against." },
  },
  {
    name: "City car",
    brief: "Fast, many lanes, traffic lights, rules and right of way, changing streets.",
    check: s =>
      s.has("hd") && s.has("cloud")
        ? { ok: true, why: "Lanes, rules and right of way from HD, precise position from the point cloud, live sensors for changes." }
        : { ok: false, why: "A city car needs both: lanes and rules (HD) and precise localization (point cloud)." },
  },
];

interface Scene {
  buildings: { x: number; w: number; top: boolean; d: number }[];
  poles: { x: number; top: boolean }[];
  cloud: { x: number; y: number }[];
}

function buildScene(rng: Rng): Scene {
  const buildings: Scene["buildings"] = [];
  for (const top of [true, false]) {
    let x = 0;
    while (x < LEN) {
      const w = rng.range(8, 18);
      if (x > TUNNEL[0] - 2 && x < TUNNEL[1]) {
        x += w;
        continue;
      }
      buildings.push({ x, w: w - rng.range(1, 3), top, d: rng.range(4, 7) });
      x += w;
    }
  }
  const poles: Scene["poles"] = [];
  for (let x = 6; x < LEN; x += rng.range(9, 15)) if (x < TUNNEL[0] || x > TUNNEL[1]) poles.push({ x, top: rng.next() < 0.5 });
  const cloud: Scene["cloud"] = [];
  for (const b of buildings) {
    const y = b.top ? 8 : -8;
    for (let i = 0; i < b.w * 5; i++) cloud.push({ x: b.x + rng.next() * b.w, y: y + (b.top ? 1 : -1) * rng.next() * 0.5 });
    for (let i = 0; i < 6; i++) cloud.push({ x: b.x + (i % 2 ? b.w : 0), y: y + (b.top ? 1 : -1) * rng.next() * b.d });
  }
  for (const p of poles) for (let i = 0; i < 10; i++) cloud.push({ x: p.x + rng.gauss() * 0.15, y: (p.top ? 6.6 : -6.6) + rng.gauss() * 0.15 });
  for (let x = TUNNEL[0]; x < TUNNEL[1]; x += 0.6) {
    cloud.push({ x, y: 7.2 + rng.gauss() * 0.05 });
    cloud.push({ x, y: -7.2 + rng.gauss() * 0.05 });
  }
  return { buildings, poles, cloud };
}

export default function MapFaceoff() {
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [running, setRunning] = useState(false);
  const [show, setShow] = useState<MapKind>("cloud");
  const [ev, setEv] = useState<Events>({ construction: false, trucks: false, repaint: false, tunnel: false });
  const [sel, setSel] = useState<Set<MapKind>[]>([new Set(), new Set(), new Set()]);
  const [why, setWhy] = useState<string[]>(["", "", ""]);
  const [results, setResults] = useState<({ ok: boolean; why: string } | null)[]>([null, null, null]);
  const [status, setStatus] = useState<ChallengeStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<number | null>(null);
  const scene = useRef<Scene>(buildScene(makeRng(seed)));
  const car = useRef({ x: 0, hist: { grid: [] as number[], cloud: [] as number[], hd: [] as number[] }, xs: [] as number[], tunnelSum: { grid: 0, cloud: 0, hd: 0, n: 0 } });
  const evRef = useRef(ev);
  evRef.current = ev;
  const { ref, view } = useCanvas();

  /* ---------------- model ---------------- */
  const advance = useCallback((dx: number) => {
    const c = car.current;
    if (c.x >= LEN) return;
    c.x = Math.min(LEN, c.x + dx);
    c.xs.push(c.x);
    for (const k of KINDS) c.hist[k].push(confidence(k, c.x, evRef.current));
    if (evRef.current.tunnel && c.x > TUNNEL[0] && c.x < TUNNEL[1]) {
      for (const k of KINDS) c.tunnelSum[k] += confidence(k, c.x, evRef.current);
      c.tunnelSum.n++;
    }
    if (c.x >= LEN) {
      setRunning(false);
      if (c.tunnelSum.n > 0) {
        const best = KINDS.reduce((a, b) => (c.tunnelSum[b] > c.tunnelSum[a] ? b : a));
        setOutcome(KINDS.indexOf(best));
      }
    }
  }, []);

  /* ---------------- drawing ---------------- */
  const draw = useCallback(() => {
    const v = view();
    if (!v) return;
    const { ctx, w, h } = v;
    const c = car.current;
    const e = evRef.current;
    const sc = scene.current;
    clear(ctx, w, h);
    const chartH = Math.min(160, h * 0.3);
    const top = 34;
    const sceneH = h - chartH - top - 14;
    const viewLen = Math.min(LEN, 70);
    const cam = Math.max(0, Math.min(LEN - viewLen, c.x - 18));
    const s = Math.min(w / viewLen, sceneH / 22);
    const midY = top + sceneH / 2;
    const X = (x: number) => (x - cam) * s;
    const Y = (y: number) => midY - y * s;

    text(ctx, `Showing: ${NAMES[show]}`, 14, 22, { size: 13, weight: 700, color: COLORS[show] });
    text(ctx, "teaching model, numbers are illustrative", w - 14, 22, { size: 11, color: C.muted, align: "right" });

    // live reality, faint (what the car's sensors see today)
    ctx.fillStyle = "#ecebe5";
    ctx.fillRect(0, Y(4), w, 8 * s);
    if (e.tunnel) {
      ctx.fillStyle = "rgba(17,17,17,0.12)";
      ctx.fillRect(X(TUNNEL[0]), Y(8), (TUNNEL[1] - TUNNEL[0]) * s, 16 * s);
    }

    if (show === "grid") {
      const cell = 1;
      ctx.fillStyle = "#3a3a3a";
      for (const b of sc.buildings) {
        for (let x = Math.floor(b.x); x < b.x + b.w; x += cell) {
          if (X(x) < -s || X(x) > w) continue;
          const y0 = b.top ? 8 : -8 - Math.round(b.d);
          ctx.fillRect(X(x), Y(y0 + Math.round(b.d)), cell * s - 1, Math.round(b.d) * s - 1);
        }
      }
      for (let x = TUNNEL[0]; x < TUNNEL[1]; x += cell) {
        ctx.fillRect(X(x), Y(8), cell * s - 1, s - 1);
        ctx.fillRect(X(x), Y(-7), cell * s - 1, s - 1);
      }
      for (const p of sc.poles) ctx.fillRect(X(Math.floor(p.x)), Y(p.top ? 7 : -6), s - 1, s - 1);
    } else if (show === "cloud") {
      ctx.fillStyle = "rgba(47,111,181,0.75)";
      for (const p of sc.cloud) {
        const px = X(p.x);
        if (px < 0 || px > w) continue;
        ctx.fillRect(px, Y(p.y), 2, 2);
      }
    } else {
      // HD map: lane lines, centrelines, stop line, crosswalk
      ctx.strokeStyle = C.gold;
      ctx.lineWidth = 2;
      for (const y of [4, -4]) {
        ctx.beginPath();
        ctx.moveTo(0, Y(y));
        ctx.lineTo(w, Y(y));
        ctx.stroke();
      }
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.moveTo(0, Y(0));
      ctx.lineTo(w, Y(0));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = C.goldDeep;
      for (let x = Math.ceil(cam / 10) * 10; x < cam + viewLen; x += 10) {
        text(ctx, "→", X(x), Y(-2) + 5, { size: 14, color: C.goldDeep, align: "center" });
        text(ctx, "←", X(x + 5), Y(2) + 5, { size: 14, color: C.goldDeep, align: "center" });
      }
      ctx.fillStyle = "rgba(201,162,39,0.25)";
      ctx.fillRect(X(CROSS - 2), Y(4), 4 * s, 8 * s);
      ctx.fillStyle = C.ink;
      ctx.fillRect(X(CROSS - 3.5), Y(0), 3, 4 * s);
      tag(ctx, "stop line", X(CROSS - 3.5), Y(-5), C.ink);
      tag(ctx, "crosswalk", X(CROSS), Y(5), C.goldDeep);
      tag(ctx, "30 km/h", X(cam + 6), Y(5.6), C.goldDeep);
    }

    // events drawn as live reality (red = differs from the map)
    if (e.construction) {
      ctx.fillStyle = C.red;
      for (let x = CONSTR[0]; x < CONSTR[1]; x += 1.6) ctx.fillRect(X(x), Y(-0.3), 0.8 * s, 3.8 * s);
      tag(ctx, "construction: lane closed", X((CONSTR[0] + CONSTR[1]) / 2), Y(-5), C.red);
    }
    if (e.trucks) {
      ctx.fillStyle = "rgba(196,69,58,0.75)";
      for (let x = TRUCKS[0]; x < TRUCKS[1]; x += 9) {
        roundRect(ctx, X(x), Y(7.2), 8 * s, 2.6 * s, 3);
        ctx.fill();
      }
      tag(ctx, "parked trucks", X((TRUCKS[0] + TRUCKS[1]) / 2), Y(8.6), C.red);
    }
    if (e.repaint) {
      ctx.strokeStyle = C.red;
      ctx.setLineDash([10, 8]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(X(20), Y(1.4));
      ctx.lineTo(X(105), Y(1.4));
      ctx.stroke();
      ctx.setLineDash([]);
      tag(ctx, "new paint: lanes moved", X(Math.max(cam + 12, 28)), Y(1.4) - 12, C.red);
    }
    if (e.tunnel) tag(ctx, "long tunnel", X((TUNNEL[0] + TUNNEL[1]) / 2), Y(9), C.ink);
    vehicle(ctx, X(c.x), Y(-2), 0, 4.5 * s, 2 * s, C.ink, C.gold);

    // confidence chart
    lineChart(
      ctx,
      10,
      h - chartH - 6,
      w - 20,
      chartH,
      KINDS.map(k => ({ data: car.current.hist[k], color: COLORS[k], label: NAMES[k] })),
      { title: "Localization confidence along the street", yMax: 1, xs: car.current.xs, xLabel: `${c.x.toFixed(0)} / ${LEN} m` },
    );
  }, [view, show]);

  useLoop(dt => {
    if (running) advance(dt * 12);
    draw();
  });

  const reset = (sd = seed) => {
    scene.current = buildScene(makeRng(sd));
    car.current = { x: 0, hist: { grid: [], cloud: [], hd: [] }, xs: [], tunnelSum: { grid: 0, cloud: 0, hd: 0, n: 0 } };
    setRunning(false);
    setOutcome(null);
  };

  const checkMissions = () => {
    const res = MISSIONS.map((ms, i) => {
      const r = ms.check(sel[i]);
      if (why[i].trim().split(/\s+/).filter(Boolean).length < 5) return { ok: false, why: "Write a short reason (at least 5 words). " + (r.ok ? "Your layers are right though!" : r.why) };
      return r;
    });
    setResults(res);
    const n = res.filter(r => r.ok).length;
    setStatus(n === 3 ? "pass" : "fail");
    setDetail(`${n} of 3 missions right`);
  };

  const c = car.current;
  return (
    <SimShell
      meta={META}
      running={running}
      onStart={() => {
        if (c.x >= LEN) reset();
        setRunning(true);
      }}
      startLabel="Drive"
      onPause={() => setRunning(false)}
      onStep={() => advance(5)}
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
      outcomeText={outcome === null ? undefined : "With smooth walls everywhere, LiDAR maps can't tell how far along the tunnel the car is. Lane lines still say where it is sideways."}
      readouts={KINDS.map(k => ({ label: `${NAMES[k]} confidence`, value: `${Math.round(confidence(k, c.x, ev) * 100)}%`, tone: k === show ? ("gold" as const) : undefined }))}
      math={
        <>
          <p>This page uses a hand-made teaching model, not measured data. Each map starts with a base confidence and loses some when reality stops matching it.</p>
          <p>Rough memory per km: grid {MEMORY.grid}, point cloud {MEMORY.cloud}, HD map {MEMORY.hd}.</p>
          <p>Real cars combine layers: a point cloud or grid to localize, an HD layer for rules, and live sensors for anything new.</p>
        </>
      }
    >
      <Group title="View">
        <Segmented value={show} onChange={setShow} options={KINDS.map(k => ({ value: k, label: NAMES[k] }))} />
        <div className="al-facts">
          <div><b>Knows:</b> {KNOWS[show].join(" · ")}</div>
          <div><b>Memory:</b> {MEMORY[show]}</div>
          {brokenKnowledge(show, c.x, ev).map(t => (
            <div key={t} className="al-warn">⚠ {t}</div>
          ))}
        </div>
      </Group>
      <Group title="Events">
        <Toggle label="Construction barrier" checked={ev.construction} onChange={v => setEv({ ...ev, construction: v })} />
        <Toggle label="Parked trucks" checked={ev.trucks} onChange={v => setEv({ ...ev, trucks: v })} />
        <Toggle label="Repainted lanes" checked={ev.repaint} onChange={v => setEv({ ...ev, repaint: v })} />
        <Toggle label="Long featureless tunnel" checked={ev.tunnel} onChange={v => setEv({ ...ev, tunnel: v })} />
      </Group>
      <Group title="Missions">
        {MISSIONS.map((ms, i) => (
          <div key={ms.name} className={`al-mission ${results[i] ? (results[i]!.ok ? "is-good" : "is-bad") : ""}`}>
            <b>{i + 1}. {ms.name}</b>
            <p>{ms.brief}</p>
            <div className="al-chips">
              {KINDS.map(k => (
                <button
                  key={k}
                  type="button"
                  className={sel[i].has(k) ? "is-on" : ""}
                  onClick={() => {
                    const next = sel.map(x => new Set(x));
                    if (next[i].has(k)) next[i].delete(k);
                    else next[i].add(k);
                    setSel(next);
                  }}
                >
                  {NAMES[k]}
                </button>
              ))}
            </div>
            <input className="al-input" value={why[i]} placeholder="Why these layers?" onChange={e => setWhy(why.map((x, j) => (j === i ? e.target.value : x)))} />
            {results[i] && <p className="al-note">{results[i]!.why}</p>}
          </div>
        ))}
        <Btn variant="gold" onClick={checkMissions}>Check my choices</Btn>
      </Group>
    </SimShell>
  );
}
