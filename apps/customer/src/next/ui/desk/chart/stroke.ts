/**
 * A line drawn by hand. It is kept as the box around it (two spots, as of any other drawing) and one short string: where each of its points lies in that
 * box, in 4096 steps each way. So whoever moves the box, an app from before too, moves the whole of it.
 */
import type { Drawing, P, Paper, Spot } from './drawings.ts';

/** No longer than this, however long somebody draws. Each point takes four letters. */
export const MOST = 150;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
  STEPS = 4095;
const two = (share: number): string => {
  const n = Math.round(Math.max(0, Math.min(1, share)) * STEPS);
  return LETTERS.charAt(n >> 6) + LETTERS.charAt(n & 63);
};

/** How far a point lies from the piece between two others. */
const off = ([x, y]: P, a: P, b: P): number => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]],
    far = dx * dx + dy * dy,
    k = far ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / far)) : 0;
  return Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy);
};
/** Which points are enough, so that none of the others lies further than `near` from the line through them. */
function enough(all: readonly P[], near: number): number[] {
  const keeps = new Set([0, all.length - 1]),
    open: [number, number][] = [[0, all.length - 1]];
  for (let piece = open.pop(); piece; piece = open.pop()) {
    const [from, to] = piece;
    let worst = near,
      at = 0;
    for (let i = from + 1; i < to; i++) {
      const d = off(all[i] as P, all[from] as P, all[to] as P);
      if (d > worst) [worst, at] = [d, i];
    }
    if (!at) continue;
    keeps.add(at);
    open.push([from, at], [at, to]);
  }
  return [...keeps].sort((a, b) => a - b);
}
/** What is kept of a line that went through these spots, which stand at `seen` on the screen. Null: it went nowhere. */
export function stroked(all: readonly Spot[], seen: readonly P[]): Pick<Drawing, 'at' | 'run'> | null {
  const first = seen[0];
  if (!first || !seen.some(([x, y]) => Math.hypot(x - first[0], y - first[1]) > 3)) return null;
  let near = 0.6,
    which = enough(seen, near);
  while (which.length > MOST) which = enough(seen, (near *= 1.3));
  const its = which.map((i) => all[i] as Spot),
    ts = its.map((a) => a.t),
    ps = its.map((a) => a.p),
    [t0, t1] = [Math.floor(Math.min(...ts)), Math.ceil(Math.max(...ts))],
    [p0, p1] = [Math.min(...ps), Math.max(...ps)];
  return {
    at: [
      { t: t0, p: Number(p0.toPrecision(12)) },
      { t: t1, p: Number(p1.toPrecision(12)) },
    ],
    run: its.map(({ t, p }) => two(t1 > t0 ? (t - t0) / (t1 - t0) : 0) + two(p1 > p0 ? (p - p0) / (p1 - p0) : 0)).join(''),
  };
}

const read = new WeakMap<Drawing, Float64Array>();
/** Its points as shares of the box: across, up, across, up. */
function shares(d: Drawing, run: string): Float64Array {
  const known = read.get(d);
  if (known) return known;
  const all = new Float64Array(Math.floor(run.length / 4) * 2);
  for (let i = 0; i < all.length; i++)
    all[i] = (Math.max(0, LETTERS.indexOf(run.charAt(2 * i))) * 64 + Math.max(0, LETTERS.indexOf(run.charAt(2 * i + 1)))) / STEPS;
  read.set(d, all);
  return all;
}
/** Where it runs on the screen. While it is drawn it is its spots. */
export function strokeOn(d: Drawing, s: Pick<Paper, 'x' | 'y'>): P[] {
  const [a, b] = d.at;
  if (!d.run || !a || !b) return d.at.map(({ t, p }) => [s.x(t), s.y(p)]);
  const its = shares(d, d.run),
    out: P[] = [];
  for (let i = 0; i < its.length; i += 2)
    out.push([s.x(a.t + (b.t - a.t) * (its[i] as number)), s.y(a.p + (b.p - a.p) * (its[i + 1] as number))]);
  return out;
}
/** Whether any of it can lie in this part of the screen. Asked before its points are worked out: most strokes stand somewhere else. */
export function strokeIn(d: Drawing, s: Pick<Paper, 'x' | 'y'>, x0: number, y0: number, x1: number, y1: number): boolean {
  const [a, b] = d.at;
  if (!d.run || !a || !b) return true;
  const [ax, bx, ay, by] = [s.x(a.t), s.x(b.t), s.y(a.p), s.y(b.p)];
  return Math.max(ax, bx) >= x0 && Math.min(ax, bx) <= x1 && Math.max(ay, by) >= y0 && Math.min(ay, by) <= y1;
}
