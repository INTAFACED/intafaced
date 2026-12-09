import { describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import { calculateVenueMargin } from './venue-calculator-logic';

// J-derivatives-02 #1: venue standalone margin & P&L calculator, using only the venue's published market figures.

const XRSK: Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate' | 'maxLeverageBps' | 'takerFeeBps'> = {
  maxLeverageBps: 200_000,
  takerFeeBps: { known: true, value: '4.5' },
  maintenanceMarginRate: { known: false },
  marginTiers: {
    known: true,
    value: [
      { fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025' },
      { fromNotional: '5000', maxLeverageBps: 100_000, maintenanceRate: '0.05' },
      { fromNotional: '25000', maxLeverageBps: 50_000, maintenanceRate: '0.1' },
    ],
  },
};

describe('calculateVenueMargin', () => {
  it('tiers with a deduction: the price the venue liquidates at, on the position’s value there, isolated or cross', () => {
    const eth = {
      ...XRSK,
      tickSize: '0.01',
      takerFeeBps: { known: false as const },
      marginTiers: {
        known: true as const,
        value: [
          { fromNotional: '0', maxLeverageBps: 250_000, maintenanceRate: '0.02', maintenanceDeduction: '0' },
          { fromNotional: '20000', maxLeverageBps: 100_000, maintenanceRate: '0.05', maintenanceDeduction: '600' },
        ],
      },
    };
    const at = (over: object) =>
      calculateVenueMargin(eth, { side: 'long', size: '1', entryPrice: '2000', leverage: '10', ...over }, null)?.liquidationPrice;
    // (2000 - 200) / 0.98 up, (2000 + 200) / 1.02 down.
    expect(at({})).toBe('1836.74');
    expect(at({ side: 'short' })).toBe('2156.86');
    // 20 ETH, 40,000: the second tier, (40000 - 4000 - 600) / (20 x 0.95).
    expect(at({ size: '20' })).toBe('1863.16');
    // Cross: 1,000 of the account behind it; 5,000 is more than it can lose.
    expect(at({ crossAvailable: '1000' })).toBe('1020.41');
    expect(at({ crossAvailable: '5000' })).toBe('0');
  });
});
