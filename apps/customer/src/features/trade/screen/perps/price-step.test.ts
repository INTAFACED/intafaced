import { describe, expect, it } from 'vitest';
import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { priceStepOf, stepPrice } from './price-step';

const CAPPED = { tickSize: '0.001', priceSignificantFigures: 5 };
const venueTakes = (price: string) => onVenuePriceRule(price, CAPPED.tickSize, 'down') === price;

describe('the price stepper moves by the step the venue takes at the typed price', () => {
  it('from 95000 a step up is 95001, a price the venue takes, not 95000.001', () => {
    expect(priceStepOf(CAPPED, '95000')).toBe('1');
    const up = stepPrice('95000', priceStepOf(CAPPED, '95000'), 1);
    expect(up).toBe('95001');
    expect(venueTakes(up)).toBe(true);
  });

  it('below the cap it keeps the finer step, and with no price typed it moves by the tick', () => {
    expect(priceStepOf(CAPPED, '9500.1')).toBe('0.1');
    expect(priceStepOf(CAPPED, '0.5')).toBe('0.001');
    expect(priceStepOf(CAPPED, '')).toBe('0.001');
    expect(priceStepOf(CAPPED, null)).toBe('0.001');
  });

  it('a market that publishes no cap keeps its tick', () => {
    expect(priceStepOf({ tickSize: '0.1', priceSignificantFigures: null }, '60000')).toBe('0.1');
    expect(priceStepOf({ tickSize: '0.1' }, '60000')).toBe('0.1');
  });
});
