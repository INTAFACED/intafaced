// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import type { Candle, Known, Plug } from '../../../plug.ts';
import { FineCandles, finest, pricesOf, profileOf, rowSize } from './profile.ts';
import { DAY, HOUR } from './steps.ts';

const candle = (t: number, l: number, h: number, v: number): Candle => ({ t, o: l, h, l, c: h, v });

const partial = <T>(some: Partial<T>): T => some as T;

it('spreads a candle evenly over its range, and nothing gets lost', () => {
  const its = profileOf(
    [candle(0, 100, 130, 30), candle(1, 110, 120, 50), candle(2, 125, 125, 7), candle(3, 100, 160, 1000)],
    0,
    3,
    10,
    '1m',
  )!;
  expect([its.low, its.size, its.total]).toEqual([100, 10, 87]);
  expect([...its.rows].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([10, 60, 17, 0]);
  expect(pricesOf(its)).toEqual({ poc: 115, low: 110, high: 130 });
});
it('takes in the busier pair of rows first until seventy percent stand in the value area', () => {
  const its = profileOf(
    [5, 10, 30, 40, 8, 5, 2].map((v, i) => candle(i, 100 + i, 100 + i, v)),
    0,
    9,
    1,
    '1m',
  )!;
  // 40 and the two below it (30 + 10) are 80 of 100. The two above are only 13.
  expect([its.poc, its.from, its.to]).toEqual([3, 1, 3]);
});
it('says when the candles begin later than what was asked for, and has nothing where nothing was traded', () => {
  const list = [candle(50, 1, 2, 1), { t: 60, o: Number.NaN, h: Number.NaN, l: Number.NaN, c: Number.NaN, v: 0 }];
  expect(profileOf(list, 0, 100, 1, '1m')!.since).toBe(50);
  expect(profileOf(list, 50, 100, 1, '1m')!.since).toBeNull();
  expect(profileOf(list, 60, 100, 1, '1m')).toBeNull();
});
it('has rows that are 1, 2 or 5 times a power of ten, never finer than the market', () => {
  expect([rowSize(6_000, 1), rowSize(6_100, 1), rowSize(20, 1), rowSize(0, 0.5), rowSize(12, 0.001)]).toEqual([100, 200, 1, 0.5, 0.2]);
});
it('reads the finest candles that reach back far enough, and never coarser ones than the chart has', () => {
  const now = 1_000 * DAY;
  expect([1, 5, 20, 90, 300].map((days) => finest(now - days * DAY, now, '1d'))).toEqual(['1m', '5m', '15m', '1h', '4h']);
  expect([finest(now - 5 * DAY, now, '5m'), finest(now - HOUR, now, '1m')]).toEqual([null, null]);
});
it('draws from the chart’s own candles until the finer ones reach back to the beginning', async () => {
  vi.useFakeTimers();
  const now = 1_000 * DAY,
    from = now - 5 * HOUR;
  let fine: Candle[] = [candle(now - HOUR, 1, 2, 1)];
  const older = vi.fn(() => {
    fine = [candle(from, 1, 2, 1), ...fine];
    return Promise.resolve(true);
  });
  const tell = vi.fn(),
    candles = vi.fn<Plug['candles']>(() => ({
      read: (): Known<readonly Candle[]> => ({ is: 'known', value: fine, at: now }),
      watch: () => () => {},
      older,
    })),
    own = { list: [candle(from, 1, 2, 9)], step: '1h' },
    it = new FineCandles(partial<Plug>({ candles }), 'X', tell);
  expect(it.of(from, now, own)).toBe(own);
  expect(candles).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(300);
  expect(candles).toHaveBeenCalledWith('X', '1m', 'chart');
  expect(tell).toHaveBeenCalled();
  expect(it.of(from, now, own)).toEqual({ list: fine, step: '1m' });
  it.end();
  vi.useRealTimers();
});
