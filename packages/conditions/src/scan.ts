/**
 * What the scanner works out of every market from the reads that are there anyway: the prices, and the last day of each by the hour. The desk's scanner and
 * the service that watches a scan with the app closed both ask here, so a message never says another number than the desk. Statistics to sort and draw by,
 * never an amount somebody trades with, so plain numbers. What can't be known is null and never zero.
 */
import type { ScanSpan as Span } from '@intafaced/contracts/scan-rules';
import { rsi, type Candle } from './studies.js';

type Dec = string;
type Time = number;
type MarketId = string;
export const HOUR = 3_600_000;
const MINUTE = 60_000;
const DAY_HOURS = 24;

/** What a scan has to know of a market and of its price. The app's own market and quote hold more. */
export interface ScanMarket {
  id: MarketId;
  base: string;
  kind: 'perp' | 'spot';
  group: string;
  /** Takes orders. */
  open: boolean;
}
export interface ScanQuote {
  mark: Dec;
  change24h: Dec | null;
  high24h: Dec | null;
  low24h: Dec | null;
  volume24h: Dec | null;
  /** In dollars. */
  openInterest: Dec | null;
  funding: { rate: Dec; everyHours: number } | null;
}
type Quotes = Readonly<Record<MarketId, ScanQuote>>;
type Days = Readonly<Record<MarketId, readonly Candle[]>>;
/** RSI 14 of the last closed hour, from our service. */
export type Rsis = Readonly<Record<string, { readonly closedAt: string; readonly rsi: number }>>;

const num = (v: Dec | null | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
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
  const newest = bars?.at(-1);
  if (!bars || !newest || newest.t < at) return null;
  const c = bars.findLast((bar) => bar.t < at)?.c;
  return c !== undefined && c > 0 ? c : null;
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
  const timeOf = (i: number): Time => bars[i]?.t ?? NaN,
    closeOf = (i: number): number => bars[i]?.c ?? NaN;
  let first = last + 1;
  while (first > 0 && timeOf(first - 1) === timeOf(first) - HOUR) first--;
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
  while (start > first && closeOf(start - 1) > 0 && Number.isFinite(closeOf(start - 1))) start--;
  const n = last - start + 1;
  const move = n >= 5 ? closeOf(last) / closeOf(last - 4) : NaN;
  const value =
    n >= 15
      ? (rsi(
          Float64Array.from(bars.slice(start, last + 1), (bar) => bar.c),
          14,
        ).at(-1) ?? NaN)
      : NaN;
  const result: Closed = {
    end,
    volumeChange,
    move4h: Number.isFinite(move) && move > 0 ? move : null,
    // Wilder's divisions can put an exact 40 one binary step below the cut. Keep sub-display precision for strict rules.
    rsi: Number.isFinite(value) ? Number(value.toFixed(12)) : null,
    rsiFrom: n >= 15 ? timeOf(start) + HOUR : null,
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
  const [oldest, newest] = [bars?.[0], bars?.at(-1)];
  if (!bars || !oldest || !newest) return null;
  const last = Math.floor(now / HOUR) * HOUR - HOUR,
    // the newest candle can still be running, or was when it was read
    hour = Math.min(last, newest.t - HOUR);
  if (hour < last - HOUR) return null;
  const from = Math.max(oldest.t, hour - (DAY_HOURS - 1) * HOUR),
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
export function rangeOf(
  bars: readonly Candle[] | undefined,
  q: Pick<ScanQuote, 'mark' | 'low24h' | 'high24h'>,
): { low: number; high: number; at: number } | null {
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

// ---------------------------------------------------------------- the rows

export interface Since {
  at: Time;
  /** The change of the contracts themselves, so that a price that moved is no change of open interest. */
  held: number;
  /** Null: no price of now, while prices reconnect for example. */
  price: number | null;
}
export interface Row<M extends ScanMarket = ScanMarket> {
  id: MarketId;
  m: M;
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
export const BTC = 'BTC-PERP';
/** A share, a year: 365 days. */
const YEAR_HOURS = 8_760;

export function moveOf(id: MarketId, { quotes, days, now, span }: Pick<Asked, 'quotes' | 'days' | 'now' | 'span'>): number | null {
  const q = quotes[id];
  if (!q) return null;
  if (span === 24) return num(q.change24h);
  const [mark, was] = [positive(q.mark), closeBefore(days[id], sinceOf(now, span))];
  return mark === null || was === null ? null : mark / was - 1;
}

export interface Asked<M extends ScanMarket = ScanMarket> {
  /** A watchlist or position belongs to one particular listing, even when another trades more. */
  exactListings?: boolean;
  markets: readonly M[];
  quotes: Quotes;
  days: Days;
  /** Left out: our service doesn't work it out, and the last day has to do. A market missing in it can't be told. */
  rsis?: Rsis | undefined;
  now: Time;
  span: Span;
  since: (id: MarketId) => Since | null;
}
/** Every future that takes orders and has a price. The public ranking keeps only the busiest listing per asset. */
export function rowsOf<M extends ScanMarket>(asked: Asked<M>): Row<M>[] {
  const { markets, quotes, days, rsis, now, span, since, exactListings } = asked,
    btc = moveOf(BTC, asked),
    benchmark = closedHours(days[BTC], now)?.move4h,
    best = new Map<string, { m: M; q: ScanQuote; volume: number }>();
  for (const m of markets) {
    const q = quotes[m.id];
    if (!m.open || m.kind !== 'perp' || !q || positive(q.mark) === null) continue;
    const key = exactListings ? m.id : `${m.group} ${m.base}`,
      volume = num(q.volume24h) ?? 0,
      other = best.get(key);
    if (!other || volume > other.volume) best.set(key, { m, q, volume });
  }
  return Array.from(best.values(), ({ m, q }) => {
    const move = moveOf(m.id, asked),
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

const coversWhole = (now: Time, from: Time, span: Span): boolean => now - from >= span * HOUR * 0.95;
/** The time a change of open interest really covers: "1h", or "23m" as long as it hasn't been noted for an hour. */
export function coversOf(now: Time, from: Time, span: Span): string {
  const age = now - from;
  if (coversWhole(now, from, span)) return `${span}h`;
  return age >= HOUR ? `${Math.floor(age / HOUR)}h` : `${Math.max(1, Math.floor(age / MINUTE))}m`;
}
