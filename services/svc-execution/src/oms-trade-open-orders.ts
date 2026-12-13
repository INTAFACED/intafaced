import type { TradeAdapter, VenueOrder } from '@intafaced/venue-contracts';

export type OmsOpenOrdersFn = (symbol?: string) => Promise<VenueOrder[]>;

export function tradeAdapterOpenOrders(adapter: TradeAdapter): OmsOpenOrdersFn {
  return async (symbol) => {
    const orders = await adapter.openOrders(symbol);
    return orders.filter((order) => order.status !== 'pending');
  };
}
