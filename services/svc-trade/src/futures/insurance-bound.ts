import { formatAmount, recipes, type AccountRef, type Amount, type Balance } from '@intafaced/ledger-client';
import { formatAccountRef } from './profit-source.js';

export function recipeInsuranceAccount(assetId: string): AccountRef {
  const probe = recipes.futuresRealizeLoss({
    positionId: '00000000-0000-4000-8000-000000000000',
    userId: '00000000-0000-4000-8000-000000000000',
    assetId,
    fromMargin: 0n,
    fromInsurance: 1n,
    lossId: 'insurance-bound-probe',
  });
  const credit = probe.entries.find(
    (e) => e.direction === 'credit' && e.account.ownerType === 'house' && e.account.ownerId === 'insurance-fund',
  );
  if (!credit) {
    throw new Error('futuresRealizeLoss has no insurance credit leg — cannot bound the shortfall cover');
  }
  return credit.account;
}

export interface InsuranceBoundCheck {
  readonly ok: boolean;
  readonly account: AccountRef;
  readonly available: Amount;
  readonly reason?: string;
}

export async function checkInsuranceBound(input: {
  assetId: string;
  fromInsurance: Amount;
  balance: (ref: AccountRef) => Promise<Balance>;
}): Promise<InsuranceBoundCheck> {
  const account = recipeInsuranceAccount(input.assetId);
  if (input.fromInsurance <= 0n) {
    return { ok: true, account, available: 0n };
  }

  const { amount: available } = await input.balance(account);
  if (input.fromInsurance > available) {
    return {
      ok: false,
      account,
      available,
      reason:
        `insurance fund ${formatAccountRef(account)} holds ${formatAmount(available)} ${input.assetId} and this shortfall would ` +
        `draw ${formatAmount(input.fromInsurance)} — refusing rather than overdrawing it`,
    };
  }
  return { ok: true, account, available };
}

export const INSURANCE_UNDERFUNDED = 'trade.insurance_underfunded' as const;
