/**
 * How the venue's live stream (`live-market.ts`) goes into the desk's shared reads (`shared-read.ts`): the book and the
 * best prices from the market's live book, the chart from its live candle. Each read keeps every field the door's answer
 * carries (the venue, TEST, the owner's price protection) and takes only the stream's prices, stamped with when they
 * came. A key read with a live channel is live for every panel on it.
 */
import type { z } from 'zod';
import type { VenueBookRead, VenueCandle, venueBestPricesReadSchema, venueCandlesReadSchema } from '../venue-api';
import { LIVE_CANDLE_INTERVALS, type LiveUpdate } from './live-market';
import { VENUE_POLL_MS } from './poll';
import { useVenueRead, type LiveRead } from './shared-read';
import { useVenueApi } from './venue-words';

type BestRead = z.infer<typeof venueBestPricesReadSchema>;
type CandlesRead = z.infer<typeof venueCandlesReadSchema>;

const level = ([price, amount]: readonly [string, string]) => ({ price, amount });

/** The market's book, `depth` levels a side, from the live book. */
export function liveBook(symbol: string, depth: number): LiveRead<VenueBookRead> {
  return {
    channel: { ch: 'book', market: symbol },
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

/** The market's best bid and ask from the live book; the owner's protections stay as the door read them. */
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

/** Puts the live candle into the series: the same open time replaces it, a later one is added (the oldest goes). */
export function withLiveCandle(rows: readonly VenueCandle[], update: LiveUpdate, limit: number): VenueCandle[] | undefined {
  if (update.ch !== 'candles') return undefined;
  const { t, o, h, l, c, v } = update.candle;
  const row: VenueCandle = { openAt: new Date(t).toISOString(), openPrice: o, highPrice: h, lowPrice: l, closePrice: c, baseVolume: v };
  const lastAt = rows.length > 0 ? Date.parse(rows[rows.length - 1]!.openAt) : -Infinity;
  if (t === lastAt) return [...rows.slice(0, -1), row];
  if (t > lastAt) return [...rows, row].slice(-limit);
  return undefined;
}

/** The market's candles at `interval` with the live candle in them; none for an interval the stream doesn't carry. */
export function liveCandles(symbol: string, interval: string, limit: number): LiveRead<CandlesRead> | undefined {
  if (!LIVE_CANDLE_INTERVALS.includes(interval)) return undefined;
  return {
    channel: { ch: 'candles', market: symbol, interval },
    apply: (read, update) => {
      const value = withLiveCandle(read.value, update, limit);
      return value ? { ...read, value, asOf: new Date(update.at).toISOString() } : undefined;
    },
  };
}

/** The market's best prices, shared by every panel on the desk and live from its book. */
export function useVenueBest(symbol: string, everyMs: number = VENUE_POLL_MS) {
  const venue = useVenueApi();
  return useVenueRead((signal) => venue.bestPrices(symbol, signal), `best:${symbol}`, everyMs, liveBest(symbol));
}

/** The market's book, `depth` levels a side, shared by every panel on the desk and live. */
export function useVenueBook(symbol: string, depth: number) {
  const venue = useVenueApi();
  return useVenueRead((signal) => venue.book(symbol, depth, signal), `venue-book:${symbol}`, VENUE_POLL_MS, liveBook(symbol, depth));
}
