import { orderHoldAccount, type AccountRef } from '@intafaced/ledger-client';

export function holdAccountOf(order: { readonly id: string; readonly userId: string; readonly holdAsset: string }): AccountRef {
  return orderHoldAccount(order.userId, order.holdAsset, order.id);
}
