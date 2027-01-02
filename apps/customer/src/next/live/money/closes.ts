/** What a market cost at a moment that is over, from the candles that are at hand: a person's own reads and those our service keeps for everybody. */
import type { DayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import type { MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import type { PastPrices } from '@intafaced/contracts/trade-past-prices-procedures';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { dec, type Scaled } from '../../../data/decimal';
import type { Time } from '../../plug';
import { DAY, HOUR } from '../markets/pasts';

interface Row {
  readonly t: Time;
  readonly open: Scaled;
  readonly close: Scaled;
  /** The farthest that any price in it can lie from another. */
  readonly wide: Scaled;
}
/** Candles of one length, the oldest first. In a time that has none nobody traded. */
export interface Closes {
  readonly ms: number;
  /** Until when they were read. */
  readonly until: Time;
  readonly rows: readonly Row[];
}

function rowOf(t: Time, prices: readonly (string | undefined)[]): Row[] {
  const [open, close, high, low] = prices.map(dec);
  if (open == null || close == null || high == null || low == null) return [];
  return [{ t, open, close, wide: high - low }];
}
export const ofCandles = (candles: readonly VenueCandle[], ms: number, until: Time): Closes => ({
  ms,
  until,
  rows: candles.flatMap((c) => rowOf(Date.parse(c.openAt), [c.openPrice, c.closePrice, c.highPrice, c.lowPrice])),
});
const listOf = (text: string): readonly string[] => (text === '' ? [] : text.split(' '));
/** The same, as many markets come in one answer. Lists that don't match say nothing: a price would stand at another time. */
export function ofPast(past: PastPrices, ms: number, until: Time): Closes {
  const from = Date.parse(past.from);
  const at = listOf(past.at);
  const lists = [past.open, past.close, past.high, past.low].map(listOf);
  if (lists.some((one) => one.length !== at.length)) return { ms, until, rows: [] };
  const rows = at.flatMap((steps, i) =>
    rowOf(
      from + Number(steps) * ms,
      lists.map((one) => one[i]),
    ),
  );
  return { ms, until, rows };
}
/** Our service's last day. A line that was read before it kept half hours is still by the hour, and then its closest candles say so. */
export function ofLine(line: DayLine): Closes {
  const opened = line.openAt.map((at) => Date.parse(at));
  const ms = opened.reduce((least, at, i) => Math.min(least, (opened[i + 1] ?? Infinity) - at), HOUR);
  const rows = opened.flatMap((t, i) => rowOf(t, [line.open[i], line.close[i], line.high[i], line.low[i]]));
  return { ms, until: Date.parse(line.readAt), rows };
}
/** Our service's days. They hold no high and no low: a fiftieth more than from close to close is as far as they are trusted. */
export function ofDays(one: MarketDays): Closes {
  const first = Date.parse(one.firstDay);
  const rows: Row[] = [];
  one.close.forEach((text, i) => {
    const close = dec(text);
    if (close === null) return;
    const open = rows.at(-1)?.close ?? close;
    rows.push({ t: first + i * DAY, open, close, wide: (close > open ? close - open : open - close) + close / 50n });
  });
  return { ms: DAY, until: first + one.close.length * DAY, rows };
}

/** The last candle that `fits`. */
function last({ rows }: Closes, fits: (row: Row) => boolean): Row | null {
  let [lo, hi] = [0, rows.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(rows[mid]!)) lo = mid + 1;
    else hi = mid;
  }
  return rows[lo - 1] ?? null;
}
/** The last price before `at`, where a candle ends at that very moment. Null: nobody at hand knows it. The finest come first. */
export function closeAt(all: readonly Closes[], at: Time): Scaled | null {
  for (const one of all) {
    if (at % one.ms !== 0 || at > one.until) continue;
    const row = last(one, ({ t }) => t + one.ms <= at);
    if (row) return row.close;
  }
  return null;
}
/** The last price that was read, for a moment shortly after it. */
export function latest(all: readonly Closes[], at: Time): Scaled | null {
  const one = all.find(({ until, rows }) => rows.length > 0 && at > until && at - until < 2 * HOUR);
  return one?.rows.at(-1)?.close ?? null;
}
/** Whether `closeAt` or `near` says the same on every later read. Until the candle around `at` has ended, what it says moves with that candle's last price. */
export function isSettled(all: readonly Closes[], at: Time): boolean {
  if (closeAt(all, at) !== null) return true;
  for (const one of all) {
    if (at > one.until + one.ms / 2) continue;
    if (last(one, ({ t }) => t <= at)) return (Math.floor(at / one.ms) + 1) * one.ms <= one.until;
  }
  return false;
}
/** What it cost at any moment, on the way from a candle's first price to its last, and how far off that can be. */
export function near(all: readonly Closes[], at: Time): { readonly price: Scaled; readonly off: Scaled } | null {
  for (const one of all) {
    // the exchange's own record ends a moment after the candles were read
    if (at > one.until + one.ms / 2) continue;
    const row = last(one, ({ t }) => t <= at);
    if (!row) continue;
    const end = Math.min(row.t + one.ms, Math.max(one.until, row.t + 1));
    if (at >= end) return { price: row.close, off: 0n };
    return { price: row.open + ((row.close - row.open) * BigInt(at - row.t)) / BigInt(end - row.t), off: row.wide };
  }
  return null;
}
