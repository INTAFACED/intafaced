import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Candles, type CandleAsk, type CandleSource } from './candles.js';
import { DAY_MS, growBars, openOfBars } from './bars.js';
import { intervalMsOf } from './door.js';
import type { KeptCandles, KeptChart, RealCandle, RealTrade } from './types.js';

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
      sentMs: () => null,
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
  const first = new Candles(
    { ask: () => ({ answer: Promise.resolve(rows), sentMs: () => null, want() {} }), waitMs: () => 1_000 },
    Date.now,
    kept,
  );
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

// Catches: an open chart that says "The candles are late" for a minute after the live line fell silent or the service started again,
// although nearly all of it is held here, or one that hides that its newest minutes are missing.
it('keeps showing an open chart while its newest minutes are on their way, and says until when it is whole', async () => {
  const { candles, answers } = busy();
  const ask = (): CandleAsk => ({ coin: 'BTC', interval: '1d', startMs: TODAY - 9 * DAY_MS, endMs: Date.now(), turn: 'person' });
  candles.hears('BTC', TODAY);
  const first = candles.soFar(ask(), 700);
  await vi.advanceTimersByTimeAsync(1_000);
  answers();
  await expect(first).resolves.toMatchObject({ rows: { length: 10 }, wholeToMs: TODAY + 1 });

  vi.setSystemTime(TODAY + 600_000);
  candles.hears('BTC', null);
  const cut = Date.now();
  vi.setSystemTime(cut + 60_000);
  candles.hears('BTC', Date.now());
  const shown = candles.soFar(ask(), 700);
  await vi.advanceTimersByTimeAsync(700);
  await expect(shown).resolves.toMatchObject({ rows: { length: 10 }, wholeToMs: cut - 30_000 });

  // its newest minutes came in time: then it is whole at once
  const last = ask();
  const whole = candles.soFar(last, 700);
  await vi.advanceTimersByTimeAsync(100);
  answers();
  await vi.advanceTimersByTimeAsync(0);
  expect((await whole).wholeToMs).toBe(last.endMs);
});

// Catches: after a break in the live line, a list of twenty markets reading each of them anew in the turn of a person, so that the chart somebody
// then opened waited 13 seconds (seen on 26 Dec 2026), or a chart somebody looks at losing its turn to a list that shows the same market.
it('a list gets what misses only its last minutes at once, and its repair waits behind what a person looks at', async () => {
  const turns: string[] = [];
  let answer = () => {};
  const rows = Array.from({ length: 10 }, (_, i) => bar(TODAY - (9 - i) * DAY_MS));
  const source: CandleSource = {
    ask: (_, turn) => {
      turns.push(turn);
      return {
        answer: new Promise((take) => (answer = () => take(rows))),
        sentMs: () => null,
        want: (again) => void turns.push(`then ${again}`),
      };
    },
    waitMs: () => 1_000,
  };
  const candles = new Candles(source, Date.now, null);
  const ask = (): CandleAsk => ({ coin: 'BTC', interval: '1d', startMs: TODAY - 9 * DAY_MS, endMs: Date.now(), turn: 'person' });
  candles.hears('BTC', TODAY);
  const first = candles.soFar(ask(), 700);
  await vi.advanceTimersByTimeAsync(0);
  answer();
  await first;
  vi.setSystemTime(TODAY + 600_000);
  candles.hears('BTC', null);
  vi.setSystemTime(TODAY + 603_000);
  candles.hears('BTC', Date.now());

  turns.length = 0;
  await expect(candles.soFar(ask(), 300, 900_000)).resolves.toMatchObject({ rows: { length: 10 }, wholeToMs: TODAY + 570_000 });
  await vi.advanceTimersByTimeAsync(0);
  expect(turns).toEqual(['later']);
  const looked = candles.soFar(ask(), 700);
  await vi.advanceTimersByTimeAsync(0);
  expect(turns).toEqual(['later', 'then person']);
  await vi.advanceTimersByTimeAsync(700);
  await looked;
  answer();
  await vi.advanceTimersByTimeAsync(0);

  // both in the same moment: the person's turn counts, whoever came first
  candles.hears('BTC', null);
  vi.setSystemTime(TODAY + 900_000);
  candles.hears('BTC', Date.now());
  turns.length = 0;
  const [looks] = [candles.soFar(ask(), 700), candles.soFar(ask(), 300, 900_000)];
  await vi.advanceTimersByTimeAsync(0);
  expect(turns).toEqual(['person']);

  // what stood still for longer is no line of now: it is waited for
  vi.setSystemTime(TODAY + 3_600_000);
  let told = false;
  void candles.soFar(ask(), 300, 900_000).then(() => (told = true));
  await vi.advanceTimersByTimeAsync(200);
  expect(told).toBe(false);
  await vi.advanceTimersByTimeAsync(1_000);
  await looks;
  expect(told).toBe(true);
});

const HOUR_MS = 3_600_000;

function instantSource(): CandleSource {
  return {
    ask: ({ interval, startMs, endMs }) => {
      const step = interval === '1d' ? DAY_MS : HOUR_MS;
      const first = Math.ceil(startMs / step) * step;
      const rows: RealCandle[] = [];
      for (let openMs = first; openMs <= endMs; openMs += step) rows.push(bar(openMs));
      return { answer: Promise.resolve(rows), sentMs: () => null, want() {} };
    },
    waitMs: () => 1_000,
  };
}

// Catches: a failed candle-file save advancing savedMs early and leaving a permanent gap on disk, or a backfill rewriting
// every existing bar instead of only the newly fetched older bars; types, lint and existing happy-path tests miss both.
it('keeps unsaved progress after a failed save and writes only newly backfilled bars', async () => {
  const calls: (readonly KeptChart[])[] = [];
  const saved = new Map<string, KeptChart>();
  let failNext = true;
  const kept: KeptCandles = {
    load: (coin) => [...saved.values()].filter((chart) => chart.coin === coin),
    save: (charts) => {
      if (failNext) {
        failNext = false;
        throw new Error('disk full');
      }
      calls.push(charts);
      for (const chart of charts) {
        const key = `${chart.coin} ${chart.interval}`;
        const existing = saved.get(key)?.rows ?? [];
        const merged = new Map([...existing, ...chart.rows].map((row) => [row.openMs, row]));
        saved.set(key, {
          ...chart,
          rows: [...merged.values()].filter((row) => row.openMs >= chart.fromMs).sort((a, b) => a.openMs - b.openMs),
        });
      }
    },
  };
  const candles = new Candles(instantSource(), Date.now, kept);
  await expect(
    candles.rows({ coin: 'BTC', interval: '1d', startMs: TODAY - 4 * DAY_MS, endMs: Date.now(), turn: 'later' }),
  ).resolves.toHaveLength(5);

  // First save fails: savedMs must not advance, so the next save retries and persists all five bars.
  expect(() => candles.save()).toThrow('disk full');
  expect(calls).toHaveLength(0);
  expect(saved.size).toBe(0);

  candles.save();
  expect(calls).toHaveLength(1);
  expect(calls[0]?.[0]?.rows).toHaveLength(5);
  expect(saved.get('BTC 1d')?.rows).toHaveLength(5);

  // Clean now: another save writes nothing.
  candles.save();
  expect(calls).toHaveLength(1);

  // Paging back fetches five older bars; a failed save preserves dirtyOlderToMs and the retry writes only those five bars.
  await expect(
    candles.rows({ coin: 'BTC', interval: '1d', startMs: TODAY - 9 * DAY_MS, endMs: Date.now(), turn: 'later' }),
  ).resolves.toHaveLength(10);
  failNext = true;
  expect(() => candles.save()).toThrow('disk full');
  expect(calls).toHaveLength(1);

  candles.save();
  expect(calls).toHaveLength(2);
  expect(calls[1]?.[0]?.fromMs).toBe(TODAY - 9 * DAY_MS);
  expect(calls[1]?.[0]?.rows.map((row) => row.openMs)).toEqual([
    TODAY - 9 * DAY_MS,
    TODAY - 8 * DAY_MS,
    TODAY - 7 * DAY_MS,
    TODAY - 6 * DAY_MS,
    TODAY - 5 * DAY_MS,
  ]);
  expect(saved.get('BTC 1d')?.rows).toHaveLength(10);

  candles.save();
  expect(calls).toHaveLength(2);
});

// Catches: flushing all dirty charts in one event-loop spike, starving or livelocking charts under periodic budgets, or
// losing un-flushed dirty charts on shutdown; types, lint and existing single-chart tests miss all three.
it('drains dirty charts in bounded periodic chunks and flushes the rest on close', async () => {
  const batches: (readonly KeptChart[])[] = [];
  const savedKeys = new Set<string>();
  const kept: KeptCandles = {
    load: () => [],
    save: (charts) => {
      batches.push(charts);
      for (const chart of charts) savedKeys.add(`${chart.coin} ${chart.interval}`);
    },
  };
  const candles = new Candles(instantSource(), Date.now, kept);
  for (let i = 0; i < 30; i += 1) {
    await candles.rows({ coin: `COIN${i}`, interval: '1d', startMs: TODAY - 9 * DAY_MS, endMs: Date.now(), turn: 'later' });
  }

  // First tick flushes one bounded chunk (12 charts); the next four 1s ticks stay quiet before the 5s cadence.
  candles.tick([]);
  expect(batches).toHaveLength(1);
  expect(batches[0]).toHaveLength(12);
  expect(savedKeys.size).toBe(12);

  for (let s = 0; s < 4; s += 1) {
    await vi.advanceTimersByTimeAsync(1_000);
    candles.tick([]);
  }
  expect(batches).toHaveLength(1);

  await vi.advanceTimersByTimeAsync(1_000);
  candles.tick([]);
  expect(batches).toHaveLength(2);
  expect(batches[1]).toHaveLength(12);
  expect(savedKeys.size).toBe(24);

  await vi.advanceTimersByTimeAsync(5_000);
  candles.tick([]);
  expect(batches).toHaveLength(3);
  expect(batches[2]).toHaveLength(6);
  expect(savedKeys.size).toBe(30);

  // All dirty charts are drained: the next periodic window writes nothing.
  await vi.advanceTimersByTimeAsync(5_000);
  candles.tick([]);
  expect(batches).toHaveLength(3);

  // Mid-drain shutdown via close() flushes every remaining dirty chart synchronously.
  for (let i = 0; i < 25; i += 1) {
    await candles.rows({ coin: `COIN${i}`, interval: '1h', startMs: TODAY - 9 * HOUR_MS, endMs: Date.now(), turn: 'later' });
  }
  await vi.advanceTimersByTimeAsync(5_000);
  candles.tick([]);
  expect(batches).toHaveLength(4);
  expect(batches[3]).toHaveLength(12);
  expect(savedKeys.size).toBe(42);

  candles.close();
  expect(batches).toHaveLength(5);
  expect(batches[4]).toHaveLength(13);
  expect(savedKeys.size).toBe(55);

  // Bar budget splits large charts across ticks and still flushes a single >2,000-bar chart without livelocking.
  const barBatches: (readonly KeptChart[])[] = [];
  const barCandles = new Candles(instantSource(), Date.now, {
    load: () => [],
    save: (charts) => {
      barBatches.push(charts);
    },
  });
  const specs: readonly (readonly [string, number])[] = [
    ['BIG0', 900],
    ['BIG1', 900],
    ['BIG2', 900],
    ['HUGE', 2_500],
  ];
  for (const [coin, count] of specs) {
    await barCandles.rows({ coin, interval: '1h', startMs: TODAY - (count - 1) * HOUR_MS, endMs: Date.now(), turn: 'later' });
  }
  barCandles.tick([]);
  expect(barBatches[0]?.map((chart) => chart.coin)).toEqual(['BIG0', 'BIG1']);
  await vi.advanceTimersByTimeAsync(5_000);
  barCandles.tick([]);
  expect(barBatches[1]?.map((chart) => chart.coin)).toEqual(['BIG2']);
  await vi.advanceTimersByTimeAsync(5_000);
  barCandles.tick([]);
  expect(barBatches[2]?.map((chart) => chart.coin)).toEqual(['HUGE']);
  expect(barBatches[2]?.[0]?.rows).toHaveLength(2_500);
  await vi.advanceTimersByTimeAsync(5_000);
  barCandles.tick([]);
  expect(barBatches).toHaveLength(3);
});

// Catches: replay candle reads triggering multi-day contiguous backfills up to now, re-fetching slices already held in a live chart, or leaking queued reads on timeout/cancel.
it('serves replay slices from live charts at zero cost and fetches only the exact window when outside cache', async () => {
  const MINUTE = 60_000;
  const asked: { readonly coin: string; readonly startMs: number; readonly endMs: number; readonly aborted: () => boolean }[] = [];
  const saves: (readonly KeptChart[])[] = [];
  const source: CandleSource = {
    ask: (want, _turn, signal) => {
      asked.push({ coin: want.coin, startMs: want.startMs, endMs: want.endMs, aborted: () => signal?.aborted === true });
      if (want.coin === 'HANG') {
        return { answer: new Promise<RealCandle[]>(() => undefined), sentMs: () => null, want() {} };
      }
      const rows: RealCandle[] = [];
      for (let t = Math.ceil(want.startMs / MINUTE) * MINUTE; t <= want.endMs; t += MINUTE) rows.push(bar(t));
      return { answer: Promise.resolve(rows), sentMs: () => null, want() {} };
    },
    waitMs: () => 1_000,
  };
  const candles = new Candles(source, Date.now, {
    load: () => [],
    save: (charts) => {
      saves.push(charts);
    },
  });

  // 1. Live chart covering the last 4 hours answers a replay slice inside that span with ZERO upstream reads.
  const liveFrom = TODAY - 4 * HOUR_MS;
  candles.hears('BTC', liveFrom);
  await candles.rows({ coin: 'BTC', interval: '1m', startMs: liveFrom, endMs: Date.now(), turn: 'later' });
  expect(asked).toHaveLength(1);
  const warmSlice = await candles.rows({
    coin: 'BTC',
    interval: '1m',
    startMs: TODAY - 2 * HOUR_MS,
    endMs: TODAY - HOUR_MS,
    turn: 'replay',
  });
  expect(asked).toHaveLength(1);
  expect(warmSlice).toHaveLength(61);

  // 2. Historical replay slice 36 hours ago fetches ONLY [startMs, endMs] (not up to `now` or `chart.fromMs`) and never dirties disk persistence.
  const oldStart = TODAY - 36 * HOUR_MS;
  const oldEnd = oldStart + 90 * MINUTE;
  const coldSlice = await candles.rows({ coin: 'BTC', interval: '1m', startMs: oldStart, endMs: oldEnd, turn: 'replay' });
  expect(asked).toHaveLength(2);
  expect(asked[1]?.startMs).toBe(oldStart);
  expect(asked[1]?.endMs).toBe(oldEnd);
  expect(coldSlice).toHaveLength(91);

  // A repeat or sub-range replay slice inside those closed historical bars hits the in-memory replay slice cache at zero weight.
  const subSlice = await candles.rows({
    coin: 'BTC',
    interval: '1m',
    startMs: oldStart + 10 * MINUTE,
    endMs: oldEnd - 10 * MINUTE,
    turn: 'replay',
  });
  expect(asked).toHaveLength(2);
  expect(subSlice).toHaveLength(71);

  // Disk save contains only the live 4h chart (never bloated with 36h backfill).
  candles.save();
  expect(saves.flat().every((chart) => chart.fromMs === liveFrom)).toBe(true);

  // 3. Timed-out replay slice aborts its own upstream request cleanly and throws busy (not aborted).
  const hanging = expect(
    candles.rows({ coin: 'HANG', interval: '1m', startMs: oldStart, endMs: oldEnd, turn: 'replay' }),
  ).rejects.toMatchObject({ code: 'busy' });
  await vi.advanceTimersByTimeAsync(75_001);
  await hanging;
  expect(asked[2]?.aborted()).toBe(true);
});

// Catches: the search in a pasted account standing still for up to a minute, because the same 80 hours of minutes were read from the exchange again
// for every account and every try; and one that builds on a minute the exchange still listed as empty, or that our own chart doesn't have.
it('reads the minutes a search needs once for the most traded markets, and then only what came since', async () => {
  const MINUTE = 60_000;
  const SEARCH = 4_800 * MINUTE;
  const asked: { readonly coin: string; readonly turn: string; readonly startMs: number; readonly endMs: number }[] = [];
  const source: CandleSource = {
    ask: ({ coin, interval, startMs, endMs }, turn) => {
      if (interval !== '1m') return { answer: Promise.reject(new Error('only the minutes count here')), sentMs: () => null, want() {} };
      asked.push({ coin, turn, startMs, endMs });
      const rows: RealCandle[] = [];
      // its newest three minutes are listed as empty for a moment
      for (let t = Math.ceil(startMs / MINUTE) * MINUTE; t <= endMs; t += MINUTE)
        rows.push(t > Date.now() - 4 * MINUTE ? { ...bar(t), volume: '0' } : bar(t));
      return { answer: Promise.resolve(rows), sentMs: () => null, want() {} };
    },
    waitMs: () => 1_000,
  };
  const candles = new Candles(source, Date.now, null);
  const ranked = ['BTC', ...Array.from({ length: 39 }, (_, i) => `NOT HEARD ${i}`), 'NEXT'];
  const search = (coin: string) => {
    const endMs = Math.floor(Date.now() / MINUTE) * MINUTE;
    return candles.rows({ coin, interval: '1m', startMs: endMs - SEARCH, endMs: endMs - 1, turn: 'replay' });
  };
  const right = (rows: readonly RealCandle[], endMs: number) => {
    expect(rows.map((row) => row.openMs)).toEqual(Array.from({ length: 4_800 }, (_, i) => endMs - SEARCH + i * MINUTE));
    expect(rows.slice(0, -4).every((row) => row.volume === '1')).toBe(true);
  };
  for (const coin of ['BTC', 'NEXT']) candles.hears(coin, Date.now());

  // Nobody has searched yet: the past of the most traded one is read, once.
  for (let i = 0; i < 3; i += 1) {
    candles.tick(ranked);
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(asked.splice(0)).toEqual([{ coin: 'BTC', turn: 'later', startMs: TODAY - 4_830 * MINUTE, endMs: TODAY - 1 }]);

  // A search then asks for the newest minutes alone, and what was listed as empty is asked for again.
  right(await search('BTC'), TODAY);
  expect(asked.splice(0)).toEqual([{ coin: 'BTC', turn: 'replay', startMs: TODAY - 15 * MINUTE, endMs: TODAY - 1 }]);
  vi.setSystemTime(TODAY + 5 * HOUR_MS);
  right(await search('BTC'), TODAY + 5 * HOUR_MS);
  expect(asked.splice(0)).toMatchObject([{ startMs: TODAY - 15 * MINUTE }]);
  right(await search('BTC'), TODAY + 5 * HOUR_MS);
  expect(asked.splice(0)).toMatchObject([{ startMs: TODAY + 5 * HOUR_MS - 15 * MINUTE }]);

  // Of every other market the first search keeps it for the next one.
  right(await search('NEXT'), TODAY + 5 * HOUR_MS);
  expect(asked.splice(0)).toMatchObject([{ startMs: TODAY + 5 * HOUR_MS - SEARCH }]);
  right(await search('NEXT'), TODAY + 5 * HOUR_MS);
  expect(asked.splice(0)).toMatchObject([{ startMs: TODAY + 5 * HOUR_MS - 15 * MINUTE }]);

  // After a day all of it is read again.
  vi.setSystemTime(TODAY + DAY_MS + 1);
  right(await search('BTC'), TODAY + DAY_MS);
  expect(asked.splice(0)).toMatchObject([{ startMs: TODAY + DAY_MS - SEARCH }]);
});

// Catches: the last twelve minutes before a restart lying flat in every small chart, with a jump behind them, until the next restart (26 Dec
// 2026): the exchange's list was minutes late, and it was believed over what had been heard.
it('keeps the minutes it heard while the exchange still lists them as empty, and reads them again once it is no longer late', async () => {
  const MINUTE_MS = 60_000;
  const made: RealTrade[] = [];
  let lateMs = 0;
  let asked = 0;
  const bars = (interval: string, toMs: number): RealCandle[] => {
    const barMs = intervalMsOf(interval);
    const rows: RealCandle[] = [];
    for (const trade of made)
      if (trade.timeMs <= toMs) growBars(rows, trade, { barMs, openOf: openOfBars(barMs, undefined), counts: true });
    return rows;
  };
  const source: CandleSource = {
    ask: ({ interval, startMs, endMs }) => {
      asked += 1;
      const rows = bars(interval, endMs - lateMs);
      const { close } = rows.at(-1)!;
      for (let openMs = rows.at(-1)!.openMs + intervalMsOf(interval); openMs <= endMs; openMs += intervalMsOf(interval))
        rows.push({ openMs, open: close, high: close, low: close, close, volume: '0.0' });
      return { answer: Promise.resolve(rows.filter((row) => row.openMs >= startMs)), sentMs: () => null, want() {} };
    },
    waitMs: () => 1_000,
  };
  const file = new Map<string, KeptChart>();
  const kept: KeptCandles = {
    load: () => [...file.values()],
    save: (charts) => {
      for (const chart of charts) {
        const rows = new Map([...(file.get(chart.interval)?.rows ?? []), ...chart.rows].map((row) => [row.openMs, row]));
        file.set(chart.interval, { ...chart, rows: [...rows.values()] });
      }
    },
  };
  const trades = async (minutes: number, heardBy: Candles | null) => {
    for (let at = 0; at < minutes * 3; at += 1) {
      await vi.advanceTimersByTimeAsync(MINUTE_MS / 3);
      const id = String(made.length);
      made.push({ id, takerSide: 'buy', px: String(100 + ((made.length * 37) % 23)), sz: '2', timeMs: Date.now() - 1 });
      heardBy?.grow('BTC', made.slice(-1));
    }
  };
  const startMs = TODAY + 22 * 60 * MINUTE_MS;
  const numbers = (rows: readonly RealCandle[]) => rows.map((row) => Object.values(row).map(Number));
  const look = async (candles: Candles) => {
    const shown: Record<string, number[][]> = {};
    for (const interval of ['1m', '15m', '1h'])
      shown[interval] = numbers(await candles.rows({ coin: 'BTC', interval, startMs, endMs: Date.now(), turn: 'person' }));
    await vi.advanceTimersByTimeAsync(0);
    return shown;
  };
  const real = () => Object.fromEntries(['1m', '15m', '1h'].map((interval) => [interval, numbers(bars(interval, Date.now()))]));

  vi.setSystemTime(startMs);
  await trades(80, null);
  const first = new Candles(source, Date.now, kept);
  first.hears('BTC', Date.now());
  await look(first);
  await trades(30, first);
  expect(await look(first)).toEqual(real());
  first.close();

  // 23:50: it starts again, misses two minutes, and the list is twelve minutes late
  const stoppedMs = Date.now();
  await trades(2, null);
  const again = new Candles(source, Date.now, kept);
  again.hears('BTC', Date.now());
  lateMs = 12 * MINUTE_MS;
  await trades(2, again);
  asked = 0;
  const shown = await look(again);
  const heard = ([openMs]: number[]) => openMs! < stoppedMs || openMs! >= stoppedMs + 2 * MINUTE_MS;
  expect(shown['1m']!.filter(heard)).toEqual(real()['1m']!.filter(heard));
  expect(shown['15m']!.slice(0, -1)).toEqual(real()['15m']!.slice(0, -1));
  expect(asked).toBe(1);

  // the day has ended before the list is right: the missed minutes are still found
  lateMs = 0;
  await trades(14, again);
  await look(again);
  expect(asked).toBe(1);
  await trades(1, again);
  await look(again);
  expect(await look(again)).toEqual(real());
  expect(asked).toBe(2);
});

// Catches: ten flat minutes in front of whoever opens the chart after a restart (26 Dec 2026): its question waited that long for its turn, and asked only
// for what was up to the moment it began to wait.
it('has every minute that passed while its question waited for its turn', async () => {
  const MINUTE_MS = 60_000;
  const made: RealTrade[] = [];
  let send = () => {};
  const source: CandleSource = {
    ask: ({ startMs, endMs, toNow }) => {
      let sentMs: number | null = null;
      const answer = new Promise<RealCandle[]>((take) => {
        send = () => {
          sentMs = Date.now();
          const rows: RealCandle[] = [];
          for (const trade of made)
            if (trade.timeMs >= startMs && trade.timeMs <= (toNow ? sentMs : endMs))
              growBars(rows, trade, { barMs: MINUTE_MS, openOf: openOfBars(MINUTE_MS, undefined), counts: true });
          take(rows);
        };
      });
      return { answer, sentMs: () => sentMs, want() {} };
    },
    waitMs: () => 1_000,
  };
  const candles = new Candles(source, Date.now, null);
  const minutes = async (many: number) => {
    for (let at = 0; at < many * 2; at += 1) {
      await vi.advanceTimersByTimeAsync(MINUTE_MS / 2);
      made.push({ id: String(made.length), takerSide: 'buy', px: String(100 + made.length), sz: '2', timeMs: Date.now() - 1 });
      candles.grow('BTC', made.slice(-1));
    }
  };
  const ask = (): CandleAsk => ({ coin: 'BTC', interval: '1m', startMs: TODAY, endMs: Date.now(), turn: 'later' });
  candles.hears('BTC', Date.now());
  await minutes(3);
  void candles.rows({ ...ask(), turn: 'owed' }).catch(() => {});
  await minutes(25);
  send();
  await vi.advanceTimersByTimeAsync(0);
  await minutes(2);
  const { rows } = await candles.soFar(ask());
  const real: RealCandle[] = [];
  for (const trade of made) growBars(real, trade, { barMs: MINUTE_MS, openOf: openOfBars(MINUTE_MS, undefined), counts: true });
  expect(real).toHaveLength(31);
  expect(rows).toEqual(real);
});

// Catches: deferred open-tail candle updates dropping volume, high/low/close, or failing to materialize on rows(), soFar(), save(), or bar rollover.
it('materializes deferred open-tail bar updates accurately across reads, saves, and bar rollovers', async () => {
  const MINUTE_MS = 60_000;
  const saved = new Map<string, KeptChart>();
  const kept: KeptCandles = {
    load: (coin) => [...saved.values()].filter((c) => c.coin === coin),
    save: (charts) => {
      for (const c of charts) saved.set(`${c.coin} ${c.interval}`, c);
    },
  };
  const candles = new Candles(instantSource(), Date.now, kept);
  candles.hears('BTC', Date.now());
  await candles.rows({ coin: 'BTC', interval: '1m', startMs: TODAY, endMs: Date.now(), turn: 'later' });
  await vi.advanceTimersByTimeAsync(MINUTE_MS);
  const bar0 = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
  await vi.advanceTimersByTimeAsync(10_000);
  candles.grow('BTC', [
    { id: 't1', takerSide: 'buy', px: '105', sz: '1.5', timeMs: bar0 + 5_000 },
    { id: 't2', takerSide: 'sell', px: '112', sz: '2.25', timeMs: bar0 + 6_000 },
    { id: 't3', takerSide: 'buy', px: '98.5', sz: '0.75', timeMs: bar0 + 7_000 },
    { id: 't4', takerSide: 'buy', px: '109', sz: '3.5', timeMs: bar0 + 8_000 },
  ]);
  const r1 = await candles.rows({ coin: 'BTC', interval: '1m', startMs: bar0, endMs: Date.now(), turn: 'later' });
  expect(r1.at(-1)).toEqual({ openMs: bar0, open: '105', high: '112', low: '98.5', close: '109', volume: '8' });

  // Roll into the next minute and confirm both the closed bar and new open tail materialize cleanly on soFar() and save().
  await vi.advanceTimersByTimeAsync(MINUTE_MS);
  const bar1 = bar0 + MINUTE_MS;
  candles.grow('BTC', [
    { id: 't5', takerSide: 'buy', px: '110', sz: '2', timeMs: bar1 + 1_000 },
    { id: 't6', takerSide: 'sell', px: '115', sz: '4.5', timeMs: bar1 + 2_000 },
  ]);
  const sf = await candles.soFar({ coin: 'BTC', interval: '1m', startMs: bar0, endMs: Date.now(), turn: 'later' });
  expect(sf.rows.slice(-2)).toEqual([
    { openMs: bar0, open: '105', high: '112', low: '98.5', close: '109', volume: '8' },
    { openMs: bar1, open: '110', high: '115', low: '110', close: '115', volume: '6.5' },
  ]);
  await vi.advanceTimersByTimeAsync(MINUTE_MS);
  candles.save();
  const persisted = saved.get('BTC 1m')?.rows ?? [];
  expect(persisted.find((b) => b.openMs === bar1)).toEqual({
    openMs: bar1,
    open: '110',
    high: '115',
    low: '110',
    close: '115',
    volume: '6.5',
  });
});
