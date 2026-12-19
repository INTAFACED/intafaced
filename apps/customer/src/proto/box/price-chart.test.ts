import { describe, expect, it } from 'vitest';
import { n } from './store';
import { ageWords, heightOf, lineOf, nearestTo, placeOf, scaleOf } from './price-chart';

const HOUR = 3_600_000;
const bars = (last: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    openAt: new Date(Date.parse(last) - (count - 1 - i) * HOUR).toISOString(),
    closePrice: String(i + 1),
  }));

describe('the price chart', () => {
  // Catches: the last close read from today's own bars, or missing when midnight is the first bar drawn
  it('takes the last close from the bar that ended at 00:00 UTC', () => {
    expect(lineOf(bars('2026-11-25T04:00:00Z', 25), undefined, 'day')?.close).toBe(n('20'));
    expect(lineOf(bars('2026-11-25T23:00:00Z', 25), undefined, 'day')?.close).toBe(n('1'));
    expect(lineOf(bars('2026-11-25T04:00:00Z', 168), undefined, 'week')?.close).toBeNull();
  });

  // Catches: a price drawn at a time that has not come yet
  it('never places a price after the moment it was read', () => {
    const line = lineOf(bars('2026-11-25T04:00:00Z', 25), '2026-11-25T04:35:00Z', 'day')!;
    expect(line.points).toHaveLength(24);
    expect(new Date(line.points.at(-1)!.at).toISOString()).toBe('2026-11-25T04:35:00.000Z');
  });

  // Catches: a year drawn from eight months of prices without a word
  it('knows when the history is shorter than the range', () => {
    expect(lineOf(bars('2026-11-25T04:00:00Z', 168), undefined, 'week')?.short).toBe(false);
    expect(lineOf(bars('2026-11-25T04:00:00Z', 60), undefined, 'week')?.short).toBe(true);
  });

  // Catches: a missing bar moving every later price to a wrong time
  it('places prices by their time and finds the nearest one', () => {
    const points = [0, 1, 4].map((at) => ({ at, price: 1n }));
    expect([0, 1, 2].map((i) => placeOf(points, i))).toEqual([0, 25, 100]);
    expect([10, 20, 60, 70].map((x) => nearestTo(points, x))).toEqual([0, 1, 1, 2]);
  });

  // Catches: round values outside the chart, none at all for a small or flat price, or a price cut off at the edge
  it('finds round values for large, tiny and flat prices', () => {
    for (const values of [
      ['58000', '62011.5'],
      ['0.00001234', '0.00001301'],
      ['5', '5'],
      ['0', '0'],
      ['99.99', '100.01'],
    ]) {
      const scale = scaleOf(values.map(n));
      expect(scale.ticks.length).toBeGreaterThan(1);
      expect(scale.ticks.length).toBeLessThan(7);
      for (const v of [...scale.ticks, ...values.map(n)]) {
        expect(heightOf(scale, v)).toBeGreaterThanOrEqual(0);
        expect(heightOf(scale, v)).toBeLessThanOrEqual(100);
      }
    }
  });

  // Catches: "1 minutes ago", and an age on a price that is fresh
  it('says an age in words', () => {
    expect([59_999, 60_000, 150_000, 3_600_000, 2 * 86_400_000].map(ageWords)).toEqual([
      null,
      '1 minute ago',
      '2 minutes ago',
      '1 hour ago',
      '2 days ago',
    ]);
  });
});
