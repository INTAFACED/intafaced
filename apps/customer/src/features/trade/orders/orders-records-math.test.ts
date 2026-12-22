import { describe, expect, it } from 'vitest';
import type { VenueBestPrices, VenueOrder } from '../venue-api';
import { waitingOf } from './orders-records-math';

const order = (symbol: string, price: string): VenueOrder => ({ symbol, side: 'buy', price, remaining: '1', trigger: null }) as VenueOrder;
const prices = (symbol: string): VenueBestPrices | undefined => (symbol === 'BTC-PERP' ? { symbol, bid: '99', ask: '101' } : undefined);

describe('waitingOf', () => {
  // Catches: "Nearest to filling" naming one market while another resting order's market sent no prices, so that one could be nearer.
  it('names no nearest order while any resting limit order has no market price', () => {
    expect(waitingOf([order('BTC-PERP', '98')], prices)).toMatchObject({ closest: { symbol: 'BTC-PERP', gap: '0.02' }, unpriced: 0 });
    expect(waitingOf([order('BTC-PERP', '98'), order('ETH-PERP', '10')], prices)).toMatchObject({ closest: null, unpriced: 1 });
  });
});
