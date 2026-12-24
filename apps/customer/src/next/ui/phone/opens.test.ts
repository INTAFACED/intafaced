import { expect, it } from 'vitest';
import type { Draft, Outcome } from '../../plug.ts';
import { fills, inSight, keyboardAt, staysUnder, type Any } from './opens.ts';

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
it('takes the offer of a refused order away as soon as the next try begins', () => {
  const draft: Draft = { do: 'flip', market: 'ETH-PERP' },
    done = (out: Outcome): Any => ({ k: 'done', draft, out, words: 'TEST' }),
    refused = done({ result: 'refused', code: 'next.too_slow', words: 'TEST' }),
    went = done({ result: 'accepted', filled: '1', price: '60', orders: ['0x1'], protected: true }),
    coin: Any = { k: 'coin', id: 'ETH' },
    sure: Any = { k: 'sure', draft };
  expect(staysUnder([refused, sure], 1, went)).toBe(0);
  expect(staysUnder([coin, sure, refused, sure], 3, went)).toBe(1);
  // Catches: going back while the second try was on its way, and reading "It didn’t go out. Review it again" while the exchange was filling it (the beta).
  expect(staysUnder([refused], 0, sure)).toBe(0);
  expect(staysUnder([coin, refused], 1, sure)).toBe(1);
  // The same with the review put away: whatever would send this order again goes, and work on something else stays.
  expect(staysUnder([refused], 0, went)).toBe(0);
  const form: Any = { k: 'trade', id: 'ETH', market: 'ETH-PERP' } as Any,
    other: Any = { k: 'trade', id: 'SOL', market: 'SOL-PERP' } as Any;
  expect(staysUnder([coin, form], 1, went)).toBe(1);
  expect(staysUnder([coin, other], 1, went)).toBe(2);
  expect(staysUnder([coin], 0, went)).toBe(1);
  expect(staysUnder([coin, { k: 'swap', id: 'ETH', way: 'buy' }], 1, went)).toBe(1);
  // What went through stays: from its receipt somebody went on to another trade.
  expect(staysUnder([went, coin, sure], 2, went)).toBe(2);
});

// Catches: the upper half of a trade's form out of sight on an iPhone with iOS 26, which calls the window as short as what the keyboard leaves
// while the page stays as tall as it was (read from Mobile Safari 26.5: 695 tall, 358 in sight, moved up by 337).
it('measures the page and not the window, also when it was moved up for the keyboard', () => {
  const at = (offsetTop: number, top: number) => keyboardAt(true, 695, 695, ...inSight({ height: 358, scale: 1, offsetTop }, 1, top));
  expect(at(337, -337)).toEqual({ types: true, lift: 0, pan: 337, see: 358 });
  expect(at(120, -120)).toEqual({ types: true, lift: 217, pan: 120, see: 358 });
  expect(at(120, 0)).toEqual({ types: true, lift: 217, pan: 120, see: 358 });
});

// Catches: "sell all my uni at 6" opening nothing on the phone, and "sell $100 of my sol above 70" opening a form that would have sold 100 SOL.
it('opens the form of a coin only with an amount that form counts in', () => {
  const swap = (x: { amount?: string; at?: string }): boolean => fills({ k: 'swap', id: 'UNI', way: 'sell', ...x });
  expect(swap({ amount: '380.9', at: '6' })).toBe(true);
  expect(swap({ at: '6' })).toBe(true);
  expect(swap({ amount: '$100', at: '70' })).toBe(false);
  expect(swap({ amount: '2 sol' })).toBe(false);
  expect(swap({})).toBe(false);
});
