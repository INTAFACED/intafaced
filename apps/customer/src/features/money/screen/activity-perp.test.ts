import { describe, expect, it } from 'vitest';
import { perpFillOf, venueLines } from './activity-sources';

describe('perpFillOf', () => {
  // Catches: a closing perp fill whose result the venue left out shown as its fee alone, as if the fee were all it moved; no type or other test reads the unknown-result branch.
  it('a closing perp fill with no reported result shows no amount, never its fee in place of the result', () => {
    const [line] = venueLines(
      [
        {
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
          realisedPnl: null,
        },
      ],
      [],
      'TEST venue',
    );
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
