/** Where each market stands on the heatmap, and what all of them say together. Statistics to draw by, never an amount somebody trades with, so plain numbers. */
import type { Market, MarketId } from '../../../plug';
import { toPixel } from '../../../base/dec';
import type { Row } from './scanner';

export const SECTIONS = ['crypto', 'stock', 'index', 'macro'] as const;
export type Section = (typeof SECTIONS)[number];
const OF: Record<Market['group'], Section> = {
  crypto: 'crypto',
  stock: 'stock',
  index: 'index',
  metal: 'macro',
  commodity: 'macro',
  currency: 'macro',
};
export const sectionOf = (group: Market['group']): Section => OF[group];

/** What must have been traded in 24 hours, in dollars: under it a single order makes a move. */
export const LIQUID = 1e6;
export const volumeOf = (row: Pick<Row, 'volume'>): number => {
  const v = toPixel(row.volume ?? '0');
  return Number.isFinite(v) && v > 0 ? v : 0;
};
/** The busiest first. */
export const liquid = (rows: readonly Row[]): Row[] =>
  rows
    .map((row) => ({ row, v: volumeOf(row) }))
    .filter((one) => one.v >= LIQUID)
    .sort((a, b) => b.v - a.v)
    .map((one) => one.row);

// ---------------------------------------------------------------- breadth

/** Under half a hundredth of a percent it is written as 0.00 %, so it counts as flat. */
const FLAT = 0.00005;
export type Way = 'up' | 'down' | 'flat';
export const wayOf = (v: number): Way => (v >= FLAT ? 'up' : v <= -FLAT ? 'down' : 'flat');
export interface Breadth {
  up: number;
  down: number;
  flat: number;
  /** Markets whose move isn't known. They count nowhere else. */
  unknown: number;
  middle: number | null;
  /** How much of the volume stands in markets that went up, from 0 to 1. */
  share: number | null;
  best: Row | null;
  worst: Row | null;
}
export function breadthOf(rows: readonly Row[], valueOf: (row: Row) => number | null): Breadth {
  const all: { row: Row; v: number }[] = [],
    count = { up: 0, down: 0, flat: 0 };
  let traded = 0,
    rising = 0;
  for (const row of rows) {
    const v = valueOf(row);
    if (v === null || !Number.isFinite(v)) continue;
    const way = wayOf(v),
      volume = volumeOf(row);
    all.push({ row, v });
    count[way]++;
    traded += volume;
    if (way === 'up') rising += volume;
  }
  all.sort((a, b) => a.v - b.v);
  const half = all.length >> 1,
    first = all[0],
    last = all.at(-1);
  return {
    ...count,
    unknown: rows.length - all.length,
    middle: !all.length ? null : all.length % 2 ? all[half]!.v : (all[half - 1]!.v + all[half]!.v) / 2,
    share: traded > 0 ? rising / traded : null,
    best: last && wayOf(last.v) === 'up' ? last.row : null,
    worst: first && wayOf(first.v) === 'down' ? first.row : null,
  };
}

/** The move at which a cell has its full colour, by the hours it covers. */
const FULL = { 1: 0.02, 4: 0.035, 24: 0.07 } as const;
export const STEPS = 8;
/** "3" of 8. The square root keeps an ordinary move apart from none, and whole steps spare the page a new colour for every price. */
export function depthOf(v: number, span: keyof typeof FULL): number {
  if (wayOf(v) === 'flat') return 0;
  return Math.max(1, Math.min(STEPS, Math.round(Math.sqrt(Math.abs(v) / FULL[span]) * STEPS)));
}

// ---------------------------------------------------------------- places

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Shares of `box` as square as they go (a squarified treemap), in whole pixels and without a gap. `weights` are above zero, the largest first. */
export function tiles(weights: readonly number[], box: Rect): Rect[] {
  const total = weights.reduce((a, b) => a + b, 0),
    out: Rect[] = [];
  if (!(total > 0) || box.w <= 0 || box.h <= 0) return weights.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
  const scale = (box.w * box.h) / total,
    areas = weights.map((one) => one * scale);
  let { x, y, w, h } = box,
    i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    let sum = 0,
      least = Infinity,
      most = 0,
      worst = Infinity,
      n = 0;
    while (i + n < areas.length) {
      const a = areas[i + n]!,
        s = sum + a,
        lo = Math.min(least, a),
        hi = Math.max(most, a),
        next = Math.max((side * side * hi) / (s * s), (s * s) / (side * side * lo));
      if (n && next > worst) break;
      [sum, least, most, worst] = [s, lo, hi, next];
      n++;
    }
    const thick = sum / side;
    let along = 0;
    for (let k = 0; k < n; k++) {
      const long = areas[i + k]! / thick;
      out.push(w >= h ? { x, y: y + along, w: thick, h: long } : { x: x + along, y, w: long, h: thick });
      along += long;
    }
    if (w >= h) {
      x += thick;
      w = Math.max(1e-6, w - thick);
    } else {
      y += thick;
      h = Math.max(1e-6, h - thick);
    }
    i += n;
  }
  // Edges are rounded and not sizes, so two neighbours always share one.
  return out.map((r) => {
    const left = Math.round(r.x),
      top = Math.round(r.y);
    return { x: left, y: top, w: Math.round(r.x + r.w) - left, h: Math.round(r.y + r.h) - top };
  });
}

/** One market's place among the others. It is kept while prices move, so that a cell stays where the hand expects it. */
export interface Seat {
  id: MarketId;
  section: Section;
  weight: number;
}
/** Bitcoin trades a thousand times what the fiftieth does. As drawn it is about ten times as large. */
export const seatsOf = (rows: readonly Row[], most: number): Seat[] =>
  rows.slice(0, most).map((row) => ({ id: row.id, section: sectionOf(row.m.group), weight: volumeOf(row) ** 0.36 }));

const AREA = 4_300;
/** The smallest cell that still holds a name and its figure. */
const LEAST = 2_250;
export const roomFor = (w: number, h: number): number => Math.max(6, Math.min(96, Math.floor((w * h) / AREA)));
export const LABEL = 15;
const NARROW = 43;
const LOW = 24;

export interface Laid {
  cells: { id: MarketId; at: Rect }[];
  sections: { section: Section; at: Rect }[];
}
/** `split`: each section in a frame with its name above it. */
export function laidOut(all: readonly Seat[], w: number, h: number, split: boolean): Laid {
  let seats = [...all],
    laid = placed(seats, w, h, split);
  // What is left over at the end can be a sliver in which nothing can be read. The quietest market there makes room for the others.
  for (let i = 0; i < 12 && seats.length > 1; i++) {
    const thin = laid.cells.find(({ at }) => at.w < NARROW || at.h < LOW);
    if (!thin) break;
    const where = seats.find((one) => one.id === thin.id)!.section,
      out = seats.filter((one) => one.section === where).at(-1)!;
    seats = seats.filter((one) => one !== out);
    laid = placed(seats, w, h, split);
  }
  return laid;
}
function placed(seats: readonly Seat[], w: number, h: number, split: boolean): Laid {
  if (!seats.length || w <= 0 || h <= 0) return { cells: [], sections: [] };
  const whole = seats.reduce((sum, one) => sum + one.weight, 0),
    least = (whole * LEAST) / (w * h),
    weigh = (all: readonly Seat[]) => all.map((one) => Math.max(one.weight, least)),
    put = (all: readonly Seat[], box: Rect) => {
      const at = tiles(weigh(all), box);
      return all.map((one, i) => ({ id: one.id, at: at[i]! }));
    };
  const groups = SECTIONS.map((section) => ({ section, seats: seats.filter((one) => one.section === section) }))
    .filter((one) => one.seats.length)
    .map((one) => ({ ...one, weight: Math.max(whole * 0.06, weigh(one.seats).reduce((a, b) => a + b, 0) * 1.06) }))
    .sort((a, b) => b.weight - a.weight);
  if (!split || groups.length < 2) return { cells: put(seats, { x: 0, y: 0, w, h }), sections: [] };
  const boxes = tiles(
    groups.map((one) => one.weight),
    { x: 0, y: 0, w, h },
  );
  return {
    cells: groups.flatMap((one, i) => {
      const box = boxes[i]!;
      return put(one.seats, { x: box.x, y: box.y + LABEL, w: box.w, h: box.h - LABEL });
    }),
    sections: groups.map((one, i) => ({ section: one.section, at: boxes[i]! })),
  };
}

/** How wide a name is, in its own letter height. A little generous, because a cut name is worse than a small one. */
export const wide = (name: string): number =>
  [...name].reduce((sum, one) => sum + (/[MWm]/.test(one) ? 0.92 : /[IJ1.i]/.test(one) ? 0.5 : /[ELFTa-z]/.test(one) ? 0.63 : 0.74), 0);
/** Letters that fit a cell: the name first, then its figure, then what else there is room for. `beside`: too low for two lines. */
export function lettersFor(
  name: number,
  w: number,
  h: number,
): { name: number; scale: number; move: number; beside: boolean; more: boolean } {
  const inner = w - 8,
    fit = inner / Math.max(1.8, name),
    beside = h < 29,
    big = Math.max(9, Math.min(beside ? 11 : Math.min(22, h * 0.27), fit)),
    size = Math.floor(big * 2) / 2,
    move = Math.max(9.5, Math.min(15, big * 0.8, inner / 3.8));
  return {
    name: size,
    // A long symbol in a small tile still needs its last letters. Keep the cap height.
    scale: Math.min(1, fit / size),
    move: beside && inner < name * size + 44 ? 0 : Math.round(move * 2) / 2,
    beside,
    more: h >= 74 && w >= 92,
  };
}
