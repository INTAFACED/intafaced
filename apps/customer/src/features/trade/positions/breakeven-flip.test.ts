import { describe, expect, it } from 'vitest';
import type { VenueFill, VenuePosition } from '../venue-api';
import { breakEven, openingFees } from './positions-math';

// a fill that turns a long into a short (Hyperliquid "Long > Short": one fill, realised PnL set, amount past
// the position) opened the new short and paid its share of that fill's fee. The break-even must keep that share.

let at = 0;
const fill = (side: 'buy' | 'sell', amount: string, price: string, venueFee: string, realisedPnl: string | null): VenueFill => ({
  fillId: `f${(at += 1)}`,
  venueClientOrderId: null,
  symbol: 'BTC-PERP',
  side,
  price,
  amount,
  role: 'taker',
  venueFee,
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl,
  filledAt: new Date(Date.UTC(2026, 10, 18, 6, 0, at)).toISOString(),
});

const short: VenuePosition = {
  symbol: 'BTC-PERP',
  side: 'short',
  size: '2',
  entryPrice: '110',
  markPrice: '110',
  unrealisedPnl: '0',
  marginMode: 'isolated',
  margin: '22',
  leverageBps: 100_000,
  liquidationPrice: { known: true, value: '120' },
  maintenanceMargin: { known: true, value: '1' },
};

describe('break-even after a flip', () => {
  // buy 1 @100 (fee 0.05) opens a long 1; sell 3 @110 (fee 0.15, realised +10) closes the 1 and opens a short 2.
  // The short's opening fees: 0.15 x 2/3 = 0.1. Break-even of a short: entry - fees/size = 110 - 0.1/2 = 109.95.
  const fills = [fill('buy', '1', '100', '0.05', null), fill('sell', '3', '110', '0.15', '10')];
  it('the new short keeps its share of the flipping fill’s fee', () => {
    expect(openingFees(short, fills)).toBe('0.1');
  });
  it('so its break-even sits below the entry by that share per unit', () => {
    expect(breakEven(short, fills)).toBe('109.95');
  });
});
