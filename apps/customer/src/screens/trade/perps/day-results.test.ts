import { describe, expect, it } from 'vitest';
import type { VenueFill } from '../../../features/trade/venue-api';
import { VENUE_FILLS_KEPT, collateralOf, dayResults, monthBy, weeksOf } from './day-results';

const NOW = Date.parse('2026-12-04T12:00:00.000Z');
const fill = (filledAt: string, over: Partial<VenueFill> = {}): VenueFill => ({
  fillId: filledAt,
  venueClientOrderId: null,
  symbol: 'BTC-PERP',
  side: 'sell',
  price: '60000',
  amount: '0.1',
  role: 'taker',
  venueFee: '0',
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt,
  ...over,
});
const on = (fills: VenueFill[], day: string, month = '2026-12') => dayResults(fills, month, 'USDC', NOW).find((one) => one.day === day);

describe('day results', () => {
  it('a fill one millisecond before 00:00 UTC is the day before; one at 00:00 and one a millisecond after are the new day', () => {
    const fills = [
      fill('2026-12-02T23:59:59.999Z', { realisedPnl: '1' }),
      fill('2026-12-03T00:00:00.000Z', { realisedPnl: '10' }),
      fill('2026-12-03T00:00:00.001Z', { realisedPnl: '100' }),
    ];
    expect(on(fills, '2026-12-02')).toEqual({ day: '2026-12-02', state: 'result', result: '1' });
    expect(on(fills, '2026-12-03')).toEqual({ day: '2026-12-03', state: 'result', result: '110' });
  });

  it('takes every fee off, adds a rebate, and keeps a loss negative', () => {
    const at = '2026-12-03T10:00:00.000Z';
    expect(on([fill(at, { realisedPnl: '-5', venueFee: '0.3', builderFee: '0.2' })], '2026-12-03')).toMatchObject({ result: '-5.5' });
    expect(on([fill(at, { venueFee: '-0.25' })], '2026-12-03')).toMatchObject({ result: '0.25' });
  });

  it("values a spot buy's fee at that fill's price, and counts no day with a fee it has no price for", () => {
    const at = '2026-12-03T10:00:00.000Z';
    const spot = fill(at, { symbol: 'HYPE-USDC', price: '30', venueFee: '0.01', feeAsset: 'HYPE' });
    expect(on([spot], '2026-12-03')).toMatchObject({ result: '-0.3' });
    const other = fill(at, { realisedPnl: '7', venueFee: '0.01', feeAsset: 'USDH' });
    expect(on([other, spot], '2026-12-03')).toEqual({ day: '2026-12-03', state: 'unknown' });
  });

  it('no trades, not known and still to come are three things, and none of them is zero', () => {
    const fills = [fill('2026-12-02T10:00:00.000Z', { realisedPnl: '1', venueFee: '1' })];
    expect(on(fills, '2026-12-01')).toEqual({ day: '2026-12-01', state: 'none' });
    expect(on(fills, '2026-12-02')).toEqual({ day: '2026-12-02', state: 'result', result: '0' });
    expect(on(fills, '2026-12-05')).toEqual({ day: '2026-12-05', state: 'ahead' });
  });

  it("a history cut short leaves every day up to and including the oldest fill's not known", () => {
    const start = Date.parse('2026-12-02T23:00:00.000Z');
    const kept = Array.from({ length: VENUE_FILLS_KEPT }, (_, i) => fill(new Date(start + i * 10_000).toISOString(), { realisedPnl: '1' }));
    const states = (fills: VenueFill[]) =>
      dayResults(fills, '2026-12', 'USDC', NOW)
        .slice(0, 4)
        .map((one) => one.state);
    expect(states(kept)).toEqual(['unknown', 'unknown', 'result', 'result']);
    expect(states(kept.slice(1))).toEqual(['none', 'result', 'result', 'result']);
    expect(dayResults(kept, '2026-11', 'USDC', NOW).every((one) => one.state === 'unknown')).toBe(true);
  });

  it('lays a month out in weeks from Monday, across a year', () => {
    expect(weeksOf('2026-12')[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(weeksOf('2026-12').flat().filter(Boolean)).toHaveLength(31);
    expect([monthBy('2026-12', 1), monthBy('2026-01', -1)]).toEqual(['2027-01', '2025-12']);
  });

  it('counts in the one asset the perpetuals settle in', () => {
    const perp = (quoteAsset: string) => ({ kind: 'perpetual' as const, quoteAsset });
    expect(collateralOf([perp('USDC'), perp('USDC'), { kind: 'spot', quoteAsset: 'USDH' }])).toBe('USDC');
    expect(collateralOf([perp('USDC'), perp('USDH')])).toBeNull();
    expect(collateralOf([])).toBeNull();
  });
});
