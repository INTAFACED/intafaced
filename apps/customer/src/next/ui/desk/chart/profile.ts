/**
 * How much was traded at each price, worked out from the exchange's own candles. A candle says how much was traded in its time and not at which price, so
 * its volume is spread evenly from its low to its high: the finer the candles, the closer to the truth. So the finest ones that reach back far enough are
 * read, and the chart says which. For drawing only, no order is made of it.
 */
import type { Candle, MarketId, Plug, Time } from '../../../plug.ts';
import { thin } from '../look/chart.ts';
import { type Interval, isHole, lasts } from './steps.ts';

export interface Profile {
  /** The lower edge of the first row, and how high each is. */
  readonly low: number;
  readonly size: number;
  readonly rows: Float64Array;
  /** The row in which most was traded. */
  readonly poc: number;
  /** The rows around it that hold seventy percent of all, both included. */
  readonly from: number;
  readonly to: number;
  readonly total: number;
  /** The candles begin only here, later than what was asked for. */
  readonly since: Time | null;
  readonly step: Interval;
}
const ROWS = 60,
  VALUE = 0.7;
/** A row is 1, 2 or 5 times a power of ten, so that it begins at a price this market has. */
export function rowSize(tall: number, finest: number): number {
  const least = Math.max(tall / ROWS, finest),
    p = 10 ** Math.floor(Math.log10(least) + 1e-9);
  return ([1, 2, 5, 10].find((n) => n * p >= least * (1 - 1e-9)) as number) * p;
}
/** The place of the first candle that opened at `t` or later. */
export function firstFrom(list: readonly Candle[], t: Time): number {
  let [lo, hi] = [0, list.length];
  while (lo < hi) {
    const at = (lo + hi) >> 1;
    if (list[at]!.t < t) lo = at + 1;
    else hi = at;
  }
  return lo;
}
/** Of the candles that opened at `from` or later and before `to`. Null: nothing was traded there. */
export function profileOf(list: readonly Candle[], from: Time, to: Time, finest: number, step: Interval): Profile | null {
  const those = list.filter((c) => c.t >= from && c.t < to && c.v > 0 && !isHole(c)),
    begins = list[0]?.t ?? from;
  if (!those.length) return null;
  let lo = Infinity,
    hi = 0;
  for (const c of those) {
    lo = Math.min(lo, c.l);
    hi = Math.max(hi, c.h);
  }
  const size = rowSize(hi - lo, finest),
    row = (price: number): number => price / size + 1e-9,
    base = Math.floor(row(lo)),
    rows = new Float64Array(Math.floor(row(hi)) - base + 1);
  let total = 0;
  for (const c of those) {
    const a = row(c.l) - base,
      b = row(c.h) - base,
      tall = b - a;
    total += c.v;
    for (let i = Math.floor(a); i <= Math.floor(b); i++)
      rows[i]! += tall < 1e-6 ? c.v : (c.v * Math.max(0, Math.min(b, i + 1) - Math.max(a, i))) / tall;
  }
  // Of several that are equal the one closest to the middle.
  const middle = (rows.length - 1) / 2;
  let poc = 0;
  rows.forEach((v, i) => {
    const best = rows[poc]!;
    if (v > best * (1 + 1e-12) || (v >= best * (1 - 1e-12) && Math.abs(i - middle) < Math.abs(poc - middle))) poc = i;
  });
  // The usual way: of the two rows above and the two below, the pair in which more was traded comes in next.
  let [low, high, held] = [poc, poc, rows[poc]!];
  while (held < total * VALUE * (1 - 1e-12) && (low > 0 || high < rows.length - 1)) {
    const up = (rows[high + 1] ?? 0) + (rows[high + 2] ?? 0),
      down = (rows[low - 1] ?? 0) + (rows[low - 2] ?? 0);
    if (high < rows.length - 1 && (up >= down || low === 0)) {
      held += up;
      high = Math.min(rows.length - 1, high + 2);
    } else {
      held += down;
      low = Math.max(0, low - 2);
    }
  }
  // A candle that ends exactly on a border leaves a row with next to nothing in it.
  const least = total * 1e-6;
  while (high > poc && rows[high]! < least) high--;
  while (low < poc && rows[low]! < least) low++;
  return { low: base * size, size, rows, poc, from: low, to: high, total, since: begins > from ? begins : null, step };
}
/** The three prices of it: the middle of the busiest row, and the outer edges of the value area. */
export const pricesOf = (p: Profile): { poc: number; high: number; low: number } => ({
  poc: p.low + (p.poc + 0.5) * p.size,
  high: p.low + (p.to + 1) * p.size,
  low: p.low + p.from * p.size,
});

export interface Look {
  readonly y: (price: number) => number;
  /** Where its rows begin, and how wide the longest is. Below zero they grow to the left. */
  readonly x: number;
  readonly wide: number;
  /** How far the lines of its prices run. */
  readonly line: readonly [number, number];
  readonly color: string;
}
export function drawProfile(c: CanvasRenderingContext2D, p: Profile, { y, x, wide, line, color }: Look): void {
  const most = p.rows[p.poc]!,
    row = (i: number, share: number): void => {
      const top = y(p.low + (i + 1) * p.size),
        tall = y(p.low + i * p.size) - top,
        long = (wide * p.rows[i]!) / most;
      c.fillStyle = thin(color, share);
      c.fillRect(Math.min(x, x + long), top, Math.abs(long), Math.max(0.5, tall - (tall > 3 ? 1 : 0)));
    };
  for (let i = 0; i < p.rows.length; i++) row(i, i === p.poc ? 0.36 : i >= p.from && i <= p.to ? 0.22 : 0.1);
  const at = pricesOf(p);
  for (const price of [at.poc, at.high, at.low]) {
    const busiest = price === at.poc,
      on = Math.round(y(price)) + 0.5;
    c.setLineDash(busiest ? [] : [3, 4]);
    c.strokeStyle = thin(color, busiest ? 0.75 : 0.45);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(line[0], on);
    c.lineTo(line[1], on);
    c.stroke();
  }
  c.setLineDash([]);
}

const STEPS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
export type Fine = (typeof STEPS)[number];
/** As many candles as are read for it: the newest and three pages before them. */
const MOST = 2_400,
  LISTED = 5_000;
/** The finest candles that reach from now back to `from` without reading half the history. Null: none finer than the chart's own. */
export const finest = (from: Time, now: Time, own: Interval): Fine | null =>
  STEPS.find((s) => lasts(s) < lasts(own) && (now - from) / lasts(s) <= MOST) ?? null;

/** The longer ones a market has candles of, the finest first. */
export const stepsAbove = (own: Interval): readonly Fine[] => STEPS.filter((s) => lasts(s) > lasts(own) && lasts(s) % lasts(own) === 0);

interface Source {
  readonly live: ReturnType<Plug['candles']>;
  readonly stop: () => void;
  used: number;
  asks: boolean;
  /** Nothing older came: it may begin there, or nobody answered. Asked again after ten seconds. */
  begins: number;
}
const RESTS = 300,
  UNUSED = 30_000,
  AGAIN = 10_000;
/** The finer candles beside a chart. They are asked for only once the view stands still, and let go when nothing needs them any more. */
export class FineCandles {
  private readonly open = new Map<Fine, Source>();
  private wanted = new Map<Fine, Time>();
  private late = 0;
  private told = 0;
  private readonly plug: Pick<Plug, 'candles'>;
  private readonly market: MarketId;
  private readonly tell: () => void;
  constructor(plug: Pick<Plug, 'candles'>, market: MarketId, tell: () => void) {
    this.plug = plug;
    this.market = market;
    this.tell = tell;
  }
  /** The finest that are here and reach back to `from`. Until then the chart's own. */
  of(from: Time, now: Time, own: { list: readonly Candle[]; step: Interval }): { list: readonly Candle[]; step: Interval } {
    const want = finest(from, now, own.step);
    if (!want) return own;
    this.want(want, from);
    for (const s of STEPS.slice(STEPS.indexOf(want))) {
      if (lasts(s) >= lasts(own.step)) break;
      const one = this.open.get(s),
        list = one ? this.list(one) : [];
      if (!one || !list.length) continue;
      one.used = performance.now();
      if (list[0]!.t <= from || (one.begins && list[0]!.t <= (own.list[0]?.t ?? 0))) return { list, step: s };
    }
    return own;
  }
  /**
   * The finest whose length fits into `fits`, for hours that begin within a longer candle. Those that reach back to `from`, else those that reach furthest.
   * Nothing where there are none yet. `more`: older ones may still come.
   */
  within(
    fits: number,
    from: Time,
    now: Time,
    own: { list: readonly Candle[]; step: Interval },
  ): { list: readonly Candle[]; step: Interval; more: boolean } {
    const some = STEPS.filter((s) => fits % lasts(s) === 0),
      want = some.find((s) => (now - from) / lasts(s) <= MOST) ?? (some.at(-1) as Fine),
      begins = ({ list }: { list: readonly Candle[] }): Time => list[0]?.t ?? Number.POSITIVE_INFINITY,
      mine = fits % lasts(own.step) === 0;
    if (mine && lasts(own.step) <= lasts(want) && begins(own) <= from) return { ...own, more: false };
    // No exchange lists more than this many, and nobody asks for what can't come.
    const last = Math.max(from, now - LISTED * lasts(want));
    this.want(want, last);
    let best: { list: readonly Candle[]; step: Interval } = mine ? own : { list: [], step: want };
    for (const s of some.slice(some.indexOf(want)).toReversed()) {
      const one = this.open.get(s),
        list = one ? this.list(one) : [];
      if (!one || !list.length) continue;
      one.used = performance.now();
      const reaches = begins({ list }) <= from,
        finer = lasts(s) < lasts(best.step);
      if (begins(best) <= from ? reaches && finer : reaches || begins({ list }) < begins(best)) best = { list, step: s };
    }
    const asked = this.open.get(want);
    return { ...best, more: !asked || (!asked.begins && !(begins({ list: this.list(asked) }) <= last)) };
  }
  /** Those of exactly this length, as far back as they are here by now. They go on coming until they reach `from`. */
  exactly(step: Fine, from: Time): readonly Candle[] {
    this.want(step, from);
    const one = this.open.get(step);
    if (!one) return [];
    one.used = performance.now();
    return this.list(one);
  }
  /** Nothing older came. */
  ends(step: Fine): boolean {
    return !!this.open.get(step)?.begins;
  }
  end(): void {
    window.clearTimeout(this.late);
    window.clearTimeout(this.told);
    this.late = this.told = 0;
    for (const one of this.open.values()) one.stop();
    this.open.clear();
    this.wanted.clear();
  }
  private list({ live }: Source): readonly Candle[] {
    const now = live.read();
    return now.is === 'known' || now.is === 'old' ? now.value : [];
  }
  private want(step: Fine, from: Time): void {
    const before = this.wanted.get(step);
    this.wanted.set(step, Math.min(from, before ?? from));
    if (!this.late) this.late = window.setTimeout(() => this.fetch(), RESTS);
  }
  private fetch(): void {
    this.late = 0;
    const now = performance.now(),
      all = this.wanted;
    this.wanted = new Map();
    for (const [step, from] of all) {
      const one = this.open.get(step) ?? this.begin(step);
      one.used = now;
      const first = this.list(one)[0]?.t;
      if (first === undefined || first <= from || one.asks || (one.begins && now - one.begins < AGAIN)) continue;
      one.asks = true;
      void one.live
        .older()
        .catch(() => false)
        .then((more) => {
          one.asks = false;
          one.begins = more ? 0 : performance.now();
          if (this.open.get(step) === one) this.tell();
        });
    }
    for (const [step, one] of this.open)
      if (now - one.used > UNUSED) {
        one.stop();
        this.open.delete(step);
      }
  }
  private begin(step: Fine): Source {
    const live = this.plug.candles(this.market, step, 'chart'),
      // Every trade moves the newest candle. Once a second is enough for a sum over hundreds of them.
      stop = live.watch(() => {
        this.told ||= window.setTimeout(() => {
          this.told = 0;
          this.tell();
        }, 1_000);
      }),
      one: Source = { live, stop, used: performance.now(), asks: false, begins: 0 };
    this.open.set(step, one);
    return one;
  }
}
