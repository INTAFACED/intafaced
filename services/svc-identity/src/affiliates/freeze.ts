import { accrueCommission, type CommissionRow, type FeeEvent, type TierRate } from './commission.js';

export function accrueWithFreezes(input: {
  fee: FeeEvent;
  parent: ReadonlyMap<string, string>;
  tiers: readonly TierRate[];
  frozenBeneficiaryIds: ReadonlySet<string>;
  maxDepth?: number;
}): CommissionRow[] {
  const rows = accrueCommission({
    fee: input.fee,
    parent: input.parent,
    tiers: input.tiers,
    maxDepth: input.maxDepth,
  });
  return rows.filter((r) => !input.frozenBeneficiaryIds.has(r.beneficiaryId));
}
