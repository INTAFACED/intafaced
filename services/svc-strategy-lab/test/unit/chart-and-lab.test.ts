import { columns, studyOf } from '@intafaced/conditions';
import type { Expr } from '@intafaced/strategy-lab-contract';
import { describe, expect, it } from 'vitest';
import * as line from '../../src/format/indicators.js';
import { approx } from '../../src/fx.js';
import { rulesSignal } from '../../src/signal/rules.js';
import { randomCandles } from '../support/candles.js';

/** So long a line needs until it no longer remembers how it began: the two begin their averages a candle apart. */
const SETTLED = 400;
const bars = randomCandles(5, 900, 3_600_000, Date.UTC(2026, 0, 30), 0.01);
const chart = columns(bars.map((b) => ({ t: b.t, o: approx(b.o), h: approx(b.h), l: approx(b.l), c: approx(b.c), v: approx(b.v) })));
const atr = (n: number): Expr => ({ fn: 'atr', args: [line.num(n)] });

/** Each indicator both of them know: the chart's study, its settings and which of its lines, and the same one in the lab. */
const PAIRS: readonly (readonly [study: string, set: readonly number[], at: number, lab: Expr])[] = [
  ['sma', [20], 0, line.over('sma', line.CLOSE, '20')],
  ['ema', [21], 0, line.over('ema', line.CLOSE, '21')],
  ['wma', [20], 0, line.over('wma', line.CLOSE, '20')],
  ['hma', [9], 0, line.hull(9)],
  ['hma', [16], 0, line.hull(16)],
  ['hma', [21], 0, line.hull(21)],
  ['bb', [20, 2], 0, line.band('+', '20', '2')],
  ['bb', [20, 2], 2, line.band('-', '20', '2')],
  ['kc', [20, 2, 20], 0, line.keltner('+', '20', '2')],
  ['rsi', [14], 0, line.over('rsi', line.CLOSE, '14')],
  ['macd', [12, 26, 9], 0, line.macdBars('12', '26', '9')],
  ['macd', [12, 26, 9], 1, line.macdLine('12', '26')],
  ['macd', [12, 26, 9], 2, line.macdSignal('12', '26', '9')],
  ['stoch', [14, 3, 3], 0, line.stochastic('14', '3')],
  ['atr', [14], 0, atr(14)],
  ['adx', [14], 0, line.adx('14')],
  ['adx', [14], 1, line.directional(true, '14')],
  ['cci', [20], 0, line.cci(20)],
  ['mfi', [14], 0, line.moneyFlow('14')],
  ['wr', [14], 0, line.williams('14')],
  ['roc', [9], 0, line.rateOfChange(9)],
];

describe('an indicator in the lab and on the chart', () => {
  // Catches: "Hull 9" that is one line on the chart and another in the test of a strategy, so that a rule rings where nobody sees it cross.
  it.each(PAIRS)('%s %j, line %i: is the same number', (id, set, at, lab) => {
    const study = studyOf(id);
    expect(study, id).toBeDefined();
    const drawn = [...study!.run(chart, [...set])[at]!];
    const seen = drawn.slice(SETTLED).toSorted((a, b) => a - b);
    const wrong: string[] = [];
    for (const share of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const level = seen[Math.floor(seen.length * share)]!.toFixed(4);
      const signal = rulesSignal({
        kind: 'rules',
        inputs: [],
        lines: [],
        enterLong: line.above(lab, line.num(level)),
        exitLong: line.below(lab, line.num(level)),
      });
      bars.forEach((bar, i) => {
        const said = signal.next(bar, 'flat'),
          value = drawn[i]!;
        if (i < SETTLED || Math.abs(value - Number(level)) < 1e-4 * Math.max(1, Math.abs(value))) return;
        const isAbove = 'enterLong' in said && said.enterLong;
        if (isAbove !== value > Number(level)) wrong.push(`${i}: ${value} against ${level}`);
      });
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
