import { describe, expect, it } from 'vitest';
import { DAY_LINE_STEP_MS, decodeCompactDayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import { decodeCompactMarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import { rsi } from '@intafaced/conditions';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import { hourlyRsiOf, VenueDayLines, type DayLineStore } from './venue-day-lines.js';

const HOUR = 3_600_000;
const HALF = HOUR / 2;
const DAY = 24 * HOUR;
type Door = ConstructorParameters<typeof VenueDayLines>[0]['door'];
type Markets = Awaited<ReturnType<Door['markets']>>;
type Candles = Awaited<ReturnType<Door['marketCandles']>>;
type Asked = Parameters<Door['marketCandles']>[0];

/**
 * Markets that began `began`, the first the most traded, whose price is the number of its half hour or day since 1970.
 * `quiet`: days in which nobody traded. `filled`: from when the exchange shows higher prices that nobody traded at there.
 */
function exchange(began: number, quiet: readonly number[] = [], filled = began, symbols = ['BTC-PERP']) {
  const asked: Asked[] = [];
  const it = { now: Date.parse('2026-12-24T10:20:00Z'), down: false, asked, knownTo: Infinity };
  const listed = symbols.map((symbol) =>
    partial<Markets['value'][number]>({
      symbol,
      listing: partial<Markets['value'][number]['listing']>({ open: true, delisted: false }),
      session: { known: false },
    }),
  );
  const lookedAt = new Map<string, number>();
  const venue = partial<Awaited<ReturnType<Door['venue']>>['venue']>({ practice: true });
  const door: Door = {
    venue: async () => partial<Awaited<ReturnType<Door['venue']>>>({ venue }),
    lookedAt,
    markets: async () => partial<Markets>({ venueId: 'v', value: listed }),
    publicTickers: async () => partial<Awaited<ReturnType<Door['publicTickers']>>>({ value: {} }),
    marketCandles: async (read) => {
      asked.push(read);
      if (it.down) throw new Error('no answer');
      const step = read.interval === '30m' ? HALF : DAY;
      const known = Math.min(it.now, it.knownTo);
      const end = Math.min(read.openBefore?.getTime() ?? Infinity, (Math.floor(known / step) + 1) * step);
      const value: Candles['value'][number][] = [];
      for (let at = Math.max(filled, end - read.limit * step); at < end; at += step) {
        if (step === DAY && quiet.includes(at)) continue;
        const price = parseAmount(String(at / step));
        value.push({
          openAt: new Date(at),
          openPrice: price,
          highPrice: price + parseAmount(at < began ? '1000000' : '0.5'),
          lowPrice: price,
          closePrice: price,
          baseVolume: at < began ? 0n : 1n,
        });
      }
      return partial<Candles>({ value, reportedAt: new Date(known) });
    },
  };
  return Object.assign(it, { door, lookedAt });
}
function memory(): DayLineStore {
  const kept = new Map<string, Parameters<DayLineStore['save']>[2]>();
  return { all: async () => new Map(kept), save: async (_venue, symbol, line) => void kept.set(symbol, line) };
}
const ticks = async (lines: VenueDayLines, many: number) => {
  for (let i = 0; i < many; i += 1) await lines.tick();
};
const daysOf = async (lines: VenueDayLines) => (await lines.days()).markets['BTC-PERP'];
const day = (iso: string) => Date.parse(iso) / DAY;

describe('the last three months of every market', () => {
  // Catches: a week, a month or a highest price worked out from the wrong day, or from before the market traded here, which types can't see.
  it('reads every day once, then only the day that ended, and leaves a day without a trade empty', async () => {
    const market = exchange(Date.parse('2023-03-01T00:00:00Z'), [Date.parse('2026-12-20T00:00:00Z')], Date.parse('2020-08-19T00:00:00Z'));
    const store = memory();
    const lines = new VenueDayLines({ door: market.door, store, now: () => new Date(market.now), paceMs: 12_000 });
    // One read each turn: the hours, then every day at once, and nothing after that.
    await ticks(lines, 1);
    expect(market.asked.map((one) => one.interval)).toEqual(['30m']);
    await ticks(lines, 3);
    expect(market.asked.map((one) => one.interval)).toEqual(['30m', '1d']);
    const now = (await daysOf(lines))!;
    expect(now.since).toBe('2023-03-01T00:00:00.000Z');
    expect(now.close).toHaveLength(92);
    expect(now.close.at(-1)).toBe(String(day('2026-12-23T00:00:00Z')));
    expect(now.close.at(-4)).toBeNull();
    expect(now.top).toEqual({ at: '2026-12-23T00:00:00.000Z', price: String(day('2026-12-23T00:00:00Z') + 0.5) });
    // 24 December 10:20 less seven days lies in the half hour from 10:00, so the last price known then is the close of the one before.
    expect(now.weekAgo).toEqual({ at: '2026-12-17T10:00:00.000Z', price: String(Date.parse('2026-12-17T09:30:00Z') / HALF) });

    market.now += DAY;
    market.asked.length = 0;
    const later = new VenueDayLines({ door: market.door, store, now: () => new Date(market.now), paceMs: 12_000 });
    await ticks(later, 3);
    expect(market.asked.filter((one) => one.interval === '1d')).toEqual([{ symbol: 'BTC-PERP', interval: '1d', limit: 2 }]);
    const next = (await daysOf(later))!;
    expect(next.close).toHaveLength(92);
    expect(next.close.at(-1)).toBe(String(day('2026-12-24T00:00:00Z')));
    expect(next.close.at(-5)).toBeNull();
    expect(next.since).toBe(now.since);
  });

  // Catches: a day's high, low or volume counted over half a day by a screen that takes the last 24 candles, which types can't see.
  it('gives the last day by the half hour to who asks for it, and by whole hours to everybody else', async () => {
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'));
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now), paceMs: 12_000 });
    await ticks(lines, 1);
    const at = (iso: string) => Date.parse(iso) / HALF;
    const fine = (await lines.answer('30m')).lines['BTC-PERP']!;
    expect(fine.openAt.slice(-2)).toEqual(['2026-12-24T09:30:00.000Z', '2026-12-24T10:00:00.000Z']);
    expect(fine.openAt).toHaveLength(50);
    const hours = (await lines.answer()).lines['BTC-PERP']!;
    expect(hours.openAt).toHaveLength(25);
    expect([hours.openAt[0], hours.openAt.at(-1)]).toEqual(['2026-12-23T10:00:00.000Z', '2026-12-24T10:00:00.000Z']);
    const [first, second] = [at('2026-12-24T09:00:00Z'), at('2026-12-24T09:30:00Z')];
    expect([hours.open, hours.high, hours.low, hours.close, hours.volume].map((one) => one.at(-2))).toEqual(
      [first, second + 0.5, first, second, '0.000000000000000002'].map(String),
    );

    // nothing was read for three hours: a screen that can't leave that time open gets no line, and one that can keeps it
    market.now += 3 * HOUR;
    expect((await lines.answer()).lines).toEqual({});
    expect((await lines.answer('30m')).lines['BTC-PERP']).toEqual(fine);
    market.now += 10 * HOUR;
    expect((await lines.answer('30m')).lines).toEqual({});
  });

  // Catches: an exchange that doesn't answer turning a known past into an empty one, or an old price into the price of a week ago.
  it('keeps the days that are over when the exchange stops answering, and no longer says what it cost a week ago', async () => {
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'));
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now), paceMs: 12_000 });
    market.down = true;
    await expect(lines.tick()).rejects.toThrow('no answer');
    expect(await lines.days()).toEqual({ kept: true, markets: {} });
    market.down = false;
    market.now += 60_000;
    await ticks(lines, 2);
    const before = (await daysOf(lines))!;
    expect(before.close).toHaveLength(23);
    market.down = true;
    market.now += 30 * HOUR;
    await expect(lines.tick()).rejects.toThrow('no answer');
    expect(await daysOf(lines)).toEqual({ ...before, weekAgo: null });
  });

  // Catches: the markets everybody looks at waiting behind hundreds nobody opens, or those never coming round; every line would still be true.
  it('comes back sooner to what is traded most and what somebody opened, and still to all the others', async () => {
    const symbols = Array.from({ length: 200 }, (_, i) => `M${i}-PERP`);
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'), [], undefined, symbols);
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now), paceMs: 1_000 });
    const read = async (many: number) => {
      market.asked.length = 0;
      await Promise.all(Array.from({ length: many }, () => lines.tick()));
      return new Set(market.asked.filter((one) => one.interval === '30m').map((one) => one.symbol));
    };
    expect(await read(400)).toEqual(new Set(symbols));
    market.lookedAt.set('M150-PERP', market.now);
    market.now += 6 * 60_000;
    const looked = [...symbols.slice(0, 40), 'M150-PERP'];
    expect(await read(400)).toEqual(new Set(looked));
    market.now += 3 * 60_000;
    expect(await read(400)).toEqual(new Set());
    // 10:31: a new half hour has begun, and what people look at is read first in it
    market.now += 2 * 60_000;
    expect(await read(41)).toEqual(new Set(looked));
    expect(await read(400)).toEqual(new Set(symbols.filter((symbol) => !looked.includes(symbol))));
  });

  // Catches: scans that can't check most markets for hours after a start at night (the beta, 31 Dec 2026): half of the turns asked for days that had no
  // answer yet, and each of those questions held up the lines for four seconds.
  it('has the closed hour of every market within half an hour of a start after midnight, and asks for no day before its line is there', async () => {
    const symbols = Array.from({ length: 346 }, (_, i) => `M${i}-PERP`);
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'), [], undefined, symbols);
    const store = memory();
    const keeper = () => new VenueDayLines({ door: market.door, store, now: () => new Date(market.now), paceMs: 1_000 });
    market.now = Date.parse('2026-12-24T23:50:00Z');
    await ticks(keeper(), 700);

    // The reader brings back what a market lacks at 15 a minute, in the order they were asked for. Until then it answers with what it had.
    const begun = Date.parse('2026-12-25T00:05:00Z');
    const line: string[] = [];
    const isBack = (symbol: string) => line.includes(symbol) && begun + (line.indexOf(symbol) + 15) * 4_000 <= market.now;
    const early: string[] = [];
    const candles = market.door.marketCandles;
    const started = new VenueDayLines({
      store,
      now: () => new Date(market.now),
      paceMs: 1_000,
      door: {
        ...market.door,
        marketCandles: async (read) => {
          if (!line.includes(read.symbol)) line.push(read.symbol);
          if (isBack(read.symbol)) return candles(read);
          if (read.interval === '1d') early.push(read.symbol);
          market.knownTo = Date.parse('2026-12-25T00:03:00Z') - 5 * 60_000;
          return candles(read).finally(() => (market.knownTo = Infinity));
        },
      },
    });
    for (market.now = begun; market.now < begun + 30 * 60_000; market.now += 1_000) await started.tick();
    const lines = Object.values((await started.answer('30m')).lines);
    expect(lines).toHaveLength(346);
    expect(lines.filter((one) => Date.parse(one.readAt) < begun)).toEqual([]);
    expect(early).toEqual([]);
  });

  // Catches: a line that ends before the exchange's restart said to run up to now, or an older answer put in the place of a newer line.
  it('says of a line until when it is known, and never goes back to an older one', async () => {
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'));
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now), paceMs: 1_000 });
    const line = async () => (await lines.answer('30m')).lines['BTC-PERP']!;
    market.knownTo = Date.parse('2026-12-24T10:12:00Z');
    await ticks(lines, 2);
    expect((await line()).readAt).toBe('2026-12-24T10:12:00.000Z');
    market.knownTo = Infinity;
    market.now += 60_000;
    await ticks(lines, 2);
    const newer = await line();
    expect(newer.readAt).toBe('2026-12-24T10:21:00.000Z');
    market.knownTo = Date.parse('2026-12-24T10:15:00Z');
    market.now += 20 * 60_000;
    await ticks(lines, 2);
    expect(await line()).toEqual(newer);
  });

  // Catches: repeated reads rebuilding the entire dayLines / marketDays tree on every request, or a memoized answer outliving a newer bar or expiry window.
  it('memoizes and freezes answer() per step and days() per generation, invalidating on bar update and freshness expiry', async () => {
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'));
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now), paceMs: 12_000 });
    await ticks(lines, 2);

    const hourly1 = await lines.answer('1h');
    const hourly2 = await lines.answer('1h');
    const half1 = await lines.answer('30m');
    const half2 = await lines.answer('30m');
    const days1 = await lines.days();
    const days2 = await lines.days();

    expect(hourly2).toBe(hourly1);
    expect(half2).toBe(half1);
    expect(days2).toBe(days1);
    expect(Object.isFrozen(hourly1)).toBe(true);
    expect(Object.isFrozen(hourly1.lines)).toBe(true);
    expect(Object.isFrozen(half1)).toBe(true);
    expect(Object.isFrozen(days1)).toBe(true);
    expect(Object.isFrozen(days1.markets)).toBe(true);

    // Within the 2h freshness window, clock advance still returns the exact memoized references.
    market.now += 60_000;
    expect(await lines.answer('1h')).toBe(hourly1);
    expect(await lines.answer('30m')).toBe(half1);
    expect(await lines.days()).toBe(days1);

    // Updating a bar invalidates both steps and days cleanly.
    market.now += 6 * 60_000;
    await ticks(lines, 1);
    const hourly3 = await lines.answer('1h');
    const half3 = await lines.answer('30m');
    const days3 = await lines.days();
    expect(hourly3).not.toBe(hourly1);
    expect(half3).not.toBe(half1);
    expect(days3).not.toBe(days1);
    expect(half3.lines['BTC-PERP']?.readAt).toBe(new Date(market.now).toISOString());

    // Past the 2h hourly/weekAgo window, hourly lines drop and weekAgo turns null while 30m stays memoized.
    market.now += 2 * HOUR + 1;
    const expiredHourly = await lines.answer('1h');
    const expiredDays = await lines.days();
    expect(expiredHourly.lines).toEqual({});
    expect(expiredDays.markets['BTC-PERP']?.weekAgo).toBeNull();
    expect(await lines.answer('30m')).toBe(half3);
  });

  // Catches: compact cache cross-serving legacy callers, stale `asOf` breaking the client's 2h hourly cutoff, or compact replies diverging from legacy.
  it('caches compact 30m and marketDays separately from legacy while stamping fresh asOf on every compact dayLines reply', async () => {
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'), [Date.parse('2026-12-20T00:00:00Z')]);
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now), paceMs: 12_000 });
    await ticks(lines, 2);

    const legacy30m = await lines.answer('30m');
    expect(legacy30m.compact).toBeUndefined();
    expect(legacy30m.asOf).toBeUndefined();

    const compact30m1 = await lines.answer('30m', { compact: true });
    expect(compact30m1.kept).toBe(true);
    expect(compact30m1.asOf).toBe(new Date(market.now).toISOString());
    expect(compact30m1.lines).toEqual({});
    expect(Object.isFrozen(compact30m1.compact)).toBe(true);
    expect(decodeCompactDayLine(compact30m1.compact!['BTC-PERP']!, DAY_LINE_STEP_MS['30m'])).toEqual(legacy30m.lines['BTC-PERP']);

    // Clock advance reuses the frozen compact payload but stamps a fresh asOf so the client's 2h hourly cutoff stays accurate.
    market.now += 90_000;
    const compact30m2 = await lines.answer('30m', { compact: true });
    expect(compact30m2.compact).toBe(compact30m1.compact);
    expect(compact30m2.lines).toBe(compact30m1.lines);
    expect(compact30m2.asOf).toBe(new Date(market.now).toISOString());
    expect(compact30m2.asOf).not.toBe(compact30m1.asOf);
    // Legacy cache stays untouched and never cross-serves compact.
    expect(await lines.answer('30m')).toBe(legacy30m);

    // 1h has no compact path: asking with compact still serves legacy 1h lines cleanly.
    const legacy1h = await lines.answer('1h');
    expect(await lines.answer('1h', { compact: true })).toBe(legacy1h);

    const legacyDays = await lines.days();
    expect(legacyDays.compact).toBeUndefined();
    const compactDays1 = await lines.days({ compact: true });
    const compactDays2 = await lines.days({ compact: true });
    expect(compactDays2).toBe(compactDays1);
    expect(Object.isFrozen(compactDays1)).toBe(true);
    expect(Object.isFrozen(compactDays1.compact)).toBe(true);
    expect(compactDays1.markets).toEqual({});
    expect(decodeCompactMarketDays(compactDays1.compact!['BTC-PERP']!)).toEqual(legacyDays.markets['BTC-PERP']);

    // Past the 2h weekAgo expiry, compact days invalidates and nulls weekAgo just like legacy days.
    market.now += 2 * HOUR + 1;
    const expiredCompactDays = await lines.days({ compact: true });
    expect(expiredCompactDays).not.toBe(compactDays1);
    expect(expiredCompactDays.compact?.['BTC-PERP']?.weekAgo).toBeNull();
  });
});

// Catches: a trade from the new hour passed to scans as proof of the last close while an earlier gap is still under repair, even after a restart.
it('shows no candle beyond the confirmed time in saved, compact or hourly lines, then publishes the repair', async () => {
  const market = exchange(Date.parse('2026-12-01T00:00:00Z'));
  const store = memory();
  const hour = Math.floor(market.now / HOUR) * HOUR;
  const held = new Date(hour - 1_000).toISOString();
  const candles = market.door.marketCandles;
  let busy = true;
  const keeper = () =>
    new VenueDayLines({
      store,
      now: () => new Date(market.now),
      paceMs: 1_000,
      door: {
        ...market.door,
        marketCandles: async (read) => {
          const answer = await candles(read);
          return busy ? { ...answer, reportedAt: new Date(held) } : answer;
        },
      },
    });
  const first = keeper();
  await first.tick();
  const latest = async (lines: VenueDayLines) => {
    const compact = (await lines.answer('30m', { compact: true })).compact!['BTC-PERP']!;
    return [
      (await lines.answer()).lines['BTC-PERP']!,
      (await lines.answer('30m')).lines['BTC-PERP']!,
      decodeCompactDayLine(compact, HALF)!,
    ].map((line) => Date.parse(line.openAt.at(-1)!));
  };
  expect(await latest(first)).toEqual([hour - HOUR, hour - HALF, hour - HALF]);
  const existing = (await store.all('v')).get('BTC-PERP')!;
  const later = new Date(hour).toISOString();
  await store.save('v', 'BTC-PERP', {
    ...existing,
    openAt: [...existing.openAt, later],
    open: [...existing.open, '1'],
    high: [...existing.high, '1'],
    low: [...existing.low, '1'],
    close: [...existing.close, '1'],
    volume: [...existing.volume, '1'],
  });
  const restarted = keeper();
  expect(await latest(restarted)).toEqual([hour - HOUR, hour - HALF, hour - HALF]);
  busy = false;
  await restarted.tick();
  expect(await latest(restarted)).toEqual([hour, hour, hour]);
});

// Catches: after a second restart on the same day, yesterday's unfinished reads pinned both slots for four seconds apiece while scans waited.
it('recovers across the hour beside busy history without asking for days behind a queued repair', async () => {
  const symbols = Array.from({ length: 346 }, (_, i) => 'M' + i + '-PERP');
  const market = exchange(Date.parse('2026-12-01T00:00:00Z'), [], undefined, symbols);
  const store = memory();
  const hour = Date.parse('2026-12-25T02:00:00Z');
  const begun = hour - 12 * 60_000;
  const before = begun - 60_000;
  market.now = before;
  const deps = { store, now: () => new Date(market.now), paceMs: 1_000 };
  const seed = new VenueDayLines({ ...deps, door: market.door });
  const initial = await market.door.marketCandles({ symbol: symbols[0]!, interval: '30m', limit: 50 });
  await seed.tick();
  const kept = (await store.all('v')).get(symbols[0]!)!;
  for (const symbol of symbols) await store.save('v', symbol, kept);
  const queue = new Map<string, number>();
  const early: string[] = [];
  const last = new Map<string, number>();
  const slots = [0, 0];
  let slot = 0;
  market.now = begun;
  const restarted = new VenueDayLines({
    ...deps,
    door: {
      ...market.door,
      marketCandles: async (read) => {
        if (!queue.has(read.symbol)) queue.set(read.symbol, begun + 60_000 + queue.size * 4_000);
        const ready = queue.get(read.symbol)!;
        const key = read.symbol + read.interval;
        if (market.now - (last.get(key) ?? 0) < (read.interval === '30m' ? 30_000 : 300_000)) throw new Error('retry too soon');
        last.set(key, market.now);
        if (market.now < ready) {
          if (read.interval === '1d') {
            early.push(read.symbol);
            slots[slot] = market.now + 4_000;
            throw new Error('busy');
          }
          return initial;
        }
        return market.door.marketCandles(read);
      },
    },
  });
  for (market.now = begun; market.now < begun + 30 * 60_000; market.now += 1_000) {
    if (market.now === hour) expect(queue.size).toBe(346);
    slot = slots.findIndex((free) => free <= market.now);
    if (slot >= 0)
      await restarted.tick().catch((error: unknown) => {
        if (!(error instanceof Error && error.message === 'busy')) throw error;
      });
  }
  const lines = Object.values((await restarted.answer()).lines);
  expect(lines.filter((line) => Date.parse(line.readAt) >= hour && Date.parse(line.openAt.at(-1)!) === hour)).toHaveLength(346);
  expect(early).toHaveLength(0);
  expect(Object.keys((await restarted.days()).markets).length).toBeGreaterThan(300);
});

// Catches: starting a new round early on a venue where a visit costs a new upstream read.
it('keeps the scheduled round on a restart outside practice', async () => {
  const market = exchange(Date.parse('2026-12-01T00:00:00Z'));
  const venue = partial<Awaited<ReturnType<Door['venue']>>['venue']>({});
  const door = { ...market.door, venue: async () => partial<Awaited<ReturnType<Door['venue']>>>({ venue }) };
  const deps = { door, store: memory(), now: () => new Date(market.now), paceMs: 12_000 };
  await ticks(new VenueDayLines(deps), 2);
  market.asked.length = 0;
  market.now += 60_000;
  const after = new VenueDayLines(deps);
  await after.tick();
  expect(market.asked).toEqual([]);
  market.now += 5 * 60_000;
  await after.tick();
  expect(market.asked.map((one) => one.interval)).toEqual(['30m']);
});

// Catches: a scan of hundreds of markets waiting behind them all for its benchmark, or taking the first trade for proof of an unchecked hour.
it('asks for Bitcoin first at the hour and retries on pace until both the close and the new bar have arrived', async () => {
  const symbols = [...Array.from({ length: 80 }, (_, i) => 'M' + i + '-PERP'), 'BTC-PERP'];
  const market = exchange(Date.parse('2026-12-01T00:00:00Z'), [], undefined, symbols);
  const hour = Date.parse('2026-12-24T11:00:00Z');
  market.now = hour - 60_000;
  const store = memory();
  const candles = market.door.marketCandles;
  const lines = new VenueDayLines({
    store,
    now: () => new Date(market.now),
    paceMs: 1_000,
    door: {
      ...market.door,
      marketCandles: async (read) => {
        const reply = await candles(read);
        return market.now === hour + 30_000 ? { ...reply, value: reply.value.slice(0, -1) } : reply;
      },
    },
  });
  await ticks(lines, 2 * symbols.length);
  market.asked.length = 0;
  const latest = async () => (await lines.answer('30m')).lines['BTC-PERP']!;
  market.knownTo = hour - 1_000;
  market.now = hour;
  await lines.tick();
  expect(market.asked[0]?.symbol).toBe('BTC-PERP');
  expect(Date.parse((await latest()).readAt)).toBeLessThan(hour);
  market.knownTo = Infinity;
  market.now += 29_000;
  await lines.tick();
  expect(market.asked.at(-1)?.symbol).not.toBe('BTC-PERP');
  market.now += 1_000;
  await lines.tick();
  expect(Date.parse((await latest()).readAt)).toBe(market.now);
  expect(Date.parse((await latest()).openAt.at(-1)!)).toBeLessThan(hour);
  market.now += 30_000;
  await lines.tick();
  expect(Date.parse((await latest()).openAt.at(-1)!)).toBe(hour);
  market.now += 30_000;
  await lines.tick();
  expect(market.asked.at(-1)?.symbol).not.toBe('BTC-PERP');
});

// Catches: repeated attempts at the busiest markets consuming the hour while hundreds of other closes are ready.
it('still checks the rest of the list promptly when the busiest markets all lack the close', async () => {
  const symbols = Array.from({ length: 346 }, (_, i) => 'M' + i + '-PERP');
  const market = exchange(Date.parse('2026-12-01T00:00:00Z'), [], undefined, symbols);
  const hour = Date.parse('2026-12-24T11:00:00Z');
  market.now = hour - 60_000;
  const store = memory();
  const candles = market.door.marketCandles;
  const door = {
    ...market.door,
    marketCandles: async (read: Parameters<typeof candles>[0]) => {
      market.knownTo = symbols.indexOf(read.symbol) < 40 ? hour - 1 : Infinity;
      return candles(read);
    },
  };
  const deps = { store, now: () => new Date(market.now), paceMs: 1000, door };
  const lines = new VenueDayLines(deps);
  await ticks(lines, 2);
  const seed = (await store.all('v')).get(symbols[0]!)!;
  for (const symbol of symbols) await store.save('v', symbol, seed);
  const restarted = new VenueDayLines(deps);
  for (market.now = hour; market.now < hour + 7 * 60_000; market.now += 1_000) await restarted.tick();
  const all = [...(await store.all('v')).values()];
  expect(all.filter((line) => Date.parse(line.readAt) >= hour)).toHaveLength(306);
});

// Catches: a restart queuing a second repair for markets that already have the close ahead of markets still missing it,
// or leaving a first trade that came after a market's turn unseen for half an hour.
it.each(['a stale line', 'a late opening trade'])('picks up a quiet market with %s before the next long round', async (missing) => {
  const symbols = Array.from({ length: 245 }, (_, i) => 'M' + i + '-PERP');
  const last = symbols.at(-1)!;
  const hour = Date.parse('2026-12-24T11:00:00Z');
  const began = Date.parse('2026-12-01T00:00:00Z');
  const store = memory();
  const seed = exchange(began);
  const keeper = new VenueDayLines({ door: seed.door, store, now: () => new Date(seed.now), paceMs: 1_000 });
  seed.now = hour - 60_000;
  await ticks(keeper, 2);
  const behind = (await store.all('v')).get('BTC-PERP')!;
  seed.now = hour + 60_000;
  await keeper.tick();
  const ready = (await store.all('v')).get('BTC-PERP')!;
  expect(Date.parse(ready.readAt)).toBe(seed.now);
  for (const symbol of symbols) await store.save('v', symbol, ready);
  await store.save('v', last, missing === 'a stale line' ? behind : { ...behind, readAt: ready.readAt });
  const market = exchange(began, [], undefined, symbols);
  market.now = missing === 'a stale line' ? hour + 10 * 60_000 : seed.now;
  const lines = new VenueDayLines({ door: market.door, store, now: () => new Date(market.now), paceMs: 1_000 });
  if (missing === 'a stale line') {
    await lines.tick();
    expect(market.asked.map((read) => read.symbol)).toEqual([last]);
  } else {
    market.now = hour + 4 * 60_000;
    await lines.tick();
    expect(market.asked).toHaveLength(0);
    expect(Date.parse((await store.all('v')).get(last)!.openAt.at(-1)!)).toBe(hour - HALF);
    market.knownTo = hour - 60_000;
    market.now = hour + 5 * 60_000;
    await ticks(lines, 45);
    expect(market.asked.filter((r) => r.symbol === last)).toHaveLength(1);
    expect(Date.parse((await store.all('v')).get(last)!.openAt.at(-1)!)).toBe(hour - HALF);
    market.knownTo = Infinity;
    market.asked.length = 0;
    market.now = hour + 6 * 60_000;
    await ticks(lines, 45);
    expect(market.asked.some((r) => r.symbol === last)).toBe(false);
    market.now = hour + 10 * 60_000;
    await ticks(lines, 45);
    expect(market.asked.filter((r) => r.symbol === last)).toHaveLength(1);
    expect(market.asked.some((r) => r.symbol === symbols.at(-2))).toBe(false);
  }
  expect(Date.parse((await store.all('v')).get(last)!.openAt.at(-1)!)).toBe(hour);
});

describe('the RSI of the last closed hour', () => {
  /** A walk of half hours, the last of them the running one. */
  const walk = (end: number, hours: number) => {
    let price = 3_000,
      seed = 4_242;
    return Array.from({ length: hours * 2 + 1 }, (_, i) => {
      seed = (seed * 16_807) % 2_147_483_647;
      price *= 1 + (seed / 2_147_483_647 - 0.5) / 60;
      const at = parseAmount(price.toFixed(4));
      return { openAt: new Date(end - (hours * 2 - i) * HALF), openPrice: at, highPrice: at, lowPrice: at, closePrice: at, baseVolume: 1n };
    });
  };
  const end = Date.parse('2026-12-24T10:00:00Z');

  // Catches: the scanner finding a market below 30 whose chart and alert stand at 34, because it counted from one day.
  it('is the number the chart shows over a month of hours, from the week we read', () => {
    const month = walk(end, 720);
    const closes = month
      .filter((c) => c.openAt.getTime() < end && c.openAt.getTime() % HOUR === HALF)
      .map((c) => Number(formatAmount(c.closePrice)));
    const chart = rsi(Float64Array.from(closes), 14).at(-1)!;
    const week = hourlyRsiOf(month.slice(-2 * 171), end + 20 * 60_000)!;
    expect(week.closedAt).toBe('2026-12-24T10:00:00.000Z');
    expect(week.rsi).toBeCloseTo(chart, 2);
    expect(Math.abs(hourlyRsiOf(month.slice(-49), end + 20 * 60_000)!.rsi - chart)).toBeGreaterThan(0.1);
  });

  // Catches: a running hour taken for a closed one, a young market given a number, and an hour nobody traded in passed off as the last.
  it('says nothing until a candle proves the hour is over, or without enough hours', () => {
    const line = walk(end, 40);
    expect(hourlyRsiOf(line.slice(0, -1), end + 60_000)).toBeUndefined();
    expect(hourlyRsiOf(walk(end, 14), end + 60_000)).toBeUndefined();
    expect(hourlyRsiOf(walk(end, 15), end + 60_000)).toBeDefined();
    expect(hourlyRsiOf([...line.slice(0, -3), ...line.slice(-1)], end + 60_000)).toBeUndefined();
  });

  it('is told for the hour that closed last and for no other, and never inside the line itself', async () => {
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'));
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now), paceMs: 12_000 });
    await ticks(lines, 1);
    // Its price only rises.
    expect(await lines.hourlyRsi()).toEqual({ kept: true, markets: { 'BTC-PERP': { closedAt: '2026-12-24T10:00:00.000Z', rsi: 100 } } });
    expect(Object.keys((await lines.answer('30m')).lines['BTC-PERP']!)).not.toContain('hourly');
    market.now += HOUR;
    expect((await lines.hourlyRsi()).markets).toEqual({});
  });
});
