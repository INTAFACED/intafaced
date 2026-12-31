import { div, mul, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { answer } from './answer.js';
import { DAY_MS, holdsStop, HOUR_MS, ready, run } from './run.js';
import { ALL, type Bar, type Fill, type Order, type Tape, type Terms } from './types.js';
import { $, apart, STEPS_20, TERMS, world } from './world.testkit.js';

const FROM = TERMS.fromMs;
const MINUTE = 60_000;
const STOPS: Terms = { ...TERMS, stop: $('0.1'), appFeeBps: ZERO };
const market = { coin: 'BTC', lotDecimals: 4, exchangeFeeBps: ZERO, gapBps: ZERO, steps: STEPS_20, margin: 'shared' as const };

/** Hours of one market at 100 but for those named, and a trader with $10,000 who trades at these minutes. */
function made(
  hours: Readonly<Record<number, Partial<Record<'open' | 'high' | 'low' | 'close', string>>>>,
  trades: readonly [number, 'buy' | 'sell', string][],
): Tape {
  const rows = Array.from({ length: 33 * 24 }, (_, n): Bar => {
    const [now, before] = [hours[n], hours[n - 1]];
    const open = $(now?.open ?? before?.close ?? '100');
    const close = $(now?.close ?? '100');
    const [low, high] = [now?.low ? $(now.low) : open < close ? open : close, now?.high ? $(now.high) : open > close ? open : close];
    return { openMs: FROM + n * HOUR_MS, open, high, low, close };
  });
  let before = ZERO;
  const fills = trades.map(([minute, side, size], n): Fill => {
    const atMs = FROM + minute * MINUTE;
    const one = { id: String(n + 1), coin: 'BTC', side, price: $('100'), size: $(size), before, fee: ZERO, atMs };
    before += side === 'buy' ? one.size : -one.size;
    return one;
  });
  const worth = [FROM - DAY_MS, FROM, FROM + 32 * DAY_MS].map((atMs) => ({ atMs, worth: $('10000'), made: ZERO }));
  return {
    fills,
    knownFromMs: null,
    open: before === ZERO ? [] : [{ coin: 'BTC', size: before }],
    openAtMs: TERMS.untilMs,
    funding: [],
    rates: new Map([['BTC', new Map(rows.map(({ openMs }) => [openMs, ZERO]))]]),
    worth,
    moves: [],
    purse: apart(worth),
    markets: new Map([['BTC', market]]),
    gone: new Set(),
    bars: new Map([['BTC', [{ barMs: HOUR_MS, rows }]]]),
  };
}
const walk = (tape: Tape, terms = STOPS, way = {}) => {
  const orders: Order[] = [];
  return { ...run(ready(tape), terms, { counts: { ...ALL, price: 'theirs' }, tell: (order) => orders.push(order), ...way }), all: orders };
};
const told = (orders: readonly Order[]) => orders.map(({ side, size, price, after }) => ({ side, size, price, after }));

// Catches: a page that promises a stop and then counts as if there were none.
it('closes at the stop, stays out until the trader is out, and comes back with their next one', () => {
  const tape = made({ 5: { low: '80' } }, [
    [30, 'buy', '50'],
    [600, 'buy', '10'],
    [700, 'sell', '60'],
    [800, 'buy', '50'],
  ]);
  const got = walk(tape);
  expect(told(got.all).slice(0, 3)).toEqual([
    { side: 'buy', size: $('5'), price: $('100'), after: $('5') },
    { side: 'sell', size: $('5'), price: $('90'), after: ZERO },
    { side: 'buy', size: $('4.75'), price: $('100'), after: $('4.75') },
  ]);
  expect(got).toMatchObject({ stopped: 1, stoppedPerhaps: 0 });
  expect(walk(tape, { ...STOPS, stop: null })).toMatchObject({ stopped: 0, left: $('1000') });
});

// Catches: "at most $1,000 in one market and $3,000 in all" before the yes, and half as much again once the copy has earned something.
it('what was said stays the most in one market and in all, also after a gain', () => {
  const at150 = { open: '150', close: '150' };
  const hours = Object.fromEntries(Array.from({ length: 33 * 24 - 5 }, (_, n) => [n + 5, at150]));
  const tape = made(hours, [
    [30, 'buy', '100'],
    [600, 'sell', '100'],
    [700, 'buy', '300'],
  ]);
  const late = { ...tape, fills: tape.fills.map((one, n) => (n === 0 ? one : { ...one, price: $('150') })) };
  const bought = (terms: Partial<Terms>, counts = {}) =>
    walk(late, { ...STOPS, stop: null, ...terms }, { counts: { ...ALL, price: 'theirs', small: false, ...counts } }).all[2]!;
  // $1,000 became $1,500, and the trader puts in 4.5 times what they have.
  expect(bought({}).after).toBe(div($('1000'), $('150'), 'floor'));
  expect(bought({ mostPerMarket: $('10') }).after).toBe($('20'));
});

// Catches: a sum that counts trades the running copy leaves alone, because their stop would be under the smallest order.
it('counts no long whose stop would be too small once it is met', () => {
  const tape = (side: 'buy' | 'sell', size: string) => made({}, [[30, side, size]]);
  const got = (side: 'buy' | 'sell', size: string, stop: Terms['stop']) => {
    const { all, tooSmall } = walk(tape(side, size), { ...STOPS, stop });
    return [all[0]?.after ?? ZERO, tooSmall];
  };
  expect(got('buy', '1.23', $('0.1'))).toEqual([ZERO, 1]);
  expect(got('buy', '1.24', $('0.1'))).toEqual([$('0.124'), 0]);
  expect(got('sell', '1.23', $('0.1'))).toEqual([$('-0.123'), 0]);
  expect(got('buy', '1.23', null)).toEqual([$('0.123'), 0]);
});

// Catches: a fall that jumps past the stop and is still told as if somebody had bought there.
it('fills at the first price beyond it when the hour begins there', () => {
  const tape = made({ 4: { close: '70' }, 5: { open: '70', close: '70' } }, [[30, 'buy', '50']]);
  // The hour before ended at 70 and went through the stop on its way.
  expect(told(walk(tape).all)[1]).toMatchObject({ price: $('90') });
  const jump = made({ 5: { open: '70', close: '70' } }, [[30, 'buy', '50']]);
  expect(told(walk(jump).all)[1]).toMatchObject({ price: $('70') });
  expect(told(walk(tape, STOPS, { counts: { ...ALL, price: 'bad' } }).all)[1]).toMatchObject({ price: $('70') });
});

// Catches: a quiet hour, of which there is no bar, that switches a stop off for as long as the position is held.
it('meets a stop after hours in which nobody traded', () => {
  const fall = made({ 7: { low: '50' } }, [[30, 'buy', '50']]);
  const jump = made({ 6: { open: '70', close: '70' } }, [[30, 'buy', '50']]);
  const without = (tape: Tape, ...gone: number[]): Tape => ({
    ...tape,
    bars: new Map([['BTC', tape.bars.get('BTC')!.map((bars) => ({ ...bars, rows: bars.rows.filter((_, n) => !gone.includes(n)) }))]]),
  });
  expect(walk(without(fall, 4))).toMatchObject({ stopped: 1, stoppedPerhaps: 0 });
  expect(told(walk(without(fall, 2, 4, 5)).all)[1]).toMatchObject({ price: $('90'), after: ZERO });
  // The first price after them is beyond the stop already, and that one it gets.
  expect(told(walk(without(jump, 4, 5)).all)[1]).toMatchObject({ price: $('70'), after: ZERO });
});

it('gives a short its stop above, and each order its own', () => {
  const tape = made({ 5: { high: '111' }, 9: { high: '125' } }, [
    [30, 'sell', '50'],
    [200, 'sell', '20'],
  ]);
  const got = walk({ ...tape, fills: tape.fills.map((fill) => (fill.id === '2' ? { ...fill, price: $('110') } : fill)) });
  // The stop at 110 closes the first order, and the one at 121 the second.
  expect(told(got.all).slice(2)).toEqual([
    { side: 'buy', size: $('5'), price: $('110'), after: -got.all[1]!.size },
    { side: 'buy', size: got.all[1]!.size, price: $('121'), after: ZERO },
  ]);
});

// Catches: a position that a stop halved and that is bought back because the trader sold a little.
it('buys nothing back when the trader makes theirs smaller', () => {
  const tape = made({ 5: { low: '89.5' } }, [
    [30, 'buy', '50'],
    [200, 'buy', '40'],
    [600, 'sell', '5'],
  ]);
  const got = walk(
    { ...tape, fills: tape.fills.map((fill) => (fill.id === '2' ? { ...fill, price: $('90') } : fill)) },
    { ...STOPS, mostPerMarket: $('3') },
  );
  const after = got.all.filter(({ atMs }) => atMs < STOPS.untilMs);
  expect(after.map(({ side }) => side)).toEqual(['buy', 'buy', 'sell']);
});

// Catches: "a gain" for somebody whose stop may have closed the position before it went up.
it('never tells a gain where nobody knows whether a stop was met, and counts both ends', async () => {
  const trades = Array.from({ length: 24 }, (_, n): [number, 'buy' | 'sell', string][] => [
    [n * 1_440 + 30, 'buy', '50'],
    [n * 1_440 + 700, 'sell', '50'],
  ]).flat();
  // Each time they make $150, and the exchange's record of their money says so.
  const sold = (tape: Tape): Tape => {
    const worth = Array.from({ length: 34 }, (_, day) => {
      const gain = $(String(150 * Math.min(24, Math.max(0, day - 1))));
      return { atMs: FROM + (day - 1) * DAY_MS, worth: $('10000') + gain, made: gain };
    });
    const fills = tape.fills.map((fill) => (fill.side === 'sell' ? { ...fill, price: $('103') } : fill));
    return { ...tape, fills, worth, purse: apart(worth) };
  };
  const high = Object.fromEntries(
    Array.from({ length: 24 }, (_, n) => [
      [n * 24 + 10, { close: '103' }],
      [n * 24 + 11, { open: '103', close: '103' }],
      [n * 24 + 12, { open: '103' }],
    ]).flat(),
  );
  const options = { delaysMs: [10_000], isWhole: true };
  const sure = await answer(sold(made(high, trades)), STOPS, options);
  expect(sure).toMatchObject({ verdict: 'more', unsure: [] });
  // In the hour in which they bought it was at 85 as well, and nobody knows whether before or after that.
  const perhaps = await answer(sold(made({ ...high, 48: { low: '85' } }, trades)), STOPS, options);
  expect(perhaps.unsure).toEqual(['stop']);
  expect(perhaps.verdict).toBe('unclear');
  expect(perhaps.between.least).toBeLessThan(sure.between.least - $('100'));
  expect(perhaps.between.most).toBeGreaterThanOrEqual(sure.between.most);
  // Somebody without a stop isn't asked that.
  expect((await answer(sold(made({ ...high, 48: { low: '85' } }, trades)), { ...STOPS, stop: null }, options)).verdict).toBe('more');
});

// Catches: ten positions with a stop each that lose all of the money together, though the person allowed a fifth of it.
it('never lets all stops together take more than the person allowed', () => {
  let met = 0;
  for (let seed = 1; seed <= 80; seed += 1) {
    const tape = { ...world(seed), funding: [], rates: new Map() };
    const terms = { ...TERMS, stop: $('0.05'), mostLoss: $('0.1'), mostPerMarket: $('3') };
    let least: Amount = TERMS.money;
    const got = run(ready(tape), terms, { counts: { ...ALL, price: 'theirs', gap: false } });
    for (const { worth } of got.days) least = worth < least ? worth : least;
    met += got.stopped;
    // An hour that begins beyond the stop is the only way past it, and here every hour begins where the last one ended.
    expect(least, `seed ${seed}`).toBeGreaterThanOrEqual(TERMS.money - mul(TERMS.money, terms.mostLoss) - $('0.01'));
  }
  expect(met).toBeGreaterThan(100);
});

// Catches: an answer, and a copy, with a stop that never comes because the exchange closed the trade by force before it.
it('a wide stop holds only where all of the money stands behind a trade, or little is borrowed', () => {
  const alone = (mostLeverage: string, keep: string) => ({
    margin: 'own' as const,
    steps: [{ from: 0n, mostLeverage: $(mostLeverage), keep: $(keep), less: 0n }],
  });
  expect(holdsStop({ ...alone('10', '0.05'), margin: 'shared' }, $('0.25'))).toBe(true);
  expect(holdsStop(alone('10', '0.05'), $('0.1'))).toBe(false);
  // The exchange closes such a trade about 4.5% away.
  expect([holdsStop(alone('10', '0.05'), $('0.029')), holdsStop(alone('10', '0.05'), $('0.031'))]).toEqual([true, false]);
  expect(holdsStop(alone('5', '0.1'), $('0.1'))).toBe(false);
  expect([holdsStop(alone('3', '0.166666666666666667'), $('0.08')), holdsStop(alone('3', '0.166666666666666667'), $('0.25'))]).toEqual([
    true,
    false,
  ]);
  // Without a setting of their own nobody gets more than ten times, also where forty are allowed.
  expect([holdsStop(alone('40', '0.0125'), $('0.05')), holdsStop(alone('40', '0.0125'), $('0.06'))]).toEqual([true, false]);
  expect(holdsStop(alone('10', '0.05'), null)).toBe(true);
});
