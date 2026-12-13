import { describe, expect, it } from 'vitest';
import type { VenueFill, VenuePosition } from '../venue-api';
import { breakEven, openingFees } from './positions-math';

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
  const fills = [fill('buy', '1', '100', '0.05', null), fill('sell', '3', '110', '0.15', '10')];
  it('the new short keeps its share of the flipping fill’s fee', () => {
    expect(openingFees(short, fills)).toBe('0.1');
  });
  it('so its break-even sits below the entry by that share per unit', () => {
    expect(breakEven(short, fills)).toBe('109.95');
  });
});
