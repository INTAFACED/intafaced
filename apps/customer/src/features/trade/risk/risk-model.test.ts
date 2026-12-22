import { describe, expect, it } from 'vitest';
import type { VenueOrder, VenuePosition } from '../venue-api';
import { cancelBatches, openVenuePositions, summariseVenueOrders } from './risk-model';

const venueOrder = (id: string | null, symbol: string, status: VenueOrder['status']): VenueOrder =>
  ({ venueClientOrderId: id, symbol, status }) as VenueOrder;

describe('venue open orders', () => {
  it('counts only resting orders with a client id, by market, never cut', () => {
    const summary = summariseVenueOrders([
      venueOrder('c1', 'BTC-USDC', 'open'),
      venueOrder('c2', 'BTC-USDC', 'partially_filled'),
      venueOrder('c3', 'BTC-PERP', 'open'),
      venueOrder('c4', 'BTC-PERP', 'canceled'),
      venueOrder(null, 'BTC-PERP', 'open'),
    ]);
    expect(summary).toEqual({
      total: 3,
      capped: false,
      markets: [
        { symbol: 'BTC-USDC', count: 2 },
        { symbol: 'BTC-PERP', count: 1 },
      ],
    });
  });
  it('drops a position of size zero', () => {
    const p = (size: string) => ({ symbol: 'BTC-PERP', side: 'long', size }) as VenuePosition;
    expect(openVenuePositions([p('0'), p('0.000'), p('0.01')]).map((x) => x.size)).toEqual(['0.01']);
  });
  it('batches ids by what the venue takes in one action, and none where it takes no batch', () => {
    expect(cancelBatches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(cancelBatches([1, 2, 3], 20)).toEqual([[1, 2, 3]]);
    expect(cancelBatches([1, 2], 0)).toEqual([]);
  });
});
