import type { z } from 'zod';
import type {
  AsOf,
  VenueBookRead,
  VenueCandle,
  VenueMarket,
  VenuePrint,
  venueBestPricesReadSchema,
  venueCandlesReadSchema,
  venueTradesReadSchema,
} from '../venue-api';
import { TIMEFRAME_MS } from '../../../data/derive';
import { LIVE_CANDLE_INTERVALS, type LivePrint, type LiveUpdate } from './live-market';
import type { LiveRead } from './shared-read';

type BestRead = z.infer<typeof venueBestPricesReadSchema>;
type CandlesRead = z.infer<typeof venueCandlesReadSchema>;
type TradesRead = z.infer<typeof venueTradesReadSchema>;
/** Live WS book snapshots carry symbol, bids, asks, and timestamp without inventing HTTP-only venueId/test fields. */
export type BookRead = Pick<VenueBookRead, 'asOf' | 'value'> & Partial<Pick<VenueBookRead, 'venueId' | 'test'>>;

const level = ([price, amount]: readonly [string, string]) => ({ price, amount });

export function liveBook(symbol: string, depth: number): LiveRead<BookRead> {
  return {
    channel: { ch: 'book', market: symbol },
    seed: (update) =>
      update.ch === 'book' && (update.bids.length > 0 || update.asks.length > 0)
        ? {
            asOf: new Date(update.at).toISOString(),
            value: {
              symbol,
              bids: update.bids.slice(0, depth).map(level),
              asks: update.asks.slice(0, depth).map(level),
            },
          }
        : undefined,
    apply: (read, update) =>
      update.ch === 'book'
        ? {
            ...read,
            asOf: new Date(update.at).toISOString(),
            value: {
              symbol: read.value.symbol,
              bids: update.bids.slice(0, depth).map(level),
              asks: update.asks.slice(0, depth).map(level),
            },
          }
        : undefined,
  };
}

export function liveBest(symbol: string): LiveRead<BestRead> {
  return {
    channel: { ch: 'book', market: symbol },
    apply: (read, update) =>
      update.ch === 'book'
        ? {
            ...read,
            asOf: new Date(update.at).toISOString(),
            value: { ...read.value, bid: update.bids[0]?.[0] ?? null, ask: update.asks[0]?.[0] ?? null },
          }
        : undefined,
  };
}

export function withLiveCandle(rows: readonly VenueCandle[], update: LiveUpdate, limit: number): VenueCandle[] | undefined {
  if (update.ch !== 'candles') return undefined;
  const { t, o, h, l, c, v } = update.candle;
  const row: VenueCandle = { openAt: new Date(t).toISOString(), openPrice: o, highPrice: h, lowPrice: l, closePrice: c, baseVolume: v };
  const lastAt = rows.length > 0 ? Date.parse(rows[rows.length - 1]!.openAt) : -Infinity;
  if (t === lastAt) return [...rows.slice(0, -1), row];
  if (t > lastAt) return [...rows, row].slice(-limit);
  return undefined;
}

export function liveCandles(symbol: string, interval: string, limit: number): LiveRead<CandlesRead> | undefined {
  if (!LIVE_CANDLE_INTERVALS.includes(interval)) return undefined;
  const stepMs = TIMEFRAME_MS[interval as keyof typeof TIMEFRAME_MS];
  return {
    channel: { ch: 'candles', market: symbol, interval },
    // One new candle cannot fill a break in the history. Keep polling without restarting on every tick.
    unsettled: (read) => read.catchingUp === true,
    skips: (read, update) => {
      if (read.catchingUp) return false;
      const last = read.value.at(-1);
      return update.ch === 'candles' && last !== undefined && update.candle.t > Date.parse(last.openAt) + stepMs;
    },
    apply: (read, update) => {
      if (read.catchingUp) return undefined;
      const value = withLiveCandle(read.value, update, limit);
      return value ? { ...read, value, asOf: new Date(update.at).toISOString() } : undefined;
    },
  };
}

export function mergePrints(rows: readonly VenuePrint[], live: readonly LivePrint[], symbol: string, limit: number): VenuePrint[] {
  const known = new Set(rows.map((p) => p.tradeId));
  const fresh: VenuePrint[] = [];
  for (const p of live) {
    if (known.has(p.tradeId)) continue;
    known.add(p.tradeId);
    fresh.push({ ...p, symbol });
  }
  if (fresh.length === 0) return rows.slice(0, limit);
  return [...fresh, ...rows].sort((a, b) => Date.parse(b.tradedAt) - Date.parse(a.tradedAt)).slice(0, limit);
}

export function liveTape(symbol: string, limit: number): LiveRead<TradesRead> {
  return {
    channel: { ch: 'trades', market: symbol },
    apply: (read, update) =>
      update.ch === 'trades'
        ? {
            ...read,
            asOf: new Date(update.at).toISOString(),
            value: mergePrints(read.value, update.prints, read.value[0]?.symbol ?? symbol, limit),
          }
        : undefined,
  };
}

export const LIVE_MARKS_REFRESH_MS = 60_000;

const feedIsStale = ({ feed }: VenueMarket): boolean => feed.known && feed.value.state === 'stale';

/**
 * Puts the live marks into the listing, digit for digit. A row whose mark stays is the same object as before. A mark only ever moves forward: one from
 * before the listing, or before the last update in it, is left out. A market the stream has dropped has no mark until the stream or a newer listing with a
 * live feed gives it one, so a price that nobody renews never stands under a fresh time.
 */
export function liveMarks(refreshMs = LIVE_MARKS_REFRESH_MS): LiveRead<AsOf<VenueMarket[]>> {
  return {
    channel: { ch: 'marks' },
    refreshMs,
    unsettled: (read) => read.value.some(feedIsStale),
    apply: (read, update) => {
      if (update.ch !== 'marks') return undefined;
      const readAt = Date.parse(read.asOf);
      const older = update.at < readAt;
      let matched = !update.whole && update.marks.size === 0;
      let next: VenueMarket[] | null = null;
      for (const [i, row] of read.value.entries()) {
        const mark = update.marks.get(row.symbol);
        if (mark === undefined && !update.whole) continue;
        if (typeof mark === 'string') matched = true;
        const overtaken = mark === undefined || (update.times?.get(row.symbol) ?? update.at) < readAt;
        const dropped = typeof mark !== 'string';
        if (overtaken && !(dropped && feedIsStale(row))) continue;
        if (dropped ? !row.mark.known : row.mark.known && row.mark.value === mark) continue;
        next ??= read.value.slice();
        next[i] = { ...row, mark: dropped ? { known: false } : { known: true, value: mark } };
      }
      if (older || !matched) return next === null ? undefined : { ...read, value: next };
      return { ...read, asOf: new Date(update.at).toISOString(), ...(next === null ? {} : { value: next }) };
    },
  };
}
