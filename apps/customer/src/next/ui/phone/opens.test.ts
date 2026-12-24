import { expect, it } from 'vitest';
import type { Draft, Outcome } from '../../plug.ts';
import { inSight, keyboardAt, staysUnder, type Any } from './opens.ts';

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

// Catches: "It didn’t go out. Review it again" standing under the receipt of the second try, which did go out: one press more sends the order twice.
it('takes the offer of a refused order away as soon as the next answer is there', () => {
  const draft: Draft = { do: 'flip', market: 'ETH-PERP' },
    done = (out: Outcome): Any => ({ k: 'done', draft, out, words: 'TEST' }),
    refused = done({ result: 'refused', code: 'next.too_slow', words: 'TEST' }),
    went = done({ result: 'accepted', filled: '1', price: '60', orders: ['0x1'], protected: true }),
    coin: Any = { k: 'coin', id: 'ETH' },
    sure: Any = { k: 'sure', draft };
  expect(staysUnder([refused, sure], 1, went)).toBe(0);
  expect(staysUnder([coin, sure, refused, sure], 3, went)).toBe(1);
  // The review opens over the refusal, so that going back still says what happened.
  expect(staysUnder([refused], 0, sure)).toBe(1);
  // What went through stays: from its receipt somebody went on to another trade.
  expect(staysUnder([went, coin, sure], 2, went)).toBe(2);
});
