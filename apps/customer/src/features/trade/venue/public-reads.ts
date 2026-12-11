import { createContext, useContext } from 'react';
import { venueBookReadSchema, venueChartCandlesReadSchema, type VenueMarket } from '@intafaced/contracts/trade-venue-door';
import type { VenueMarketStates, VenueTickersRead } from '../../../data/venue-market-states';
import { authoredRefusal, type ApiClient } from '../../../shared/api';
import { venueApi, type VenueApi } from '../venue-api';

/**
 * Set inside a venue desk drawn from the venue's public market data, where trading is closed until one step: `verify`,
 * a person who has not verified their identity, whom the door's own reads refuse; `sign-in`, a person who is not signed in,
 * for whom the desk asks the door nothing private at all.
 */
export type PublicStep = 'verify' | 'sign-in';
export const UnverifiedContext = createContext<PublicStep | null>(null);
/** True on a desk drawn from public data alone, whichever step it waits for. */
export const useUnverified = () => useContext(UnverifiedContext) !== null;
/** The one step this public desk waits for, or null on a person's own desk. */
export const usePublicStep = () => useContext(UnverifiedContext);

/** The venue's reads with its market data taken from the public routes. The venue's trade prints have none. */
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
    trades: async () => authoredRefusal('forbidden', { key: 'verifyFirst' }),
  };
}

const UNKNOWN = { known: false } as const;

/** The venue's markets from its public states and prices; what those don't carry is not known here, never a made-up figure. */
export function publicMarkets(states: VenueMarketStates, tickers: VenueTickersRead | null): VenueMarket[] {
  return states.value.markets.map((m) => {
    const mark = tickers?.value[m.symbol]?.mark;
    return {
      symbol: m.symbol,
      kind: m.kind,
      baseAsset: m.baseAsset,
      quoteAsset: m.quoteAsset,
      tickSize: m.tickSize,
      lotSize: m.lotSize,
      status: m.status,
      session: m.session,
      listing: m.listing,
      assetClass: m.assetClass,
      upcomingMaintenance: m.upcomingMaintenance,
      mark: mark ? { known: true, value: mark } : UNKNOWN,
      maxLeverageBps: null,
      orderTypes: [],
      timeInForce: [],
      marginModes: [],
      makerFeeBps: UNKNOWN,
      takerFeeBps: UNKNOWN,
      listedBy: UNKNOWN,
      oracleRule: UNKNOWN,
      markRule: UNKNOWN,
      tradingHours: UNKNOWN,
      feed: UNKNOWN,
      contractSize: UNKNOWN,
      funding: UNKNOWN,
    };
  });
}
