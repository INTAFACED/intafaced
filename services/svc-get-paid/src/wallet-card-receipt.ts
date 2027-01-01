import { walletCardRecipient } from '@intafaced/personal-pay-vault';
import { isAddressEqual, type Address, type Log } from 'viem';
import type { Terms } from './network.js';

export function walletCardReceipt(token: Address, t: Terms, logs: Log[]): boolean {
  const to = walletCardRecipient(token, t, logs);
  return to !== null && isAddressEqual(to, t.to);
}
