import {
  PAY_ONCE_ABI,
  WALLET_CARD_ABI,
  WALLET_CARD_SLOT,
  payOnceAddress,
  walletCardAddress,
  walletCardId,
} from '@intafaced/personal-pay-vault';
import { isAddressEqual, parseAbi, parseEventLogs, type Address, type Log } from 'viem';
import type { Terms } from './network.js';

const transfer = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);

/** The caller found the token's AuthorizationUsed and passes the rest of that very receipt.
 * Money into the shared contract alone cannot close a sale. Both transfers, this card's
 * acceptance and the payment to this particular seller have to agree. */
export function walletCardReceipt(token: Address, t: Terms, logs: Log[]): boolean {
  const pay = payOnceAddress(token);
  const guard = walletCardAddress(pay);
  const cardId = walletCardId(t.from, WALLET_CARD_SLOT);
  const [deposit] = parseEventLogs({ abi: transfer, logs: logs.slice(0, 1), strict: true });
  if (
    !deposit ||
    !isAddressEqual(deposit.address, token) ||
    !isAddressEqual(deposit.args.from, t.from) ||
    !isAddressEqual(deposit.args.to, pay) ||
    deposit.args.value !== t.units
  )
    return false;
  const approved = parseEventLogs({ abi: WALLET_CARD_ABI, eventName: 'Accepted', logs, strict: true }).find(
    (e) =>
      isAddressEqual(e.address, guard) &&
      e.args.cardId === cardId &&
      e.args.paymentId === t.nonce &&
      isAddressEqual(e.args.to, t.to) &&
      e.args.amount === t.units,
  );
  if (!approved || approved.logIndex === null) return false;
  const paid = parseEventLogs({ abi: PAY_ONCE_ABI, eventName: 'Paid', logs, strict: true }).find(
    (e) => isAddressEqual(e.address, pay) && e.args.id === t.nonce && isAddressEqual(e.args.partner, t.to) && e.args.amount === t.units,
  );
  if (!paid || paid.logIndex === null || paid.logIndex <= approved.logIndex) return false;
  // PayOnce emits Paid immediately after the token transfers the full purchase to the shop.
  const next = paid.logIndex;
  return parseEventLogs({ abi: transfer, logs, strict: true }).some(
    (e) =>
      e.logIndex === next - 1 &&
      isAddressEqual(e.address, token) &&
      isAddressEqual(e.args.from, pay) &&
      isAddressEqual(e.args.to, t.to) &&
      e.args.value === t.units,
  );
}
