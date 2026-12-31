/**
 * What the scanner works out from the reads every desk already has: the prices of all markets, and the last day of each by the hour. Statistics to sort
 * and draw by, never an amount somebody trades with, so plain numbers. What can't be known is null and never zero.
 */
import type { Candle, Dec, InterestSince, Market, MarketId, Quote, Time } from '../../../plug';
import { rsi } from '../chart/studies';
import { toPixel } from '../../../base/dec';

export const HOUR = 3_600_000;
const DAY_HOURS = 24;
export const SPANS = [1, 4, 24] as const;
/** Hours. */
export type Span = (typeof SPANS)[number];
type Quotes = Readonly<Record<MarketId, Quote>>;
/** RSI 14 of the last closed hour, from our service. */
export type Rsis = Readonly<Record<MarketId, { readonly closedAt: string; readonly rsi: number }>>;
type Days = Readonly<Record<MarketId, readonly Candle[]>>;

const num = (v: Dec | null | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = toPixel(v);
  return Number.isFinite(n) ? n : null;
};
const positive = (v: Dec | null | undefined): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

// ---------------------------------------------------------------- the last day by the hour

/** The full hour nearest to `span` hours ago: each market and bitcoin count from that very moment. */
export const sinceOf = (now: Time, span: Span): Time => Math.round((now - span * HOUR) / HOUR) * HOUR;

/** The last price before `at`. Only where a later candle proves that the hour before it is over: our service reads each market every 5 to 30 minutes. */
export function closeBefore(bars: readonly Candle[] | undefined, at: Time): number | null {
  if (!bars?.length || bars.at(-1)!.t < at) return null;
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i]!.t < at) return bars[i]!.c > 0 ? bars[i]!.c : null;
  return null;
}

interface Closed {
  end: Time;
  move4h: number | null;
  volumeChange: number | null;
  rsi: number | null;
  rsiFrom: Time | null;
}
// The same day lines serve every panel and Search. Only the start of the running hour proves the previous close.
const samples = new WeakMap<readonly Candle[], Closed>();
export function closedHours(bars: readonly Candle[] | undefined, now: Time): Closed | null {
  const end = Math.floor(now / HOUR) * HOUR;
  if (!bars || bars.at(-1)?.t !== end) return null;
  const known = samples.get(bars);
  if (known?.end === end) return known;
  const last = bars.length - 2;
  let first = last + 1;
  while (first > 0 && bars[first - 1]!.t === bars[first]!.t - HOUR) first--;
  const count = last - first + 1;
  const current = bars[last]?.v,
    previous = bars[last - 1]?.v;
  const volumeChange =
    count >= 2 &&
    current != null &&
    previous != null &&
    Number.isFinite(current) &&
    Number.isFinite(previous) &&
    current >= 0 &&
    previous >= 0
      ? current - previous
      : null;
  // A missing close breaks the price series, independently of the two volume readings.
  let start = last + 1;
  while (start > first && bars[start - 1]!.c > 0 && Number.isFinite(bars[start - 1]!.c)) start--;
  const n = last - start + 1;
  const move = n >= 5 ? bars[last]!.c / bars[last - 4]!.c : NaN;
  const value =
    n >= 15
      ? rsi(
          Float64Array.from(bars.slice(start, last + 1), (bar) => bar.c),
          14,
        ).at(-1)!
      : NaN;
  const result: Closed = {
    end,
    volumeChange,
    move4h: Number.isFinite(move) && move > 0 ? move : null,
    // Wilder's divisions can put an exact 40 one binary step below the cut. Keep sub-display precision for strict rules.
    rsi: Number.isFinite(value) ? Number(value.toFixed(12)) : null,
    rsiFrom: n >= 15 ? bars[start]!.t + HOUR : null,
  };
  samples.set(bars, result);
  return result;
}

export interface Turnover {
  /** "3.1": the last full hour traded 3.1 times its usual hour. */
  times: number;
  /** When that hour began. */
  hour: Time;
  /** How many hours before it say what is usual. */
  of: number;
}
const FEWEST_HOURS = 12;
/** The last full hour against the mean hour of the day before it, in the market's own coins. An hour without a candle is one in which nobody traded. */
export function turnoverOf(bars: readonly Candle[] | undefined, now: Time): Turnover | null {
  if (!bars?.length) return null;
  const last = Math.floor(now / HOUR) * HOUR - HOUR,
    // the newest candle can still be running, or was when it was read
    hour = Math.min(last, bars.at(-1)!.t - HOUR);
  if (hour < last - HOUR) return null;
  const from = Math.max(bars[0]!.t, hour - (DAY_HOURS - 1) * HOUR),
    of = Math.round((hour - from) / HOUR);
  if (of < FEWEST_HOURS) return null;
  let usual = 0,
    traded = 0;
  for (const bar of bars) {
    if (bar.t === hour) traded = bar.v;
    else if (bar.t >= from && bar.t < hour) usual += bar.v;
  }
  return usual > 0 ? { times: traded / (usual / of), hour, of } : null;
}

/** Where the price stands between the lowest and the highest of its last day: 0 is the low, 1 the high. */
export function rangeOf(bars: readonly Candle[] | undefined, q: Quote): { low: number; high: number; at: number } | null {
  const mark = positive(q.mark);
  if (mark === null) return null;
  let low = positive(q.low24h),
    high = positive(q.high24h);
  if (low === null || high === null) {
    const day = bars?.slice(-DAY_HOURS);
    if (!day || day.length < DAY_HOURS) return null;
    low = Math.min(...day.map((one) => one.l));
    high = Math.max(...day.map((one) => one.h));
  }
  low = Math.min(low, mark);
  high = Math.max(high, mark);
  return high > low ? { low, high, at: (mark - low) / (high - low) } : null;
}

// ---------------------------------------------------------------- open interest, which the exchange tells of now only

const MINUTE = 60_000;
/** How close together what was noted stays, by its age: closer than this it is dropped. After a day it goes. */
const stepAt = (age: number): number | null =>
  age <= 1.1 * HOUR ? 2 * MINUTE : age <= 4.5 * HOUR ? 5 * MINUTE : age <= 25 * HOUR ? 30 * MINUTE : null;

interface Note {
  at: Time;
  /** By the place of a market in `places`. NaN: not known then. */
  held: Float64Array;
  mark: Float64Array;
}
export interface Since {
  at: Time;
  /** The change of the contracts themselves, so that a price that moved is no change of open interest. */
  held: number;
  /** Null: no price of now, while prices reconnect for example. */
  price: number | null;
}
/** By the hours they cover. */
export type Told = Readonly<Record<number, Readonly<Record<MarketId, InterestSince>>>>;
/** Our service answers every minute. An answer older than this is no change up to now. */
const TOLD_FOR_MS = 5 * MINUTE;
/**
 * Our service notes it for every market, also while no desk is open, and what it tells comes first. Where it keeps none, or can't be reached, the notes
 * of this desk stand in: it is noted every two minutes while a scanner stands on the desk, for a day at most: about 110 notes of
 * two numbers for each market. A change is always said with the time it counts from.
 */
export class Interest {
  private readonly places = new Map<MarketId, number>();
  private readonly now = new Map<MarketId, { told: Dec; held: number; mark: number }>();
  private notes: Note[] = [];
  private told: { at: Time; spans: ReadonlyMap<number, { from: Time; all: Readonly<Record<MarketId, InterestSince>> }> } | null = null;
  private heard: Told | null = null;

  /** What our service tells, and when it was last sure of it. */
  hear(told: Told, at: Time): void {
    if (told === this.heard && this.told) {
      this.told.at = at;
      return;
    }
    this.heard = told;
    const spans = new Map<number, { from: Time; all: Readonly<Record<MarketId, InterestSince>> }>();
    for (const [hours, all] of Object.entries(told)) {
      // Nearly every market was noted in the same moment. One that came later says so in its own row.
      const count = new Map<Time, number>();
      for (const { from } of Object.values(all)) count.set(from, (count.get(from) ?? 0) + 1);
      const from = [...count].sort(([a, x], [b, y]) => y - x || a - b)[0]?.[0];
      if (from !== undefined) spans.set(Number(hours), { from, all });
    }
    this.told = { at, spans };
  }
  /** The service's answer, unless this desk noted clearly closer to the moment that is asked for: right after the service began, for example. */
  private ofService(now: Time, span: Span) {
    const one = this.told && now - this.told.at <= TOLD_FOR_MS ? this.told.spans.get(span) : undefined,
      own = this.start(now, span);
    return one && (!own || one.from <= Math.max(own.at, now - span * HOUR) + 5 * MINUTE) ? one : null;
  }
  take(at: Time, quotes: Quotes): void {
    for (const id in quotes) {
      const q = quotes[id]!,
        told = q.openInterest,
        mark = positive(q.mark);
      if (told == null || mark === null) {
        this.now.delete(id);
        continue;
      }
      const was = this.now.get(id);
      // For a visitor the sum in dollars is read twice a minute while the price moves on: the two belong together only when the sum is new.
      if (was?.told === told) {
        was.mark = mark;
        continue;
      }
      const sum = positive(told);
      if (sum === null) this.now.delete(id);
      else this.now.set(id, { told, held: sum / mark, mark });
      if (!this.places.has(id)) this.places.set(id, this.places.size);
    }
    const last = this.notes.at(-1);
    if (!this.now.size || (last && at - last.at < 2 * MINUTE)) return;
    const held = new Float64Array(this.places.size).fill(NaN),
      mark = new Float64Array(this.places.size).fill(NaN);
    for (const [id, one] of this.now) {
      const place = this.places.get(id)!;
      held[place] = one.held;
      mark[place] = one.mark;
    }
    this.notes.push({ at, held, mark });
    this.notes = this.thinned(at);
  }
  private thinned(now: Time): Note[] {
    const out: Note[] = [];
    for (const one of this.notes) {
      const least = stepAt(now - one.at),
        before = out.at(-1);
      if (least !== null && (!before || one.at - before.at >= least - 5_000)) out.push(one);
    }
    return out;
  }
  /** Whether our service noted it, and not only this desk. */
  isTold(now: Time, span: Span): boolean {
    return this.ofService(now, span) !== null;
  }
  /** What a change over `span` counts from: that long ago, or as long as it has been noted. Null: only just begun. */
  from(now: Time, span: Span): Time | null {
    return this.ofService(now, span)?.from ?? this.start(now, span)?.at ?? null;
  }
  private start(now: Time, span: Span): Note | null {
    const wish = now - span * HOUR;
    let found: Note | null = null;
    for (const one of this.notes) {
      // After a night with the lid closed the last note before that is no "one hour ago".
      if (one.at <= wish) found = now - one.at <= span * HOUR * 1.25 ? one : null;
      else return found ?? (now - one.at >= MINUTE ? one : null);
    }
    return found;
  }
  since(now: Time, span: Span): (id: MarketId) => Since | null {
    const noted = this.ofService(now, span);
    if (noted)
      return (id) => {
        const one = noted.all[id],
          held = num(one?.change),
          then = positive(one?.mark),
          mark = this.now.get(id)?.mark;
        return one && held !== null ? { at: one.from, held, price: mark && then !== null ? mark / then - 1 : null } : null;
      };
    const start = this.start(now, span);
    return (id) => {
      const place = this.places.get(id),
        is = this.now.get(id);
      if (!start || !is || place === undefined) return null;
      const held = start.held[place] ?? NaN,
        mark = start.mark[place] ?? NaN;
      return held > 0 && mark > 0 ? { at: start.at, held: is.held / held - 1, price: is.mark / mark - 1 } : null;
    };
  }
  get size(): number {
    return this.notes.length;
  }
}

// ---------------------------------------------------------------- the rows

/** What can stand out. Its order is the one in which it is said. */
export const OUT = ['strength', 'turnover', 'interest', 'funding'] as const;
export type Out = (typeof OUT)[number];
export interface Row {
  id: MarketId;
  m: Market;
  mark: Dec;
  day: Dec | null;
  /** How much further than bitcoin it went: "0.02" is a coin that is worth 2 % more bitcoin than then. */
  strength: number | null;
  /** Its own move in that time. */
  move: number | null;
  /** Closed-hour comparisons use a common end across both listings. */
  closedAt: Time | null;
  btc4h: number | null;
  rsi: number | null;
  rsiFrom: Time | null;
  volumeChange: number | null;
  turnover: number | null;
  turnoverHour: Time | null;
  turnoverOf: number | null;
  volume: Dec | null;
  open: Dec | null;
  /** Change of the contracts open, and of the price in the same time. */
  interest: number | null;
  interestPrice: number | null;
  /** What both count from. */
  interestFrom: Time | null;
  /** The time it covers, in words: a market that was listed two hours ago has "2h" under 24. */
  interestCovers: string | null;
  /** Whether that is the whole time that was asked for. */
  interestWhole: boolean;
  /** The rate of now, times the hours of a year. Above zero longs pay. */
  funding: number | null;
  rate: Dec | null;
  every: number | null;
  range: number | null;
  low: number | null;
  high: number | null;
  /** Bits by the place in `OUT`. */
  out: number;
}
export const stands = (row: Row, what: Out): boolean => (row.out & (1 << OUT.indexOf(what))) !== 0;
export const outCount = (row: Row): number => OUT.filter((what) => stands(row, what)).length;

export const BTC = 'BTC-PERP';
/** A share, a year: 365 days. */
const YEAR_HOURS = 8_760;

export function moveOf(id: MarketId, quotes: Quotes, days: Days, now: Time, span: Span): number | null {
  const q = quotes[id];
  if (!q) return null;
  if (span === 24) return num(q.change24h);
  const [mark, was] = [positive(q.mark), closeBefore(days[id], sinceOf(now, span))];
  return mark === null || was === null ? null : mark / was - 1;
}

export interface Asked {
  /** A watchlist or position belongs to one particular listing, even when another trades more. */
  exactListings?: boolean;
  markets: readonly Market[];
  quotes: Quotes;
  days: Days;
  /** Left out: our service doesn't work it out, and the last day has to do. A market missing in it can't be told. */
  rsis?: Rsis | undefined;
  now: Time;
  span: Span;
  since: (id: MarketId) => Since | null;
}
/** Every future that takes orders and has a price. The public ranking keeps only the busiest listing per asset. */
export function rowsOf({ markets, quotes, days, rsis, now, span, since, exactListings }: Asked): Row[] {
  const btc = moveOf(BTC, quotes, days, now, span),
    benchmark = closedHours(days[BTC], now)?.move4h,
    best = new Map<string, { m: Market; q: Quote; volume: number }>();
  for (const m of markets) {
    const q = quotes[m.id];
    if (!m.open || m.kind !== 'perp' || !q || positive(q.mark) === null) continue;
    const key = exactListings ? m.id : `${m.group} ${m.base}`,
      volume = num(q.volume24h) ?? 0,
      other = best.get(key);
    if (!other || volume > other.volume) best.set(key, { m, q, volume });
  }
  return Array.from(best.values(), ({ m, q }) => {
    const move = moveOf(m.id, quotes, days, now, span),
      closed = closedHours(days[m.id], now),
      told = rsis?.[m.id],
      relative = closed?.move4h && benchmark ? closed.move4h / benchmark - 1 : NaN,
      turnover = turnoverOf(days[m.id], now),
      held = since(m.id),
      range = rangeOf(days[m.id], q),
      rate = num(q.funding?.rate),
      every = q.funding?.everyHours;
    return {
      id: m.id,
      m,
      mark: q.mark,
      day: q.change24h,
      move,
      strength: move === null || btc === null || btc <= -1 ? null : (1 + move) / (1 + btc) - 1,
      closedAt: closed?.end ?? null,
      btc4h: Number.isFinite(relative) ? relative : null,
      rsi: rsis ? (closed && told && Date.parse(told.closedAt) === closed.end ? told.rsi : null) : (closed?.rsi ?? null),
      rsiFrom: rsis ? null : (closed?.rsiFrom ?? null),
      volumeChange: closed?.volumeChange ?? null,
      turnover: turnover?.times ?? null,
      turnoverHour: turnover?.hour ?? null,
      turnoverOf: turnover?.of ?? null,
      volume: q.volume24h,
      open: q.openInterest,
      interest: held?.held ?? null,
      interestPrice: held?.price ?? null,
      interestFrom: held?.at ?? null,
      interestCovers: held ? coversOf(now, held.at, span) : null,
      interestWhole: held !== null && coversWhole(now, held.at, span),
      funding: rate === null || !every ? null : (rate * YEAR_HOURS) / every,
      rate: q.funding?.rate ?? null,
      every: every ?? null,
      range: range?.at ?? null,
      low: range?.low ?? null,
      high: range?.high ?? null,
      out: 0,
    };
  });
}

/** Fewer markets than this have no extreme worth a name. */
const FEWEST = 20;
const OUT_OF = 20;
/** Marks one in twenty of these rows: the farthest from bitcoin and the largest change of open interest either way, the busiest, the dearest funding. */
export function marked(rows: readonly Row[]): Row[] {
  const bits = new Map<MarketId, number>();
  OUT.forEach((what, i) => {
    const far = (row: Row) => (row[what] === null ? 0 : what === 'turnover' ? Math.max(0, row[what] - 1) : Math.abs(row[what]));
    const known = rows.filter((row) => row[what] !== null);
    if (known.length < FEWEST) return;
    const most = known
      .filter((row) => far(row) > 0)
      .sort((a, b) => far(b) - far(a))
      .slice(0, Math.floor(known.length / OUT_OF));
    for (const { id } of most) bits.set(id, (bits.get(id) ?? 0) | (1 << i));
  });
  return rows.map((row) => ({ ...row, out: bits.get(row.id) ?? 0 }));
}

export const SORTS = [
  'market',
  'mark',
  'day',
  'strength',
  'turnover',
  'volume',
  'interest',
  'open',
  'funding',
  'range',
  'out',
  'btc4h',
  'rsi',
] as const;
export type Sort = (typeof SORTS)[number];
const valueOf = (row: Row, by: Exclude<Sort, 'market'>): number | null => {
  if (by === 'out') return outCount(row);
  const v = row[by];
  return typeof v === 'string' ? num(v) : v;
};
/** What isn't known stands last, whichever way it is sorted. Between equals the busier market comes first. */
export function sorted(rows: readonly Row[], by: Sort, up: boolean): Row[] {
  const way = up ? 1 : -1;
  const keyed = rows.map((row) => ({ row, v: by === 'market' ? null : valueOf(row, by), busy: num(row.volume) ?? 0 }));
  return keyed
    .sort((a, b) => {
      if (by === 'market') return way * (a.row.m.base < b.row.m.base ? -1 : a.row.m.base > b.row.m.base ? 1 : 0);
      if (a.v === null || b.v === null) return a.v === b.v ? b.busy - a.busy : a.v === null ? 1 : -1;
      return way * (a.v - b.v) || b.busy - a.busy;
    })
    .map((one) => one.row);
}
/** The same places as before, for as long as a hand is over them. What is new stands at the end. `all`: also those that no
 * longer match a scan, because a row that goes would move the ones under it. */
export function heldTo(rows: readonly Row[], ids: readonly MarketId[], all: readonly Row[] = rows): Row[] {
  const by = new Map(all.map((row) => [row.id, row])),
    was = new Set(ids);
  return [...ids.flatMap((id) => by.get(id) ?? []), ...rows.filter((row) => !was.has(row.id))];
}

const coversWhole = (now: Time, from: Time, span: Span): boolean => now - from >= span * HOUR * 0.95;
/** The time a change of open interest really covers: "1h", or "23m" as long as it hasn't been noted for an hour. */
export function coversOf(now: Time, from: Time, span: Span): string {
  const age = now - from;
  if (coversWhole(now, from, span)) return `${span}h`;
  return age >= HOUR ? `${Math.floor(age / HOUR)}h` : `${Math.max(1, Math.floor(age / MINUTE))}m`;
}
export const middleOf = (all: readonly (number | null)[]): number | null => {
  const known = all.filter((v) => v !== null).sort((a, b) => a - b);
  return known.length ? known[known.length >> 1]! : null;
};
