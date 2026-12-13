import { PUBLIC_MARKET_DATA_VENUE_IDS } from './factory.js';

export type VenueAggregationPolicySummary = ReturnType<typeof describeVenueAggregationPolicy>;

export function describeVenueAggregationPolicy() {
  return {
    publicMarketDataVenueIds: [...PUBLIC_MARKET_DATA_VENUE_IDS],
    unknownVenueIdRefuses: true as const,
    offNoneFalseRefuses: true as const,
    publicMarketDataOnly: true as const,
    signedTradeSeparateFactory: true as const,
    inventsCredentials: false as const,
    inventsVenueList: false as const,
    inventsAdapterForUnknownId: false as const,
  };
}
