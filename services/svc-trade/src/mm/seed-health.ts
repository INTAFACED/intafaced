import { mmSeedJobsArmed } from './seed-honesty.js';

export type MmSeedHealthReason = 'jobs_off' | 'no_targets' | 'armed';

export type MmSeedHealth = {
  readonly enabled: boolean;
  readonly armed: boolean;
  readonly targetCount: number;
  readonly reason: MmSeedHealthReason;
  readonly operatorConfig?: 'read_each_tick' | 'off';
};

export function presentMmSeedHealth(input: {
  readonly enabled: boolean;
  readonly targetCount: number;
  readonly operatorTick?: boolean;
}): MmSeedHealth {
  const targetCount = Number.isFinite(input.targetCount) && input.targetCount > 0 ? Math.floor(input.targetCount) : 0;
  const armed = mmSeedJobsArmed(input.enabled, targetCount);
  let reason: MmSeedHealthReason = 'jobs_off';
  if (input.enabled === true) reason = targetCount > 0 ? 'armed' : 'no_targets';
  return {
    enabled: input.enabled === true,
    armed,
    targetCount,
    reason,
    ...(input.operatorTick === undefined ? {} : { operatorConfig: input.operatorTick ? ('read_each_tick' as const) : ('off' as const) }),
  };
}
