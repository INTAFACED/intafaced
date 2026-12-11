import type { MarketDataAdapter } from '@intafaced/venue-contracts';
import { depthRequirement, type DepthQuotePolicy } from '../futures/mark-from-depth.js';
import { midFromVenueBook, readObservedAt, type MaintainedVenueBookPort } from '../futures/mark-from-venue.js';
import { DEFAULT_FUTURES_MARK_POLICY, acceptableForMarking, type MarkPolicy } from '../futures/mark-policy.js';
import { toQuotedMark } from '../futures/mark-source.js';
import { AcceptedMmMid } from './accepted-mid.js';
import { parseMmSeedMids } from './seed-jobs.js';

export type MmMidSource = (marketId: string) => AcceptedMmMid | null | Promise<AcceptedMmMid | null>;

export function createConfigMmMidSource(mids: ReadonlyMap<string, string>): MmMidSource {
  return (marketId) => {
    const mid = mids.get(marketId);
    if (mid == null || mid.trim() === '') return null;
    return AcceptedMmMid.configured(mid);
  };
}

export function createVenueMmMidSource(input: {
  adapter: Pick<MarketDataAdapter, 'snapshotBook'>;
  resolveSymbol: (marketId: string) => string | null;
  bookForSymbol?: (symbol: string) => MaintainedVenueBookPort | null;
  depthLimit?: number;
  depthPolicy?: DepthQuotePolicy;
  policy?: MarkPolicy;
  now?: () => Date;
}): MmMidSource {
  const limit = input.depthLimit ?? 5;
  const policy = input.policy ?? DEFAULT_FUTURES_MARK_POLICY;
  const readNow = input.now ?? (() => new Date());
  const requirement = input.depthPolicy ? depthRequirement(null, input.depthPolicy) : depthRequirement(null);
  return async (marketId) => {
    const symbol = input.resolveSymbol(marketId);
    if (symbol == null || symbol.trim() === '') return null;
    try {
      if (input.bookForSymbol) {
        const book = input.bookForSymbol(symbol);
        if (book == null || !book.servable) return null;
        const observedAt = book.observedAt();
        if (observedAt == null || !Number.isFinite(observedAt.getTime())) return null;
        const top = book.top();
        if (top == null) return null;
        const mid = midFromVenueBook(
          {
            bids: top.bestBid != null && top.bestBidQty != null ? [[top.bestBid, top.bestBidQty]] : [],
            asks: top.bestAsk != null && top.bestAskQty != null ? [[top.bestAsk, top.bestAskQty]] : [],
          },
          requirement,
        );
        if (mid == null) return null;
        const quote = toQuotedMark({ marketId, symbol, price: mid, quality: 'mid', asOfMs: observedAt.getTime() });
        if (quote == null) return null;
        if (!acceptableForMarking(quote, readNow(), policy).ok) return null;
        return AcceptedMmMid.venue(mid);
      }

      const snap = await input.adapter.snapshotBook(symbol, limit);

      const observedAt = readObservedAt(snap);
      if (observedAt == null) return null;

      const mid = midFromVenueBook(snap, requirement);
      if (mid == null) return null;

      const quote = toQuotedMark({ marketId, symbol, price: mid, quality: 'mid', asOfMs: observedAt.getTime() });
      if (quote == null) return null;
      if (!acceptableForMarking(quote, readNow(), policy).ok) return null;

      return AcceptedMmMid.venue(mid);
    } catch {
      return null;
    }
  };
}

export function chainMmMidSources(...sources: readonly MmMidSource[]): MmMidSource {
  return async (marketId) => {
    for (const src of sources) {
      const mid = await src(marketId);
      if (mid != null) return mid;
    }
    return null;
  };
}

export function createMmMidSourceFromConfig(input: {
  midsEnv: string;
  midFromVenue: boolean;
  venueAdapter: Pick<MarketDataAdapter, 'snapshotBook'> | null;
  resolveVenueSymbol: (marketId: string) => string | null;
  bookForSymbol?: (symbol: string) => MaintainedVenueBookPort | null;
  depthPolicy?: DepthQuotePolicy;
  policy?: MarkPolicy;
  now?: () => Date;
}): MmMidSource {
  const config = createConfigMmMidSource(parseMmSeedMids(input.midsEnv));
  if (!input.midFromVenue || input.venueAdapter == null) {
    return config;
  }
  const venue = createVenueMmMidSource({
    adapter: input.venueAdapter,
    resolveSymbol: input.resolveVenueSymbol,
    ...(input.bookForSymbol ? { bookForSymbol: input.bookForSymbol } : {}),
    ...(input.depthPolicy ? { depthPolicy: input.depthPolicy } : {}),
    ...(input.policy ? { policy: input.policy } : {}),
    ...(input.now ? { now: input.now } : {}),
  });
  return chainMmMidSources(config, venue);
}
