import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../data/types';
import { DESK_CHART_MODES } from '@intafaced/contracts/desk-settings-preferences';
import { CHART_STYLES, heikinAshi, mainPoints } from './chart-style';

const bar = (t: number, o: string, h: string, l: string, c: string): Candle => ({ t, o, h, l, c, v: '1', filled: false });


describe('the desk chart draws every chart type the Charts room draws', () => {
  it('offers each of the room types on the desk', () => {
    expect([...DESK_CHART_MODES].sort()).toEqual([...CHART_STYLES].sort());
  });

  const bars = [bar(60_000, '10', '14', '8', '12'), bar(120_000, '12', '16', '11', '15'), bar(180_000, '15', '15', '9', '10')];
  const colours = { up: 'U', down: 'D' };

  it('draws Heikin Ashi from every bar before, so a live update of the newest bar is the same as a full redraw', () => {
    expect(mainPoints('heikin-ashi', bars, 0, colours)).toEqual(heikinAshi(bars));
    expect(mainPoints('heikin-ashi', bars, 2, colours)).toEqual(heikinAshi(bars).slice(2));
    expect(mainPoints('heikin-ashi', bars, 2, colours)).toEqual([{ time: 180, open: 12.25, high: 15, low: 9, close: 12.25 }]);
  });

  it('draws columns at each close, up when the bar closed at or above its open and down below it', () => {
    expect(mainPoints('columns', bars, 1, colours)).toEqual([
      { time: 120, value: 15, color: 'U' },
      { time: 180, value: 10, color: 'D' },
    ]);
  });

  it('keeps candles, bars, lines and areas as they were drawn', () => {
    expect(mainPoints('candles', bars, 2, colours)).toEqual([{ time: 180, open: 15, high: 15, low: 9, close: 10 }]);
    expect(mainPoints('line', bars, 2, colours)).toEqual([{ time: 180, value: 10 }]);
  });
});
