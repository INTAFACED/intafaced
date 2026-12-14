export const CAPTURE_LAKE_RECORD_KINDS = ['book', 'hole'] as const;

export type CaptureLakePolicySummary = ReturnType<typeof describeCaptureLakePolicy>;

export function describeCaptureLakePolicy() {
  return {
    recordKinds: CAPTURE_LAKE_RECORD_KINDS,
    unconnectedVenueIsHole: true as const,
    quietMarketIsBookNotHole: true as const,
    holeNotSyntheticEmptyBook: true as const,
    bookFromCaptureNullOnHole: true as const,
    midFromCaptureNeverInvented: true as const,
    holeRoutingWeightZero: true as const,
    noTsdbInModule: true as const,
    noRetentionPolicyInModule: true as const,
    inventsQuietMarket: false as const,
    inventsMids: false as const,
  };
}

export function allowsQuietMarketBook(adapterPresent: boolean, venueIdMatches: boolean): boolean {
  return adapterPresent && venueIdMatches;
}

export function wouldCollapseHoleToEmptyBook(adapterPresent: boolean, venueIdMatches: boolean): boolean {
  return !adapterPresent || !venueIdMatches;
}

export function allowsPersistenceClaim(claim: 'tsdb' | 'retention' | 'compose'): false {
  void claim;
  return false;
}
