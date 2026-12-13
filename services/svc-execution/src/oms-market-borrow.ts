import type { BorrowRate, MarketDataAdapter } from '@intafaced/venue-contracts';

export type OmsBorrowFn = (asset: string) => Promise<BorrowRate>;

export function marketDataAdapterBorrow(adapter: MarketDataAdapter): OmsBorrowFn {
  return async (asset) => {
    if (!adapter.borrowRate) {
      throw new Error(`${adapter.venue.id}: borrowRate is not wired on this market-data adapter`);
    }
    return adapter.borrowRate(asset);
  };
}
