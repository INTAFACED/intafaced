import { formatAmount, type AccountRef, type Amount, type Balance } from '@intafaced/ledger-client';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { recipeInsuranceAccount } from './insurance-bound.js';
import { formatAccountRef } from './profit-source.js';

export const INSURANCE_FUND_EMPTY = 'trade.insurance_fund_empty' as const;

export interface InsuranceListingGateInput {
  readonly kind: string;
  readonly status: string;
  readonly paper: boolean;
  readonly quoteAsset: string;
  readonly balance: (ref: AccountRef) => Promise<Balance>;
}

export interface InsuranceListingGateOk {
  readonly ok: true;
  readonly account: AccountRef;
  readonly available: Amount;
}

export interface InsuranceListingGateRefuse {
  readonly ok: false;
  readonly account: AccountRef;
  readonly available: Amount;
  readonly reason: string;
  readonly code: typeof INSURANCE_FUND_EMPTY;
}

export type InsuranceListingGateCheck = InsuranceListingGateOk | InsuranceListingGateRefuse;

export async function checkInsuranceFundedForListing(input: InsuranceListingGateInput): Promise<InsuranceListingGateCheck> {
  const account = recipeInsuranceAccount(input.quoteAsset);

  if (input.kind !== 'futures' || input.paper || input.status !== 'active') {
    return { ok: true, account, available: 0n };
  }

  const { amount: available } = await input.balance(account);
  if (available <= 0n) {
    logRefusalSpec('trade.insurance_fund_empty');
    return {
      ok: false,
      account,
      available,
      code: INSURANCE_FUND_EMPTY,
      reason:
        `Futures cannot be listed for real money yet: insurance fund ${formatAccountRef(account)} ` +
        `holds ${formatAmount(available)} ${input.quoteAsset}. A positive balance is required. The target size is not set here.`,
    };
  }

  return { ok: true, account, available };
}

export { presentInsuranceListingPolicy } from './futures-policy.js';
