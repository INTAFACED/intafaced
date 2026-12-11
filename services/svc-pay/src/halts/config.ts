import { parseOwnerIntegerEnv } from '../fee-bps-env.js';

export interface PayHaltAutoTripConfig {
  readonly failures: number | null;
  readonly railFailures: number | null;
}

const PAY_HALT_AUTOTRIP_ENV = 'PAY_HALT_AUTOTRIP_FAILURES';
const PAY_HALT_AUTOTRIP_RAIL_ENV = 'PAY_HALT_AUTOTRIP_RAIL_FAILURES';

export function loadHaltAutoTripConfig(env: Record<string, string | undefined>): PayHaltAutoTripConfig {
  const parsed = parseOwnerIntegerEnv(env[PAY_HALT_AUTOTRIP_ENV]);
  const rail = parseOwnerIntegerEnv(env[PAY_HALT_AUTOTRIP_RAIL_ENV]);
  return {
    failures: parsed !== null && parsed >= 1 ? parsed : null,
    railFailures: rail !== null && rail >= 1 ? rail : null,
  };
}
