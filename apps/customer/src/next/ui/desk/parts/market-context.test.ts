import { it, expect } from 'vitest';
import { comparison, hoursOf, readings } from './market-context';
import { HOUR } from './scanner-rules';
const bars = Array.from({ length: 26 }, (_, i) => ({ t: i * HOUR, o: 100 + i, h: 101 + i, l: 100 + i, c: 101 + i, v: 2 }));

// The live candle can reverse. The last close and trend readings must remain unchanged until the next boundary.
it('ignores unfinished candles and never replaces an unavailable average with zero', () => {
  const row = readings(bars)!;
  expect(row.at).toBe(24 * HOUR);
  expect(row.close).toBe(125);
  expect(row.strength).toBe(100);
  expect(row.distances[0]).toBeCloseTo(125 / 121 - 1);
  expect(row.distances.slice(-2)).toEqual([null, null]);
  expect(readings([...bars.slice(0, -1), { ...bars.at(-1)!, c: 1 }])).toEqual(row);
  expect(readings(bars.slice(0, 1))).toBeNull();
});

// A gap must not slide the following volume bars left or let two different spans look comparable.
it('compares common completed hours and leaves gaps and late markets out', () => {
  const eth = bars.filter((b) => b.t !== 13 * HOUR);
  const days = { 'BTC-PERP': bars, 'ETH-PERP': eth, 'SOL-PERP': bars.slice(10) };
  const aligned = hoursOf(eth, 24 * HOUR);
  expect(aligned[12]).toBeNull();
  expect(aligned[13]!.t).toBe(14 * HOUR);
  const pair = comparison(days, 'BTC-PERP')!;
  expect(pair.to - pair.from).toBe(24 * HOUR);
  expect(pair.series.map((s) => s.id)).toEqual(['BTC-PERP', 'ETH-PERP']);
  expect(pair.series[1]!.points[13]).toBeNull();
  expect(pair.series[0]!.change).toBeCloseTo(125 / 101 - 1);
  expect(comparison({ ...days, 'BTC-PERP': bars.slice(0, -2) }, 'BTC-PERP')).toBeNull();
  expect(comparison(days, 'missing')).toBeNull();
});
