import { describe, expect, it } from 'vitest';
import { marginShortfall, openingShare } from './margin-short';

const order = { cost: '295686.075', free: '8250.5', reduceOnly: false, side: 'buy' as const, size: '50', position: undefined };

describe('marginShortfall (#12898)', () => {
  it('an order that flips a position is short by the cost of the part past it only', () => {
    expect(marginShortfall({ ...order, cost: '59137.215', position: { side: 'short', size: '40' } })).toBe('50886.715');
  });
});

describe('openingSize and openingShare: only the part that opens needs margin (#12979)', () => {
  const sell = { reduceOnly: false, side: 'sell' as const, position: { side: 'long' as const, size: '0.5' } };
  it('the part is rounded up, never understated', () => {
    expect(openingShare('1', { ...sell, size: '0.8' })).toBe('0.375');
    expect(openingShare('1', { ...sell, size: '0.7' })).toBe('0.285714285714285715');
  });
  it('a buy on the long, or with nothing held, opens all of it; reduce-only opens nothing', () => {
    expect(openingShare('3000', { ...sell, side: 'buy', size: '0.5' })).toBe('3000');
    expect(openingShare('3000', { ...sell, position: undefined, size: '0.5' })).toBe('3000');
    expect(openingShare('4500', { ...sell, reduceOnly: true, size: '0.75' })).toBe('0');
  });
});
