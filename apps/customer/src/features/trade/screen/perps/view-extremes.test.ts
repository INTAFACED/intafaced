import { expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { extremesIn } from './view-extremes';

const bar = (h: string, l: string, t = 0): Candle => ({ t, o: l, h, l, c: h, v: '1', filled: false });
const BARS = [bar('200', '1'), bar('110', '90'), bar('120', '95'), bar('105', '80'), bar('300', '2')];

// Catches: the high and low marks taken from every candle loaded, or off by one at the edge of the view, so a trader reads a wrong price; both are valid prices to types.
it('marks the high and low of the candles in view, not of every candle loaded', () => {
  expect(extremesIn(BARS, 1, 3)).toEqual({ high: { index: 2, price: '120' }, low: { index: 3, price: '80' } });
  expect(extremesIn(BARS, -4, 99)).toEqual({ high: { index: 4, price: '300' }, low: { index: 0, price: '1' } });
});
