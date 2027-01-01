import { describe, expect, it } from 'vitest';
import { NO_STOP_FALLBACK_MOVE, worstDayEnds } from './no-stop-gate.js';

describe('worstDayEnds (shared no_stop_prod_wd_liq rule)', () => {
  it('speaks when the coin worst day reaches or crosses liquidation, and stays silent when liquidation is further away', () => {
    // 10x BTC long at $90,000, liquidation at $84,300 (6.33% away), BTC worst day 14% -> force-closes -> true
    expect(
      worstDayEnds({
        side: 'long',
        mark: '90000',
        liquidation: '84300',
        worstDayMove: '0.14',
      }),
    ).toBe('closes');

    // Same BTC long with large cross equity -> liquidation at $66,600 (26% away), BTC worst day 21.07% -> survives -> false
    expect(
      worstDayEnds({
        side: 'long',
        mark: '90000',
        liquidation: '66600',
        worstDayMove: '0.2107',
      }),
    ).toBe('survives');

    // Exact boundary: 20% distance with 20% worst day -> reaches liquidation -> true; 19.999999% -> false
    expect(
      worstDayEnds({
        side: 'long',
        mark: '50000',
        liquidation: '40000',
        worstDayMove: '0.2',
      }),
    ).toBe('closes');
    expect(
      worstDayEnds({
        side: 'long',
        mark: '50000',
        liquidation: '40000',
        worstDayMove: '0.199999',
      }),
    ).toBe('survives');
  });

  it('handles shorts, already-past-liquidation marks, fallback 10% move, room fallback, and no-liquidation positions', () => {
    // Short at $100, liquidation at $115 (15% up): 18% worst rise -> true; 12% worst rise -> false
    expect(
      worstDayEnds({
        side: 'short',
        mark: '100',
        liquidation: '115',
        worstDayMove: '0.18',
      }),
    ).toBe('closes');
    expect(
      worstDayEnds({
        side: 'short',
        mark: '100',
        liquidation: '115',
        worstDayMove: '0.12',
      }),
    ).toBe('survives');

    // Unreadable daily history -> explicit 10% fallback
    expect(NO_STOP_FALLBACK_MOVE).toBe('0.1');
    expect(
      worstDayEnds({
        side: 'long',
        mark: '100',
        liquidation: '91',
        worstDayMove: null,
      }),
    ).toBe('closes');
    expect(
      worstDayEnds({
        side: 'long',
        mark: '100',
        liquidation: '85',
        worstDayMove: null,
      }),
    ).toBe('survives');

    // Already at or past liquidation -> true
    expect(
      worstDayEnds({
        side: 'long',
        mark: '80000',
        liquidation: '80500',
        worstDayMove: '0.01',
      }),
    ).toBe('closes');

    // Room fallback when mark is unreadable (0)
    expect(
      worstDayEnds({
        side: 'long',
        mark: '0',
        liquidation: '84300',
        room: '0.0633',
        worstDayMove: null,
      }),
    ).toBe('closes');

    // No price closes it (e.g. 1x spot-equivalent long)
    const noPrice = { side: 'long', mark: '90000', worstDayMove: '0.5' } as const;
    expect(worstDayEnds({ ...noPrice, liquidation: 'none' })).toBe('survives');
    // Catches: a trade without a stop that is taken for a safe one because its liquidation price is not known. Both callers fell silent on it.
    expect(worstDayEnds({ ...noPrice, liquidation: null, room: null })).toBe('unknown');
  });
});
