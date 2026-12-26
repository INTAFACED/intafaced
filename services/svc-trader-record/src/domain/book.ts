import { abs, Balances, mul, ZERO, type Amount } from '../money.js';
import { notional, rawMoves, sizeChange, type Event, type Fill } from './events.js';

export interface Held {
  readonly size: Amount;
  /** What was paid for it, fees not counted. Negative for a short: what was received. */
  readonly cost: Amount;
}
const NOTHING: Held = { size: ZERO, cost: ZERO };

/** The part of `cost` that belongs to `part` of `whole`. A trade of nothing, should the venue ever list one, has no part in anything. */
const share = (cost: Amount, part: Amount, whole: Amount): Amount => (whole === ZERO ? ZERO : (cost * abs(part)) / abs(whole));

/** What a trade does to a perp position, and the result of the part it closes. Null: it closes nothing. */
export function trade({ size, cost }: Held, fill: Fill): { readonly held: Held; readonly result: Amount | null } {
  const change = sizeChange(fill);
  const value = fill.buy ? notional(fill) : -notional(fill);
  const next = size + change;
  if (size === ZERO || size > ZERO === change > ZERO) return { held: { size: next, cost: cost + value }, result: null };
  const closes = abs(change) < abs(size) ? change : -size;
  const released = share(cost, closes, size);
  const paid = share(value, closes, change);
  // What goes past zero opens the other way, at this trade's price.
  return { held: { size: next, cost: cost - released + (value - paid) }, result: -paid - released };
}

/** The venue rounds the entry price to the last digit a price can have, and its results to six decimals. */
export const agrees = (result: Amount, { closed, closes, priceUnit }: { closed: Amount; closes: Amount; priceUnit: Amount }): boolean =>
  abs(result - closed) <= mul(abs(closes), priceUnit) + 2n * 10n ** 12n;

interface Applied {
  readonly moves: Balances;
  readonly result: Amount | null;
}

/**
 * The account, worked out from the events alone. Results of perps come from size and price at average cost: both of those have to agree
 * with the venue's own sums. The result the venue states for each trade is rounded. Coins are only counted.
 */
export class Book {
  /** What a person sees as their balance: without the result of positions that are still open. */
  readonly wallet = new Balances();
  readonly positions = new Map<string, Held>();

  constructor(cash?: Balances) {
    for (const [token, amount] of cash?.by ?? []) this.wallet.add(token, amount);
  }

  position(coin: string): Held {
    return this.positions.get(coin) ?? NOTHING;
  }

  /** What the event did to each coin's balance, and the result of what it closed, before fees. Null: a coin, or nothing closed. */
  apply(event: Event): Applied {
    const moves = new Balances();
    let result: Amount | null = null;
    if (event.kind === 'fill' && event.market.kind === 'perp') {
      const next = trade(this.position(event.coin), event);
      this.positions.set(event.coin, next.held);
      result = next.result;
      if (result !== null) moves.add(event.market.token, result);
      moves.add(event.feeToken, -(event.venueFee + event.appFee));
    } else moves.addAll(rawMoves(event));
    for (const [token, amount] of moves.by) this.wallet.add(token, amount);
    return { moves, result };
  }
}
