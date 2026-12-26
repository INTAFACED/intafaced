import { describe, expect, it } from 'vitest';
import { byHand, placeOrders } from '../src/engine.js';
import { emptyCandles, marketData, play, setCandles, trade, type Candle, type CandleRow } from '../src/market-data.js';
import { asOf, newest } from '../src/view.js';
import { World } from '../src/world.js';

const M = 60_000;
/** A whole number of days, so candles of every length up to a day open here. */
const T = 20_000 * 1_440 * M;
const USER = `0x${'a'.repeat(40)}`;

const ask = (world: World, req: Record<string, unknown>, at = world.now()): Candle[] =>
  marketData(world, asOf(world, at), { type: 'candleSnapshot', req: { coin: 'BTC', interval: '1m', startTime: 0, ...req } }) as Candle[];
const short = (all: Candle[]) => all.map((c) => [c.t - T, c.o, c.h, c.l, c.c, c.v, c.n]);
const ROWS: CandleRow[] = [
  [T, '100', '120', '90', '110', '8'],
  [T + M, 110, 115, 80, 85, 4],
];

describe('given candles', () => {
  it('show up as the clock passes them, the forming one as it is so far', () => {
    const world = new World({ startAt: T - 1 });
    setCandles(world, { coin: 'BTC', interval: '1m', rows: ROWS });
    expect(ask(world, {})).toEqual([]);
    world.advance(1);
    expect(ask(world, {})).toEqual([
      { t: T, T: T + M - 1, s: 'BTC', i: '1m', o: '100.0', c: '100.0', h: '100.0', l: '100.0', v: '2.0', n: 1 },
    ]);
    // A rising candle falls first.
    world.advance(M / 4);
    expect(short(ask(world, {}))).toEqual([[0, '100.0', '100.0', '90.0', '90.0', '4.0', 2]]);
    world.advance(M / 4);
    expect(short(ask(world, {}))).toEqual([[0, '100.0', '120.0', '90.0', '120.0', '6.0', 3]]);
    world.advance(M / 2);
    const closed = [0, '100.0', '120.0', '90.0', '110.0', '8.0', 4];
    expect(short(ask(world, {}))).toEqual([closed, [M, '110.0', '110.0', '110.0', '110.0', '1.0', 1]]);
    // A server two seconds behind has it still forming.
    expect(short(ask(world, {}, world.now() - 2_000))).toEqual([[0, '100.0', '120.0', '90.0', '120.0', '6.0', 3]]);
    // A falling one rises first.
    world.advance(M / 4);
    expect(short(ask(world, {}))[1]).toEqual([M, '110.0', '115.0', '110.0', '115.0', '2.0', 2]);
  });

  it('are put together into longer ones', () => {
    const world = new World({ startAt: T + M + M / 2 });
    setCandles(world, { coin: 'BTC', interval: '1m', rows: ROWS });
    expect(short(ask(world, { interval: '5m' }))).toEqual([[0, '100.0', '120.0', '80.0', '80.0', '11.0', 7]]);
    setCandles(world, { coin: 'BTC', interval: '5m', rows: [[T, 1, 2, 1, 2, 1]] });
    expect(short(ask(world, { interval: '5m' }))[0]?.[1]).toBe('1.0');
  });

  it('are at most the newest 5,000, and every one that touches the stretch asked for', () => {
    const rows = Array.from({ length: 6_000 }, (_, i): CandleRow => [T + i * M, 100, 100, 100, 100, 1]);
    const world = new World({ startAt: T + 5_999 * M });
    setCandles(world, { coin: 'BTC', interval: '1m', rows });
    const all = ask(world, {});
    expect([all.length, all[0]?.t, all.at(-1)?.t]).toEqual([5_000, T + 1_000 * M, T + 5_999 * M]);
    expect(ask(world, { startTime: T, endTime: T + 999 * M })).toEqual([]);
    const some = ask(world, { startTime: T + 2_000 * M + 1, endTime: T + 2_002 * M });
    expect(some.map((c) => (c.t - T) / M)).toEqual([2_000, 2_001, 2_002]);
  });

  it('must open where the venue opens them, in order', () => {
    const world = new World({ startAt: T });
    expect(() => setCandles(world, { coin: 'BTC', interval: '1h', rows: [[T + M, 1, 1, 1, 1, 1]] })).toThrow('no 1h candle opens');
    expect(() => setCandles(world, { coin: 'BTC', interval: '1m', rows: [...ROWS].reverse() })).toThrow('does not come after');
    expect(() => setCandles(world, { coin: 'BTC', interval: '7m', rows: [] })).toThrow('no candles of 7m');
  });
});

describe('trades', () => {
  it('make candles where none were given', () => {
    const world = new World({ startAt: T + M });
    setCandles(world, { coin: 'BTC', interval: '1m', rows: ROWS.slice(0, 1) });
    world.deposit(USER, '100000');
    trade(world, { coin: 'BTC', price: '105', size: '0.5', side: 'B' });
    trade(world, { coin: 'ETH', price: '1', size: '1', side: 'B' });
    world.advance(10_000);
    byHand(world, { address: USER, coin: 'BTC', size: '0.1' });
    expect(short(ask(world, {})).at(-1)).toEqual([M, '105.0', '50001.0', '105.0', '50001.0', '0.6', 2]);
    // A server that has not heard of the second one.
    expect(short(ask(world, {}, T + M)).at(-1)).toEqual([M, '105.0', '105.0', '105.0', '105.0', '0.5', 1]);
  });

  it('are listed newest first, at most ten', () => {
    const world = new World({ startAt: T });
    for (let i = 1; i <= 12; i += 1) {
      trade(world, { coin: 'BTC', price: String(i), size: '1', side: i % 2 ? 'B' : 'A' });
      world.advance(10);
    }
    const last = (at: number) =>
      (marketData(world, asOf(world, at), { type: 'recentTrades', coin: 'BTC' }) as { px: string }[]).map((t) => t.px);
    expect(last(world.now())).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((n) => `${n}.0`));
    expect(last(T + 15)).toEqual(['2.0', '1.0']);
  });

  it('leave out candles without any, or have them flat once the next trade is there', () => {
    const world = new World({ startAt: T });
    trade(world, { coin: 'BTC', price: '100', size: '1', side: 'B' });
    world.advance(3 * M);
    const start = [0, '100.0', '100.0', '100.0', '100.0', '1.0', 1];
    const end = [3 * M, '107.0', '107.0', '107.0', '107.0', '1.0', 1];
    emptyCandles(world, 'flat');
    expect(short(ask(world, {}))).toEqual([start]);
    trade(world, { coin: 'BTC', price: '107', size: '1', side: 'B' });
    const flat = [1, 2].map((n) => [n * M, '100.0', '100.0', '100.0', '100.0', '0.0', 0]);
    expect(short(ask(world, {}))).toEqual([start, ...flat, end]);
    expect(short(ask(world, { startTime: T + 2 * M, endTime: T + 2 * M }))).toEqual([flat[1]]);
    emptyCandles(world, 'left out');
    expect(short(ask(world, {}))).toEqual([start, end]);
  });
});

describe('playing candles', () => {
  it('moves the mark at the right moments, and a stop triggers on the way', () => {
    const world = new World({ startAt: T - M, marks: { BTC: '100', ETH: '1' } });
    setCandles(world, { coin: 'BTC', interval: '1m', rows: ROWS });
    setCandles(world, { coin: 'ETH', interval: '1m', rows: [[T, 1, 3, 1, 3, 1]] });
    world.deposit(USER, '10000');
    byHand(world, { address: USER, coin: 'BTC', size: '1' });
    const trigger = { isMarket: true, triggerPx: '95', tpsl: 'sl' };
    placeOrders(world, {
      account: world.account(USER),
      wires: [{ a: 0, b: false, p: '80', s: '1', r: true, t: { trigger } }],
      grouping: 'na',
      builder: null,
    });
    play(world, 'BTC', '1m');
    play(world, 'ETH', '1m');
    world.advance(5 * M);
    expect(world.now()).toBe(T + 4 * M);
    const at = (time: number) => Number(world.mark('BTC', world.changeAt(time)) / 10n ** 18n);
    expect([-1, 0, M / 4, M / 2, M - 1, M, 1.25 * M, 1.5 * M, 2 * M - 1].map((t) => at(T + t))).toEqual([
      100, 100, 90, 120, 110, 110, 115, 80, 85,
    ]);
    expect(Number(world.mark('ETH') / 10n ** 18n)).toBe(3);
    expect(world.log.filter((h) => h.what === 'stop triggered').map((h) => [h.at - T, h.price])).toEqual([[M / 4, '89.9']]);
    // The candle still forming and the mark say the same.
    expect(ask(world, {}, T + M / 2).at(-1)?.c).toBe('120.0');
  });

  it('needs a clock of its own', () => {
    expect(() => play(new World(), 'BTC', '1m')).toThrow('startAt');
  });
});

it('says what it cannot read, and null for a market it does not have', () => {
  const world = new World({ startAt: T });
  const now = newest(world);
  const candle = (req: unknown) => marketData(world, now, { type: 'candleSnapshot', req });
  expect(candle({ coin: 'BTC', interval: '1m', startTime: 0 })).toEqual([]);
  expect(candle({ coin: 'NOPE', interval: '1m', startTime: 0 })).toBeNull();
  for (const bad of [
    null,
    {},
    { coin: 'BTC', interval: '7m', startTime: 0 },
    { coin: 'BTC', interval: 'toString', startTime: 0 },
    { coin: 'BTC', interval: '1m' },
  ])
    expect(candle(bad)).toBeUndefined();
  expect(marketData(world, now, { type: 'recentTrades' })).toBeUndefined();
  expect(marketData(world, now, { type: 'recentTrades', coin: 'NOPE' })).toBeNull();
});
