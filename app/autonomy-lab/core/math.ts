/* Small geometry helpers shared by the simulations. */

export interface Vec {
  x: number;
  y: number;
}
export interface Pose extends Vec {
  th: number;
}
export interface Seg {
  a: Vec;
  b: Vec;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const hypot = Math.hypot;
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const deg = (r: number) => (r * 180) / Math.PI;
export const rad = (d: number) => (d * Math.PI) / 180;

/** Wrap an angle to (-PI, PI]. */
export function wrap(a: number) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

/** Rotate a vector by angle th. */
export function rot(v: Vec, th: number): Vec {
  const c = Math.cos(th);
  const s = Math.sin(th);
  return { x: c * v.x - s * v.y, y: s * v.x + c * v.y };
}

/** Express a world point in the frame of pose p (x forward, y left). */
export function toLocal(p: Pose, w: Vec): Vec {
  return rot({ x: w.x - p.x, y: w.y - p.y }, -p.th);
}

/** Express a local point (in pose p's frame) in world coordinates. */
export function toWorld(p: Pose, l: Vec): Vec {
  const r = rot(l, p.th);
  return { x: p.x + r.x, y: p.y + r.y };
}

/** Distance along a ray (origin o, unit direction d) to segment s, or Infinity. */
export function raySeg(ox: number, oy: number, dx: number, dy: number, s: Seg): number {
  const ex = s.b.x - s.a.x;
  const ey = s.b.y - s.a.y;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-12) return Infinity;
  const ax = s.a.x - ox;
  const ay = s.a.y - oy;
  const t = (ax * ey - ay * ex) / den;
  const u = (ax * dy - ay * dx) / den;
  if (t >= 0 && u >= 0 && u <= 1) return t;
  return Infinity;
}

/** Cast a ray against many segments, return the nearest hit distance (capped). */
export function castRay(o: Vec, ang: number, segs: Seg[], maxR: number): number {
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  let best = maxR;
  for (let i = 0; i < segs.length; i++) {
    const t = raySeg(o.x, o.y, dx, dy, segs[i]);
    if (t < best) best = t;
  }
  return best;
}

/** Shortest distance from point p to segment s. */
export function pointSegDist(p: Vec, s: Seg): number {
  const ex = s.b.x - s.a.x;
  const ey = s.b.y - s.a.y;
  const l2 = ex * ex + ey * ey;
  let t = l2 === 0 ? 0 : ((p.x - s.a.x) * ex + (p.y - s.a.y) * ey) / l2;
  t = clamp(t, 0, 1);
  return Math.hypot(p.x - (s.a.x + t * ex), p.y - (s.a.y + t * ey));
}

/** Four wall segments of an axis-aligned rectangle. */
export function rectSegs(x: number, y: number, w: number, h: number): Seg[] {
  const p = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  return [0, 1, 2, 3].map(i => ({ a: p[i], b: p[(i + 1) % 4] }));
}

export function mean(a: number[]) {
  return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
}

export function gaussPdf(x: number, mu: number, sigma: number) {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI));
}
