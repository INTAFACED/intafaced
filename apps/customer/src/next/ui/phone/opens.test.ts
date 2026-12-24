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
