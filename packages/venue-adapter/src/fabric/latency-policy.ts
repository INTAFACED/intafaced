export const LATENCY_GRADING_MEASUREMENT = 'rest-round-trip' as const;
export const LATENCY_GRADING_WS_MEASUREMENT = 'ws-round-trip' as const;

export type LatencyPolicySummary = ReturnType<typeof describeLatencyGradingPolicy>;

export function describeLatencyGradingPolicy() {
  return {
    measurement: LATENCY_GRADING_MEASUREMENT,
    wsMeasurement: LATENCY_GRADING_WS_MEASUREMENT,
    measurementNotEstimate: true as const,
    unscoredRoutingWeightZero: true as const,
    ungradedIsNotLowScore: true as const,
    usesRoundTripP95: true as const,
    usesRejectRate: true as const,
    usesStaleness: true as const,
    thresholdsOwnerUnruled: true as const,
    inventsLetterToBpsScaling: false as const,
    inventsDefaultGrade: false as const,
    inventsVenueList: false as const,
    wsRoundTripMeasured: true as const,
    streamLagNotMeasured: true as const,
  };
}
