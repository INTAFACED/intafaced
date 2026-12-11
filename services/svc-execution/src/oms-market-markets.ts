import type { MarketDataAdapter, VenueMarket } from '@intafaced/venue-contracts';

export type OmsMarketsFn = () => Promise<readonly VenueMarket[]>;

export function marketDataAdapterMarkets(adapter: MarketDataAdapter): OmsMarketsFn {
  return async () => adapter.markets();
}
