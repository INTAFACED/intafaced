import { formatAmount } from '@intafaced/ledger-client/money';
import type { MarketDataAdapter, BookTop } from '@intafaced/venue-contracts';
import {
  createVenueMarketDataAdapter as createVenueMarketDataAdapterFromFabric,
  type VenueMarketDataOptions,
} from '@intafaced/venue-adapter';
import type { MarkRequest, MarkSource, QuotedMarkSource } from './liquidation-tick.js';
import { markSourceFromBook, midFromBook } from './mark-source.js';
import {
  DEFAULT_DEPTH_QUOTE_POLICY,
  bestLevelIsQuotable,
  depthRequirement,
  type DepthQuotePolicy,
  type DepthQuoteRequirement,
} from './mark-from-depth.js';
import { DEFAULT_FUTURES_MARK_POLICY, acceptableForMarking, type MarkPolicy } from './mark-policy.js';

export type VenueSymbolResolver = (marketId: string) => string | null;

interface VenueTopOfBook {
  bids: readonly (readonly [bigint, bigint])[];
  asks: readonly (readonly [bigint, bigint])[];
}

export function bestFromVenueBook(
  snapshot: VenueTopOfBook,
  requirement: DepthQuoteRequirement,
): { bestBid: string | null; bestAsk: string | null } {
  const side = (level: readonly [bigint, bigint] | undefined): string | null => {
    if (!level) return null;
    const [price, quantity] = level;
    if (typeof price !== 'bigint' || typeof quantity !== 'bigint') return null;
    return bestLevelIsQuotable(price, quantity, requirement) ? formatAmount(price) : null;
  };

  return { bestBid: side(snapshot.bids[0]), bestAsk: side(snapshot.asks[0]) };
}

export function midFromVenueBook(snapshot: VenueTopOfBook, requirement: DepthQuoteRequirement): string | null {
  const { bestBid, bestAsk } = bestFromVenueBook(snapshot, requirement);
  return midFromBook(bestBid, bestAsk);
}

export function readObservedAt(snapshot: { observedAt?: unknown }): Date | null {
  const at = snapshot.observedAt;
  if (!(at instanceof Date)) return null;
  return Number.isFinite(at.getTime()) ? at : null;
}

export function markSourceFromVenuePublicBook(input: {
  adapter: Pick<MarketDataAdapter, 'snapshotBook'>;
  resolveSymbol: VenueSymbolResolver;
  policy?: MarkPolicy;
  depthLimit?: number;
  depthPolicy?: DepthQuotePolicy;
}): QuotedMarkSource {
  const limit = input.depthLimit ?? 5;
  const depthPolicy = input.depthPolicy ?? DEFAULT_DEPTH_QUOTE_POLICY;
  return markSourceFromBook({
    provenance: 'venue',
    policy: input.policy,
    async readBook(marketId, authorisesSize) {
      const symbol = input.resolveSymbol(marketId);
      if (symbol == null || symbol.trim() === '') return null;
      try {
        const snap = await input.adapter.snapshotBook(symbol, limit);
        const observedAt = readObservedAt(snap);
        if (observedAt == null) return null;
        const { bestBid, bestAsk } = bestFromVenueBook(snap, depthRequirement(authorisesSize, depthPolicy));
        return { bestBid, bestAsk, last: null, observedAt };
      } catch {
        return null;
      }
    },
  });
}

export interface MaintainedVenueBookPort {
  readonly servable: boolean;
  top(): BookTop | null;
  observedAt(): Date | null;
}

export function markSourceFromMaintainedVenueBook(input: {
  resolveSymbol: VenueSymbolResolver;
  bookForSymbol: (symbol: string) => MaintainedVenueBookPort | null;
  policy?: MarkPolicy;
  depthPolicy?: DepthQuotePolicy;
}): QuotedMarkSource {
  const depthPolicy = input.depthPolicy ?? DEFAULT_DEPTH_QUOTE_POLICY;
  return markSourceFromBook({
    provenance: 'venue',
    policy: input.policy,
    async readBook(marketId, authorisesSize) {
      const symbol = input.resolveSymbol(marketId);
      if (symbol == null || symbol.trim() === '') return null;
      const book = input.bookForSymbol(symbol);
      if (book == null || !book.servable) return null;
      const observedAt = book.observedAt();
      if (observedAt == null) return null;
      const top = book.top();
      if (top == null) return null;
      const snap: VenueTopOfBook = {
        bids: top.bestBid != null && top.bestBidQty != null ? [[top.bestBid, top.bestBidQty]] : [],
        asks: top.bestAsk != null && top.bestAskQty != null ? [[top.bestAsk, top.bestAskQty]] : [],
      };
      const { bestBid, bestAsk } = bestFromVenueBook(snap, depthRequirement(authorisesSize, depthPolicy));
      return { bestBid, bestAsk, last: null, observedAt };
    },
  });
}

export function markSourcePrefer(primary: MarkSource, secondary: MarkSource, policy: MarkPolicy = DEFAULT_FUTURES_MARK_POLICY): MarkSource {
  const quote =
    primary.quote || secondary.quote
      ? async (args: MarkRequest) => {
          const first = primary.quote ? await primary.quote(args) : null;
          if (first != null && acceptableForMarking(first, args.at, policy).ok) return first;
          const second = secondary.quote ? await secondary.quote(args) : null;
          return second ?? first;
        }
      : undefined;

  return {
    async markPrice(args) {
      const first = await primary.markPrice(args);
      if (first != null) return first;
      return secondary.markPrice(args);
    },
    ...(quote ? { quote } : {}),
  };
}

export function parseVenueMarkSymbols(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (raw == null || raw.trim() === '') return out;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const marketId = trimmed.slice(0, colon).trim();
    const symbol = trimmed.slice(colon + 1).trim();
    if (!marketId || !symbol) continue;
    out.set(marketId, symbol);
  }
  return out;
}

export type { VenueMarketDataOptions };
export const createVenueMarketDataAdapter = createVenueMarketDataAdapterFromFabric;

export function createConfiguredVenueMarkSource(input: {
  venueId: string;
  symbols: string | Map<string, string>;
  policy?: MarkPolicy;
  adapter?: Pick<MarketDataAdapter, 'snapshotBook'> | null;
  depthPolicy?: DepthQuotePolicy;
  bookForSymbol?: (symbol: string) => MaintainedVenueBookPort | null;
}): { source: QuotedMarkSource; venueId: string; symbolCount: number } | null {
  const venueId = input.venueId.trim().toLowerCase();
  if (!venueId || venueId === 'off' || venueId === 'none' || venueId === 'false') return null;

  const map = typeof input.symbols === 'string' ? parseVenueMarkSymbols(input.symbols) : input.symbols;
  const adapter = input.adapter === undefined ? createVenueMarketDataAdapter(venueId) : input.adapter;
  if (!adapter) return null;

  const resolveSymbol = (marketId: string) => map.get(marketId) ?? null;
  const source = input.bookForSymbol
    ? markSourceFromMaintainedVenueBook({
        resolveSymbol,
        bookForSymbol: input.bookForSymbol,
        policy: input.policy,
        ...(input.depthPolicy ? { depthPolicy: input.depthPolicy } : {}),
      })
    : markSourceFromVenuePublicBook({
        adapter,
        resolveSymbol,
        policy: input.policy,
        ...(input.depthPolicy ? { depthPolicy: input.depthPolicy } : {}),
      });

  return {
    venueId,
    symbolCount: map.size,
    source,
  };
}
