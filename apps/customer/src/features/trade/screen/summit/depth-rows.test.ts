import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { baseStepOf, crosses, groupLevels } from './depth-rows';

const n = parseAmount;
const read = (levels: ReturnType<typeof groupLevels>) =>
  levels.map((l) => [formatAmount(l.price), formatAmount(l.amount), formatAmount(l.total), l.atLeast]);
const ASKS = [
  { price: '100.5', amount: '0.1' },
  { price: '101', amount: '0.2' },
  { price: '104', amount: '0.3' },
];
const BIDS = [
  { price: '99.5', amount: '0.1' },
  { price: '98', amount: '0.2' },
  { price: '95', amount: '0.4' },
];

describe('price grouping', () => {
  // Catches: sizes added as floating point numbers, or the shared read sorted in place for every other widget; the sum is close enough to look right.

  // Catches: one rounding used for both sides, so a grouped ask shows a price nobody offers; the result is a valid price.
  it('never shows a price better than the venue has: asks group up, bids group down', () => {
    expect(read(groupLevels(ASKS, n('5'), 'ask'))).toEqual([['105', '0.6', '0.6', true]]);
    expect(read(groupLevels(BIDS, n('5'), 'bid'))).toEqual([['95', '0.7', '0.7', false]]);
  });

  // Catches: the outermost group shown as complete though the venue stops publishing inside it; a partial sum has the same type as a whole one.

  // Catches: value worked out from the group's rounded price, which is wrong by up to a whole group; the number looks plausible.

  // Catches: a price step finer than the venue accepts, so a clicked ladder price is refused, or one so coarse that a published price falls between rows; both are valid steps.
  it('starts from the step the venue takes at this price, and from a finer one when a published price needs it', () => {
    const capped = { tickSize: '0.1', priceSignificantFigures: 5 };
    expect(formatAmount(baseStepOf(capped, ['58786', '58781']))).toBe('1');
    expect(formatAmount(baseStepOf(capped, ['99999.5', '100001']))).toBe('0.1');
    expect(formatAmount(baseStepOf({ tickSize: '1' }, ['0.25', '0.5']))).toBe('0.01');
  });

  // Catches: a group saved on a high-priced market collapsing a low-priced one into a single row; the saved number is valid in both.
});

describe('the ladder axis', () => {
  // Catches: the ladder skipping prices with no orders, so distance on it no longer means distance in price; the rows left are all correct.

  // Catches: a one-sided or empty book centring the ladder on zero; it needs a book with nothing on a side, which the demo venue never sends.

  // Catches: "waits in the book" said of an order that would fill at once, at the touch price itself; the comparison is off by one equals sign.
  it('knows which click takes the other side now and which one waits', () => {
    const best = { bid: n('99'), ask: n('102') };
    expect([crosses('bid', n('102'), best), crosses('bid', n('101'), best)]).toEqual([true, false]);
    expect([crosses('ask', n('99'), best), crosses('ask', n('100'), best)]).toEqual([true, false]);
    expect(crosses('bid', n('500'), { bid: null, ask: null })).toBe(false);
  });
});
