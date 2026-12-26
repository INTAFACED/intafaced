import { describe, expect, it } from 'vitest';
import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { priceStepOf } from './price-step';

const CAPPED = { tickSize: '0.001', priceSignificantFigures: 5 };
const venueTakes = (price: string) => onVenuePriceRule(price, CAPPED.tickSize, 'down') === price;

describe('the step of a price is the one the venue takes there', () => {
  it('from 95000 a step up is 95001, a price the venue takes, not 95000.001', () => {
    expect(priceStepOf(CAPPED, '95000')).toBe('1');
    expect([venueTakes('95001'), venueTakes('95000.001')]).toEqual([true, false]);
  });

  it('below the cap it keeps the finer step, and with no price typed it is the tick', () => {
    expect(priceStepOf(CAPPED, '9500.1')).toBe('0.1');
    expect(priceStepOf(CAPPED, '0.5')).toBe('0.001');
    expect(priceStepOf(CAPPED, '')).toBe('0.001');
    expect(priceStepOf(CAPPED, null)).toBe('0.001');
  });
});
