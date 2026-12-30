import { describe, expect, it } from 'vitest';
import { approx, need, type Candle } from '../../src/fx.js';
import { CoinNames } from '../../src/intake/coins.js';
import { readTalk } from '../../src/intake/talk/talk.js';
import { rulesSignal } from '../../src/signal/rules.js';
import type { Wish } from '../../src/signal/signal.js';
import { randomCandles } from '../support/candles.js';

const HOUR = 3_600_000;
const names = new CoinNames(['BTC']);
type Market = Readonly<Record<'o' | 'h' | 'l' | 'c' | 'v', number[]>> & { closed: Date[] };
type At = (i: number) => boolean;

const mean = (w: readonly number[]): number => w.reduce((s, x) => s + x, 0) / w.length;
const spread = (w: readonly number[]): number => Math.sqrt(mean(w.map((x) => (x - mean(w)) ** 2)));
const last = (xs: readonly number[], n: number, i: number): number[] => xs.slice(i - n + 1, i + 1);
const average = (xs: readonly number[], n: number, i: number): number => mean(last(xs, n, i));
/** Begins with a plain average of `n`, then takes in a part of each new value. */
function smooth(xs: readonly number[], n: number, part: number): number[] {
  let now = Number.NaN;
  return xs.map((x, i) => {
    now = i < n - 1 ? Number.NaN : i === n - 1 ? mean(xs.slice(0, n)) : now + (x - now) * part;
    return now;
  });
}
const ema = (xs: readonly number[], n: number): number[] => smooth(xs, n, 2 / (n + 1));
const range = ({ h, l, c }: Market): number[] =>
  smooth(
    h.map((x, i) => (i === 0 ? x - need(l[0]) : Math.max(x, need(c[i - 1])) - Math.min(need(l[i]), need(c[i - 1])))),
    14,
    1 / 14,
  );
const each = (n: number, i: number, is: At): boolean => Array.from({ length: n }, (_, k) => i - k).every((k) => k >= 0 && is(k));

/** A sentence, and what a person means by it, worked out from the prices without the lab. */
const MEANT: readonly (readonly [string, (m: Market) => At])[] = [
  [
    '3 candles in a row close above the 20 EMA',
    ({ c }) => {
      const line = ema(c, 20);
      return (i) => each(3, i, (k) => need(c[k]) > need(line[k]));
    },
  ],
  [
    'the 20 EMA has been rising for 5 candles',
    ({ c }) => {
      const line = ema(c, 20);
      return (i) => each(5, i, (k) => need(line[k]) > (line[k - 1] ?? Number.NaN));
    },
  ],
  [
    'price wicks below the 20 candle low and closes back above it',
    ({ l, c }) =>
      (i) => {
        const low = i < 20 ? Number.NaN : Math.min(...l.slice(i - 20, i));
        return need(l[i]) < low && need(c[i]) > low;
      },
  ],
  [
    'price touches the 20 SMA from above',
    ({ l, c }) =>
      (i) =>
        i >= 20 && need(c[i - 1]) > average(c, 20, i - 1) && need(l[i]) <= average(c, 20, i),
  ],
  [
    'price crosses back above the 10 SMA after at least 3 closes below it',
    ({ c }) =>
      (i) =>
        i >= 12 && need(c[i]) > average(c, 10, i) && each(3, i - 1, (k) => need(c[k]) < average(c, 10, k)),
  ],
  [
    'the z-score(20) is below -2',
    ({ c }) =>
      (i) =>
        i >= 19 && (need(c[i]) - average(c, 20, i)) / spread(last(c, 20, i)) < -2,
  ],
  [
    'price is below the lower band of BB(20, 2.5)',
    ({ c }) =>
      (i) =>
        i >= 19 && need(c[i]) < average(c, 20, i) - 2.5 * spread(last(c, 20, i)),
  ],
  [
    'the bollinger band width is below 3%',
    ({ c }) =>
      (i) =>
        i >= 19 && (400 * spread(last(c, 20, i))) / average(c, 20, i) < 3,
  ],
  [
    'it drops $300 in 2 hours',
    ({ c }) =>
      (i) =>
        i >= 2 && need(c[i]) < need(c[i - 2]) - 300,
  ],
  [
    '3 higher lows',
    ({ l }) =>
      (i) =>
        each(3, i, (k) => need(l[k]) > (l[k - 1] ?? Number.NaN)),
  ],
  [
    'the MACD histogram turns green',
    ({ c }) => {
      const [fast, slow] = [ema(c, 12), ema(c, 26)];
      const macd = fast.map((x, i) => x - need(slow[i]));
      const signal = [...Array.from({ length: 25 }, () => Number.NaN), ...ema(macd.slice(25), 9)];
      const bars = macd.map((x, i) => x - need(signal[i]));
      return (i) => i > 0 && need(bars[i]) > 0 && need(bars[i - 1]) <= 0;
    },
  ],
  [
    'price is inside the cloud',
    ({ h, l, c }) => {
      const mid = (n: number, i: number): number => (Math.max(...last(h, n, i)) + Math.min(...last(l, n, i))) / 2;
      return (i) => {
        if (i < 77) return false;
        const edges = [(mid(9, i - 26) + mid(26, i - 26)) / 2, mid(52, i - 26)];
        return need(c[i]) < Math.max(...edges) && need(c[i]) > Math.min(...edges);
      };
    },
  ],
];

/** The ways out that look back at the entry. `from` is the first candle held. */
const LEFT: readonly (readonly [string, (m: Market) => (i: number, from: number) => boolean])[] = [
  [
    'it drops 1% in 3 hours, sell when it is back where it was',
    ({ c }) =>
      (i, from) =>
        need(c[i]) >= (c[from - 4] ?? Number.NaN),
  ],
  [
    'it drops 1% in 3 hours, target 2 ATR',
    (m) => {
      const line = range(m);
      return (i, from) => need(m.c[i]) >= need(m.o[from]) + 2 * need(line[from - 1]);
    },
  ],
  [
    'price is below the lower bollinger band, exit at the middle band',
    ({ h, c }) =>
      (i) =>
        need(h[i]) >= average(c, 20, i),
  ],
];

const marketOf = (seed: number, span: number): readonly [Candle[], Market] => {
  const bars = randomCandles(seed, 700, span, Date.UTC(2026, 0, 28), 0.01);
  const of = (k: 'o' | 'h' | 'l' | 'c' | 'v'): number[] => bars.map((b) => approx(b[k]));
  return [bars, { o: of('o'), h: of('h'), l: of('l'), c: of('c'), v: of('v'), closed: bars.map((b) => new Date(b.t + span)) }];
};
const markets = [11, 12, 13].map((seed) => marketOf(seed, HOUR));

describe('what a sentence says, worked out a second time without the lab', () => {
  it.each(MEANT)('buy when %s', (say, meant) => {
    const wrong: string[] = [];
    let [yes, no] = [0, 0];
    for (const [bars, market] of markets) {
      const signal = rulesSignal(readTalk(`BTC on 1h candles, stop 5%. Buy when ${say}.`, {}, names).rules);
      const at = meant(market);
      bars.forEach((b, i) => {
        const isMeant = at(i);
        [yes, no] = [yes + Number(isMeant), no + Number(isMeant === false)];
        if ((signal.next(b, 'flat') as Wish).enterLong !== isMeant) wrong.push(`${i}: meant ${String(isMeant)}`);
      });
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(yes).toBeGreaterThan(5);
    expect(no).toBeGreaterThan(5);
  });

  it.each(LEFT)('the way out in "%s"', (say, meant) => {
    const wrong: string[] = [];
    let trades = 0;
    for (const [bars, market] of markets) {
      const signal = rulesSignal(readTalk(`BTC on 1h candles, stop 5%. Buy when ${say}.`, {}, names).rules);
      const left = meant(market);
      let from = -1;
      bars.forEach((b, i) => {
        const wish = signal.next(b, from < 0 ? 'flat' : 'long') as Wish;
        if (from < 0) {
          if (wish.enterLong && i > 20) from = i + 1;
          return;
        }
        const isMeant = left(i, from);
        if (wish.exitLong !== isMeant) wrong.push(`${i} since ${from}: meant ${String(isMeant)}`);
        if (isMeant) [from, trades] = [-1, trades + 1];
      });
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(trades).toBeGreaterThan(5);
  });

  it('a weekly close is that of Sunday, known on Monday at 00:00 UTC', () => {
    const [bars, { c, closed }] = marketOf(14, 24 * HOUR);
    const signal = rulesSignal(readTalk('BTC. Buy on a weekly close above 50k, stop 5%', {}, names).rules);
    const said = bars.map((b) => (signal.next(b, 'flat') as Wish).enterLong);
    expect(said).toEqual(c.map((x, i) => x > 50_000 && need(closed[i]).getUTCDay() === 1));
    expect(said.filter(Boolean).length).toBeGreaterThan(5);
  });
});
