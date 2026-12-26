// @vitest-environment node
import { expect, it } from 'vitest';
import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { priceStepOf } from '../../../../features/trade/plain';
import { nudge } from './number';

// Catches: a key press that moves a stop to a price the exchange refuses (95000.001 instead of 95001), turns 9500.1 into a float, or
// goes below zero. The keys send whatever stands there to the review.
it('moves a price by the step the exchange takes there, exactly, and never below zero', () => {
  const market = { tickSize: '0.001', priceSignificantFigures: 5 };
  const press = (price: string, by: number) => nudge(price, priceStepOf(market, price), by);
  const moved = [press('95000', 1), press('95000', -10), press('9500.1', 1), press('0.5', -1)];
  expect(moved).toEqual(['95001', '94990', '9500.2', '0.499']);
  for (const price of moved) expect(onVenuePriceRule(price, market.tickSize, 'down')).toBe(price);
  expect(nudge('1', '1', -5)).toBe('0');
  expect([nudge('abc', '1', 1), nudge('95000', '0', 1)]).toEqual(['abc', '95000']);
});
