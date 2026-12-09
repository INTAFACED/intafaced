/**
 * Unit card — trade public ticker MarkSource (v22.alerts product residual)
 * 1. Promise: README § Price alerts — "until a real mark feed is wired";
 *    tracker residual "owner mark source before any watch can fire"; bank
 *    already reads the same public ticker (services/svc-bank loans/prices.ts)
 * 2. Break on tip: a ticker timestamp from 2023 still returned `{ kind: 'ok' }`
 *    and evaluateMarket fired the one-shot on a memory
 * 3. Done bar: live source fires on mid/last decimal strings; missing URL stays
 *    dark; bad/empty/stale ticker refuses by name — never invents a price
 * 4. Class P (no ledger; decimal strings only)
 * 5. Paths: services/svc-notify only
 * 6. RED: empty ticker returns ok with "0" or invents mid from nothing
 * 7. Collision: none on wall
 */

import { describe, expect, it } from 'vitest';
import { midDecimalString, priceFromTicker } from './trade-http-mark.js';

describe('midDecimalString / priceFromTicker (no invent)', () => {
  it('keeps the half tick of an odd bid+ask sum instead of answering the bid (#10281)', () => {
    expect(midDecimalString('100', '101')).toBe('100.5');
    expect(midDecimalString('100.01', '100.02')).toBe('100.015');
    expect(midDecimalString('0.1', '0.2')).toBe('0.15');
    expect(midDecimalString('0.01', '0.02')).toBe('0.015');
    expect(priceFromTicker({ bid: '100', ask: '101', last: '99' })).toEqual({
      price: '100.5',
      quality: 'mid',
    });
  });
});
