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
  const since: number[] = [];
  const state: { candles: Candles | null; hears: boolean; lateMs: number } = { candles: null, hears: false, lateMs: 0 };
  const source: CandleSource = {
    ask: ({ interval, startMs, endMs }) => {
      asked.push(interval);
      since.push(startMs);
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
  return { state, made, file, asked, since, start, stop, cut, trade, minutes, look, hours };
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

// Catches: after a start late in the day every market asking for all minutes since midnight, 45 of the weight for each instead of 21, or for two days
// when midnight lies in the gap (the beta, 31 Dec 2026: scans had no closed hour for hours), and a day joined wrongly from its half hours.
it.each([
  ['late in the day', 22 * 60 + 40, 5],
  ['with midnight in the gap', 23 * 60 + 58, 5],
  ['with a whole hour in the gap', 13 * 60 + 50, 80],
])('reads only the minutes since the last sure half hour after a start %s, and every chart is right', async (_, atMinute, awayMinutes) => {
  const { state, made, asked, since, start, stop, minutes, look } = market();
  const charts = ['1m', '5m', '30m', '1h', '4h', '1d'];
  await minutes(60);
  start();
  for (const interval of charts) await look(interval, 'later');
  await minutes(20);
  // the exchange's list may have been late at the start, so each chart is checked once more when somebody asks again
  for (const interval of charts) await look(interval, 'later');
  await minutes(atMinute - 80);
  stop();
  await minutes(awayMinutes);
  asked.length = since.length = 0;
  start();
  await look('30m', 'later');
  expect(asked).toEqual(['1m']);
  expect(Date.now() - since[0]!).toBeLessThanOrEqual((30 + awayMinutes) * MINUTE);
  for (const interval of charts) expect(numbers(await look(interval)), interval).toEqual(numbers(barsOf(made, interval)));
  await minutes(45);
  for (const interval of charts) expect(numbers(await look(interval)), interval).toEqual(numbers(barsOf(made, interval)));
  expect(state.candles).not.toBeNull();
  stop();
});

// Catches: a day joined from half hours that don't reach back to its start, or that may be half ones themselves.
it.each(['short', 'doubted'])('reads the whole day again when the half hours held of it are %s', async (how) => {
  const { made, file, asked, since, start, stop, minutes, look } = market();
  await minutes(60);
  start();
  for (const interval of ['30m', '1d']) await look(interval, 'later');
  await minutes(11 * 60 + 40);
  stop();
  const halves = file.get('30m')!;
  const from = TODAY + 6 * HOUR;
  file.set(
    '30m',
    how === 'short' ? { ...halves, fromMs: from, rows: halves.rows.filter((row) => row.openMs >= from) } : { ...halves, doubted: true },
  );
  await minutes(5);
  asked.length = since.length = 0;
  start();
  expect(numbers(await look('1d'))).toEqual(numbers(barsOf(made, '1d')));
  expect([asked, since]).toEqual([['1m'], [TODAY]]);
  stop();
});

// Catches: a new trade after a break makes a live chart, but the exchange has not yet supplied the missing end of the last hour.
it('does not confirm the closed hour to scans until the gap in a live chart has been checked', async () => {
  const { state, start, stop, minutes, look, made } = market();
  await minutes(30);
  start();
  await look('30m');
  await look('1d');
  await minutes(28);
  stop();
  await minutes(3);
  state.lateMs = 5 * MINUTE;
  start();
  await minutes(1);
  const read = () => state.candles!.soFar({ coin: 'BTC', interval: '30m', startMs: TODAY, endMs: Date.now(), turn: 'lines' }, 700);
  const early = await read();
  expect(early.wholeToMs).toBeLessThan(TODAY + HOUR);
  state.lateMs = 0;
  await minutes(17);
  await read();
  await vi.advanceTimersByTimeAsync(0);
  const repaired = await read();
  expect(repaired.wholeToMs).toBeGreaterThanOrEqual(TODAY + HOUR);
  expect(numbers(repaired.rows.slice(0, 2))).toEqual(numbers(barsOf(made, '30m').slice(0, 2)));
  stop();
});

// Catches: an exchange listing the newest minutes late forever leaving an already filled gap in doubt after an uninterrupted stream.
it('checks the old gap once the live trades cover the entire unsettled tail, even when the list stays late', async () => {
  const { state, start, stop, minutes, look, made, asked } = market();
  await minutes(30);
  start();
  await look('30m');
  await look('1d');
  await minutes(28);
  stop();
  await minutes(3);
  state.lateMs = 5 * MINUTE;
  start();
  await minutes(1);
  asked.length = 0;
  const read = () => state.candles!.soFar({ coin: 'BTC', interval: '30m', startMs: TODAY, endMs: Date.now(), turn: 'lines' }, 700);
  expect((await read()).wholeToMs).toBeLessThan(TODAY + HOUR);
  await minutes(16);
  await read();
  await vi.advanceTimersByTimeAsync(0);
  const repaired = await read();
  expect(repaired.wholeToMs).toBe(Date.now());
  expect(numbers(repaired.rows)).toEqual(numbers(barsOf(made, '30m')));
  await minutes(16);
  await read();
  expect(asked).toEqual(['1m', '1m']);
  stop();
});

// Catches: using what we heard after reconnecting as evidence of a missing minute, or waiting again after the list itself proves the gap.
it.each([2, 8])('only the listed minutes can prove the gap when the stream has been back for %i minutes', async (back) => {
  const { state, start, stop, minutes, look, made } = market();
  await minutes(30);
  start();
  await look('30m');
  await look('1d');
  await minutes(28);
  stop();
  await minutes(3);
  state.lateMs = 5 * MINUTE;
  start();
  await minutes(back);
  const read = await state.candles!.soFar({ coin: 'BTC', interval: '30m', startMs: TODAY, endMs: Date.now(), turn: 'lines' }, 700);
  if (back === 2) expect(read.wholeToMs).toBeLessThan(TODAY + HOUR);
  else {
    expect(read.wholeToMs).toBe(Date.now());
    expect(numbers(read.rows)).toEqual(numbers(barsOf(made, '30m')));
  }
  stop();
});

// Catches: a benchmark read just before the hour holding every comparison for another fifteen minutes after the source catches up.
it('rechecks an unproven Bitcoin close on the shorter cadence and keeps the old cutoff until the check returns', async () => {
  const { state, start, stop, minutes, look, made, asked } = market();
  await minutes(30);
  start();
  await look('30m');
  await look('1d');
  await minutes(25);
  stop();
  await minutes(2);
  state.lateMs = 5 * MINUTE;
  start();
  await minutes(2);
  asked.length = 0;
  const read = () => state.candles!.soFar({ coin: 'BTC', interval: '30m', startMs: TODAY, endMs: Date.now(), turn: 'lines' }, 700);
  expect((await read()).wholeToMs).toBeLessThan(TODAY + HOUR);
  state.lateMs = 0;
  await minutes(1);
  expect((await read()).wholeToMs).toBeLessThan(TODAY + HOUR);
  expect(asked).toEqual(['1m']);
  await minutes(1);
  expect((await read()).wholeToMs).toBeLessThan(TODAY + HOUR);
  await vi.advanceTimersByTimeAsync(0);
  const repaired = await read();
  expect(repaired.wholeToMs).toBe(Date.now());
  expect(numbers(repaired.rows)).toEqual(numbers(barsOf(made, '30m')));
  expect(asked).toEqual(['1m', '1m']);
  stop();
});
