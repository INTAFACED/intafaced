/** Where things stand: prices to heights, round numbers for both scales, and labels that never lie on each other. */
import type { Time } from '../../../plug.ts';

export type Kind = 'linear' | 'log' | 'percent';
export interface Range {
  lo: number;
  hi: number;
}

const bend = (kind: Kind, v: number): number => (kind === 'log' ? Math.log(Math.max(v, 1e-12)) : v);
const unbend = (kind: Kind, v: number): number => (kind === 'log' ? Math.exp(v) : v);

/** Prices on one side, heights on the other. */
export class Ruler {
  readonly kind: Kind;
  readonly range: Range;
  readonly top: number;
  readonly bottom: number;
  private readonly hi: number;
  private readonly per: number;
  constructor(kind: Kind, range: Range, top: number, bottom: number) {
    this.kind = kind;
    this.range = range;
    this.top = top;
    this.bottom = bottom;
    this.hi = bend(kind, range.hi);
    this.per = (bottom - top) / (this.hi - bend(kind, range.lo) || 1);
  }
  y(v: number): number {
    return this.top + (this.hi - bend(this.kind, v)) * this.per;
  }
  value(y: number): number {
    return unbend(this.kind, this.hi - (y - this.top) / this.per);
  }
}

/** Pulls the price scale: above 1 shows more. The middle stays where it is. */
export function pulled(kind: Kind, r: Range, by: number): Range {
  const hi = bend(kind, r.hi),
    lo = bend(kind, r.lo),
    mid = (hi + lo) / 2,
    half = ((hi - lo) / 2) * by;
  return { lo: unbend(kind, mid - half), hi: unbend(kind, mid + half) };
}
/** Pushes the prices up or down by a share of the height. */
export function pushed(kind: Kind, r: Range, share: number): Range {
  const hi = bend(kind, r.hi),
    lo = bend(kind, r.lo),
    by = (hi - lo) * share;
  return { lo: unbend(kind, lo + by), hi: unbend(kind, hi + by) };
}
/** The range, pushed back as far as it takes to keep these candles in the picture: all of them, or a quarter of the height where they need more. */
export function inSight(kind: Kind, r: Range, candles: Range): Range {
  const [hi, lo, high, low] = [r.hi, r.lo, candles.hi, candles.lo].map((v) => bend(kind, v)) as [number, number, number, number],
    keep = Math.min(high - low, (hi - lo) / 4),
    by = high < lo + keep ? high - keep - lo : low > hi - keep ? low + keep - hi : 0;
  return by ? { lo: unbend(kind, lo + by), hi: unbend(kind, hi + by) } : r;
}
/** With air above and below, so that the highest wick never touches the edge. */
export function aired(kind: Kind, r: Range, air: number): Range {
  if (r.hi === r.lo) return { lo: r.lo - (Math.abs(r.lo) * 0.005 || 1), hi: r.hi + (Math.abs(r.hi) * 0.005 || 1) };
  return pulled(kind, r, 1 + air * 2);
}
/** The range with one more price in it, as long as the candles keep a fifth of the height. Farther away its label stands at the edge. */
export function reaching(r: Range, price: number): Range {
  const lo = Math.min(r.lo, price),
    hi = Math.max(r.hi, price);
  return hi - lo <= 5 * (r.hi - r.lo) ? { lo, hi } : r;
}
/**
 * A price in the hand, `by` pixels from where it was taken. In the picture it stands under the hand. Past an edge the scale opens just far enough
 * to hold it, and the farther the hand goes the more each pixel opens, so that a far price is one long pull. It counts only where the hand is,
 * never how often it moved: a hand that rests or trembles changes nothing. One pull ends at a fifth of the price, above zero.
 */
export function tugged(kind: Kind, r: Range, top: number, bottom: number, from: number, by: number): { to: number; range: Range } {
  const rule = new Ruler(kind, { lo: Math.min(r.lo, from), hi: Math.max(r.hi, from) }, top, bottom),
    y = rule.y(from) + by,
    past = y > bottom ? y - bottom : Math.min(0, y - top),
    to = Math.max(rule.value(y + past * Math.min(2, Math.abs(past) / 40)), from / 5);
  return { to, range: { lo: Math.min(rule.range.lo, to), hi: Math.max(rule.range.hi, to) } };
}
/** From one range to another in even steps for the eye, also on a logarithmic scale. */
export function between(kind: Kind, a: Range, b: Range, k: number): Range {
  const mix = (x: number, y: number) => unbend(kind, bend(kind, x) + (bend(kind, y) - bend(kind, x)) * k);
  return { lo: mix(a.lo, b.lo), hi: mix(a.hi, b.hi) };
}

/** The next round step: 1, 2, 2.5 or 5 times a power of ten. */
export function roundStep(least: number): number {
  const p = 10 ** Math.floor(Math.log10(least));
  return ([1, 2, 2.5, 5, 10].find((n) => n * p >= least * (1 - 1e-9)) as number) * p;
}
/** Round prices in a range, at most `most`. `finest` is the market's own step: nothing between two real prices. */
export function rounds(kind: Kind, r: Range, most: number, finest = 0): number[] {
  if (!(r.hi > r.lo) || most < 1) return [];
  if (kind === 'log' && r.lo > 0 && r.hi / r.lo > 4) {
    const out: number[] = [];
    const sets = [[1, 2, 5], [1, 3], [1]];
    for (const set of sets) {
      out.length = 0;
      for (let p = Math.floor(Math.log10(r.lo)); p <= Math.log10(r.hi); p++)
        for (const n of set) {
          const v = n * 10 ** p;
          if (v >= r.lo && v <= r.hi) out.push(v);
        }
      if (out.length <= most) break;
    }
    return out;
  }
  const step = Math.max(roundStep((r.hi - r.lo) / most), finest);
  const from = Math.ceil(r.lo / step - 1e-9),
    out: number[] = [];
  for (let i = from; i * step <= r.hi * (1 + 1e-12) && out.length < 200; i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}

/**
 * Round prices somebody can read beside the tags: when tags cover too many, the steps get finer until `want` stand free. `from` is where to
 * begin and `most` how many have room. Gives back how fine it went too, so that the next picture begins there and nothing jumps.
 */
export function readable<T>(
  make: (most: number) => T[],
  free: (one: T) => boolean,
  from: number,
  most: number,
  want = 2,
): { list: T[]; at: number } {
  let best: { list: T[]; at: number } | null = null;
  for (let at = from; at <= Math.max(from, most); at++) {
    const list = make(at).filter(free);
    if (list.length >= want) return { list, at };
    if (!best || list.length > best.list.length) best = { list, at };
  }
  return best ?? { list: [], at: from };
}

export interface Label {
  /** Where it wants to be, and where it stands. */
  y: number;
  at: number;
}
/**
 * Moves labels apart until none touches another, each as near to its own place as it can be. Order them from top to bottom first.
 * `still`: the one somebody holds or has just put down. It stands at `at`, and the others make room for it.
 */
export function stack(labels: Label[], gap: number, top: number, bottom: number, still?: { label: Label; at: number }): void {
  const n = labels.length;
  if (!n) return;
  const room = Math.min(gap, (bottom - top) / Math.max(1, n - 1));
  const held = still ? labels.indexOf(still.label) : -1;
  if (still && held >= 0) {
    // At an edge one of the others may stand just outside of it, or the one in the hand would have to go out of its way.
    const above = Math.max(0, held - 1) * room,
      below = Math.max(0, n - 2 - held) * room,
      at = Math.max(top + above, Math.min(bottom - below, still.at));
    still.label.at = at;
    stack(labels.slice(0, held), room, Math.min(top, at - room - above), at - room);
    stack(labels.slice(held + 1), room, at + room, Math.max(bottom, at + room + below));
    return;
  }
  // Groups that touch move as one, to the middle of where their labels want to be.
  const groups: { from: number; count: number; want: number }[] = [];
  labels.forEach((l, i) => {
    let g = { from: i, count: 1, want: Math.min(bottom, Math.max(top, l.y)) };
    for (let above = groups.at(-1); above; above = groups.at(-1)) {
      const start = place(g),
        end = place(above) + (above.count - 1) * room;
      if (start - end >= room - 1e-6) break;
      groups.pop();
      g = { from: above.from, count: above.count + g.count, want: (above.want * above.count + g.want * g.count) / (above.count + g.count) };
    }
    groups.push(g);
  });
  function place(g: { count: number; want: number }): number {
    const height = (g.count - 1) * room;
    return Math.max(top, Math.min(bottom - height, g.want - height / 2));
  }
  for (const g of groups) {
    const y = place(g);
    for (let i = 0; i < g.count; i++) (labels[g.from + i] as Label).at = y + i * room;
  }
}

// ---------------------------------------------------------------- time

const MIN = 60_000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR;
const SPACES: readonly [string, number][] = [
  ...[1, 2, 5, 10, 15, 30].map((n) => [`m${n}`, n * MIN] as [string, number]),
  ...[1, 2, 3, 4, 6, 12].map((n) => [`h${n}`, n * HOUR] as [string, number]),
  ...[1, 2, 4].map((n) => [`d${n}`, n * DAY] as [string, number]),
  ['w1', 7 * DAY],
  ['w2', 14 * DAY],
  ...[1, 2, 3, 6].map((n) => [`M${n}`, n * 30.4 * DAY] as [string, number]),
  ...[1, 2, 5, 10].map((n) => [`Y${n}`, n * 365 * DAY] as [string, number]),
];
/** The smallest round distance between two times on the scale that is wide enough. `width` is what one millisecond takes. */
export function spacing(width: number, least: number, candle: number): string {
  return (SPACES.find(([, ms]) => ms * width >= least && ms >= candle * 0.9) ?? (SPACES.at(-1) as [string, number]))[0];
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number): string => String(n).padStart(2, '0');

/** A moment in the person's own time. Candles of a day and longer belong to a date, not to an hour: they are read in UTC. */
export interface Moment {
  year: number;
  month: number;
  day: number;
  minute: number; // of the day
  days: number; // since 1970, in the same time
}
export function moment(t: Time, byDate: boolean): Moment {
  const d = new Date(t);
  return byDate
    ? { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(), minute: 0, days: Math.floor(t / DAY) }
    : {
        year: d.getFullYear(),
        month: d.getMonth(),
        day: d.getDate(),
        minute: d.getHours() * 60 + d.getMinutes(),
        days: Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY),
      };
}
/** Which piece of `space` a moment falls into. A label stands where the piece changes. */
export function piece(m: Moment, space: string): number {
  const n = Number(space.slice(1));
  switch (space[0]) {
    case 'm':
      return m.days * 1440 + Math.floor(m.minute / n) * n;
    case 'h':
      return m.days * 24 + Math.floor(m.minute / 60 / n) * n;
    case 'd':
      return Math.floor(m.days / n);
    case 'w':
      return Math.floor((m.days - 4) / 7 / n);
    case 'M':
      return m.year * 12 + Math.floor(m.month / n) * n;
    default:
      return Math.floor(m.year / n);
  }
}
/** What a label says: the time, and the date or the month where a new one begins. */
export function timeLabel(m: Moment, before: Moment | null, space: string): string {
  const date = `${m.day} ${MONTHS[m.month]}`;
  if (space[0] === 'Y') return String(m.year);
  if (space[0] === 'M') return !before || before.year !== m.year ? String(m.year) : (MONTHS[m.month] as string);
  if (before && before.year !== m.year) return `${date} ${m.year}`;
  if (space[0] === 'd' || space[0] === 'w') return date;
  return before && before.days !== m.days ? date : `${two(Math.floor(m.minute / 60))}:${two(m.minute % 60)}`;
}
/** Under the pointer: "Tue 23 Dec 04:00". */
export function fullTime(t: Time, byDate: boolean, now: Time): string {
  const m = moment(t, byDate),
    week = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][(m.days + 4) % 7];
  const year = m.year === new Date(now).getFullYear() ? '' : ` ${m.year}`;
  return `${week} ${m.day} ${MONTHS[m.month]}${year}${byDate ? '' : ` ${two(Math.floor(m.minute / 60))}:${two(m.minute % 60)}`}`;
}
