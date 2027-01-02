import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DAY_MS } from './bars.js';
import { Candles, type CandleSource } from './candles.js';
import { intervalMsOf } from './door.js';
import type { KeptCandles, KeptChart, RealCandle } from './types.js';

const NOW = Date.UTC(2026, 11, 24, 10, 0, 30);
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

/** The most traded first. */
const RANKED = ['BUSY', 'MIDDLE', 'SMALL', 'QUIET'];
const bar = (openMs: number): RealCandle => ({ openMs, open: '100', high: '100', low: '100', close: '100', volume: '60.0' });
function barsOf(interval: string, startMs: number, endMs: number): RealCandle[] {
  const barMs = intervalMsOf(interval);
  const rows: RealCandle[] = [];
  for (let openMs = Math.ceil(startMs / barMs) * barMs; openMs <= endMs; openMs += barMs) rows.push(bar(openMs));
  return rows;
}
/** The closed bar that was kept half: long past, so only the check of kept charts can put it right. */
const halfMsOf = (interval: string): number => {
  const barMs = intervalMsOf(interval);
  return (Math.floor(NOW / barMs) - Math.ceil((5 * DAY_MS) / barMs)) * barMs;
};

/** Charts kept before gaps were checked, each with a half bar, restored by a reader that ticks once a second. */
function restored(kept: Readonly<Record<string, readonly string[]>>) {
  const charts = Object.entries(kept).flatMap(([coin, intervals]) => intervals.map((interval) => ({ coin, interval })));
  const load = (coin: string): KeptChart[] =>
    (kept[coin] ?? []).map((interval) => {
      const fromMs = NOW - 420 * DAY_MS;
      const rows = barsOf(interval, fromMs, NOW).map((row) =>
        row.openMs === halfMsOf(interval) ? { ...row, close: '99', volume: '1.0' } : row,
      );
      return { coin, interval, fromMs, wholeToMs: NOW - 60_000, rows, doubted: true };
    });
  const file: KeptCandles = { load, save() {} };
  const source: CandleSource = {
    ask: ({ interval, startMs, endMs }) => ({
      answer: Promise.resolve(barsOf(interval, startMs, endMs)),
      sentMs: () => null,
      want() {},
    }),
    waitMs: () => 1_000,
  };
  const candles = new Candles(source, Date.now, file);
  /** Each chart whose half bar came right, and the second in which it did. */
  const repaired: { readonly chart: string; readonly second: number }[] = [];
  const tick = async (seconds: number, ranked: readonly string[]) => {
    for (let at = 0; at < seconds; at += 1) {
      candles.tick(ranked);
      await vi.advanceTimersByTimeAsync(0);
      for (const { coin, interval } of charts) {
        const chart = `${coin} ${interval}`;
        if (repaired.some((one) => one.chart === chart)) continue;
        const openMs = halfMsOf(interval);
        const [row] = await candles.rows({ coin, interval, startMs: openMs, endMs: openMs, turn: 'later' });
        if (row?.volume === '60.0') {
          expect(row).toEqual(bar(openMs));
          repaired.push({ chart, second: (Date.now() - NOW) / 1_000 });
        }
      }
      await vi.advanceTimersByTimeAsync(1_000);
    }
  };
  return { candles, repaired, tick, order: () => repaired.map(({ chart }) => chart) };
}

// Catches: a busy market whose stream was confirmed late after a reconnect having its half bars put right last, behind every quiet one.
it('checks the kept charts of the most traded market first, also when its stream was confirmed last', async () => {
  const { candles, repaired, tick, order } = restored({
    QUIET: ['1h', '4h'],
    SMALL: ['1h', '4h'],
    MIDDLE: ['1h', '4h'],
    BUSY: ['1w', '1h', '1d'],
  });
  for (const coin of ['QUIET', 'SMALL', 'MIDDLE']) candles.hears(coin, Date.now());
  await tick(20, RANKED);
  // nobody hears it yet, so it isn't checked, however much is traded there
  expect(order().some((chart) => chart.startsWith('BUSY'))).toBe(false);
  expect(order()).toHaveLength(2);

  candles.hears('BUSY', Date.now());
  await tick(130, RANKED);
  expect(repaired).toEqual([
    { chart: 'MIDDLE 1h', second: 1 },
    { chart: 'MIDDLE 4h', second: 16 },
    // the week is joined from the days, so it waits for them
    { chart: 'BUSY 1h', second: 31 },
    { chart: 'BUSY 1d', second: 46 },
    { chart: 'BUSY 1w', second: 61 },
    { chart: 'SMALL 1h', second: 76 },
    { chart: 'SMALL 4h', second: 91 },
    { chart: 'QUIET 1h', second: 106 },
    { chart: 'QUIET 4h', second: 121 },
  ]);
});

// Catches: the order of the markets going before the person who has a quiet chart open.
it('checks the chart somebody opened before those of busier markets', async () => {
  const { candles, tick, order } = restored({ BUSY: ['1h'], MIDDLE: ['1h'], QUIET: ['4h', '1h'] });
  for (const coin of ['BUSY', 'MIDDLE', 'QUIET']) candles.hears(coin, Date.now());
  await candles.rows({ coin: 'QUIET', interval: '1h', startMs: NOW - DAY_MS, endMs: NOW, turn: 'person' });
  await tick(60, RANKED);
  expect(order()).toEqual(['QUIET 1h', 'BUSY 1h', 'MIDDLE 1h', 'QUIET 4h']);
});

// Catches: a chart whose market is missing from the list for a while never being checked, or going before those that are in it.
it('checks a market without a place in the list after the others, in the order they came', async () => {
  const { candles, tick, order } = restored({ GONE: ['1h'], AWAY: ['1h'], QUIET: ['1h'], BUSY: ['1h'] });
  const coins = ['GONE', 'AWAY', 'QUIET', 'BUSY'];
  for (const coin of coins) {
    candles.hears(coin, Date.now());
    await candles.rows({ coin, interval: '1h', startMs: NOW - DAY_MS, endMs: NOW, turn: 'later' });
  }
  await tick(60, RANKED);
  expect(order()).toEqual(['BUSY 1h', 'QUIET 1h', 'GONE 1h', 'AWAY 1h']);
});
