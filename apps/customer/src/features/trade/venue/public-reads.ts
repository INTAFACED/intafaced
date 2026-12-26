import { venueBookReadSchema, venueChartCandlesReadSchema, venueTradesReadSchema } from '@intafaced/contracts/trade-venue-door';
import type { ApiClient } from '../../../shared/api';
import { venueApi, type VenueApi } from '../venue-api';

export function publicVenueApi(api: ApiClient): VenueApi {
  const book: VenueApi['book'] = (symbol, depth, signal) =>
    api.rest('/venue/public-book', venueBookReadSchema, { query: { symbol, depth: String(depth) }, signal });
  return {
    ...venueApi(api),
    book,
    candles: (symbol, interval, limit, signal, before) =>
      api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, interval, limit: String(limit), before }, signal }),
    bestPrices: async (symbol, signal) => {
      const read = await book(symbol, 1, signal);
      if (!read.ok) return read;
      const { bids, asks } = read.data.value;
      const value = { symbol, bid: bids[0]?.price ?? null, ask: asks[0]?.price ?? null };
      return { ok: true, data: { ...read.data, value, slippageCapBps: { known: false } } };
    },
    trades: (symbol, limit, signal) =>
      api.rest('/venue/public-trades', venueTradesReadSchema, { query: { symbol, limit: String(limit) }, signal }),
  };
}
