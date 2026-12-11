import { ACCEPTED_INTERNAL_PREFERENCE_BPS, capInternalPreferenceBps } from './router.js';

export type SorRoutingPolicySummary = ReturnType<typeof describeSorRoutingPolicy>;

export function describeSorRoutingPolicy() {
  return {
    acceptedInternalPreferenceBps: ACCEPTED_INTERNAL_PREFERENCE_BPS,
    preferenceCappedAtAccepted: true as const,
    worseInternalStillLoses: true as const,
    rankingUsesEffectivePrice: true as const,
    incompleteCostRefused: true as const,
    zeroWeightUnscoredLatency: true as const,
    noSecondRankingRule: true as const,
    inventsVenuePreference: false as const,
    inventsDefaultSpread: false as const,
  };
}

export function resolvesInternalPreferenceBps(requested?: number): number {
  return capInternalPreferenceBps(requested);
}
