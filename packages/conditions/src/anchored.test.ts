import type { Watch } from '@intafaced/contracts/alert-watch';
import { expect, it } from 'vitest';
import { ANCHORED_VWAP, anchored, startOf } from './anchored.js';
import { atClose, candlesFor, followedUntil, valuesOf, wrongWithWatch } from './judge.js';
import { columns, type Candle } from './studies.js';
import { conditionWords, sideName } from './words.js';

const HOUR = 3_600_000,
  T0 = Date.UTC(2027, 0, 2);
/** Prices in cents and volumes in thousandths, so that the second sum below is one of whole numbers. */
const market = (n: number): Candle[] =>
  Array.from({ length: n }, (_, i) => {
    const c = 9_500_000 + Math.round(40_000 * Math.sin(i / 7) + 9_000 * Math.cos(i * 1.3)),
      o = c - 1_700 + (i % 5) * 800;
    return {
      t: T0 + i * HOUR,
      o: o / 100,
      h: (Math.max(o, c) + 900 + (i % 3)) / 100,
      l: (Math.min(o, c) - 750) / 100,
      c: c / 100,
      v: ((i * 37) % 91) / 8,
    };
  });
const whole = (x: number, by: number): bigint => BigInt(Math.round(x * by));
/** The same once more, the plain way and exactly: everything paid divided by everything traded, and the mean of the squares less the square of the mean. */
function second(list: readonly Candle[], from: number, to: number): { mean: number; deviation: number } {
  let [v, pv, ppv] = [0n, 0n, 0n];
  for (const c of list.filter((x) => x.t >= from && x.t <= to)) {
    const w = whole(c.v, 8),
      three = whole(c.h, 100) + whole(c.l, 100) + whole(c.c, 100);
    v += w;
    pv += w * three;
    ppv += w * three * three;
  }
  const E = 10n ** 20n;
  return { mean: Number((pv * E) / (v * 300n)) / 1e20, deviation: Math.sqrt(Number(((ppv * v - pv * pv) * E) / (v * v * 90_000n)) / 1e20) };
}

// Catches: a VWAP that says another number than everything paid divided by everything traded.
it('says what was paid on average since the candle, worked out a second way, with a missing candle and one still open', () => {
  const all = market(600);
  all.splice(140, 3);
  const open = { ...all.at(-1)!, c: all.at(-1)!.c + 12.34, h: all.at(-1)!.h + 20, v: 0.125 },
    list = [...all.slice(0, -1), open],
    from = list[77]!.t,
    { mean, deviation } = anchored(columns(list), 77);
  expect([mean[76], mean[0]]).toEqual([Number.NaN, Number.NaN]);
  for (const i of [78, 139, 140, 400, list.length - 1]) {
    const its = second(list, from, list[i]!.t);
    expect(mean[i]! / its.mean - 1).toBeCloseTo(0, 11);
    expect(deviation[i]! / its.deviation - 1).toBeCloseTo(0, 7);
  }
  // Split in two, the second half goes on from what the first one left.
  const first = anchored(columns(list.slice(0, 300)), 77).after,
    rest = anchored(columns(list.slice(300)), 0, first);
  expect(rest.mean.at(-1)! / mean.at(-1)! - 1).toBeCloseTo(0, 12);
  expect(rest.deviation.at(-1)! / deviation.at(-1)! - 1).toBeCloseTo(0, 10);
});
it('begins with the candle that holds the moment, and nowhere when the candles don’t reach it', () => {
  const at = (...hours: number[]) => ({ n: hours.length, t: Float64Array.from(hours, (h) => h * HOUR) });
  expect(startOf(at(0, 1, 2, 5, 6), 2.5 * HOUR)).toBe(2);
  // Nothing was traded from 3 to 5: it begins with the next trade.
  expect(startOf(at(0, 1, 2, 5, 6), 3.5 * HOUR)).toBe(3);
  expect(startOf(at(0, 1, 2), 2.9 * HOUR)).toBe(2);
  expect(startOf(at(0, 1, 2), 4 * HOUR)).toBe(-1);
  expect(startOf(at(3, 4), 2 * HOUR)).toBe(-1);
  expect(startOf(at(), 2 * HOUR)).toBe(-1);
});
it('has no number until something was traded, and never zero', () => {
  const still = market(4).map((c, i) => ({ ...c, v: i < 2 ? 0 : 1 }));
  const { mean, deviation } = anchored(columns(still), 0);
  expect([...mean].map((x) => x === x)).toEqual([false, false, true, true]);
  expect(deviation[2]).toBe(0);
});

const watch = (from: number, frame: Watch['frame'] = '1h', line = 0, far = 1): Watch => ({
  what: { is: 'price' },
  way: 'through',
  than: { is: 'study', id: 'avwap', set: [from, far], line },
  frame,
  on: 'close',
});
// Catches: an alert that rings at another number than the line on the chart, or that quietly begins later than the candle somebody picked.
it('is followed by an alert at the chart’s number, and refused where its candles don’t reach back', () => {
  const list = market(900),
    from = list[500]!.t,
    now = list.at(-1)!.t + HOUR,
    upper = ANCHORED_VWAP.run(columns(list), [from, 2])[1]!;
  const read = list.slice(-candlesFor(watch(from), HOUR, now));
  expect(read.length).toBe(402);
  expect(valuesOf(watch(from, '1h', 1, 2).than, columns(read)).at(-1)! / upper.at(-1)! - 1).toBeCloseTo(0, 12);
  expect(valuesOf(watch(from).than, columns(list.slice(-100))).at(-1)).toBeNaN();
  expect(atClose(watch(from), list.slice(-100), 0)).toEqual({ is: 'unknown' });
  expect(atClose(watch(from), read, from + HOUR).is).toBe('rings');
  expect([wrongWithWatch(watch(from), now), wrongWithWatch(watch(from, '5m'), now)]).toEqual([null, expect.any(String)]);
  expect(followedUntil(watch(from, '5m'))! - from).toBe(4898 * 300_000);
  expect(followedUntil({ ...watch(from), than: { is: 'level', value: '1' } })).toBeNull();
});
it('says where it begins', () => {
  expect(conditionWords(watch(T0 + 14 * HOUR))).toBe('price through VWAP from 2 Jan 14:00 UTC');
  expect(sideName(watch(T0, '1h', 2, 2).than)).toBe('VWAP −2σ from 2 Jan 00:00 UTC');
});
