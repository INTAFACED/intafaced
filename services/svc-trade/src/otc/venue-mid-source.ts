import type { MarketDataAdapter } from '@intafaced/venue-contracts';
import { depthRequirement } from '../futures/mark-from-depth.js';
import { midFromVenueBook, parseVenueMarkSymbols, readObservedAt, type MaintainedVenueBookPort } from '../futures/mark-from-venue.js';
import { createConfigOtcMidSource, type OtcMidSource, type OtcQuotedMid } from './mid-source.js';

function createVenueOtcMidSource(input: {
  adapter: Pick<MarketDataAdapter, 'snapshotBook'>;
  resolveSymbol: (pairKey: string) => string | null;
  bookForSymbol?: (symbol: string) => MaintainedVenueBookPort | null;
  depthLimit?: number;
}): OtcMidSource {
  const limit = input.depthLimit ?? 5;
  const requirement = depthRequirement(null);
  return async (pairKey): Promise<OtcQuotedMid | null> => {
    const symbol = input.resolveSymbol(pairKey);
    if (symbol == null || symbol.trim() === '') return null;
    try {
      if (input.bookForSymbol) {
        const book = input.bookForSymbol(symbol);
        if (book == null || !book.servable) return null;
        const observedAt = book.observedAt();
        if (observedAt == null) return null;
        const top = book.top();
        if (top == null) return null;
        const mid = midFromVenueBook(
          {
            bids: top.bestBid != null && top.bestBidQty != null ? [[top.bestBid, top.bestBidQty]] : [],
            asks: top.bestAsk != null && top.bestAskQty != null ? [[top.bestAsk, top.bestAskQty]] : [],
          },
          requirement,
        );
        if (mid == null || String(mid).trim() === '') return null;
        return { mid, asOf: observedAt };
      }

      const snap = await input.adapter.snapshotBook(symbol, limit);
      const observedAt = readObservedAt(snap);
      if (observedAt == null) return null;
      const mid = midFromVenueBook(snap, requirement);
      if (mid == null || String(mid).trim() === '') return null;
      return { mid, asOf: observedAt };
    } catch {
      return null;
    }
  };
}

export function createOtcMidSourceFromConfig(input: {
  midsEnv: string;
  midFromVenue: boolean;
  venueAdapter: Pick<MarketDataAdapter, 'snapshotBook'> | null;
  venueSymbols: string;
  bookForSymbol?: (symbol: string) => MaintainedVenueBookPort | null;
}): { source: OtcMidSource; liveObservationFeed: boolean } {
  const config = createConfigOtcMidSource(input.midsEnv);
  if (!input.midFromVenue || input.venueAdapter == null) {
    return { source: config, liveObservationFeed: false };
  }
  const map = parseVenueMarkSymbols(input.venueSymbols);
  const venue = createVenueOtcMidSource({
    adapter: input.venueAdapter,
    resolveSymbol: (pairKey) => map.get(pairKey) ?? null,
    ...(input.bookForSymbol ? { bookForSymbol: input.bookForSymbol } : {}),
  });
  return { source: venue, liveObservationFeed: true };
}
