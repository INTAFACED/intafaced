export type FuturesJobsHealthReason = 'jobs_off' | 'liq_only' | 'funding_scheduled';

export type FuturesJobsHealth = {
  readonly enabled: boolean;
  readonly jobsDefault: false;
  readonly liquidationArmed: boolean;
  readonly fundingMarketCount: number;
  readonly fundingScheduled: boolean;
  readonly fundingMaxAbsRateConfigured: boolean;
  readonly fundingMaxAbsRateDefault: false;
  readonly fundingIntervalConfigured: boolean;
  readonly fundingIntervalDefault: false;
  readonly venueMarkConfigured: boolean;
  readonly venueMarkDefault: false;
  readonly reason: FuturesJobsHealthReason;
  readonly alerts: readonly { readonly name: 'futures.liquidation'; readonly message: string }[];
};

export const LIQUIDATION_NOT_SCHEDULED = 'futures.liquidation is not scheduled';

export function liquidationJobAlerts(enabled: boolean): FuturesJobsHealth['alerts'] {
  if (enabled) return [];
  return [{ name: 'futures.liquidation', message: LIQUIDATION_NOT_SCHEDULED }];
}

export function presentFuturesJobsHealth(input: {
  readonly enabled: boolean;
  readonly fundingMarketCount: number;
  readonly fundingMaxAbsRateConfigured: boolean;
  readonly fundingIntervalConfigured?: boolean;
  readonly venueMarkConfigured?: boolean;
}): FuturesJobsHealth {
  const enabled = input.enabled === true;
  const fundingMarketCount =
    Number.isFinite(input.fundingMarketCount) && input.fundingMarketCount > 0 ? Math.floor(input.fundingMarketCount) : 0;
  const fundingIntervalConfigured = input.fundingIntervalConfigured === true;
  const fundingScheduled = enabled && fundingMarketCount > 0 && fundingIntervalConfigured;
  const fundingMaxAbsRateConfigured = input.fundingMaxAbsRateConfigured === true;
  let reason: FuturesJobsHealthReason = 'jobs_off';
  if (enabled) reason = fundingScheduled ? 'funding_scheduled' : 'liq_only';
  return {
    enabled,
    jobsDefault: false,
    liquidationArmed: enabled,
    fundingMarketCount,
    fundingScheduled,
    fundingMaxAbsRateConfigured,
    fundingMaxAbsRateDefault: false,
    fundingIntervalConfigured,
    fundingIntervalDefault: false,
    venueMarkConfigured: input.venueMarkConfigured === true,
    venueMarkDefault: false,
    reason,
    alerts: liquidationJobAlerts(enabled),
  };
}
