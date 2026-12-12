import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import type { ChartInterval } from '../../../trade';
import { defaultInputs, type StudyInstance } from './model';
import { weightKey, type StudyKind } from './catalogue';
import { computeStudy, type StudyContext, type StudyResult } from './compute';

const MIN = 60_000;
const bar = (t: number, h: string, l: string, c: string, v = '1', o = c, filled = false): Candle => ({ t, o, h, l, c, v, filled });

function study(kind: StudyKind, inputs: Record<string, string> = {}): StudyInstance {
  return { id: `${kind}-1`, kind, inputs: { ...defaultInputs(kind), ...inputs }, color: 'ma-1', hiddenOn: [] };
}

function context(bars: Candle[], over: Partial<StudyContext> = {}): StudyContext {
  return {
    symbol: 'BTC-USDT',
    interval: '1m' as ChartInterval,
    bars,
    tickSize: '0.01',
    lotSize: '0.001',
    higher: {},
    tape: undefined,
    ...over,
  };
}

const run = (s: StudyInstance, ctx: StudyContext): StudyResult => computeStudy(s, ctx);

describe('blank inputs refuse and never take a default', () => {
  it('the rating shows a score once every weight is set', () => {
    const bars = Array.from({ length: 210 }, (_, i) => bar(i * MIN, '5', '5', '5'));
    const weights = Object.fromEntries(
      ['sma20', 'sma50', 'sma200', 'ema20', 'ema50', 'ema200', 'rsi14', 'stoch14', 'macd'].map((id) => [weightKey(id), '1']),
    );
    const result = run(study('rating', weights), context(bars));
    if (result.status !== 'ready') throw new Error('expected a rating');
    expect(result.facts.find((f) => f.name === 'Score')?.text).toBe('0.00');
    expect(result.notes).toEqual([]);
  });
});

describe('the chart as drawn: percent mode, replay, the covered bars and the weights', () => {
  it('rating weights that are all zero say so, which is not the same as blank weights', () => {
    const bars = Array.from({ length: 210 }, (_, i) => bar(i * MIN, '5', '5', '5'));
    const ids = ['sma20', 'sma50', 'sma200', 'ema20', 'ema50', 'ema200', 'rsi14', 'stoch14', 'macd'];
    const zero = run(study('rating', Object.fromEntries(ids.map((id) => [weightKey(id), '0']))), context(bars));
    if (zero.status !== 'ready') throw new Error('expected a rating');
    expect(zero.notes).toEqual([{ label: 'Rating', reason: 'weightsZero', params: {} }]);
    const blank = run(study('rating', Object.fromEntries(ids.map((id) => [weightKey(id), '']))), context(bars));
    if (blank.status !== 'ready') throw new Error('expected a rating');
    expect(blank.notes).toEqual([{ label: 'Rating', reason: 'weightsBlank', params: {} }]);
  });
});
