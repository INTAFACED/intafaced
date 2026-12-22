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
    const traded = (positionBefore: string | undefined, last = closeRest) =>
      closedTradesOf([{ ...open1, positionBefore }, close40, last], () => 'USDC')[0];
    expect(traded('0')).toMatchObject({ entry: '3000', openedAt: open1.filledAt });
    expect(traded('0')?.afterFees).not.toBeNull();
    const notKnown = { entry: null, openedAt: null, afterFees: null };
    expect(traded(undefined)).toMatchObject(notKnown);
    expect(traded('0.4', { ...closeRest, amount: '0.432' })).toMatchObject(notKnown);
    expect(traded('0.4')).toBeUndefined();
  });

  it('keeps closes whose opening fell before the read in one row of their own, apart from the next position', () => {
    expect(closedPositionsOf([close40, closeRest, open2])).toEqual([
      { symbol: 'ETH-PERP', closedAt: closeRest.filledAt, realised: '-0.106', venueFee: '0.0716', builderFee: '0.008' },
    ]);
  });

  const at = (minute: string) => `2026-11-30T11:${minute}:00.000Z`;
  const leg = (side: 'buy' | 'sell', amount: string, positionBefore: string, minute: string, realisedPnl: string | null = null) =>
    fill({ side, amount, positionBefore, realisedPnl, filledAt: at(minute), venueFee: '0.1', builderFee: '0' });

  // Catches: "Not reported" in place of the result of any trade whose order filled in parts at one moment; the lists hand the fills over newest first, so the last part looked like the first, and no other test gives two fills one time.
  it('knows the result of a trade opened and closed by orders that filled in parts at one moment, in whatever order the fills come', () => {
    const parts = [
      leg('buy', '1', '0', '01'),
      leg('buy', '2', '1', '01'),
      leg('buy', '3', '3', '01'),
      leg('sell', '4', '6', '02', '8'),
      leg('sell', '2', '2', '02', '4'),
    ];
    for (const fills of [parts, parts.toReversed()])
      expect(closedTradesOf(fills, () => 'USDC')).toMatchObject([
        { side: 'long', size: '6', openedAt: at('01'), closedAt: at('02'), afterFees: '11.5' },
      ]);
  });

  // Catches: a position older than the read counted as two trades, one of them made up, once it is added to and closed; the venue's own position before each fill says otherwise, and the case above it has no such figure.
  it('counts a position opened before the read once, when it is closed, and never gives it a result', () => {
    const older = [leg('buy', '1', '5', '01'), leg('sell', '2', '6', '02', '3')];
    expect(closedTradesOf(older, () => 'USDC')).toEqual([]);
    const next = [leg('sell', '4', '4', '03', '6'), leg('buy', '2', '0', '04'), leg('sell', '2', '2', '05', '1')];
    expect(closedTradesOf([...older, ...next], () => 'USDC')).toMatchObject([
      { closedAt: at('05'), openedAt: at('04'), afterFees: '0.8' },
      { closedAt: at('03'), openedAt: null, afterFees: null },
    ]);
  });
});
