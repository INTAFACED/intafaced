import type { MarketDataAdapter } from '@intafaced/venue-contracts';
import { depthRequirement } from '../futures/mark-from-depth.js';
import { midFromVenueBook, parseVenueMarkSymbols, readObservedAt, type MaintainedVenueBookPort } from '../futures/mark-from-venue.js';
import { createConfigOtcMidSource, type OtcMidSource } from './mid-source.js';

const quoted = (mid: string | null, asOf: Date) => (mid == null || String(mid).trim() === '' ? null : { mid, asOf });

export function createOtcMidSourceFromConfig(input: {
  midsEnv: string;
  midFromVenue: boolean;
  venueAdapter: Pick<MarketDataAdapter, 'snapshotBook'> | null;
  venueSymbols: string;
  bookForSymbol?: (symbol: string) => MaintainedVenueBookPort | null;
}): { source: OtcMidSource; liveObservationFeed: boolean } {
  const { venueAdapter, bookForSymbol } = input;
  if (!input.midFromVenue || venueAdapter == null) return { source: createConfigOtcMidSource(input.midsEnv), liveObservationFeed: false };
  const map = parseVenueMarkSymbols(input.venueSymbols);
  const requirement = depthRequirement(null);
  const source: OtcMidSource = async (pairKey) => {
    const symbol = map.get(pairKey) ?? null;
    if (symbol == null || symbol.trim() === '') return null;
    try {
      if (bookForSymbol) {
        const book = bookForSymbol(symbol);
        const observedAt = book?.servable ? book.observedAt() : null;
        const top = observedAt == null ? null : book?.top();
        if (top == null || observedAt == null) return null;
        const bids = top.bestBid != null && top.bestBidQty != null ? [[top.bestBid, top.bestBidQty] as const] : [];
        const asks = top.bestAsk != null && top.bestAskQty != null ? [[top.bestAsk, top.bestAskQty] as const] : [];
        return quoted(midFromVenueBook({ bids, asks }, requirement), observedAt);
      }
      const snap = await venueAdapter.snapshotBook(symbol, 5);
      const observedAt = readObservedAt(snap);
      return observedAt == null ? null : quoted(midFromVenueBook(snap, requirement), observedAt);
    } catch {
      return null;
    }
  };
  return { source, liveObservationFeed: true };
}
