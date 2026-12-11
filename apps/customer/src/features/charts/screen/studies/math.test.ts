import { describe, expect, it } from 'vitest';
import { formatAt, sma } from './math';


describe('rounding to the tick', () => {

  it('rounds a true half up at chart prices, where the binary mean falls just under it', () => {
    const closes = [...Array.from({ length: 19 }, () => 64990.07), 64991.17];
    expect(formatAt(sma(closes, 20).at(-1)!, 2)).toBe('64990.13');
    expect(formatAt(64990.05499999998, 2)).toBe('64990.06');
    expect(formatAt(65102.174999999974, 2)).toBe('65102.18');
    expect(formatAt(64990.0545, 2)).toBe('64990.05');
    expect(formatAt(5000000.123454, 5)).toBe('5000000.12345');
    expect(formatAt(123456789.123454, 5)).toBe('123456789.12345');
  });
});










