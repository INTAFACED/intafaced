import type { AccountRef } from './types.js';

export const CUSTODY_LAYER_OFF_CODE = 'ledger.custody_layer_off';

const MERCHANT_MONEY_PREFIXES = ['pay:clearing:', 'pay:proceeds:'] as const;

export function isCustomerBalanceAccount(ref: Pick<AccountRef, 'ownerType' | 'ownerId'>): boolean {
  if (ref.ownerType === 'user' || ref.ownerType === 'subaccount') return true;
  if (ref.ownerType === 'module') return MERCHANT_MONEY_PREFIXES.some((p) => ref.ownerId.startsWith(p));
  return false;
}

export function movesCustomerBalance(entries: readonly { readonly account: Pick<AccountRef, 'ownerType' | 'ownerId'> }[]): boolean {
  return entries.some((e) => isCustomerBalanceAccount(e.account));
}
