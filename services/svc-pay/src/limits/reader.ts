import type { WithdrawalAllowance } from '@intafaced/contracts';
import { formatAmount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { PayGuardRefusal } from '../seams/guards.js';
import { allowanceOf, usedInWindow } from './allowance.js';
import type { WithdrawalLimitMode } from './config.js';
import { GUARD_WITHDRAWAL_TIER_UNWIRED, limitInForce, readIdentitySide, type KycTierOf } from './guards.js';
import type { LimitOverrideOf } from './identity-override.js';
import type { LimitSource } from './source.js';
import { asAssetId } from '@intafaced/contracts/asset-id';

const GUARD_WITHDRAWAL_LIMITS_OFF = 'pay.guard_withdrawal_limits_off' as const;
export const GUARD_WITHDRAWAL_LIMITS_UNWIRED = 'pay.guard_withdrawal_limits_unwired' as const;

export type WithdrawalAllowanceView = WithdrawalAllowance;

export interface PublishedLimitsView {
  readonly enforced: boolean;
  readonly limits: Array<{ tier: string; assetId: string; perTx: string; rolling24h: string }>;
}

export interface WithdrawalLimitReader {
  allowance(userId: string, assetId: string): Promise<WithdrawalAllowanceView>;
  published(): Promise<PublishedLimitsView>;
}

export interface WithdrawalLimitReaderDeps {
  readonly sql: Sql;
  readonly source: LimitSource;
  readonly mode: WithdrawalLimitMode;
  readonly tierOf?: KycTierOf;
  readonly overrideOf?: LimitOverrideOf;
}

export function createWithdrawalLimitReader(deps: WithdrawalLimitReaderDeps): WithdrawalLimitReader {
  return {
    async allowance(userId, assetId) {
      if (deps.mode === 'off') throw new PayGuardRefusal(GUARD_WITHDRAWAL_LIMITS_OFF, 'unavailable');
      const side = await readIdentitySide(deps, userId, assetId).catch((error: unknown) => {
        throw error instanceof PayGuardRefusal ? error : new PayGuardRefusal('pay.guard_unavailable', 'unavailable');
      });
      const { base, limit } = await limitInForce(deps.source, side, assetId, deps.sql);
      const a = allowanceOf(limit, await usedInWindow(deps.sql, { userId, assetId }));
      const { tier, override } = side;
      return {
        tier,
        assetId: asAssetId(assetId),
        base: { perTx: formatAmount(base.perTx), rolling24h: formatAmount(base.rolling24h) },
        override: override && {
          perTx: override.perTx === null ? null : formatAmount(override.perTx),
          rolling24h: override.rolling24h === null ? null : formatAmount(override.rolling24h),
          expiresAt: override.expiresAt.toISOString(),
        },
        perTx: formatAmount(a.perTx),
        rolling24h: formatAmount(a.rolling24h),
        used24h: formatAmount(a.used24h),
        remaining: { perTx: formatAmount(a.perTx), rolling24h: formatAmount(a.left24h) },
        maxNow: formatAmount(a.maxNow),
      };
    },
    async published() {
      if (deps.mode === 'required' && !deps.tierOf) throw new PayGuardRefusal(GUARD_WITHDRAWAL_TIER_UNWIRED, 'unavailable');
      const rows = await deps.source.list(deps.sql);
      return {
        enforced: deps.mode === 'required',
        limits: rows.map((r) => ({
          tier: r.tier,
          assetId: r.assetId,
          perTx: formatAmount(r.perTx),
          rolling24h: formatAmount(r.rolling24h),
        })),
      };
    },
  };
}
