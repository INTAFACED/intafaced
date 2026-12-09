import { describe, expect, it } from 'vitest';
import { marginShortfall, openingShare, openingSize } from './margin-short';

const order = { cost: '295686.075', free: '8250.5', reduceOnly: false, side: 'buy' as const, size: '50', position: undefined };

describe('marginShortfall (#12898)', () => {
  it('an order that flips a position is short by the cost of the part past it only', () => {
    // 10 of 50 opens past a 40 short: its cost is that part's, 59,137.215 (openingShare below), against 8,250.5 free.
    expect(marginShortfall({ ...order, cost: '59137.215', position: { side: 'short', size: '40' } })).toBe('50886.715');
  });
});

describe('openingSize and openingShare: only the part that opens needs margin (#12979)', () => {
  const sell = { reduceOnly: false, side: 'sell' as const, position: { side: 'long' as const, size: '0.5' } };
  it('selling a 0.5 long in full opens nothing, so none of the 3,000 margin of a new 0.5 short is needed', () => {
    expect(openingSize({ ...sell, size: '0.5' })).toBe(0n);
    expect(openingShare('3000', { ...sell, size: '0.5' })).toBe('0');
  });
  it('selling half of it opens nothing either', () => {
    expect(openingShare('1500', { ...sell, size: '0.25' })).toBe('0');
  });
  it('selling past it opens only the part past the long: 0.25 of 0.75', () => {
    expect(openingSize({ ...sell, size: '0.75' })).toBe(250_000_000_000_000_000n);
    expect(openingShare('4500', { ...sell, size: '0.75' })).toBe('1500');
  });
  it('the part is rounded up, never understated', () => {
    expect(openingShare('1', { ...sell, size: '0.8' })).toBe('0.375');
    expect(openingShare('1', { ...sell, size: '0.7' })).toBe('0.285714285714285715');
  });
  it('a buy on the long, or with nothing held, opens all of it; reduce-only opens nothing', () => {
    expect(openingShare('3000', { ...sell, side: 'buy', size: '0.5' })).toBe('3000');
    expect(openingShare('3000', { ...sell, position: undefined, size: '0.5' })).toBe('3000');
    expect(openingShare('4500', { ...sell, reduceOnly: true, size: '0.75' })).toBe('0');
  });
  it('a flip from a 40 short by a buy of 50 opens a fifth of it', () => {
    expect(openingShare('295686.075', { reduceOnly: false, side: 'buy', size: '50', position: { side: 'short', size: '40' } })).toBe(
      '59137.215',
    );
  });
  it('a blank or unknown figure is no figure', () => {
    expect(openingSize({ ...sell, size: '' })).toBeNull();
    expect(openingShare(null, { ...sell, size: '0.75' })).toBeNull();
  });
});
