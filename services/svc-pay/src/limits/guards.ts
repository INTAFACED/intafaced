import type { Sql } from 'postgres';
import { PayGuardRefusal } from '../seams/guards.js';
import { inForce } from './allowance.js';
import type { WithdrawalLimit } from './config.js';
import type { LimitOverride, LimitOverrideOf } from './identity-override.js';
import type { LimitSource } from './source.js';

const GUARD_WITHDRAWAL_LIMIT_UNSET = 'pay.guard_withdrawal_limit_unset' as const;
export const GUARD_WITHDRAWAL_TIER_UNWIRED = 'pay.guard_withdrawal_tier_unwired' as const;
const GUARD_WITHDRAWAL_OVERRIDE_UNWIRED = 'pay.guard_withdrawal_override_unwired' as const;

export type KycTierOf = (userId: string) => Promise<string>;

export interface IdentityLimitSide {
  readonly tier: string;
  readonly override: LimitOverride | null;
}

export async function readIdentitySide(
  deps: { readonly tierOf?: KycTierOf; readonly overrideOf?: LimitOverrideOf },
  userId: string,
  assetId: string,
): Promise<IdentityLimitSide> {
  if (!deps.tierOf) throw new PayGuardRefusal(GUARD_WITHDRAWAL_TIER_UNWIRED, 'unavailable');
  if (!deps.overrideOf) throw new PayGuardRefusal(GUARD_WITHDRAWAL_OVERRIDE_UNWIRED, 'unavailable');
  const [tier, override] = await Promise.all([deps.tierOf(userId), deps.overrideOf(userId, assetId)]);
  return { tier, override };
}

export async function limitInForce(
  source: LimitSource,
  side: IdentityLimitSide,
  assetId: string,
  q: Sql,
): Promise<{ base: WithdrawalLimit; limit: WithdrawalLimit }> {
  const base = await source.get(side.tier, assetId, q);
  if (!base) throw new PayGuardRefusal(GUARD_WITHDRAWAL_LIMIT_UNSET, 'refused');
  return { base, limit: inForce(base, side.override) };
}
