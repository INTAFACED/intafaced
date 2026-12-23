import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { acceptableForAlgo } from './mark-gate.js';

const MARKET = '11111111-1111-1111-1111-111111111111';

describe('mark-gate (prices.ts vocabulary)', () => {
  it('refuses invalid mark and current timestamps while accepting a finite current mark', () => {
    const now = new Date('2026-08-07T12:00:00Z');
    const mark = { marketId: MARKET, price: parseAmount('1'), asOf: now, quality: 'mid' as const };
    expect(acceptableForAlgo({ ...mark, asOf: new Date(Number.NaN) }, now)).toMatchObject({
      ok: false,
      code: 'trade.algo_mark_unusable',
    });
    expect(acceptableForAlgo(mark, new Date(Number.NaN))).toMatchObject({ ok: false, code: 'trade.algo_mark_unusable' });
    expect(acceptableForAlgo(mark, now)).toEqual({ ok: true });
  });
});
