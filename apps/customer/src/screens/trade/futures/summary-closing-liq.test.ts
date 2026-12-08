import { describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { ticketSummary } from './ticket-summary';

// an order that only reduces an isolated long opens no short, so the ticket must not show
// a short's liquidation price for it (the margin line already shows 0 for the same order).

const MARKET: Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate' | 'maxLeverageBps' | 'makerFeeBps' | 'takerFeeBps'> = {
  maxLeverageBps: 200_000,
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  maintenanceMarginRate: { known: false },
  marginTiers: { known: true, value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025' }] },
};

describe('ticketSummary liquidation for an order that opens nothing', () => {
  it('selling 5 of an isolated 10 long at 5x: margin 0 and no liquidation of a short that is never opened', () => {
    // As a new 5 short @100 at 5x: margin 100, maintenance 12.5, cushion 17.5 -> a short liquidation at 117.5.
    // But the order only halves the long, so no such short exists.
    const s = ticketSummary({
      market: MARKET,
      side: 'sell',
      type: 'market',
      book: null,
      size: '5',
      entry: '100',
      position: { leverageBps: 50_000, marginMode: 'isolated' },
      held: { side: 'long', size: '10' },
      reduceOnly: false,
      builderFeeBps: '0.5',
    });
    expect(s?.margin).toBe('0');
    expect(s?.liquidation).toBeNull();
  });
});
