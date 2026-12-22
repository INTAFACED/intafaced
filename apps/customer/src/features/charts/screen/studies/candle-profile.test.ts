import { expect, it } from 'vitest';
import { candleProfile } from './candle-profile';

const bar = (l: number, h: number, v: number | null) => ({ t: 0, o: l, h, l, c: h, v });

// Catches: volume lost, counted twice or put at a price no candle reached, which draws a believable wrong level; every row is just a number, so types pass
it('a profile from candles spreads each volume over its own low to high and keeps the total', () => {
  const profile = candleProfile([bar(100, 104, 40), bar(102, 103, 30), bar(103, 103, 5), bar(90, 200, null)], 4)!;
  expect(profile.low).toBe(100);
  expect(profile.volumes).toEqual([10, 10, 40, 15]);
  expect(profile.control).toBe(2);
  expect(profile.area).toEqual([2, 3]);
  expect(candleProfile([bar(100, 104, null)], 4)).toBeNull();
});
