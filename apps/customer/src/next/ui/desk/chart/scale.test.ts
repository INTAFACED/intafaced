import { expect, test } from 'vitest';
import { reaching, readable, rounds } from './scale.ts';

// Catches (#18917): with six charts ZEC showed only its last price, so nobody could tell how far the candles moved.
test('a small chart shows two prices beside the last one, wherever that one stands', () => {
  const top = 40,
    bottom = 150;
  for (const [lo, hi] of [
    [780, 812],
    [7370, 7440],
    [155.9, 159.2],
    [0.7981, 0.8123],
  ] as const) {
    const y = (v: number) => top + ((hi - v) / (hi - lo)) * (bottom - top);
    for (let at = 0; at <= 20; at++) {
      const last = y(lo + ((hi - lo) * at) / 20),
        free = (v: number) => Math.abs(y(v) - last) >= 18;
      const { list } = readable((n) => rounds('linear', { lo, hi }, n), free, 2, Math.floor((bottom - top) / 20));
      expect(list.length, `${lo} to ${hi}, last at ${at}`).toBeGreaterThanOrEqual(2);
      const steps = list.slice(1).map((v, i) => y(list[i]!) - y(v));
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(15);
    }
  }
});

// Catches: a borrowed long whose liquidation is 63% away, so that its ten costly minutes were one flat line at the top of an empty chart.
test('a liquidation is in the picture while the candles can still be read', () => {
  const minutes = { lo: 49_380, hi: 49_560 };
  expect(reaching(minutes, 48_810)).toEqual({ lo: 48_810, hi: 49_560 });
  expect(reaching(minutes, 50_100)).toEqual({ lo: 49_380, hi: 50_100 });
  expect(reaching(minutes, 18_198)).toEqual(minutes);
  expect(reaching(minutes, Number.NaN)).toEqual(minutes);
});
