/* Canvas drawing helpers and the lab palette (light theme). */

import type { WorldView } from "./hooks";

export const C = {
  ivory: "#fbf8ef",
  paper: "#ffffff",
  ink: "#111111",
  muted: "#5f5f5f",
  faint: "#a9a9a6",
  silver: "#d9d9d5",
  silverDark: "#b9b9b4",
  grid: "rgba(17,17,17,0.07)",
  gridStrong: "rgba(17,17,17,0.16)",
  gold: "#c9a227",
  goldDeep: "#8f7016",
  goldSoft: "rgba(201,162,39,0.18)",
  red: "#c4453a",
  redSoft: "rgba(196,69,58,0.16)",
  green: "#2f8f4e",
  greenSoft: "rgba(47,143,78,0.16)",
  blue: "#2f6fb5",
  blueSoft: "rgba(47,111,181,0.16)",
};

export const FONT = "Roboto, system-ui, sans-serif";

export function clear(ctx: CanvasRenderingContext2D, w: number, h: number, color = C.ivory) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
}

export function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  opts: { size?: number; color?: string; align?: CanvasTextAlign; weight?: number; base?: CanvasTextBaseline } = {},
) {
  ctx.font = `${opts.weight ?? 400} ${opts.size ?? 12}px ${FONT}`;
  ctx.fillStyle = opts.color ?? C.ink;
  ctx.textAlign = opts.align ?? "left";
  ctx.textBaseline = opts.base ?? "alphabetic";
  ctx.fillText(s, x, y);
}

/** Label with a white pill behind it so it reads over busy drawings. */
export function tag(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, color = C.ink, bg = "rgba(255,255,255,0.9)") {
  ctx.font = `500 11px ${FONT}`;
  const w = ctx.measureText(s).width + 10;
  ctx.fillStyle = bg;
  roundRect(ctx, x - w / 2, y - 9, w, 18, 9);
  ctx.fill();
  text(ctx, s, x, y + 4, { size: 11, color, align: "center", weight: 500 });
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Metre grid in world coordinates. */
export function worldGrid(
  ctx: CanvasRenderingContext2D,
  v: WorldView,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  step = 1,
  strongEvery = 5,
) {
  ctx.lineWidth = 1;
  for (let x = Math.ceil(minX / step) * step; x <= maxX + 1e-9; x += step) {
    const a = v.px(x, minY);
    const b = v.px(x, maxY);
    ctx.strokeStyle = Math.round(x / step) % strongEvery === 0 ? C.gridStrong : C.grid;
    ctx.beginPath();
    ctx.moveTo(Math.round(a.x) + 0.5, a.y);
    ctx.lineTo(Math.round(b.x) + 0.5, b.y);
    ctx.stroke();
  }
  for (let y = Math.ceil(minY / step) * step; y <= maxY + 1e-9; y += step) {
    const a = v.px(minX, y);
    const b = v.px(maxX, y);
    ctx.strokeStyle = Math.round(y / step) % strongEvery === 0 ? C.gridStrong : C.grid;
    ctx.beginPath();
    ctx.moveTo(a.x, Math.round(a.y) + 0.5);
    ctx.lineTo(b.x, Math.round(b.y) + 0.5);
    ctx.stroke();
  }
}

export function arrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width = 2,
  head = 8,
  dash: number[] = [],
) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - Math.cos(a) * head * 0.6, y2 - Math.sin(a) * head * 0.6);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(a - 0.4), y2 - head * Math.sin(a - 0.4));
  ctx.lineTo(x2 - head * Math.cos(a + 0.4), y2 - head * Math.sin(a + 0.4));
  ctx.closePath();
  ctx.fill();
}

/**
 * Top-down car/robot body. (x, y) in pixels, th is the WORLD heading
 * (counter-clockwise, y up), so we negate it for the y-down canvas.
 */
export function vehicle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  th: number,
  len: number,
  wid: number,
  fill = C.ink,
  accent = C.gold,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-th);
  ctx.fillStyle = fill;
  roundRect(ctx, -len / 2, -wid / 2, len, wid, Math.min(len, wid) * 0.22);
  ctx.fill();
  // windscreen / nose marker shows the heading
  ctx.fillStyle = accent;
  roundRect(ctx, len * 0.18, -wid * 0.36, len * 0.18, wid * 0.72, 2);
  ctx.fill();
  ctx.restore();
}

export function robotDisc(ctx: CanvasRenderingContext2D, x: number, y: number, th: number, r: number, fill = C.ink, accent = C.gold) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(2, r * 0.25);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(-th) * r, y + Math.sin(-th) * r);
  ctx.stroke();
}

export interface Series {
  data: number[];
  color: string;
  label?: string;
  dash?: number[];
}

/** Simple line chart in a pixel box. xs optional (defaults to index). */
export function lineChart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  series: Series[],
  opts: { title?: string; yMax?: number; yLabel?: string; xLabel?: string; threshold?: number; xs?: number[] } = {},
) {
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = C.silver;
  ctx.lineWidth = 1;
  ctx.stroke();
  const pl = 34;
  const pr = 10;
  const pt = opts.title ? 22 : 10;
  const pb = 20;
  const iw = w - pl - pr;
  const ih = h - pt - pb;
  if (opts.title) text(ctx, opts.title, x + 10, y + 15, { size: 11, weight: 500, color: C.muted });
  let maxV = opts.yMax ?? 0;
  let n = 0;
  for (const s of series) {
    n = Math.max(n, s.data.length);
    if (opts.yMax === undefined) for (const v of s.data) if (isFinite(v)) maxV = Math.max(maxV, v);
  }
  if (opts.threshold !== undefined && opts.yMax === undefined) maxV = Math.max(maxV, opts.threshold * 1.2);
  if (maxV <= 0) maxV = 1;
  const xs = opts.xs;
  const xMax = xs && xs.length ? Math.max(1e-6, xs[xs.length - 1]) : Math.max(1, n - 1);
  const px = (i: number) => x + pl + ((xs ? xs[i] : i) / xMax) * iw;
  const py = (v: number) => y + pt + ih - (Math.min(v, maxV) / maxV) * ih;
  // axes
  ctx.strokeStyle = C.silverDark;
  ctx.beginPath();
  ctx.moveTo(x + pl, y + pt);
  ctx.lineTo(x + pl, y + pt + ih);
  ctx.lineTo(x + pl + iw, y + pt + ih);
  ctx.stroke();
  text(ctx, maxV.toFixed(maxV < 10 ? 1 : 0), x + pl - 4, y + pt + 8, { size: 10, color: C.muted, align: "right" });
  text(ctx, "0", x + pl - 4, y + pt + ih, { size: 10, color: C.muted, align: "right" });
  if (opts.yLabel) text(ctx, opts.yLabel, x + pl + 4, y + pt + 9, { size: 10, color: C.faint });
  if (opts.xLabel) text(ctx, opts.xLabel, x + pl + iw, y + h - 6, { size: 10, color: C.faint, align: "right" });
  if (opts.threshold !== undefined) {
    ctx.strokeStyle = C.red;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x + pl, py(opts.threshold));
    ctx.lineTo(x + pl + iw, py(opts.threshold));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const s of series) {
    if (s.data.length < 2) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.setLineDash(s.dash ?? []);
    ctx.beginPath();
    s.data.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v))));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  let lx = x + w - pr;
  for (let i = series.length - 1; i >= 0; i--) {
    const s = series[i];
    if (!s.label) continue;
    ctx.font = `400 10px ${FONT}`;
    const tw = ctx.measureText(s.label).width;
    lx -= tw;
    text(ctx, s.label, lx, y + 15, { size: 10, color: C.muted });
    ctx.fillStyle = s.color;
    ctx.fillRect(lx - 12, y + 10, 8, 3);
    lx -= 20;
  }
}
