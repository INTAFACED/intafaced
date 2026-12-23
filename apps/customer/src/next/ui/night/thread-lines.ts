/**
 * Where each night runs on the picture: from now on the left to the hour the person comes back on the right. Each knot is the account
 * at a whole hour. The curves between them add no price and no turn of their own.
 */
import { chartValue } from '../../../shared/chart-value';
import type { NightEvent, Nights, OneNight } from '../../night/answer';

export type XY = readonly [x: number, y: number];

export interface Frame {
  W: number;
  H: number;
  small: boolean;
  left: number;
  right: number;
  bottom: number;
  most: number;
  least: number;
  x(hour: number): number;
  y(value: number): number;
}
export interface Thread {
  night: OneNight;
  line: Path2D;
  knots: readonly XY[];
  /** Close together, to find the one that is nearest to a finger. */
  along: readonly XY[];
  /** Somewhere inside its hour. */
  deepest: XY;
  end: number;
  /** −1 to 1: how it ended, against the worst and the best of them. */
  share: number;
}

const SMALL = 540;
export function frameOf(nights: Nights, [W, H]: XY): Frame {
  const small = W < SMALL;
  const left = small ? 25 : 29;
  const right = W - (small ? 93 : 127);
  const top = 17;
  const bottom = H - 48;
  const all = nights.nights.flatMap(({ path, low }) => [...path, chartValue(low.value)]);
  const most = Math.max(0, ...nights.nights.flatMap(({ path }) => path));
  const least = Math.min(0, ...all);
  const flat = most === least;
  return {
    W,
    H,
    small,
    left,
    right,
    bottom,
    most,
    least,
    x: (hour) => left + ((right - left) * hour) / nights.hours,
    y: (value) => (flat ? (top + bottom) / 2 : top + ((most - value) * (bottom - top)) / (most - least)),
  };
}

/** Curves that never swing past their knots: a turn leans neither way. */
function leans(knots: readonly XY[]): number[] {
  const steps = knots.map(([, y], i) => (knots[i + 1]?.[1] ?? y) - y);
  return steps.map((step, i) => {
    if (i === 0) return step;
    const before = steps[i - 1]!;
    if (i === steps.length - 1) return before;
    return step * before > 0 ? (2 * step * before) / (step + before) : 0;
  });
}
const BETWEEN = 32;
function curve(knots: readonly XY[]): { line: Path2D; along: XY[] } {
  const lean = leans(knots);
  const line = new Path2D();
  const along: XY[] = [];
  line.moveTo(...knots[0]!);
  for (let i = 0; i + 1 < knots.length; i++) {
    const [x0, a] = knots[i]!;
    const [x1, b] = knots[i + 1]!;
    const third = (x1 - x0) / 3;
    const c = a + lean[i]! * 0.16 + (b - a) * 0.17333;
    const d = b - lean[i + 1]! * 0.16 - (b - a) * 0.17333;
    line.bezierCurveTo(x0 + third, c, x1 - third, d, x1, b);
    for (let j = 0; j <= BETWEEN; j++) {
      const t = j / BETWEEN;
      const u = 1 - t;
      along.push([x0 + (x1 - x0) * t, u ** 3 * a + 3 * t * u * u * c + 3 * t * t * u * d + t ** 3 * b]);
    }
  }
  return { line, along };
}

export function threadsOf({ nights }: Nights, frame: Frame): Thread[] {
  return nights.map((night) => {
    const lived = night.path.slice(0, night.cut === null ? undefined : night.cut + 1);
    const knots = [0, ...lived].map((value, hour): XY => [frame.x(hour), frame.y(value)]);
    const end = chartValue(night.end);
    return {
      night,
      ...curve(knots),
      knots,
      deepest: [frame.x(night.low.hour + 0.5), frame.y(chartValue(night.low.value))],
      end,
      share: end / (end > 0 ? frame.most || 1 : -frame.least || 1),
    };
  });
}

/** The way down and up again inside one hour is worth a line of its own. */
export function dips({ night, knots, deepest }: Thread): boolean {
  const before = knots[night.low.hour];
  const after = knots[night.low.hour + 1];
  return before !== undefined && after !== undefined && deepest[1] > Math.max(before[1], after[1]) + 6;
}
/** A ring stands where the account was when it rang, on the way to the low of that hour, and not where the hour ended. */
export function placeOf(thread: Thread, event: NightEvent, frame: Frame): XY | null {
  const before = thread.knots[event.hour];
  const after = thread.knots[event.hour + 1];
  if (before === undefined || after === undefined) return null;
  if (event.what !== 'ring' || thread.night.low.hour !== event.hour || !dips(thread)) return after;
  const { deepest } = thread;
  const part = clamp((frame.y(event.value) - before[1]) / (deepest[1] - before[1]), 0, 1);
  return [before[0] + part * (deepest[0] - before[0]), before[1] + part * (deepest[1] - before[1])];
}
export const clamp = (n: number, least: number, most: number): number => Math.max(least, Math.min(n, most));

/** The night that runs nearest to this point, and in which of its hours. */
export function nearest(threads: readonly Thread[], [x, y]: XY, within: number): { day: number; hour: number } | null {
  let best = within * within;
  let found: { day: number; hour: number } | null = null;
  for (const { night, along, knots } of threads) {
    const [first, second] = knots;
    if (first === undefined || second === undefined) continue;
    for (const [px, py] of along) {
      const off = (x - px) ** 2 + (y - py) ** 2;
      if (off >= best) continue;
      best = off;
      found = { day: night.day, hour: Math.round((x - first[0]) / (second[0] - first[0])) };
    }
  }
  return found;
}
