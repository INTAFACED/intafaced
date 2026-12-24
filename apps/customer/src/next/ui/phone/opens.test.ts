import { expect, it } from 'vitest';
import { inSight, keyboardAt } from './opens.ts';

/** What the page lifts for the keyboard: `page` tall, `v` in sight, and drawn `drawn` times as large by itself. */
const lift = (page: number, v: { height: number; scale: number; offsetTop: number }, drawn: number): number =>
  keyboardAt(true, page, page, ...inSight(v, drawn)).lift;

// Catches: the field or its button under the keyboard for somebody with larger text, whose page is drawn above 1 by itself (the review of #17687),
// and a page that lifts for a keyboard that isn't there, because two fingers enlarged it.
it('measures the keyboard, and neither larger text nor two fingers', () => {
  expect(lift(844, { height: 508, scale: 1, offsetTop: 0 }, 1)).toBe(336);
  expect(lift(690, { height: 410, scale: 1.2, offsetTop: 0 }, 1.2)).toBe(280);
  expect(lift(690, { height: 410, scale: 1.2, offsetTop: 40 }, 1.2)).toBe(240);
  expect(lift(844, { height: 422, scale: 2, offsetTop: 200 }, 1)).toBe(0);
  expect(lift(690, { height: 345, scale: 2.4, offsetTop: 100 }, 1.2)).toBe(0);
  expect(lift(844, { height: 254, scale: 2, offsetTop: 100 }, 1)).toBe(336);
});

// Catches: the upper half of a trade's form out of sight on an iPhone with iOS 26, which calls the window as short as what the keyboard leaves
// while the page stays as tall as it was (read from Mobile Safari 26.5: 695 tall, 358 in sight, moved up by 337).
it('measures the page and not the window, also when it was moved up for the keyboard', () => {
  const at = (offsetTop: number, top: number) => keyboardAt(true, 695, 695, ...inSight({ height: 358, scale: 1, offsetTop }, 1, top));
  expect(at(337, -337)).toEqual({ types: true, lift: 0, pan: 337, see: 358 });
  expect(at(120, -120)).toEqual({ types: true, lift: 217, pan: 120, see: 358 });
  expect(at(120, 0)).toEqual({ types: true, lift: 217, pan: 120, see: 358 });
});
