import { expect, it } from 'vitest';
import { reach, scaleOf } from './today-scale.ts';

/** What the picture draws, as a length: the shared part, and for a cut one how far it reaches past it (`--room` is 1 here). */
const drawn = (moved: readonly number[]): readonly number[] => {
  const s = scaleOf(moved);
  return moved.map((by, i) => {
    if (i < s.cutUp) return s.most * s.one + reach(i, s.cutUp);
    if (i >= moved.length - s.cutDown) return s.most * s.one + reach(moved.length - 1 - i, s.cutDown);
    return Math.abs(by) * s.one;
  });
};
const usual = Array.from({ length: 40 }, (_, i) => 7.6 - i * 0.36).filter((by) => by !== 0);

// Catches: one market at +49 % as a green tower over an empty box, the first thing a visitor sees (met on the beta, 26 Dec).
it('cuts what ran away, so that all the others fill the room', () => {
  const calm = scaleOf(usual);
  expect(calm).toMatchObject({ cutUp: 0, cutDown: 0, most: 7.6 });
  const one = scaleOf([49.2, ...usual]);
  expect(one).toEqual({ ...calm, cutUp: 1 });
  expect(scaleOf([49.2, 31, ...usual])).toEqual({ ...calm, cutUp: 2 });
  // One that fell: it is whole as far as the largest that rose.
  expect(scaleOf([...usual, -30])).toMatchObject({ cutUp: 0, cutDown: 1, most: 7.6, up: 0.5 });
  expect(scaleOf([49.2, ...usual, -30])).toMatchObject({ cutUp: 1, cutDown: 1, up: 0.5 });
  // Somewhat ahead is no runaway, and among a handful nobody is.
  expect(scaleOf([15, ...usual])).toMatchObject({ cutUp: 0, most: 15 });
  expect(scaleOf([49, 3, 1, -2])).toMatchObject({ cutUp: 0, most: 49 });
});

it('draws no bar as long as one that moved less, on either side', () => {
  for (const day of [
    usual,
    [49.2, ...usual],
    [49.2, 31, ...usual],
    [...usual, -28, -30],
    [60, 49.2, ...usual, -30, -90],
    [80, 0.4, 0.3, ...usual.filter((by) => by < 0)],
  ]) {
    const long = drawn(day);
    const s = scaleOf(day);
    for (const [i, a] of day.entries())
      for (const [j, b] of day.entries()) {
        const sameEnd = a > 0 === b > 0;
        // Two cut ones at the two ends have each their own room, and each its number.
        if (!sameEnd && Math.min(Math.abs(a), Math.abs(b)) > s.most) continue;
        if (Math.abs(a) > Math.abs(b)) expect(long[i]).toBeGreaterThan(long[j]!);
      }
  }
});

it('has an answer for a day without a market, and for one that only rose or only fell', () => {
  expect(scaleOf([])).toEqual({ up: 0, one: 0, most: 0, cutUp: 0, cutDown: 0 });
  expect(scaleOf([3, 2, 1])).toMatchObject({ up: 1 });
  expect(scaleOf([-1, -2, -3])).toMatchObject({ up: 0 });
});
