import { describe, expect, it } from 'vitest';
import { planOmsArbAtomicLegs } from './oms-arb-plan-legs.js';

describe('planOmsArbAtomicLegs', () => {
  it('refuses a blank, non-numeric, or non-positive amount instead of copying it onto the legs', () => {
    for (const amount of ['', '   ', 'not-a-number', '0', '-1']) {
      expect(
        planOmsArbAtomicLegs({
          symbol: 'BTC/USDT',
          amount,
          buyVenueId: 'binance',
          sellVenueId: 'bybit',
          inventory: { prePositionedByVenue: { binance: true, bybit: true } },
        }),
      ).toMatchObject({ ok: false, reason: 'invalid_amount' });
    }
  });
});
