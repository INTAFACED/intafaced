export const ADL_DISCLOSURE_VERSION = 'DIRECTION-2026-07-31:34' as const;

export const ADL_DISCLOSURE_COPY =
  'Auto-deleveraging (ADL) is a last-resort risk control. If a liquidated ' +
  'position\u2019s shortfall cannot be covered by its margin and the insurance fund, ' +
  'the platform may reduce profitable opposite-side positions. ADL does not run ' +
  'silently: a disclosure event is recorded before any reduce, and thresholds or ' +
  'ranking are owner-configured (unset \u2192 ADL refuses rather than inventing ' +
  'parameters).';

export type FuturesJobsCapabilityNote = {
  readonly orderableEnabled: boolean;
  readonly orderableDefault: false;
  readonly jobsEnabled: boolean;
  readonly jobsDefault: false;
  readonly profitSourceConfigured: boolean;
  readonly profitSourceDefault: false;
  readonly nextFundingTimestamp: 'unpublished';
  readonly indexPrice: 'unpublished';
  readonly ladderNumbers: 'd3_unset';
  readonly insuranceEmptyBlocksLiveList: true;
  readonly insuranceTargetSize: 'owner_unset';
  readonly fundingMaxAbsRateConfigured: boolean;
  readonly fundingMaxAbsRateDefault: false;
  readonly fundingMarketCount: number;
  readonly venueMarkConfigured: boolean;
  readonly venueMarkDefault: false;
  readonly fundingIntervalConfigured: boolean;
  readonly fundingIntervalDefault: false;
};

export function presentFuturesJobsCapabilityNote(input: {
  readonly jobsEnabled?: boolean;
  readonly orderableEnabled?: boolean;
  readonly profitSourceConfigured?: boolean;
  readonly fundingMaxAbsRateConfigured?: boolean;
  readonly fundingMarketCount?: number;
  readonly venueMarkConfigured?: boolean;
  readonly fundingIntervalConfigured?: boolean;
}): FuturesJobsCapabilityNote {
  const raw = input.fundingMarketCount;
  const fundingMarketCount = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  return {
    orderableEnabled: input.orderableEnabled === true,
    orderableDefault: false,
    jobsEnabled: input.jobsEnabled === true,
    jobsDefault: false,
    profitSourceConfigured: input.profitSourceConfigured === true,
    profitSourceDefault: false,
    nextFundingTimestamp: 'unpublished',
    indexPrice: 'unpublished',
    ladderNumbers: 'd3_unset',
    insuranceEmptyBlocksLiveList: true,
    insuranceTargetSize: 'owner_unset',
    fundingMaxAbsRateConfigured: input.fundingMaxAbsRateConfigured === true,
    fundingMaxAbsRateDefault: false,
    fundingMarketCount,
    venueMarkConfigured: input.venueMarkConfigured === true,
    venueMarkDefault: false,
    fundingIntervalConfigured: input.fundingIntervalConfigured === true,
    fundingIntervalDefault: false,
  };
}

export function presentInsuranceListingPolicy(): {
  readonly emptyPotBlocksLiveList: true;
  readonly targetSize: 'owner_unset';
} {
  return { emptyPotBlocksLiveList: true, targetSize: 'owner_unset' };
}
