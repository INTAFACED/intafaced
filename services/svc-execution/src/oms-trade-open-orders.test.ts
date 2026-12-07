import { describe, expect, it } from 'vitest';
import { parseAmount, ZERO } from '@intafaced/ledger-client';
import type { TradeAdapter, VenueOrder } from '@intafaced/venue-contracts';
import { tradeAdapterOpenOrders } from './oms-trade-open-orders.js';

const now = new Date('2026-08-17T12:00:00.000Z');

function order(over: Partial<VenueOrder> = {}): VenueOrder {
  return {
    venueId: 'street',
    venueOrderId: 'v-1',
    clientOrderId: 'oms-street',
    symbol: 'BTC/USDT',
    side: 'buy',
    type: 'limit',
    price: parseAmount('100'),
    amount: parseAmount('1'),
    filled: ZERO,
    remaining: parseAmount('1'),
    averagePrice: null,
    status: 'open',
    feePaid: ZERO,
    feeAsset: 'USDT',
    createdAt: now,
    observedAt: now,
    ...over,
  };
}

function adapter(listed: VenueOrder[]): TradeAdapter {
  return {
    venue: { id: 'street', displayName: 'Street', kind: 'external-cex', sequencedDepth: true },
    placeOrder: async () => order({ status: 'open' }),
    cancelOrder: async () => order({ status: 'canceled' }),
    fetchOrder: async () => order({ status: 'open' }),
    openOrders: async () => listed,
  };
}

describe('tradeAdapterOpenOrders', () => {
  it('drops pending rather than rewriting them to open', async () => {
    const list = tradeAdapterOpenOrders(adapter([order(), order({ clientOrderId: 'p', status: 'pending', venueOrderId: null })]));
    const result = await list();
    expect(result.map((o) => o.clientOrderId)).toEqual(['oms-street']);
  });
});
