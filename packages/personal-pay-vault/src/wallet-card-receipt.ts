import { PAY_ONCE_ABI, WALLET_CARD_ABI } from './artifact.js';
import { moreCardsAddress } from './more-cards.js';
import { payOnceAddress } from './pay-once.js';
import { WALLET_CARD_SLOT, walletCardAddress, walletCardId } from './wallet-card.js';
import { isAddressEqual, parseAbi, parseEventLogs, type Address, type Hex, type Log } from 'viem';

const transfer = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);

/** Whose card it was needs no look at ours: the payment contract takes the yes of a guard only for the wallet that pays, and for no other. */
const isOurs = (pay: Address, from: Address, { address, args }: { address: Address; args: { cardId: Hex } }): boolean =>
  isAddressEqual(address, moreCardsAddress(pay)) ||
  (isAddressEqual(address, walletCardAddress(pay)) && args.cardId === walletCardId(from, WALLET_CARD_SLOT));

/** The caller found the token's AuthorizationUsed and passes the rest of that very receipt.
 * Money into the shared contract alone cannot close a sale. Both transfers, a card's
 * acceptance and the payment to this particular seller have to agree. */
export function walletCardReceipt(
  token: Address,
  t: { from: Address; nonce: Hex; units: bigint },
  logs: Log[],
): { readonly seller: Address; /** One of `MoreCards`. Null: the everyday one. */ readonly cardId: Hex | null } | null {
  const pay = payOnceAddress(token);
  const [deposit] = parseEventLogs({ abi: transfer, logs: logs.slice(0, 1), strict: true });
  if (
    !deposit ||
    !isAddressEqual(deposit.address, token) ||
    !isAddressEqual(deposit.args.from, t.from) ||
    !isAddressEqual(deposit.args.to, pay) ||
    deposit.args.value !== t.units
  )
    return null;
  const approved = parseEventLogs({ abi: WALLET_CARD_ABI, eventName: 'Accepted', logs, strict: true }).find(
    (e) => isOurs(pay, t.from, e) && e.args.paymentId === t.nonce && e.args.amount === t.units,
  );
  if (!approved || approved.logIndex === null) return null;
  const paid = parseEventLogs({ abi: PAY_ONCE_ABI, eventName: 'Paid', logs, strict: true }).find(
    (e) =>
      isAddressEqual(e.address, pay) &&
      e.args.id === t.nonce &&
      isAddressEqual(e.args.partner, approved.args.to) &&
      e.args.amount === t.units,
  );
  if (!paid || paid.logIndex === null || paid.logIndex <= approved.logIndex) return null;
  // PayOnce emits Paid immediately after the token transfers the full purchase to the shop.
  const next = paid.logIndex;
  const delivered = parseEventLogs({ abi: transfer, logs, strict: true }).some(
    (e) =>
      e.logIndex === next - 1 &&
      isAddressEqual(e.address, token) &&
      isAddressEqual(e.args.from, pay) &&
      isAddressEqual(e.args.to, approved.args.to) &&
      e.args.value === t.units,
  );
  const cardId = isAddressEqual(approved.address, moreCardsAddress(pay)) ? approved.args.cardId : null;
  return delivered ? { seller: approved.args.to, cardId } : null;
}
export const walletCardRecipient = (...asked: Parameters<typeof walletCardReceipt>): Address | null =>
  walletCardReceipt(...asked)?.seller ?? null;
