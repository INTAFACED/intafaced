import { describe, expect, it } from 'vitest';
import type { VenueFill } from '../../venue-api';
import { closedPositionsOf, closedTradesOf } from './venue-history-logic';

let n = 0;
const fill = (over: Partial<VenueFill>): VenueFill => ({
  fillId: `f-${++n}`,
  venueClientOrderId: null,
  symbol: 'ETH-PERP',
  side: 'buy',
  price: '3000',
  amount: '0.053',
  role: 'taker',
  venueFee: '0.0715',
  builderFee: '0.0079',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: '2026-11-30T10:00:00.000Z',
  ...over,
});

const open1 = fill({ side: 'buy', amount: '0.053', venueFee: '0.0715', builderFee: '0.0079', filledAt: '2026-11-30T10:00:00.000Z' });
const close40 = fill({
  side: 'sell',
  amount: '0.021',
  venueFee: '0.0286',
  builderFee: '0.0032',
  realisedPnl: '-0.042',
  filledAt: '2026-11-30T10:01:00.000Z',
});
const closeRest = fill({
  side: 'sell',
  amount: '0.032',
  venueFee: '0.043',
  builderFee: '0.0048',
  realisedPnl: '-0.064',
  filledAt: '2026-11-30T10:02:00.000Z',
});
const open2 = fill({
  side: 'buy',
  amount: '0.053',
  venueFee: '0.07157385',
  builderFee: '0.00795265',
  filledAt: '2026-11-30T10:05:00.000Z',
});

describe('closedPositionsOf (J-derivatives-01 #11)', () => {
  it("shows the closed position's realised result and fees from its own fills", () => {
    expect(closedPositionsOf([open1, close40, closeRest])).toEqual([
      { symbol: 'ETH-PERP', closedAt: closeRest.filledAt, realised: '-0.106', venueFee: '0.1431', builderFee: '0.0159' },
    ]);
  });

  it('keeps the closed position as it was when a new position opens on the same market', () => {
    expect(closedPositionsOf([open2, closeRest, close40, open1])).toEqual([
      { symbol: 'ETH-PERP', closedAt: closeRest.filledAt, realised: '-0.106', venueFee: '0.1431', builderFee: '0.0159' },
    ]);
  });

  it('shows no closed row for a position still open, even after a partial close', () => {
    expect(closedPositionsOf([open1, close40])).toEqual([]);
  });

  it('gives each closed position its own row, newest first', () => {
    const close2 = fill({
      side: 'sell',
      amount: '0.053',
      venueFee: '0.07',
      builderFee: '0.008',
      realisedPnl: '0.5',
      filledAt: '2026-11-30T10:09:00.000Z',
    });
    expect(closedPositionsOf([open1, close40, closeRest, open2, close2])).toEqual([
      { symbol: 'ETH-PERP', closedAt: close2.filledAt, realised: '0.5', venueFee: '0.14157385', builderFee: '0.01595265' },
      { symbol: 'ETH-PERP', closedAt: closeRest.filledAt, realised: '-0.106', venueFee: '0.1431', builderFee: '0.0159' },
    ]);
  });

  it("splits a fill that turns the position over: the closing part's share of its fees goes to the closed position", () => {
    const flip = fill({
      side: 'sell',
      amount: '0.106',
      venueFee: '0.2',
      builderFee: '0.02',
      realisedPnl: '0.3',
      filledAt: '2026-11-30T10:03:00.000Z',
    });
    expect(closedPositionsOf([open1, flip])).toEqual([
      { symbol: 'ETH-PERP', closedAt: flip.filledAt, realised: '0.3', venueFee: '0.1715', builderFee: '0.0179' },
    ]);
  });
  // Catches: an entry and a result after fees shown as known for a position whose first fills lie before the history read; the field is optional, so types allow its absence.
  it('gives an entry and a result after fees only when the venue says the first fill opened from nothing', () => {
    const traded = (positionBefore: string | undefined) =>
      closedTradesOf([{ ...open1, positionBefore }, close40, closeRest], () => 'USDC')[0];
    expect(traded('0')).toMatchObject({ entry: '3000', openedAt: open1.filledAt });
    expect(traded('0')?.afterFees).not.toBeNull();
    for (const before of ['0.4', undefined]) expect(traded(before)).toMatchObject({ entry: null, openedAt: null, afterFees: null });
  });

  it('keeps closes whose opening fell before the read in one row of their own, apart from the next position', () => {
    expect(closedPositionsOf([close40, closeRest, open2])).toEqual([
      { symbol: 'ETH-PERP', closedAt: closeRest.filledAt, realised: '-0.106', venueFee: '0.0716', builderFee: '0.008' },
    ]);
  });
});
