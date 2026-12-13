export type MarketMakingPolicySummary = ReturnType<typeof describeMarketMakingPolicy>;

export function describeMarketMakingPolicy() {
  return {
    externalOnlyV1: true as const,
    internalHalfBlocked: true as const,
    killSwitchAppliesFirst: true as const,
    ownerSpreadSkewBandsOnly: true as const,
    ownerMmpThresholdsOnly: true as const,
    unsetMmpDisablesMassQuote: true as const,
    massQuoteRequiresMmpGroup: true as const,
    massQuoteRequiresCancelOnDisconnect: true as const,
    massQuotePerEntryOutcomes: true as const,
    cancelNamedQuoteGroupNeverCancelsOthers: true as const,
    missingQuoteGroupRefusesNotCancelAll: true as const,
    ridesSorCostModelOnly: true as const,
    missingMidRefused: true as const,
    missingBookRefused: true as const,
    incompleteCostRefused: true as const,
    inventsMids: false as const,
    inventsSpreadMagnitudes: false as const,
    inventsMmpThresholds: false as const,
    inventsDepth: false as const,
    noSecondMoneyBook: true as const,
  };
}
