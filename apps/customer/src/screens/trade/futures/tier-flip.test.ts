import { describe, expect, it } from 'vitest';
import type { VenueMarket, VenuePosition } from '../../../features/trade/venue-api';
import { projectedVenueTier } from './venue-risk-logic';

// the tier an order places the position in must count only what the order leaves open,
// not the whole order. An order against the position first closes it; only the part past it opens a new one.

const market: Pick<VenueMarket, 'symbol' | 'marginTiers'> = {
  symbol: 'XRSK-PERP',
  marginTiers: {
    known: true,
    value: [
      { fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025' },
      { fromNotional: '1000', maxLeverageBps: 100_000, maintenanceRate: '0.05' },
    ],
  },
};
const long10: VenuePosition = {
  symbol: 'XRSK-PERP',
  side: 'long',
  size: '10',
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'isolated',
  margin: '100',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
};

describe('projectedVenueTier on an order against the position', () => {
  it('a flip from a 10 long by a sell of 15 @100 leaves a 5 short worth 500: tier 1, no tier to confirm', () => {
    // Whole order 15 x 100 = 1500 would be tier 2; what is left open is 5 x 100 = 500, tier 1 (from 0, below 1000).
    const t = projectedVenueTier(market, [long10], 'sell', '15', '100', false);
    expect(t).toMatchObject({ projected: 1, confirmRequired: false });
  });
  it('a sell of 10 @100 that only closes the 10 long opens nothing: no tier to confirm', () => {
    // 10 x 100 = 1000 is tier 2 if counted as a new short, but the order leaves no position.
    const t = projectedVenueTier(market, [long10], 'sell', '10', '100', false);
    expect(t?.confirmRequired).toBe(false);
  });
});
