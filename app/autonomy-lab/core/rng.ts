/* Seeded random numbers so a whole class sees exactly the same run.
   mulberry32 is tiny, fast and good enough for teaching simulations. */

export interface Rng {
  /** uniform in [0, 1) */
  next(): number;
  /** uniform in [a, b) */
  range(a: number, b: number): number;
  /** integer in [a, b] */
  int(a: number, b: number): number;
  /** normally distributed, mean 0, std 1 (Box-Muller) */
  gauss(): number;
  /** pick one element */
  pick<T>(arr: readonly T[]): T;
}

export function makeRng(seed: number): Rng {
  let s = seed >>> 0;
  let spare: number | null = null;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => Math.floor(a + (b - a + 1) * next()),
    gauss: () => {
      if (spare !== null) {
        const v = spare;
        spare = null;
        return v;
      }
      let u = 0;
      let v = 0;
      while (u === 0) u = next();
      while (v === 0) v = next();
      const r = Math.sqrt(-2 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    },
    pick: arr => arr[Math.floor(next() * arr.length)],
  };
  return rng;
}

/** Short, readable seed a teacher can read out loud. */
export function newSeed(): number {
  return 1000 + Math.floor(Math.random() * 9000);
}

export const DEFAULT_SEED = 2026;
