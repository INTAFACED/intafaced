import { QUANT_QUOTA_PROFILE_UNSET, QUANT_SANDBOX_LIMIT_UNSET, QuantError } from '../errors.js';
import { SANDBOX_LIMIT_NAMES, SANDBOX_LIMITS, type AppliedProfile, type SandboxLimit, type SandboxLimitRow } from '../quota/quota.js';

export interface RunLimits {
  readonly wallClockMs: number;
  readonly memoryBytes: number;
  readonly outputBytes: number;
}

export function requireRunLimits(profile: AppliedProfile | null, rows: readonly SandboxLimitRow[]): RunLimits {
  if (!profile) throw new QuantError(QUANT_QUOTA_PROFILE_UNSET, 'no quota profile applies to this account: the default profile is not set');
  const value = (limit: SandboxLimit): number => {
    const stored = rows.find((row) => row.limit === limit)?.value ?? null;
    if (stored === null) {
      throw new QuantError(QUANT_SANDBOX_LIMIT_UNSET, `${limit}: the limit for ${SANDBOX_LIMIT_NAMES[limit]} is not set, so no run starts`);
    }
    return stored > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(stored);
  };
  const [wallClockMs, memoryBytes, outputBytes] = SANDBOX_LIMITS.map(value) as [number, number, number];
  return { wallClockMs, memoryBytes, outputBytes };
}
