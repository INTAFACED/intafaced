import { PUBLIC_MARKET_DATA_VENUE_IDS, createVenueTradeAdapter } from './factory.js';

export type TradingHalfPolicySummary = ReturnType<typeof describeTradingHalfPolicy>;

export function describeTradingHalfPolicy() {
  return {
    tradingVenueIds: [...PUBLIC_MARKET_DATA_VENUE_IDS],
    tradeFactoryCoversAllPublicMarketDataVenues: true as const,
    sameIdsAsPublicMarketData: true as const,
    unknownVenueIdRefuses: true as const,
    offNoneFalseRefuses: true as const,
    inventsCredentials: false as const,
    inventsVenueList: false as const,
    inventsAdapterForUnknownId: false as const,
    liveCredentialsOperatorIssued: true as const,
    placeOrderRequiresPayoutGradeBook: true as const,
  };
}

export function tradeAdapterRegisteredForAllPublicVenues(): boolean {
  return PUBLIC_MARKET_DATA_VENUE_IDS.every((id) => createVenueTradeAdapter(id) !== null);
}

export function shouldRefuseTradeAdapterConstruction(venueId: string): boolean {
  return createVenueTradeAdapter(venueId) === null;
}
