import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Candles, type CandleAsk, type CandleSource } from './candles.js';
import { DAY_MS } from './bars.js';
import type { RealCandle } from './types.js';

const TODAY = Date.UTC(2026, 11, 24);
const DAYS = 1_450;
beforeEach(() => vi.useFakeTimers({ now: TODAY + 1 }));
afterEach(() => vi.useRealTimers());

const bar = (openMs: number): RealCandle => ({ openMs, open: '1', high: '1', low: '1', close: '1', volume: '1' });
/** A busy exchange: it answers only when told to, later than anybody waits. */
function busy() {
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
  return { candles: new Candles(source, Date.now, null), asked: () => asked, answers };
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
