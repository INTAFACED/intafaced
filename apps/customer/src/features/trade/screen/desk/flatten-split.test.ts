import { describe, expect, it } from 'vitest';
import { parseAmount } from '../../../../shared/money';
import { flattenSplit } from './order-math';

// TEST figures: a lot of 0.001 BTC.
describe('flattenSplit', () => {
  it('sells every whole lot and leaves the part under one lot; the two add up to the free balance', () => {
    const split = flattenSplit('0.2504', '0.001');
    expect(split).toEqual({ sell: '0.25', left: '0.0004' });
    expect(parseAmount(split!.sell) + parseAmount(split!.left!)).toBe(parseAmount('0.2504'));
  });
  it('leaves nothing when the free balance is whole lots', () => {
    expect(flattenSplit('0.25', '0.001')).toEqual({ sell: '0.25', left: null });
  });
  it('sells nothing when less than one lot is free', () => {
    expect(flattenSplit('0.0004', '0.001')).toBeNull();
    expect(flattenSplit('0', '0.001')).toBeNull();
  });
});
