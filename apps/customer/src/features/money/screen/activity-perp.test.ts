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
});
