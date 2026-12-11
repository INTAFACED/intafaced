import { parseAmount } from '@intafaced/ledger-client/money';
import { describe, expect, it } from 'vitest';
import { perpFactsOf } from './perp-facts.js';

const perp = {
  kind: 'perpetual' as const,
  maxLeverageBps: 400_000,
  mark: { known: true as const, value: parseAmount('60000') },
  funding: {
    known: true as const,
    value: { rate: parseAmount('-0.0001'), intervalSeconds: 8 * 3600, nextFundingAt: new Date('2026-12-02T08:00:00.000Z') },
  },
  openInterest: { known: true as const, value: { size: parseAmount('12.5'), capSize: null } },
};

describe('perpFactsOf (#12317)', () => {
  it('answers 40x, the 8-hour rate as an hourly one, and open interest at the mark', () => {
    expect(perpFactsOf(perp)).toEqual({ maxLeverage: '40', funding1h: '-0.0000125', openInterest: '750000' });
  });

  it('keeps a fractional maximum leverage exact', () => {
    expect(perpFactsOf({ ...perp, maxLeverageBps: 25_000 }).maxLeverage).toBe('2.5');
  });

  it('answers null for each figure the venue does not publish', () => {
    expect(perpFactsOf({ ...perp, maxLeverageBps: null, funding: { known: false }, openInterest: { known: false } })).toEqual({
      maxLeverage: null,
      funding1h: null,
      openInterest: null,
    });
    expect(perpFactsOf({ ...perp, mark: { known: false } }).openInterest).toBeNull();
    expect(perpFactsOf({ ...perp, openInterest: undefined }).openInterest).toBeNull();
  });

  it('answers nothing for a spot market', () => {
    expect(perpFactsOf({ ...perp, kind: 'spot' })).toEqual({ maxLeverage: null, funding1h: null, openInterest: null });
  });
});
