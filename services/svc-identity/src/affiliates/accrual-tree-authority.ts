import { accrueWithFreezes } from './freeze.js';
import { accrueCommission, type CommissionRow, type FeeEvent, type TierRate } from './commission.js';
import {
  AccrualRateRefuseError,
  AFFILIATE_ACCRUAL_RATE_RESIDUAL,
  resolveAccrualTiers,
  type AccrualTierLaw,
} from './commission-rate-law.js';

export type AccrueTreeMode = 'dryRun' | 'durable';

export type AccrueTreeUnderAuthorityInput = {
  readonly fee: FeeEvent;
  readonly parent: ReadonlyMap<string, string>;
  readonly law: AccrualTierLaw;
  readonly frozenBeneficiaryIds?: ReadonlySet<string>;
  readonly maxDepth?: number;
  readonly simulationTiers?: readonly TierRate[] | null;
  readonly mode: AccrueTreeMode;
};

export type AccrueTreeUnderAuthorityResult = {
  readonly rows: readonly CommissionRow[];
  readonly frozenSkipped: number;
  readonly tiersUsed: readonly TierRate[];
  readonly mode: AccrueTreeMode;
};

export function accrueTreeUnderRateAuthority(input: AccrueTreeUnderAuthorityInput): AccrueTreeUnderAuthorityResult {
  if (input.mode === 'durable' && input.simulationTiers && input.simulationTiers.length > 0) {
    throw new AccrualRateRefuseError(
      'Durable affiliate accrual refuses per-call tiers — owner-published IDENTITY_AFFILIATE_ACCRUAL_TIERS_JSON only (never invent commissions)',
      'affiliate.accrual.invent_refused',
      AFFILIATE_ACCRUAL_RATE_RESIDUAL,
    );
  }

  const tiers = resolveAccrualTiers({
    requestTiers: input.mode === 'dryRun' ? input.simulationTiers : undefined,
    law: input.law,
  });

  const frozen = input.frozenBeneficiaryIds ?? new Set<string>();
  const without = accrueCommission({
    fee: input.fee,
    parent: input.parent,
    tiers,
    maxDepth: input.maxDepth,
  });
  const rows = accrueWithFreezes({
    fee: input.fee,
    parent: input.parent,
    tiers,
    frozenBeneficiaryIds: frozen,
    maxDepth: input.maxDepth,
  });

  return {
    rows,
    frozenSkipped: Math.max(0, without.length - rows.length),
    tiersUsed: tiers,
    mode: input.mode,
  };
}

export function accrualTreeAuthorityStatusLine(law: AccrualTierLaw): string {
  if (!law.published) return 'authority=0 published=0 tiers=0';
  return `authority=1 published=1 tiers=${law.tiers.length}`;
}
