/**
 * The ink of the big line: what everything was worth, and beside it what a move of every price would make. Hairlines lie on whole dots, the scale goes in
 * round steps, and what nobody knows stays open. Nothing here works out an amount: it only says where one stands.
 */
import type { Dec, Point } from '../../plug.ts';
import { steps } from '../columns/chart.tsx';
import { dollars } from '../sheet/figures.ts';
import { REACH, dayWord, timeWord } from '../sheet/moment.ts';
import { movedWords } from './came.ts';
import { DOWN, UP, tint } from './tone.ts';

export const GAP = 46,
  TOP = 26,
  FOOT = 30;
const HOUR = 3_600_000,
  DAY = 24 * HOUR,
  MIN = 60_000;
/** Money that came or went, or a trade that ended. */
export type Mark =
  | { t: number; is: 'trade'; v: number }
  /** What went out is below zero. */
  | { t: number; is: 'money'; amount: Dec };
export interface Bend {
  move: number;
  change: number;
}
export interface Left {
  pts: readonly Point[];
  from: number;
  now: number;
  gut: number;
  /** Where now stands. */
  nowX: number;
  marks: readonly Mark[];
}
export interface Right {
  flat: readonly Bend[];
  bent: readonly Bend[] | null;
  stops: readonly { move: number; good: boolean }[];
  x0: number;
  x1: number;
  /** Where the words of its scale end. */ edge: number;
}

/** The same step through the whole picture. The last day is known every five minutes and the days before it every hour: side by side one would look nervous and the other calm. Its highest, its lowest and both sides of money that came or went always stay. */
export function even(all: readonly Point[], step: number): readonly Point[] {
  if (all.length < 3) return all;
  let hi = 0,
    lo = 0;
  all.forEach((p, i) => {
    if (p.v > all[hi]!.v) hi = i;
    if (p.v < all[lo]!.v) lo = i;
  });
  const out: Point[] = [];
  all.forEach((p, i) => {
    const a = all[i - 1],
      b = all[i + 1];
    if (!a || !b || p.gap || b.gap || i === hi || i === lo || p.t - a.t < 2 * MIN || b.t - p.t < 2 * MIN || p.t - out.at(-1)!.t >= step)
      out.push(p);
  });
  return out;
}
/** Where a day begins, or an hour, or a month, as close together as their words have room; and the finer ones between them without a word. */
export function times(ms: number, px: number, now: number): { words: { t: number; word: string }[]; fine: number[] } {
  const from = now - ms,
    words: { t: number; word: string }[] = [],
    fine: number[] = [],
    room = 64,
    back = (d: Date, step: () => void, put: (t: number) => void): void => {
      for (let n = 0; d.getTime() > from && n < 400; n++, step()) put(d.getTime());
    },
    d = new Date(now),
    f = new Date(now);
  if (ms < 1.5 * DAY) {
    const every = [1, 2, 3, 4, 6, 12].find((h) => (h * HOUR * px) / ms >= room) ?? 12;
    d.setMinutes(0, 0, 0);
    while (d.getHours() % every) d.setHours(d.getHours() - 1);
    back(
      d,
      () => d.setHours(d.getHours() - every),
      (t) => words.push({ t, word: timeWord(t) }),
    );
    f.setMinutes(0, 0, 0);
    back(
      f,
      () => f.setHours(f.getHours() - 1),
      (t) => fine.push(t),
    );
  } else {
    const days = Math.ceil((room * ms) / (px * DAY));
    d.setHours(0, 0, 0, 0);
    if (days > 20) {
      const months = Math.ceil(days / 30);
      d.setDate(1);
      back(
        d,
        () => d.setMonth(d.getMonth() - months),
        (t) => words.push({ t, word: dayWord(t) }),
      );
    } else
      back(
        d,
        () => d.setDate(d.getDate() - days),
        (t) => words.push({ t, word: dayWord(t) }),
      );
    if (ms < 9 * DAY) {
      f.setMinutes(0, 0, 0);
      while (f.getHours() % 6) f.setHours(f.getHours() - 1);
      back(
        f,
        () => f.setHours(f.getHours() - 6),
        (t) => fine.push(t),
      );
    } else if (ms < 200 * DAY) {
      f.setHours(0, 0, 0, 0);
      const by = ms < 45 * DAY ? 1 : 7;
      back(
        f,
        () => f.setDate(f.getDate() - by),
        (t) => fine.push(t),
      );
    } else {
      f.setHours(0, 0, 0, 0);
      f.setDate(1);
      back(
        f,
        () => f.setMonth(f.getMonth() - 1),
        (t) => fine.push(t),
      );
    }
  }
  return { words, fine };
}
/** The heights both sides share. The left goes from the lowest to the highest; the right has now at the same middle and a scale of its own. */
export interface Scale {
  lo: number;
  hi: number;
  y(v: number): number;
  far: number;
  mid: number;
  yr(v: number): number;
}
/** The least the picture covers, so that a quiet week doesn't look like a storm. */
const least = (total: number): number => Math.max(total * 0.012, 1);
/** How the scale is stepped, and whether its figures need their cents. */
const gridOf = (lo: number, hi: number, h: number): { grid: number[]; fine: boolean } => {
  const grid = steps(lo, hi, Math.max(2, Math.round((h - FOOT - TOP) / 30)));
  return { grid, fine: (grid[1] ?? 1) - (grid[0] ?? 0) < 1 };
};
/** The room the figures of the scale take at the left. A small sum is stepped in cents, and those are wider. */
export const gutOf = (most: number, total: number, h: number): number =>
  Math.ceil(dollars(most, gridOf(total, total + least(total), h).fine ? 2 : 0).length * 6.3) + 12;
/** `down`: how much lower the left begins, because a sentence stands over it. */
export function scaleOf(pts: readonly Point[], total: number, bends: readonly Bend[], h: number, down = 0): Scale {
  const bottom = h - FOOT;
  let lo = total,
    hi = total;
  for (const p of pts) {
    if (p.v < lo) lo = p.v;
    if (p.v > hi) hi = p.v;
  }
  const covers = least(total);
  if (hi - lo < covers) {
    const mid = (hi + lo) / 2;
    lo = mid - covers / 2;
    hi = mid + covers / 2;
  }
  const y = (v: number): number => TOP + down + (1 - (v - lo) / (hi - lo)) * (bottom - TOP - down - 20),
    far = Math.max(1, ...bends.map((x) => Math.abs(x.change))),
    mid = (TOP + bottom) / 2,
    room = (bottom - TOP) / 2 - 4;
  return { lo, hi, y, far, mid, yr: (v) => mid - (v / far) * room };
}

type G = CanvasRenderingContext2D;
interface Pen {
  g: G;
  k: number;
  h: number;
  hair: number;
  snap(v: number): number;
}
export const pen = (g: G, k: number, h: number): Pen => ({ g, k, h, hair: 1 / k, snap: (v) => Math.round(v * k) / k });
const dotted = (p: Pen, x0: number, x1: number, y: number): void => {
  const s = Math.max(1, Math.round(p.k)) / p.k,
    Y = p.snap(y);
  for (let x = p.snap(x0); x < x1; x += s * 4) p.g.fillRect(x, Y, Math.min(s, x1 - x), p.hair);
};
/** A mark on the line, with a dark ring, so that it reads on it. */
const bead = (p: Pen, x: number, y: number, r: number, color: string, hollow = false): void => {
  const { g } = p;
  g.beginPath();
  g.arc(x, y, r + 1.4, 0, 7);
  g.fillStyle = tint('g1');
  g.fill();
  g.beginPath();
  g.arc(x, y, hollow ? r - 0.5 : r, 0, 7);
  if (hollow) {
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.stroke();
  } else {
    g.fillStyle = color;
    g.fill();
  }
};

export function drawLeft(p: Pen, l: Left, s: Scale, total: number): void {
  const { g, h, hair, snap } = p,
    { pts, gut, nowX: then, now } = l,
    ms = now - l.from,
    bottom = h - FOOT,
    X = (t: number): number => gut + Math.max(0, 1 - (now - t) / ms) * (then - gut),
    end = then,
    base = s.y(total);
  // the scale and the hours
  const { grid, fine } = gridOf(s.lo, s.hi, h);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.font = '480 10.5px Glass, sans-serif';
  for (const v of grid) {
    const y = snap(s.y(v));
    g.fillStyle = tint('t3', 0.075);
    g.fillRect(gut, y, end - gut, hair);
    g.fillStyle = tint('t3', 0.44);
    g.fillText(dollars(v, fine ? 2 : 0), 0, y + 0.5);
  }
  g.textBaseline = 'alphabetic';
  g.font = '500 11px Glass, sans-serif';
  const at = times(ms, then - gut, now);
  g.fillStyle = tint('t3', 0.22);
  for (const t of at.fine) g.fillRect(snap(X(t)), bottom + 2, hair, 3);
  for (const { t, word } of at.words) {
    const x = snap(X(t));
    g.fillStyle = tint('t3', 0.075);
    g.fillRect(x, TOP - 8, hair, bottom - TOP + 10);
    g.fillStyle = tint('t3', 0.34);
    g.fillRect(x, bottom + 2, hair, 5);
    const half = g.measureText(word).width / 2;
    if (x - half < gut - 8 || x + half > then + GAP - 12) continue;
    g.fillStyle = tint('t3', 0.46);
    g.textAlign = 'center';
    g.fillText(word, x, h - 8);
  }
  g.textAlign = 'left';
  if (pts.length < 2) return;
  // where it stood when the span began
  g.fillStyle = tint('t3', 0.42);
  dotted(p, gut, end, s.y(pts[0]!.v));
  // what it was: one line for each stretch that is known
  const runs: (readonly [number, number])[][] = [[]];
  for (const q of pts) {
    if (q.gap) runs.push([]);
    runs.at(-1)!.push([X(q.t), s.y(q.v)]);
  }
  if (now - pts.at(-1)!.t < HOUR * 1.1) runs.at(-1)!.push([end, base]);
  const soft = g.createLinearGradient(0, TOP, 0, bottom);
  soft.addColorStop(0, tint('t3', 0.15));
  soft.addColorStop(1, tint('t3', 0));
  const ink = g.createLinearGradient(gut, 0, then, 0);
  ink.addColorStop(0, tint('t2', 0.72));
  ink.addColorStop(1, '#fff');
  for (const run of runs) {
    if (run.length < 2) continue;
    g.beginPath();
    run.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    const line = new Path2D();
    run.forEach(([x, y], i) => (i ? line.lineTo(x, y) : line.moveTo(x, y)));
    g.lineTo(run.at(-1)![0], bottom);
    g.lineTo(run[0]![0], bottom);
    g.closePath();
    g.fillStyle = soft;
    g.fill();
    g.strokeStyle = ink;
    g.lineWidth = 1.25;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.stroke(line);
  }
  const yAt = (t: number): number => {
    let a = pts[0]!,
      b = pts.at(-1)!;
    if (t >= b.t) return s.y(b.v);
    let i = 0,
      j = pts.length - 1;
    while (i < j) {
      const m = (i + j) >> 1;
      if (pts[m]!.t < t) i = m + 1;
      else j = m;
    }
    b = pts[i]!;
    a = pts[i - 1] ?? b;
    return s.y(a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1));
  };
  // the highest and the lowest, where they were
  let top = pts[0]!,
    low = pts[0]!;
  for (const q of pts) {
    if (q.v > top.v) top = q;
    if (q.v < low.v) low = q;
  }
  const extreme = (q: Point, up: boolean) => {
    const x = X(q.t),
      word = dollars(q.v, 0),
      wide = g.measureText(word).width,
      side = x < gut + 34 ? 'left' : x > then - 44 ? 'right' : 'center';
    const from = side === 'left' ? x : side === 'right' ? x - wide : x - wide / 2;
    return { x, y: s.y(q.v) + (up ? -8 : 15), word, side, from: from - 6, to: from + wide + 6 } as const;
  };
  const ends = top.v - low.v > 0.5 ? [extreme(top, true), extreme(low, false)] : [];
  // money that came or went is not a win, and it is written where it happened, beside the lowest value and never over it
  const taken = ends.filter(({ y }) => Math.abs(y - (bottom - 4)) < 13);
  const moved: { x: number; amount: Dec }[] = [];
  for (const m of l.marks) {
    if (m.is !== 'money' || m.t < l.from) continue;
    const x = snap(X(m.t)),
      y = yAt(m.t + 1);
    g.fillStyle = tint('t3', 0.3);
    for (let Y = snap(y) + 4; Y < bottom; Y += 5) g.fillRect(x, Y, hair, 2);
    bead(p, x + hair / 2, y, 2.2, tint('t2', 0.9), true);
    moved.push({ x, amount: m.amount });
  }
  g.textAlign = 'left';
  g.fillStyle = tint('t3', 0.55);
  for (const { said, from } of movedWords(moved, {
    gut,
    end: then,
    most: then + GAP,
    taken,
    wide: (word) => g.measureText(word).width,
  }))
    g.fillText(said, from, bottom - 4);
  // trades that ended: the ones that made or cost the most, as long as they have room
  const beads: number[] = [];
  for (const m of l.marks.flatMap((q) => (q.is === 'trade' && q.t >= l.from ? [q] : [])).sort((a, b) => Math.abs(b.v) - Math.abs(a.v))) {
    const x = X(m.t);
    if (beads.length > 27 || beads.some((q) => Math.abs(q - x) < 9)) continue;
    beads.push(x);
    bead(p, x, yAt(m.t), 1.9, m.v < 0 ? DOWN : UP);
  }
  g.fillStyle = tint('t2', 0.66);
  for (const { x, y, word, side } of ends) {
    g.textAlign = side;
    g.fillText(word, x, y);
  }
}

/** On a canvas nothing goes on by itself in the next line. */
export function wrapped(g: CanvasRenderingContext2D, text: string, most: number): readonly string[] {
  const out: string[] = [];
  for (const word of text.split(' ')) {
    const more = out.length ? `${out.at(-1)} ${word}` : word;
    if (out.length && g.measureText(more).width <= most) out[out.length - 1] = more;
    else out.push(word);
  }
  return out;
}
/**
 * The line in pieces that are each a gain or a loss from end to end, cut where it crosses zero: a gain is green and a loss red on every side of now. A
 * short gains when prices fall. `up` is null where nothing changes.
 */
export function gainsIn(list: readonly Bend[]): readonly { up: boolean | null; part: readonly Bend[] }[] {
  const out: { up: boolean | null; part: Bend[] }[] = [];
  const add = (up: boolean | null, a: Bend, b: Bend): void => {
    const last = out.at(-1);
    if (last && last.up === up) last.part.push(b);
    else out.push({ up, part: [a, b] });
  };
  for (let i = 1; i < list.length; i++) {
    const [a, b] = [list[i - 1]!, list[i]!];
    if (a.change * b.change < 0) {
      const zero = { move: a.move + ((b.move - a.move) * a.change) / (a.change - b.change), change: 0 };
      add(a.change > 0, a, zero);
      add(b.change > 0, zero, b);
    } else add(a.change || b.change ? (a.change || b.change) > 0 : null, a, b);
  }
  return out;
}
export function drawRight(p: Pen, r: Right, s: Scale): void {
  const { g, h, hair, snap } = p,
    { x0, x1 } = r,
    bottom = h - FOOT,
    X = (m: number): number => x0 + ((m + REACH) / (2 * REACH)) * (x1 - x0),
    mid = snap(s.mid),
    bent = r.bent ?? r.flat;
  // one percent, five percent, and the dollars in round steps
  for (let i = -20; i <= 20; i++) {
    g.fillStyle = tint('t3', i % 5 ? 0.22 : 0.4);
    g.fillRect(snap(X(i / 100)), bottom + 2, hair, i % 5 ? 3 : 5);
  }
  g.font = '500 11px Glass, sans-serif';
  g.textBaseline = 'alphabetic';
  g.fillStyle = tint('t3', 0.46);
  // The last figure is the width from which a word has room between the others.
  for (const [m, word, al, from] of [
    [-0.2, '−20%', 'left', 0],
    [-0.1, '−10%', 'center', 212],
    [0, 'as now', 'center', 116],
    [0.1, '+10%', 'center', 212],
    [0.2, '+20%', 'center', 0],
  ] as const) {
    if (x1 - x0 < from) continue;
    g.textAlign = al;
    g.fillText(word, X(m), h - 8);
  }
  if (s.far < 1.5) {
    // No dollar labels on a flat line. Both sentences can use that space, and the last line must clear the ticks.
    const width = r.edge - x0 - 2,
      above = wrapped(g, 'Dollars stand still, whatever prices do.', width),
      below = wrapped(g, 'Buy a coin to see how price moves affect you.', width),
      leading = bottom - mid < 30 ? 12 : 15,
      first = Math.max(TOP, mid - 12 - (above.length - 1) * leading),
      next = Math.min(mid + 22, bottom - 4 - (below.length - 1) * leading);
    g.fillStyle = tint('t3', 0.26);
    g.fillRect(x0, mid, x1 - x0, hair);
    g.textAlign = 'left';
    g.fillStyle = tint('t3', 0.58);
    above.forEach((line, i) => g.fillText(line, x0, first + i * leading));
    below.forEach((line, i) => g.fillText(line, x0, next + i * leading));
    return;
  }
  g.font = '480 10.5px Glass, sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'right';
  for (const v of steps(-s.far, s.far, Math.max(2, Math.round((bottom - TOP) / 30)))) {
    const y = snap(s.yr(v)),
      none = Math.abs(v) < s.far * 1e-6;
    g.fillStyle = tint('t3', none ? 0.26 : 0.075);
    g.fillRect(x0, y, x1 - x0, hair);
    g.fillStyle = tint('t3', 0.44);
    g.fillText(none ? '$0' : dollars(v, 0, true), r.edge, y + 0.5);
  }
  g.textBaseline = 'alphabetic';
  const run = (list: readonly Bend[]): void => {
    g.beginPath();
    list.forEach((q, i) => (i ? g.lineTo(X(q.move), s.yr(q.change)) : g.moveTo(X(q.move), s.yr(q.change))));
  };
  if (r.bent) {
    g.save();
    g.setLineDash([1.5, 4]);
    g.lineCap = 'round';
    g.strokeStyle = tint('t2', 0.55);
    g.lineWidth = 1.2;
    run(r.flat);
    g.stroke();
    g.restore();
  }
  for (const { up, part } of gainsIn(bent)) {
    const col = up === null ? tint('t2', 0.55) : up ? UP : DOWN;
    if (up !== null) {
      const f = g.createLinearGradient(0, up ? TOP : bottom, 0, mid);
      f.addColorStop(0, `${col}${up ? '30' : '18'}`);
      f.addColorStop(1, `${col}00`);
      run(part);
      g.lineTo(X(part.at(-1)!.move), mid);
      g.lineTo(X(part[0]!.move), mid);
      g.closePath();
      g.fillStyle = f;
      g.fill();
    }
    run(part);
    g.strokeStyle = col;
    g.lineWidth = 1.25;
    g.lineJoin = 'round';
    g.stroke();
  }
  // where something ends by itself: on the line, at the very move that reaches it
  const y = (m: number): number => {
    let b = bent.findIndex((q) => q.move >= m);
    if (b <= 0) b = b ? bent.length - 1 : 1;
    const a = bent[b - 1]!,
      c = bent[b]!;
    return s.yr(a.change + ((c.change - a.change) * (m - a.move)) / (c.move - a.move || 1));
  };
  for (const q of r.stops) bead(p, X(q.move), y(q.move), 1.9, q.good ? UP : DOWN);
  g.font = '500 11px Glass, sans-serif';
  // A stop can leave the line flat all the way to the edge. Place each amount clear of the whole stretch under it.
  const label = (end: Bend, left: boolean) => {
    const word = dollars(end.change, 0, true),
      x = left ? x0 + 4 : x1 - 4,
      width = g.measureText(word).width + 8,
      under = bent.filter((q) => Math.abs(X(q.move) - X(end.move)) <= width).map((q) => s.yr(q.change));
    const above = Math.min(...under) - 7,
      below = Math.max(...under) + 15;
    const at = above >= TOP + 9 && (end.change <= 0 || below > bottom - 2) ? above : Math.min(bottom - 2, below);
    g.fillStyle = end.change < 0 ? DOWN : UP;
    g.textAlign = left ? 'left' : 'right';
    // A very steep move or a second, dotted scenario can pass through both candidate positions.
    g.strokeStyle = tint('g1');
    g.lineWidth = 3;
    g.strokeText(word, x, at);
    g.fillText(word, x, at);
  };
  label(bent[0]!, true);
  label(bent.at(-1)!, false);
}

/** Where the words beside the hand begin: on their side while there is room for all of them, else on the other one, and never outside the picture. */
export function besideOf(x: number, wide: number, w: number, side: 'left' | 'right'): number {
  const right = x + 14,
    left = x - 14 - wide,
    fits = { left: left >= 0, right: right + wide <= w },
    to = fits[side] ? side : side === 'left' ? 'right' : 'left';
  if (fits[to]) return to === 'left' ? left : right;
  return Math.max(0, Math.min(right, w - wide));
}
