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
