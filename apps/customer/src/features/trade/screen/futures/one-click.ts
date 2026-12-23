import { orderWorthAtMost } from '@intafaced/venue-contracts';
import { PERP_ONE_CLICK_MAX_QUOTE } from '@intafaced/contracts/trade-instant-preferences';
import { parseAmount } from '../../../../shared/money';
import type { OrderIntent } from '../../venue-api';

/** What only a review says or asks. While any of these stands, one press never sends the order: it opens the review. */
export interface OnlyAReviewSays {
  readonly routed: boolean;
  readonly pricesAway: boolean;
  readonly sessionNeeded: boolean;
  readonly feeNotAllowed: boolean;
  readonly positionUnread: boolean;
  readonly positionChanged: boolean;
  readonly leverageNotSet: boolean;
  readonly marginNotCovered: boolean;
  readonly termsUnread: boolean;
  readonly tierToAccept: boolean;
  readonly limitReached: boolean;
  readonly limitUnread: boolean;
  readonly checklist: boolean;
  readonly exits: boolean;
  readonly sizedFromRisk: boolean;
  readonly priceMoved: boolean;
}

export interface OnePress {
  readonly order: Pick<OrderIntent, 'type' | 'side' | 'amount' | 'price' | 'trigger'>;
  readonly best: { readonly bid: string | null; readonly fresh: boolean };
  readonly review: OnlyAReviewSays;
}

/** One press sends a plain limit order worth at most the largest one, at a price the desk can still see. Anything else is reviewed. */
export function sendsAtOnce({ order, best, review }: OnePress): boolean {
  if (order.type !== 'limit' || order.trigger || !best.fresh) return false;
  if (Object.values(review).some(Boolean)) return false;
  const worth = orderWorthAtMost(
    { side: order.side, amount: parseAmount(order.amount), price: parseAmount(order.price) },
    best.bid === null ? null : parseAmount(best.bid),
  );
  return worth !== null && worth > 0n && worth <= parseAmount(PERP_ONE_CLICK_MAX_QUOTE);
}
