import { expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { extremesIn, isUnderAny } from './view-extremes';

const bar = (h: string, l: string, t = 0): Candle => ({ t, o: l, h, l, c: h, v: '1', filled: false });
const BARS = [bar('200', '1'), bar('110', '90'), bar('120', '95'), bar('105', '80'), bar('300', '2')];

// Catches: the high and low marks taken from every candle loaded, or off by one at the edge of the view, so a trader reads a wrong price; both are valid prices to types.
it('marks the high and low of the candles in view, not of every candle loaded', () => {
  expect(extremesIn(BARS, 1, 3)).toEqual({ high: { index: 2, price: '120' }, low: { index: 3, price: '80' } });
  expect(extremesIn(BARS, -4, 99)).toEqual({ high: { index: 4, price: '300' }, low: { index: 0, price: '1' } });
});

// Catches: the high or low price written under an order tag, so neither can be read; both are drawn without an error and the words are painted, so no other check sees them.
it('a word under any part of a tag counts as covered, and one that only touches a tag does not', () => {
  const word = { left: 20, right: 70, top: 100, bottom: 112 };
  expect(isUnderAny(word, [{ left: 60, right: 160, top: 92, bottom: 104 }])).toBe(true);
  expect(isUnderAny(word, [{ left: 70, right: 160, top: 92, bottom: 104 }])).toBe(false);
  expect(isUnderAny(word, [{ left: 0, right: 160, top: 112, bottom: 130 }])).toBe(false);
  expect(isUnderAny(word, [])).toBe(false);
});
