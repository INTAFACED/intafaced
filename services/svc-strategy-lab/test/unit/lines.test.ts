import type { Expr, Rules } from '@intafaced/strategy-lab-contract';
import { describe, expect, it } from 'vitest';
import * as line from '../../src/format/indicators.js';
import { nameOf } from '../../src/format/indicators.js';
import { approx, need, type Candle } from '../../src/fx.js';
import { rulesSignal } from '../../src/signal/rules.js';
import { dice, randomCandles } from '../support/candles.js';

type Line = (number | null)[];
const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 30, 5);
const market = (seed: number, count = 400): Candle[] => randomCandles(seed, count, HOUR, START, 0.01);
const series = (bars: readonly Candle[]) => {
  const [o, h, l, c, v] = (['o', 'h', 'l', 'c', 'v'] as const).map((k) => bars.map((b) => approx(b[k])));
  return { o: need(o), h: need(h), l: need(l), c: need(c), v: need(v) };
};
const sum = (w: readonly number[]): number => w.reduce((s, x) => s + x, 0);
const mean = (w: readonly number[]): number => sum(w) / w.length;
/** Over the last `n` values, and nothing where one of them is missing. */
const over = (xs: Line, n: number, work: (w: number[]) => number): Line =>
  xs.map((_, i) => {
    const w = xs.slice(Math.max(0, i - n + 1), i + 1);
    return w.length < n || w.some((x) => x === null) ? null : work(w.flatMap((x) => x ?? []));
  });
const both = (a: Line, b: Line, work: (x: number, y: number) => number): Line =>
  a.map((x, i) => ((y) => (x === null || y === null || y === undefined ? null : work(x, y)))(b[i]));
/** Begins with a plain average, then takes in a part of each new value. */
const smooth = (xs: Line, n: number, part: number): Line => {
  let now: number | null = null;
  const seen: number[] = [];
  return xs.map((x) => {
    if (x === null) return now;
    seen.push(x);
    if (seen.length < n) return null;
    now = now === null ? mean(seen) : now + (x - now) * part;
    return now;
  });
};
const ema = (xs: Line, n: number): Line => smooth(xs, n, 2 / (n + 1));
const rma = (xs: Line, n: number): Line => smooth(xs, n, 1 / n);
const trueRange = ({ h, l, c }: ReturnType<typeof series>): Line =>
  h.map((x, i) => (i === 0 ? x - need(l[0]) : Math.max(x, need(c[i - 1])) - Math.min(need(l[i]), need(c[i - 1]))));
const wma = (w: readonly number[]): number => sum(w.map((x, i) => x * (i + 1))) / ((w.length * (w.length + 1)) / 2);
const deviation = (w: readonly number[]): number => Math.sqrt(mean(w.map((x) => (x - mean(w)) ** 2)));

/** The line of the lab against the same one worked out here: at each close it has to stand on the same side of each level. */
function same(e: Expr, of: (s: ReturnType<typeof series>, bars: readonly Candle[]) => Line, levels: readonly number[]): void {
  const wrong: string[] = [];
  let [compared, highs] = [0, 0];
  for (const seed of [1, 2, 3]) {
    const bars = market(seed);
    const expected = of(series(bars), bars);
    for (const level of levels) {
      const signal = rulesSignal({
        kind: 'rules',
        inputs: [],
        lines: [],
        enterLong: line.above(e, line.num(level)),
        exitLong: line.below(e, line.num(level)),
      });
      bars.forEach((b, i) => {
        const said = signal.next(b, 'flat');
        const x = expected[i];
        const isHigh = 'enterLong' in said && said.enterLong;
        const isLow = 'exitLong' in said && said.exitLong;
        if (x === null || x === undefined) {
          if (isHigh || isLow) wrong.push(`${seed}/${i}: too early`);
          return;
        }
        if (Math.abs(x - level) < 1e-6 * Math.max(1, Math.abs(level))) return;
        compared += 1;
        highs += Number(x > level);
        if (isHigh !== x > level || isLow !== x < level) wrong.push(`${seed}/${i}: ${x} against ${level}`);
      });
    }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(compared).toBeGreaterThan(500);
  // Neither always above nor always below, or nothing was compared.
  expect(highs).toBeGreaterThan(20);
  expect(highs).toBeLessThan(compared - 20);
}
const PRICES = [48_000, 49_500, 50_000, 50_500, 52_000];
const near = (e: Expr): Expr => line.minus(line.CLOSE, e);
const fromClose =
  (of: (s: ReturnType<typeof series>, bars: readonly Candle[]) => Line) =>
  (s: ReturnType<typeof series>, bars: readonly Candle[]): Line =>
    both(s.c, of(s, bars), (c, x) => c - x);
const placed = (c: number, w: readonly number[], x: readonly number[]): number =>
  (100 * (c - Math.min(...w))) / (Math.max(...x) - Math.min(...w));
const stochasticOf = ({ h, l, c }: ReturnType<typeof series>, n: number): Line =>
  c.map((x, i) => (i < n - 1 ? null : placed(x, l.slice(i - n + 1, i + 1), h.slice(i - n + 1, i + 1))));

describe('lines with a name, against a second working out', () => {
  it.each<readonly [string, Expr, (s: ReturnType<typeof series>, bars: readonly Candle[]) => Line, readonly number[]]>([
    ['stochastic', line.stochastic('14', '3'), (s) => over(stochasticOf(s, 14), 3, mean), [20, 50, 80]],
    ['Williams %R', line.williams('14'), (s) => stochasticOf(s, 14).map((x) => (x === null ? null : x - 100)), [-80, -50, -20]],
    ['z-score', line.zScore('20'), (s) => over(s.c, 20, (w) => (need(w.at(-1)) - mean(w)) / deviation(w)), [-2, -1, 0, 1.5]],
    [
      'rate of change',
      line.rateOfChange(10),
      ({ c }) => c.map((x, i) => (i < 10 ? null : (100 * (x - need(c[i - 10]))) / need(c[i - 10]))),
      [-3, 0, 3],
    ],
    [
      'stochastic of the RSI',
      line.stochRsi('14', '3'),
      ({ c }) => {
        const moved: Line = c.map((x, i) => (i === 0 ? null : x - need(c[i - 1])));
        const [up, down] = [
          rma(
            moved.map((x) => (x === null ? null : Math.max(x, 0))),
            14,
          ),
          rma(
            moved.map((x) => (x === null ? null : Math.max(-x, 0))),
            14,
          ),
        ];
        const rsi = both(up, down, (a, b) => 100 - 100 / (1 + a / b));
        return over(
          over(rsi, 14, (w) => placed(need(w.at(-1)), w, w)),
          3,
          mean,
        );
      },
      [20, 50, 80],
    ],
    [
      'CCI',
      line.cci(20),
      ({ h, l, c }) =>
        over(
          c.map((x, i) => (x + need(h[i]) + need(l[i])) / 3),
          20,
          (w) => (need(w.at(-1)) - mean(w)) / (0.015 * mean(w.map((x) => Math.abs(x - mean(w))))),
        ),
      [-100, 0, 100],
    ],
    [
      'money flow index',
      line.moneyFlow('14'),
      ({ h, l, c, v }) => {
        const typical = c.map((x, i) => (x + need(h[i]) + need(l[i])) / 3);
        const flow = (sign: number): Line =>
          typical.map((x, i) => (i === 0 ? null : Math.sign(x - need(typical[i - 1])) === sign ? x * need(v[i]) : 0));
        return both(over(flow(1), 14, sum), over(flow(-1), 14, sum), (a, b) => (100 * a) / (a + b));
      },
      [20, 50, 80],
    ],
    [
      'Hull average',
      near(line.hull(16)),
      fromClose(({ c }) =>
        over(
          both(over(c, 8, wma), over(c, 16, wma), (a, b) => 2 * a - b),
          4,
          wma,
        ),
      ),
      [-200, 0, 200],
    ],
    [
      'MACD bars',
      line.macdBars('12', '26', '9'),
      ({ c }) => {
        const macd = both(ema(c, 12), ema(c, 26), (a, b) => a - b);
        return both(macd, ema(macd, 9), (a, b) => a - b);
      },
      [-50, 0, 50],
    ],
    [
      'lower band',
      near(line.band('-', '20', '2')),
      fromClose(({ c }) => over(c, 20, (w) => mean(w) - 2 * deviation(w))),
      [0, 1_000, 2_000],
    ],
    [
      'Keltner channel',
      near(line.keltner('+', '20', '1.5')),
      fromClose((s) => both(ema(s.c, 20), rma(trueRange(s), 20), (a, b) => a + 1.5 * b)),
      [-2_000, -1_000, 0],
    ],
    [
      'edge of the cloud',
      near(line.cloud(true, ['9', '26', '52'])),
      fromClose(({ h, l }) => {
        const mid = (n: number): Line =>
          both(
            over(h, n, (w) => Math.max(...w)),
            over(l, n, (w) => Math.min(...w)),
            (a, b) => (a + b) / 2,
          );
        const top = both(
          both(mid(9), mid(26), (a, b) => (a + b) / 2),
          mid(52),
          Math.max,
        );
        return top.map((_, i) => top[i - 26] ?? null);
      }),
      [-1_000, 0, 1_000],
    ],
  ])('%s', (_, e, of, levels) => same(e, of, levels));

  it('ADX and its two sides', () => {
    const sides = (s: ReturnType<typeof series>): readonly [Line, Line] => {
      const range = rma(trueRange(s), 14);
      const side = (isUp: boolean): Line => {
        const raw: Line = s.h.map((h, i) => {
          if (i === 0) return null;
          const [up, down] = [h - need(s.h[i - 1]), need(s.l[i - 1]) - need(s.l[i])];
          return isUp ? (up > down && up > 0 ? up : 0) : down > up && down > 0 ? down : 0;
        });
        return both(rma(raw, 14), range, (a, r) => (100 * a) / r);
      };
      return [side(true), side(false)];
    };
    same(line.directional(true, '14'), (s) => sides(s)[0], [15, 25]);
    same(line.directional(false, '14'), (s) => sides(s)[1], [15, 25]);
    same(
      line.adx('14'),
      (s) =>
        rma(
          both(...sides(s), (a, b) => (100 * Math.abs(a - b)) / (a + b)),
          14,
        ),
      [15, 20, 25],
    );
  });

  it('supertrend changes sides when the close is through it', () => {
    const of = (s: ReturnType<typeof series>): Line => {
      const range = rma(trueRange(s), 10);
      let [top, bottom, isUp, isFirst] = [0, 0, false, true];
      return range.map((r, i) => {
        if (r === null) return null;
        const [h, l, c, before] = [need(s.h[i]), need(s.l[i]), need(s.c[i]), s.c[i - 1] ?? 0];
        const [newTop, newBottom] = [(h + l) / 2 + 3 * r, (h + l) / 2 - 3 * r];
        const [oldTop, oldBottom] = [top, bottom];
        top = isFirst || newTop < oldTop || before > oldTop ? newTop : oldTop;
        bottom = isFirst || newBottom > oldBottom || before < oldBottom ? newBottom : oldBottom;
        isUp = isFirst ? false : isUp ? c >= bottom : c > top;
        isFirst = false;
        return isUp ? bottom : top;
      });
    };
    same(near({ fn: 'supertrend', args: [line.num(10), line.num(3)] }), fromClose(of), [-1_000, 0, 1_000]);
  });

  it('the prices of the day and its average by volume are those of the UTC day', () => {
    const dayOf = (b: Candle): number => Math.floor(b.t / 86_400_000);
    const ofDay =
      (back: number, work: (day: Candle[]) => number) =>
      (_: ReturnType<typeof series>, bars: readonly Candle[]): Line =>
        bars.map((b, i) => {
          const day = bars.slice(0, i + 1).filter((x) => dayOf(x) === dayOf(b) - back);
          return day.length === 0 || need(day[0]).t % 86_400_000 !== 0 ? null : work(day);
        });
    const [highest, lowest] = [
      (d: Candle[]) => Math.max(...d.map((x) => approx(x.h))),
      (d: Candle[]) => Math.min(...d.map((x) => approx(x.l))),
    ];
    same({ day: 'high', ago: 0 }, ofDay(0, highest), PRICES);
    same({ day: 'high', ago: 1 }, ofDay(1, highest), PRICES);
    same({ day: 'low', ago: 1 }, ofDay(1, lowest), PRICES);
    same(
      { day: 'open', ago: 0 },
      ofDay(0, (d) => approx(need(d[0]).o)),
      PRICES,
    );
    same(
      { day: 'close', ago: 1 },
      ofDay(1, (d) => approx(need(d.at(-1)).c)),
      PRICES,
    );
    const paid = (d: Candle[]): number =>
      sum(d.map((x) => ((approx(x.h) + approx(x.l) + approx(x.c)) / 3) * approx(x.v))) / sum(d.map((x) => approx(x.v)));
    same(near({ day: 'vwap', ago: 0 }), fromClose(ofDay(0, paid)), [-200, 0, 200]);
  });

  it('the clock is that of the close, in UTC', () => {
    const at =
      (of: (d: Date) => number) =>
      (_: ReturnType<typeof series>, bars: readonly Candle[]): Line =>
        bars.map((b, i) => of(new Date(b.t + (i === 0 ? 0 : HOUR))));
    same(
      { clock: 'minute' },
      at((d) => d.getUTCHours() * 60 + d.getUTCMinutes()),
      [30, 570, 1_190],
    );
    same(
      { clock: 'weekday' },
      at((d) => d.getUTCDay() || 7),
      [1.5, 3.5, 6.5],
    );
    same(
      { clock: 'date' },
      at((d) => d.getUTCDate()),
      [1.5, 15.5, 28.5],
    );
    same(
      { clock: 'month' },
      at((d) => d.getUTCMonth() + 1),
      [1.5],
    );
  });
});

describe('what a rule knows of the open position', () => {
  it('the entry, the best price since, and a line as it stood at the entry', () => {
    const wrong: string[] = [];
    let held = 0;
    for (const seed of [4, 5, 6]) {
      const bars = market(seed);
      const roll = dice(seed + 100);
      const average = over(series(bars).c, 5, mean);
      const rules: Rules = {
        kind: 'rules',
        inputs: [],
        lines: [],
        exitLong: line.below(line.CLOSE, line.times({ held: 'highest' }, '0.98')),
        exitShort: line.above(line.CLOSE, { atEntry: line.over('sma', line.CLOSE, '5') }),
        enterLong: line.above(line.CLOSE, { held: 'entry' }),
        enterShort: line.above(line.CLOSE, line.times({ held: 'lowest' }, '1.02')),
      };
      const signal = rulesSignal(rules);
      let position: 'flat' | 'long' | 'short' = 'flat';
      let began = 0;
      bars.forEach((b, i) => {
        if (roll() < 0.1) {
          const next = position === 'flat' ? (roll() < 0.5 ? 'long' : 'short') : 'flat';
          if (next !== 'flat') began = i;
          position = next;
        }
        const said = signal.next(b, position);
        const c = approx(b.c);
        const since = bars.slice(began, i + 1);
        const entry = approx(need(bars[began]).o);
        const kept = average[began - 1] ?? null;
        const isHeld = position !== 'flat';
        held += Number(isHeld);
        const expected = {
          exitLong: isHeld && c < 0.98 * Math.max(...since.map((x) => approx(x.h))),
          exitShort: isHeld && kept !== null && c > kept,
          enterLong: isHeld && c > entry,
          enterShort: isHeld && c > 1.02 * Math.min(...since.map((x) => approx(x.l))),
        };
        if (JSON.stringify(Object.entries(expected)) !== JSON.stringify(Object.keys(expected).map((k) => [k, Reflect.get(said, k)])))
          wrong.push(`${seed}/${i} ${position}: ${JSON.stringify([said, expected])}`);
      });
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(held).toBeGreaterThan(300);
  });
});

it('each line made of others is called by its name', () => {
  const names = [
    line.adx('14'),
    line.cci(20),
    line.stochastic('14', '3'),
    line.stochRsi('14', '3'),
    line.williams('14'),
    line.moneyFlow('14'),
    line.hull(16),
    line.zScore('20'),
    line.rateOfChange(10),
    line.macdBars('12', '26', '9'),
    line.macdSignal('12', '26', '9'),
    line.cloud(true, ['9', '26', '52']),
  ].map(nameOf);
  expect(names).toEqual([
    'the ADX over 14 candles',
    'the CCI over 20 candles',
    'the stochastic %K over 14 candles, smoothed over 3',
    'the stochastic of the RSI over 14 candles, smoothed over 3',
    'the Williams %R over 14 candles',
    'the money flow index over 14 candles',
    'the Hull average of 16 candles',
    'the distance of the close from its average of 20 candles, in standard deviations',
    'the change of the close over 10 candles in percent',
    'the MACD histogram (12, 26, 9)',
    "the MACD's signal line (12, 26, 9)",
    'the upper edge of the Ichimoku cloud (9, 26, 52)',
  ]);
});
