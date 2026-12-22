import { describe, expect, it } from 'vitest';
import { pointerIn, scaleWidthOf, takingIn } from './chart-overlay';

describe('takingIn: the price scale takes in the lines as well as the bars', () => {
  it('widens the bars’ range to every line', () => {
    expect(takingIn([95, 110])(() => ({ priceRange: { minValue: 100, maxValue: 101 } }))).toEqual({
      priceRange: { minValue: 95, maxValue: 110 },
    });
  });

  it('answers the lines’ own range while the series has no bars: a null answer or a null range', () => {
    expect(takingIn([95, 110])(() => null).priceRange).toEqual({ minValue: 95, maxValue: 110 });
    expect(takingIn([95, 110])(() => ({ priceRange: null })).priceRange).toEqual({ minValue: 95, maxValue: 110 });
  });
});

describe('takingIn over the chart’s own answer: a band the chart keeps clear at the top stays clear', () => {
  it('keeps the margins the answer under it gives, with the lines taken into view', () => {
    const bars = () => ({ priceRange: { minValue: 100, maxValue: 101 } });
    const keepingBand = (original: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => ({
      ...original()!,
      margins: { above: 44, below: 0 },
    });
    expect(takingIn([95, 110], keepingBand)(bars)).toEqual({
      priceRange: { minValue: 95, maxValue: 110 },
      margins: { above: 44, below: 0 },
    });
  });
});

// Catches: a chart that asks how wide its price scale is just after the scale was switched on, before the library drew it: the library throws, and every panel of the desk went with it while one was dragged; the type says a number always comes back.
it('a price scale that is switched on and not drawn yet has no width, and is no error', () => {
  const undrawn = {
    priceScale: () => ({
      width: (): number => {
        throw new Error('Value is null');
      },
    }),
  };
  expect(scaleWidthOf(undrawn)).toBe(0);
  expect(scaleWidthOf({ priceScale: () => ({ width: () => 57 }) })).toBe(57);
  expect(scaleWidthOf({})).toBe(0);
});

// Catches: linked charts that each write a price and a bell while the pointer is in only one of them; the library reports a mirrored crosshair and a real one alike.
it('a chart knows the pointer is in it, through its own redraws too, and a mirrored crosshair is not that', () => {
  const isHere = pointerIn();
  const point = { x: 10, y: 10 };
  expect(isHere({ point })).toBe(false);
  expect(isHere({ point, sourceEvent: {} })).toBe(true);
  expect(isHere({ point })).toBe(true);
  expect(isHere({})).toBe(false);
  expect(isHere({ point })).toBe(false);
});
