import { expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { extremesIn, markOf } from './view-extremes';

const bar = (h: string, l: string, t = 0): Candle => ({ t, o: l, h, l, c: h, v: '1', filled: false });
const BARS = [bar('200', '1'), bar('110', '90'), bar('120', '95'), bar('105', '80'), bar('300', '2')];

it('marks the high and low of the candles in view, not of every candle loaded', () => {
  expect(extremesIn(BARS, 1, 3)).toEqual({ high: { index: 2, price: '120' }, low: { index: 3, price: '80' } });
  expect(extremesIn(BARS, -4, 99)).toEqual({ high: { index: 4, price: '300' }, low: { index: 0, price: '1' } });
});

it('says nothing with no candle in view', () => {
  expect(extremesIn(BARS, 7, 20)).toBeNull();
  expect(extremesIn([], 0, 20)).toBeNull();
});

it('writes the price on the side with room, so it never runs under the price scale', () => {
  const left = markOf(100, 60, 500);
  expect(left.text).toBeGreaterThan(100);
  const right = markOf(480, 60, 500);
  expect(right.text + 60).toBeLessThan(480);
});
