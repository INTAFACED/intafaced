import type { MarketDataAdapter, VenueBookSnapshot } from '@intafaced/venue-contracts';

export type OmsSnapshotFn = (symbol: string, limit?: number) => Promise<VenueBookSnapshot>;

export function marketDataAdapterSnapshot(adapter: MarketDataAdapter): OmsSnapshotFn {
  return async (symbol, limit) => adapter.snapshotBook(symbol, limit);
}
