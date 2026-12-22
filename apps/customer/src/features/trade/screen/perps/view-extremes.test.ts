import { expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { calloutOf, extremesIn, isUnderAny, type Box } from './view-extremes';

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

// Catches: the high's price written over a candle or a tool beside it, or dropped although it had room 8 pixels up; the words are painted, so no other check reads them.
it('a high or low steps up to 12 pixels aside, then to the other side of its candle, and is left out before it covers anything', () => {
  const words = { wide: 40, tall: 10 };
  const callOver = (taken: Box[], x = 100) => calloutOf({ x, y: 50, outwards: -1 }, words, 400, (box) => !isUnderAny(box, taken));
  expect(callOver([])).toMatchObject({ from: 101, to: 112, text: 116, y: 50 });
  expect(callOver([{ left: 110, right: 160, top: 52, bottom: 90 }])).toMatchObject({ text: 116, y: 46 });
  expect(callOver([{ left: 110, right: 160, top: 0, bottom: 90 }])).toMatchObject({ from: 99, to: 88, text: 44, y: 50 });
  expect(callOver([], 380)).toMatchObject({ text: 324 });
  expect(callOver([{ left: 0, right: 400, top: 0, bottom: 90 }])).toBeNull();
});
