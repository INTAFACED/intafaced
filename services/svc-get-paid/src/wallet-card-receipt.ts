import { walletCardReceipt as receiptOf } from '@intafaced/personal-pay-vault';
import { isAddressEqual, type Address, type Hex, type Log } from 'viem';
import type { Terms } from './network.js';

/** Null: this doesn't pay this shop. `cardId`: one of the cards beside the everyday one, as the network shows it and not as it was reserved. */
export function walletCardReceipt(token: Address, t: Terms, logs: Log[]): { readonly cardId: Hex | null } | null {
  const paid = receiptOf(token, t, logs);
  return paid !== null && isAddressEqual(paid.seller, t.to) ? { cardId: paid.cardId } : null;
}
