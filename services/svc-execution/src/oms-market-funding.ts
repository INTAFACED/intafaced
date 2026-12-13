import type { FundingRate, MarketDataAdapter } from '@intafaced/venue-contracts';

export type OmsFundingFn = (symbol: string) => Promise<FundingRate>;

export function marketDataAdapterFunding(adapter: MarketDataAdapter): OmsFundingFn {
  return async (symbol) => {
    if (!adapter.fundingRate) {
      throw new Error(`${adapter.venue.id}: fundingRate is not wired on this market-data adapter`);
    }
    return adapter.fundingRate(symbol);
  };
}
