import { describe, expect, it } from 'vitest';
import { venueMarketRow, venueModeOf, type VenueMarketState } from './venue-market-states';

const OPENS = '2026-11-24T09:00:00.000Z';
function market(over: Partial<VenueMarketState> = {}, listing: Partial<VenueMarketState['listing']> = {}): VenueMarketState {
  return {
    symbol: 'BTC-USDC',
    kind: 'spot',
    baseAsset: 'BTC',
    quoteAsset: 'USDC',
    tickSize: '0.1',
    lotSize: '0.001',
    status: 'trading',
    session: { known: false },
    ...over,
    listing: { opensAt: OPENS, delistsAt: null, routing: 'show', open: true, delisted: false, ...listing },
  };
}

describe('venueModeOf', () => {
  it.each([
    ['open and trading', market(), 'OPEN'],
    ['the venue halted it', market({ status: 'halted' }), 'HALTED'],
    ['the venue takes limit orders only', market({ status: 'limit_only' }), 'LIMIT_ONLY'],
    ['the venue takes cancels only', market({ status: 'cancel_only' }), 'CANCEL_ONLY'],
    [
      'the venue spot session is closed',
      market({
        session: {
          known: true,
          value: {
            state: 'closed',
            homeMarket: 'TEST',
            offHoursMode: { known: false },
            offHoursBand: { known: false },
            offHoursMaxLeverageBps: null,
            reopensAt: '2026-11-24T12:00:00.000Z',
            offHoursRule: { known: false },
          },
        },
      }),
      'HALTED',
    ],
    ['the venue delisted it', market({ status: 'delisted' }), 'DELISTING'],
    ['our delisting date passed', market({}, { delisted: true, delistsAt: OPENS }), 'DELISTING'],
    ['we stopped routing', market({}, { routing: 'stop' }), 'HALTED'],
    ['we route closing orders only', market({}, { routing: 'close_only' }), 'REDUCE_ONLY'],
    ['our listing has not opened', market({}, { open: false }), 'PRELAUNCH'],
    ['our stop wins over a trading venue', market({ status: 'trading' }, { routing: 'stop' }), 'HALTED'],
    ['the venue cancel-only wins over our close-only', market({ status: 'cancel_only' }, { routing: 'close_only' }), 'CANCEL_ONLY'],
  ] as const)('%s', (_name, m, mode) => expect(venueModeOf(m)).toBe(mode));
});

describe('venueMarketRow', () => {
  // Catches: a higher-risk-zone or limit-only market read as one the simple buy can trade, so its row opens a coin page whose Buy only market-orders.
  it('marks a higher-risk-zone or limit-only market as limit-only, and no other', () => {
    expect(venueMarketRow(market({ zone: 'higher_risk', zoneOrderCap: '100' })).limitOnly).toBe(true);
    expect(venueMarketRow(market({ status: 'limit_only' })).limitOnly).toBe(true);
    expect(venueMarketRow(market()).limitOnly).toBeUndefined();
  });
});
