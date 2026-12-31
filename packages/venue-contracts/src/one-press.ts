import { max, mul, type Amount } from '@intafaced/ledger-client/money';

/**
 * The most an order at a limit price can be worth when it fills, rounded up: what the largest order sent without a review is
 * held to. A buy never pays more than its price. A sell is paid the bid where that is higher, so without a bid nobody can say.
 */
export function orderWorthAtMost(
  { side, amount, price }: { readonly side: 'buy' | 'sell'; readonly amount: Amount; readonly price: Amount },
  bid: Amount | null,
): Amount | null {
  if (side === 'buy') return mul(amount, price, 'ceil');
  return bid === null ? null : mul(amount, max(price, bid), 'ceil');
}

type Order = { readonly kind: string } & Partial<
  Record<'reduceOnly' | 'timeInForce' | 'trigger' | 'parentClientOrderKey' | 'closesEntryKey', unknown>
>;
/** One order that only closes what is open, at once: it can't rest, wait for a price or belong to another. */
export const closesAtOnce = (intent: Order): boolean =>
  intent.kind === 'place_order' &&
  intent.reduceOnly === true &&
  intent.timeInForce === 'IOC' &&
  !intent.trigger &&
  !intent.parentClientOrderKey &&
  !intent.closesEntryKey;
