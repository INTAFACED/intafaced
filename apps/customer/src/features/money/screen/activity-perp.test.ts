import { describe, expect, it } from 'vitest';
import { activityPageCopy } from './activity-page-copy';
import { moneyCopy } from './copy';
import { monthFigures, sourceEntries } from './activity-entries';
import { perpFillOf, venueLines, type VenueFillRead } from './activity-sources';

const close = (realisedPnl: string | null): VenueFillRead => ({
  fillId: 'c1',
  venueClientOrderId: null,
  symbol: 'XJRN-PERP',
  side: 'sell',
  price: '104',
  amount: '1',
  venueFee: '0.05',
  builderFee: '0',
  feeAsset: 'USDC',
  filledAt: '2026-11-14T00:00:00.000Z',
  positionBefore: '1',
  realisedPnl,
});
const activity = (fills: VenueFillRead[]) =>
  sourceEntries(venueLines(fills, [], 'TEST venue', [], [], { includeOrders: true }), {
    owner: null,
    orders: [],
    notes: new Map(),
    t: activityPageCopy.forLocale('en').t,
    bank: moneyCopy.forLocale('en').t,
  });

describe('Money activity', () => {
  // Catches: a missing result counted as a loss and again as a fee in the monthly totals.
  it('keeps a missing result distinct from breakeven and from a loss', () => {
    const missing = activity([close(null)]);
    expect(missing[0]).toMatchObject({ sign: '', said: 'Not reported', money: { amount: null, asset: 'USDC' }, status: 'Filled' });
    expect(monthFigures(missing, 'USDC')).toEqual({ in: null, out: null, fees: '0.05' });
    expect(monthFigures(missing, 'EUR')).toEqual({ in: '0', out: '0', fees: '0' });
    expect(monthFigures(activity([close('0')]), 'USDC')).toEqual({ in: '0', out: '0', fees: '0.05' });
    expect(monthFigures(activity([close('-0.35')]), 'USDC')).toEqual({ in: '0', out: '0.35', fees: '0.05' });
    expect(monthFigures(activity([close('1.2')]), 'USDC')).toEqual({ in: '1.2', out: '0', fees: '0.05' });
  });

  // Catches: counting only the reported part of a split close.
  it('keeps all fees when one fill in the order has no result', () => {
    const entries = activity([
      { ...close('2'), venueClientOrderId: 'split', positionBefore: '2' },
      { ...close(null), venueClientOrderId: 'split', fillId: 'c2' },
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.said).toBe('Not reported');
    expect(monthFigures(entries, 'USDC')).toEqual({ in: null, out: null, fees: '0.1' });
  });
});

describe('perpFillOf', () => {
  // Catches: a closing perp fill whose result the venue left out shown as its fee alone, as if the fee were all it moved; no type or other test reads the unknown-result branch.
  it('a closing perp fill with no reported result shows no amount, never its fee in place of the result', () => {
    const [line] = venueLines([close(null)], [], 'TEST venue');
    expect(perpFillOf(line!)).toEqual({
      market: 'XJRN-PERP',
      move: { side: 'long', turn: 'closed' },
      closing: true,
      result: null,
      shown: null,
    });
  });
  // Catches: two simultaneous fills make a flat position look reversed when an opaque fill ID sorts last for the first execution.
  it('uses the starting position for a split close in either direction and preserves a genuine reversal', () => {
    const move = (side: 'sell' | 'buy', finalSize = '0.0089') => {
      const sign = side === 'sell' ? '' : '-';
      const leg = (fillId: string, amount: string, before: string) => ({
        fillId,
        symbol: 'ETH-PERP',
        venueClientOrderId: 'split',
        side,
        positionBefore: sign + before,
        amount,
        price: '1546.2',
        venueFee: '0.0001',
        builderFee: '0',
        feeAsset: 'USDC',
        filledAt: '2026-12-20T23:30:18.235Z',
      });
      const [line] = venueLines([leg('a', finalSize, '0.0089'), leg('z', '0.0009', '0.0098')], [], 'TEST venue', [], [], {
        includeOrders: true,
      });
      return perpFillOf(line!)?.move;
    };
    expect(move('sell')).toEqual({ side: 'long', turn: 'closed' });
    expect(move('buy')).toEqual({ side: 'short', turn: 'closed' });
    expect(move('sell', '0.0090')).toEqual({ side: 'short', turn: 'turned' });
  });
});
