import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client';
import { planGrid } from './plan.js';

describe('planGrid', () => {
  // Catches: a grid level on a sixth significant figure, which the venue refuses, so that level never trades; the TEST venue's markets have no tick that fine.
  it('every level between the bounds is a price the venue takes', () => {
    const plan = (priceSignificantFigures: number | null) =>
      planGrid({
        lower: a('3000'),
        upper: a('3100'),
        count: 4,
        investment: a('1000'),
        market: {
          tickSize: a('0.01'),
          priceSignificantFigures,
          lotSize: a('0.0001'),
          minQty: a('0.0001'),
          minNotional: a('10'),
          maxQty: null,
        },
      }).levels.map((level) => formatAmount(level.price));
    expect(plan(5)).toEqual(['3000', '3033.3', '3066.6', '3100']);
    expect(plan(null)).toEqual(['3000', '3033.33', '3066.66', '3100']);
  });
});
