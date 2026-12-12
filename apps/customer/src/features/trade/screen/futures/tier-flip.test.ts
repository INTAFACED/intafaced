import { describe, expect, it } from 'vitest';
import type { VenueMarket, VenuePosition } from '../../venue-api';
import { projectedVenueTier } from './venue-risk-logic';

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
  // Catches: positions the venue has not answered with counted as none, so an order into a higher tier is never asked about; types miss a wrong answer for null.
  it('positions not read yet leave the tier unread for an opening order, never the tier of a first position', () => {
    expect(projectedVenueTier(market, null, 'buy', '15', '100', false)).toBe('unread');
    expect(projectedVenueTier(market, null, 'sell', '15', '100', true)).toBeNull();
  });

  it('a flip from a 10 long by a sell of 15 @100 leaves a 5 short worth 500: tier 1, no tier to confirm', () => {
    const t = projectedVenueTier(market, [long10], 'sell', '15', '100', false);
    expect(t).toMatchObject({ projected: 1, confirmRequired: false });
  });
  it('a sell of 10 @100 that only closes the 10 long opens nothing: no tier to confirm', () => {
    const t = projectedVenueTier(market, [long10], 'sell', '10', '100', false);
    expect(t).toMatchObject({ confirmRequired: false });
  });
});
