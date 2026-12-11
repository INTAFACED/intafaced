import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../data/types';
import { visibleBars } from './chart-files';

const bar = (t: number, c: string, filled = false): Candle => ({ t, o: c, h: c, l: c, c, v: '0.5', filled });

describe('chart files', () => {


  it('takes the bars in the visible range only', () => {
    const bars = [bar(0, '1'), bar(1, '2'), bar(2, '3'), bar(3, '4')];
    expect(visibleBars(bars, { from: 0.6, to: 2.2 }, (b) => b.t).map((b) => b.c)).toEqual(['2', '3']);
    expect(visibleBars(bars, { from: 0.4, to: 2.5 }, (b) => b.t).map((b) => b.c)).toEqual(['1', '2', '3', '4']);
    expect(visibleBars(bars, { from: 1, to: 2 }, (b) => b.t).map((b) => b.c)).toEqual(['2', '3']);
    expect(visibleBars(bars, { from: -5, to: 100 }, (b) => b.t)).toHaveLength(4);
    expect(visibleBars(bars, null, (b) => b.t)).toBe(bars);
  });
});
