import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Candles, type CandleAsk, type CandleSource } from './candles.js';
import { DAY_MS } from './bars.js';
import type { KeptCandles, KeptChart, RealCandle } from './types.js';

const TODAY = Date.UTC(2026, 11, 24);
const DAYS = 1_450;
beforeEach(() => vi.useFakeTimers({ now: TODAY + 1 }));
afterEach(() => vi.useRealTimers());

const bar = (openMs: number): RealCandle => ({ openMs, open: '1', high: '1', low: '1', close: '1', volume: '1' });
/** A busy exchange: it answers only when told to, later than anybody waits. */
function busy(kept: KeptCandles | null = null) {
  let asked = 0;
  const waiting: (() => void)[] = [];
  const source: CandleSource = {
    ask: ({ startMs, endMs }) => ({
      answer: new Promise((answer) => {
        asked += 1;
        const rows = Array.from({ length: Math.ceil((endMs - startMs) / DAY_MS) }, (_, i) => bar(startMs + i * DAY_MS));
        waiting.push(() => answer(rows));
      }),
      want() {},
    }),
    waitMs: () => 1_000,
  };
  const answers = () => {
    for (const one of waiting.splice(0)) one();
  };
  return { candles: new Candles(source, Date.now, kept), asked: () => asked, answers };
}

// Catches: Bitcoin without its week and its month for as long as the exchange is busy: its days came after our service had
// stopped waiting, and were cut to the newest 500 before it asked again.
it('still has a long history when our service comes back for it five minutes later', async () => {
  const { candles, asked, answers } = busy();
  candles.hears('BTC', TODAY);
  const ask = (days: number): CandleAsk => ({
    coin: 'BTC',
    interval: '1d',
    startMs: TODAY - (days - 1) * DAY_MS,
    endMs: Date.now(),
    turn: 'later',
  });
  const minutes = async (many: number) => {
    for (let i = 0; i < many * 60; i += 1) {
      candles.tick([]);
      if (i === 8) answers();
      await vi.advanceTimersByTimeAsync(1_000);
    }
  };
  const late = async (days: number) => {
    const first = expect(candles.rows(ask(days))).rejects.toMatchObject({ code: 'busy' });
    await minutes(5);
    await first;
  };
  // the chart as somebody had it open, then all of its days
  await late(400);
  await late(DAYS);
  expect(asked()).toBe(2);
  await expect(candles.rows(ask(DAYS))).resolves.toHaveLength(DAYS);

  // and it lets go of them once nobody comes back
  await minutes(12);
  void candles.rows(ask(DAYS)).catch(() => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(asked()).toBe(3);
});

// Catches: every small chart standing still after a restart until the exchange has answered for all 300 markets one by one, or one that is
// said to run up to now although nobody heard the last minutes.
it('says after a restart at once what it knew, until when, and asks for the rest only once', async () => {
  const HALF = 1_800_000;
  const file = new Map<string, KeptChart>();
  const kept: KeptCandles = {
    load: () => [...file.values()],
    save: (charts) => {
      for (const chart of charts) {
        const before = file.get(chart.interval)?.rows.filter((row) => !chart.rows.some((one) => one.openMs === row.openMs)) ?? [];
        file.set(chart.interval, { ...chart, rows: [...before, ...chart.rows].sort((a, b) => a.openMs - b.openMs) });
      }
    },
  };
  vi.setSystemTime(TODAY + 10 * HALF + 60_000);
  const ask = (): CandleAsk => ({ coin: 'BTC', interval: '30m', startMs: TODAY, endMs: Date.now(), turn: 'later' });
  const rows = Array.from({ length: 11 }, (_, i) => bar(TODAY + i * HALF));
  const first = new Candles({ ask: () => ({ answer: Promise.resolve(rows), want() {} }), waitMs: () => 1_000 }, Date.now, kept);
  first.hears('BTC', TODAY);
  await expect(first.soFar(ask())).resolves.toEqual({ rows, wholeToMs: Date.now() });
  vi.setSystemTime(TODAY + 10 * HALF + 600_000);
  first.grow('BTC', [{ id: '1', takerSide: 'buy', px: '3', sz: '2', timeMs: Date.now() }]);
  first.save();
  const stopped = Date.now();

  vi.setSystemTime(stopped + 120_000);
  const { candles, asked } = busy(kept);
  candles.hears('BTC', Date.now());
  const known = await candles.soFar(ask());
  expect(known.rows).toHaveLength(11);
  expect(known.rows.at(-1)).toMatchObject({ openMs: TODAY + 10 * HALF, close: '3', high: '3', low: '1' });
  expect(known.wholeToMs).toBe(stopped - 30_000);
  await candles.soFar(ask());
  expect(asked()).toBe(1);
  // whoever needs all of it still waits
  const whole = expect(candles.rows(ask())).rejects.toMatchObject({ code: 'busy' });
  await vi.advanceTimersByTimeAsync(5_000);
  await whole;
});
