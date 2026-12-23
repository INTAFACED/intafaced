import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { sendsAtOnce, type OnlyAReviewSays } from './one-click';

const NOTHING: OnlyAReviewSays = {
  routed: false,
  pricesAway: false,
  sessionNeeded: false,
  feeNotAllowed: false,
  positionUnread: false,
  positionChanged: false,
  leverageNotSet: false,
  marginNotCovered: false,
  termsUnread: false,
  tierToAccept: false,
  limitReached: false,
  limitUnread: false,
  checklist: false,
  exits: false,
  sizedFromRisk: false,
  priceMoved: false,
};
const ONE = parseAmount('1');
const units = (max: string) => fc.bigInt({ min: 1n, max: parseAmount(max) });

describe('what one press sends', () => {
  // Invariant: whatever is on the ticket, one press never sends an order that could trade for more than $10,000, nor one its review still has something to say about.
  it('never more than the largest order, and never past an open question', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('buy' as const, 'sell' as const),
        fc.constantFrom('limit' as const, 'market' as const),
        units('0.4'),
        units('90000'),
        fc.option(units('90000'), { nil: null }),
        fc.boolean(),
        fc.option(fc.constantFrom(...(Object.keys(NOTHING) as (keyof OnlyAReviewSays)[])), { nil: null, freq: 2 }),
        (side, type, amount, price, bid, fresh, open) => {
          const sends = sendsAtOnce({
            order: { side, type, amount: formatAmount(amount), price: formatAmount(price) },
            best: { bid: bid === null ? null : formatAmount(bid), fresh },
            review: open === null ? NOTHING : { ...NOTHING, [open]: true },
          });
          const pays = side === 'buy' ? price : bid === null ? null : bid > price ? bid : price;
          const small = pays !== null && amount * pays <= parseAmount('10000') * ONE;
          expect(sends).toBe(type === 'limit' && fresh && open === null && small);
        },
      ),
      { numRuns: 2000 },
    );
  });
});
