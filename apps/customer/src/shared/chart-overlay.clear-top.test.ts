import { describe, expect, it } from 'vitest';
import { clearingTop, takingIn } from './chart-overlay';

describe('clearingTop: a band at the plot’s top is kept free of what the scale draws', () => {
  const bars = () => ({ priceRange: { minValue: 100, maxValue: 101 } });

  it('leaves the band’s pixels free above the highest price', () => {
    expect(clearingTop(() => 44)(bars)).toEqual({ priceRange: { minValue: 100, maxValue: 101 }, margins: { above: 44, below: 0 } });
  });

  it('answers the scale’s own range unchanged with no band, or while the series has no bars', () => {
    expect(clearingTop(() => 0)(bars)).toEqual(bars());
    expect(clearingTop(() => Number.NaN)(bars)).toEqual(bars());
    expect(clearingTop(() => 44)(() => null)).toBeNull();
  });

  it('keeps the band under the lines taken into view: the line at the top stands under it, not in it', () => {
    expect(
      takingIn(
        [95, 110],
        clearingTop(() => 44),
      )(bars),
    ).toEqual({
      priceRange: { minValue: 95, maxValue: 110 },
      margins: { above: 44, below: 0 },
    });
  });
});
