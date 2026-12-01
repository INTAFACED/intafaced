import { describe, expect, it } from 'vitest';
import { FLOOR, moved, stepped } from './split';

describe("the perp desk's borders", () => {
  it('move the share by the dragged fraction of the track', () => {
    expect(moved([1, 3], 100, 1000)).toEqual([1.4, 2.6]);
    expect(moved([1, 3], -100, 1000)).toEqual([0.6, 3.4]);
  });

  it('never let a side fall under its floor', () => {
    const [a, b] = moved([1, 1], -5000, 1000);
    expect(a / (a + b)).toBeCloseTo(FLOOR);
    const [c, d] = moved([1, 1], 5000, 1000);
    expect(d / (c + d)).toBeCloseTo(FLOOR);
  });

  it('leave the shares alone with no track size', () => {
    expect(moved([2, 1], 50, 0)).toEqual([2, 1]);
    expect(moved([2, 1], Number.NaN, 100)).toEqual([2, 1]);
  });

  it('step by an arrow key', () => {
    expect(stepped([1, 1], 1)).toEqual([1.04, 0.96]);
    expect(stepped([1, 1], -1)).toEqual([0.96, 1.04]);
  });
});
