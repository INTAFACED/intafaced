import { createContext, useContext } from 'react';
import { venueBookReadSchema, venueChartCandlesReadSchema, type VenueMarket } from '@intafaced/contracts/trade-venue-door';
import type { VenueMarketStates, VenueTickersRead } from '../../../data/venue-market-states';
import { authoredRefusal, type ApiClient } from '../../../shared/api';
import { venueApi, type VenueApi } from '../venue-api';

export type PublicStep = 'verify' | 'sign-in';
export const UnverifiedContext = createContext<PublicStep | null>(null);
export const useUnverified = () => useContext(UnverifiedContext) !== null;
export const usePublicStep = () => useContext(UnverifiedContext);

export function publicVenueApi(api: ApiClient): VenueApi {
  const book: VenueApi['book'] = (symbol, depth, signal) =>
    api.rest('/venue/public-book', venueBookReadSchema, { query: { symbol, depth: String(depth) }, signal });
  return {
    ...venueApi(api),
    book,
    wideBook: async () => authoredRefusal('forbidden', { key: 'verifyFirst' }),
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
const timesToBps = (times: string | null | undefined) => (times ? Math.round(Number(times) * 10_000) || null : null);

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
      maxLeverageBps: timesToBps(m.maxLeverage),
      orderTypes: [],
      timeInForce: [],
      marginModes: [],
      makerFeeBps: UNKNOWN,
      takerFeeBps: UNKNOWN,
      feeTerms: m.feeTerms,
      listedBy: UNKNOWN,
      oracleRule: UNKNOWN,
      markRule: UNKNOWN,
      tradingHours: UNKNOWN,
      feed: UNKNOWN,
      contractSize: UNKNOWN,
      funding: { known: false, unread: true },
    };
  });
}
