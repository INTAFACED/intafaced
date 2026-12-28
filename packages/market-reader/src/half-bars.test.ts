import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DAY_MS, growBars, openOfBars } from './bars.js';
import { Candles, type CandleSource } from './candles.js';
import { intervalMsOf } from './door.js';
import type { KeptCandles, KeptChart, RealCandle, RealTrade } from './types.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const TODAY = Date.UTC(2026, 11, 24);
beforeEach(() => vi.useFakeTimers({ now: TODAY }));
afterEach(() => vi.useRealTimers());

const barsOf = (made: readonly RealTrade[], interval: string): RealCandle[] => {
  const barMs = intervalMsOf(interval);
  const rows: RealCandle[] = [];
  for (const trade of made) growBars(rows, trade, { barMs, openOf: openOfBars(barMs, undefined), counts: true });
  return rows;
};
const numbers = (rows: readonly RealCandle[]) => rows.map((row) => Object.values(row).map(Number));

/** The real market with three trades a minute, our charts of it, and the file they are kept in. Its list can be late, as on 26 Dec 2026. */
function market() {
  const made: RealTrade[] = [];
  const file = new Map<string, KeptChart>();
  const asked: string[] = [];
  const state: { candles: Candles | null; hears: boolean; lateMs: number } = { candles: null, hears: false, lateMs: 0 };
  const source: CandleSource = {
    ask: ({ interval, startMs, endMs }) => {
      asked.push(interval);
      const barMs = intervalMsOf(interval);
      const rows = barsOf(
        made.filter(({ timeMs }) => timeMs <= endMs - state.lateMs),
        interval,
      );
      const { close, openMs: lastMs } = rows.at(-1)!;
      for (let openMs = lastMs + barMs; openMs <= endMs; openMs += barMs)
        rows.push({ openMs, open: close, high: close, low: close, close, volume: '0.0' });
      return { answer: Promise.resolve(rows.filter((row) => row.openMs >= startMs)), sentMs: () => null, want() {} };
    },
    waitMs: () => 1_000,
  };
  const kept: KeptCandles = {
    load: () => [...file.values()],
    save: (charts) => {
      for (const chart of charts) {
        const rows = new Map([...(file.get(chart.interval)?.rows ?? []), ...chart.rows].map((row) => [row.openMs, row]));
        const all = [...rows.values()].filter((row) => row.openMs >= chart.fromMs).sort((a, b) => a.openMs - b.openMs);
        file.set(chart.interval, { ...chart, rows: all });
      }
    },
  };
  const start = () => {
    state.candles ??= new Candles(source, Date.now, kept);
    state.candles.hears('BTC', Date.now());
    state.hears = true;
  };
  const stop = () => {
    state.candles?.close();
    state.candles = null;
  };
  const cut = () => {
    state.candles?.hears('BTC', null);
    state.hears = false;
  };
  const trade = (timeMs: number) => {
    const no = made.length;
    made.push({ id: String(no), takerSide: 'buy', px: String(100 + ((no * 37) % 23)), sz: '2', timeMs });
    if (state.hears) state.candles?.grow('BTC', made.slice(-1));
  };
  const minutes = async (many: number) => {
    for (let at = 0; at < many * 3; at += 1) {
      await vi.advanceTimersByTimeAsync(MINUTE / 3);
      trade(Date.now() - 1);
    }
  };
  const look = async (interval = '1h', turn: 'person' | 'later' = 'person') => {
    const rows = await state.candles!.rows({ coin: 'BTC', interval, startMs: TODAY, endMs: Date.now(), turn });
    await vi.advanceTimersByTimeAsync(0);
    return rows;
  };
  /** The hours that the file says are whole, and what they really were. */
  const hours = () => {
    const { rows, wholeToMs } = file.get('1h')!;
    const whole = (all: readonly RealCandle[]) => numbers(all.filter((row) => row.openMs + HOUR <= wholeToMs));
    return { kept: whole(rows), real: whole(barsOf(made, '1h')) };
  };
  return { state, made, file, asked, start, stop, cut, trade, minutes, look, hours };
}

// Catches: an hour that lacks the minutes of a restart or a cut, kept for good (28 Dec 2026: BTC differed in 25 of 239 hours). The exchange's list
// was minutes late, so the minutes that nobody had heard came as empty ones, and nothing that was heard spoke against them.
it.each([
  ['stopped in the middle of an hour and started later in it', 'stop', 30, 4, 2],
  ['cut for some minutes in the middle of an hour', 'cut', 30, 4, 2],
  ['stopped in one hour and started in the next', 'stop', 57, 5, 3],
] as const)('keeps no half hour when it was %s', async (_, how, atMinute, awayMinutes, wholeHours) => {
  const { state, start, stop, cut, minutes, look, hours, asked, made } = market();
  await minutes(60);
  start();
  for (const interval of ['1m', '1h', '1d']) await look(interval);
  await minutes(atMinute);
  if (how === 'stop') stop();
  else cut();
  await minutes(awayMinutes);
  state.lateMs = 3 * MINUTE;
  start();
  await look();
  state.lateMs = 0;
  await minutes(70);
  // nobody has looked since: the file doesn't call an hour whole that may lack something
  state.candles?.save();
  expect(hours().kept).toEqual(hours().real);

  asked.length = 0;
  await look();
  expect(asked).toEqual(['1m']);
  expect(numbers(await look())).toEqual(numbers(barsOf(made, '1h')));
  stop();
  expect(hours().kept).toHaveLength(wholeHours);
  expect(hours().kept).toEqual(hours().real);
});

// Catches: a check for half bars that asks for everything again at each start: 300 markets would stand in the line for an hour.
it('asks no more at a normal restart than before, and only once more for a gap that the list may not have had yet', async () => {
  const { state, start, stop, minutes, look, asked } = market();
  const charts = ['1m', '15m', '1h', '1d'];
  const all = async (turn: 'person' | 'later') => {
    for (const interval of charts) await look(interval, turn);
  };
  await minutes(60);
  start();
  await all('later');
  await minutes(20);
  stop();
  await minutes(3);
  asked.length = 0;
  start();
  await minutes(2);
  await all('person');
  // one read of the minutes puts every chart right, as before; its list had trades up to now, so nothing is asked twice
  await minutes(60);
  await all('person');
  expect(asked).toEqual(['1m']);

  stop();
  await minutes(3);
  asked.length = 0;
  state.lateMs = 5 * MINUTE;
  start();
  await all('person');
  state.lateMs = 0;
  await minutes(60);
  await all('person');
  await minutes(60);
  await all('person');
  expect(asked).toEqual(['1m', '1m']);
});

// Catches: the last hour of a day lacking a trade for good (27 Dec 2026, 23:00 UTC): it was left out of the volume while a read was on its way, and
// the check that would have found it began with the day in which somebody looked.
it('checks the last hour of yesterday when somebody looks after midnight', async () => {
  const { state, made, start, trade, minutes, look } = market();
  await minutes(23 * 60 + 30);
  start();
  await minutes(29);
  await look('1d');
  // it is heard a moment before the answer comes, which doesn't have it yet
  state.lateMs = 1;
  const looked = look();
  trade(Date.now());
  await looked;
  state.lateMs = 0;
  await minutes(10);
  state.candles!.save();
  await look();
  await look();
  expect(numbers(await look())).toEqual(numbers(barsOf(made, '1h')));
});

// Catches: hours that were kept half staying so for good, or all charts being read anew at one start (about 50 minutes of what may be asked).
it('reads a chart kept by an older version anew once, one at a time, and first the one somebody looks at', async () => {
  const { state, made, file, asked, start, stop, minutes, look, hours } = market();
  await minutes(60);
  start();
  const charts = ['1m', '15m', '1d', '1h'];
  for (const interval of charts) await look(interval, 'later');
  await minutes(20);
  await look();
  await minutes(4 * 60 + 40);
  stop();
  const right = numbers(file.get('1h')!.rows.slice(0, -1));
  for (const [interval, chart] of file)
    file.set(interval, {
      ...chart,
      doubted: true,
      rows: chart.rows.map((row, at) => (at === 2 ? { ...row, close: '99', volume: '1.0' } : row)),
    });
  expect(hours().kept).not.toEqual(hours().real);
  vi.setSystemTime(TODAY + DAY_MS + 2 * HOUR);

  const tick = async (seconds: number) => {
    for (let at = 0; at < seconds; at += 1) {
      state.candles!.tick([]);
      await vi.advanceTimersByTimeAsync(1_000);
    }
  };
  start();
  await minutes(1);
  await look();
  asked.length = 0;
  await tick(1);
  expect(asked).toEqual(['1h']);
  expect(numbers(await look())).toEqual(numbers(barsOf(made, '1h')));
  await tick(9);
  expect(asked).toEqual(['1h']);
  await tick(120);
  expect([...asked].sort()).toEqual([...charts].sort());
  stop();
  expect(numbers(file.get('1h')!.rows).slice(0, right.length)).toEqual(right);
  expect([...file.values()].some(({ doubted }) => doubted)).toBe(false);

  // it is not done again
  start();
  await look();
  asked.length = 0;
  await tick(120);
  expect(asked).toEqual([]);
});
