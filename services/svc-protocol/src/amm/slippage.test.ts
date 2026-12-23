import { describe, expect, it } from 'vitest';
import { swapMinOutFloor } from './slippage.js';

describe('swap slippage floor', () => {
  it('floors quote × (1 − slippage) in bigint bps', () => {
    expect(swapMinOutFloor(19_743n, 100)).toBe(19_545n);
    expect(swapMinOutFloor(10_000n, 0)).toBe(10_000n);
    expect(swapMinOutFloor(10_000n, 5_000)).toBe(5_000n);
  });

  it('refuses a tolerance above the maximum, rather than lowering it', () => {
    expect(swapMinOutFloor(10_000n, 5_001)).toBeNull();
  });

  it('refuses a floor of 0, because minAmountOut of 1 is not protection', () => {
    expect(swapMinOutFloor(1n, 1)).toBeNull();
  });
});
