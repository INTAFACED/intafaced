import { accrueWithFreezes } from './freeze.js';
import { accrueCommission, type CommissionRow, type FeeEvent, type TierRate } from './commission.js';
import { resolveAccrualTiers, type AccrualTierLaw } from './commission-rate-law.js';

export type AccrueTreeUnderAuthorityInput = {
  readonly fee: FeeEvent;
  readonly parent: ReadonlyMap<string, string>;
  readonly law: AccrualTierLaw;
  readonly frozenBeneficiaryIds?: ReadonlySet<string>;
  readonly maxDepth?: number;
};

export type AccrueTreeUnderAuthorityResult = {
  readonly rows: readonly CommissionRow[];
  readonly frozenSkipped: number;
  readonly tiersUsed: readonly TierRate[];
};

export function accrueTreeUnderRateAuthority(input: AccrueTreeUnderAuthorityInput): AccrueTreeUnderAuthorityResult {
  const tiers = resolveAccrualTiers(input.law);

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
  };
}
