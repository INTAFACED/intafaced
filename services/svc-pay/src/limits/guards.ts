import { compare, formatAmount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { PayGuardRefusal, type PartialPayGuards } from '../seams/guards.js';
import { allowanceOf, inForce, usedInWindow } from './allowance.js';
import {
  loadWithdrawalLimitMode,
  loadWithdrawalLimits,
  type WithdrawalLimit,
  type WithdrawalLimitMode,
  type WithdrawalLimits,
} from './config.js';
import type { LimitOverride, LimitOverrideOf } from './identity-override.js';
import { staticLimitSource, type LimitSource } from './source.js';

export const GUARD_WITHDRAWAL_LIMIT_UNSET = 'pay.guard_withdrawal_limit_unset' as const;
const GUARD_WITHDRAWAL_LIMIT_EXCEEDED = 'pay.guard_withdrawal_limit_exceeded' as const;
export const GUARD_WITHDRAWAL_TIER_UNWIRED = 'pay.guard_withdrawal_tier_unwired' as const;
const GUARD_WITHDRAWAL_OVERRIDE_UNWIRED = 'pay.guard_withdrawal_override_unwired' as const;

export type KycTierOf = (userId: string) => Promise<string>;

export interface WithdrawalLimitGuardDeps {
  readonly sql: Sql;
  readonly env?: Record<string, string | undefined>;
  readonly tierOf?: KycTierOf;
  readonly overrideOf?: LimitOverrideOf;
  readonly source?: LimitSource;
  readonly mode?: WithdrawalLimitMode;
  readonly limits?: WithdrawalLimits;
}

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

export function createWithdrawalLimitGuards(deps: WithdrawalLimitGuardDeps): PartialPayGuards {
  const env = deps.env ?? process.env;
  const mode = deps.mode ?? loadWithdrawalLimitMode(env);
  if (mode === 'off') return {};
  const source = deps.source ?? staticLimitSource(deps.limits ?? loadWithdrawalLimits(env));

  return {
    beforeUserMoneyWithdrawal: async (ctx) => {
      if (ctx.replay.kind !== 'fresh') return;
      const side = await readIdentitySide(deps, ctx.userId, ctx.assetId);
      await ctx.tx`SELECT pg_advisory_xact_lock(hashtext(${`pay.withdrawal_limit:${ctx.userId}`}))`;
      const { limit } = await limitInForce(source, side, ctx.assetId, ctx.tx);
      const used = await usedInWindow(ctx.tx, { userId: ctx.userId, assetId: ctx.assetId, exceptClientRef: ctx.clientRef });
      const allowance = allowanceOf(limit, used);
      const leaves = ctx.amount + (ctx.fee ?? 0n);
      if (compare(ctx.amount, limit.perTx) > 0 || compare(leaves, allowance.left24h) > 0) {
        throw new PayGuardRefusal(GUARD_WITHDRAWAL_LIMIT_EXCEEDED, 'refused', {
          perTx: formatAmount(limit.perTx),
          rolling24h: formatAmount(allowance.left24h),
        });
      }
    },
  };
}
