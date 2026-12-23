import { describe, expect, it } from 'vitest';
import type { Order } from '@intafaced/exchange-contract/customer-reads';
import { deskOrders, OPEN_ORDERS_PAGE } from './CoinActivity';

const order = (over: Partial<Order>): Order =>
  ({
    id: 'TEST-1',
    symbol: 'BTC/USDT',
    side: 'buy',
    price: '60000',
    stopPrice: null,
    amount: '0.5',
    filled: '0',
    reduceOnly: false,
    ...over,
  }) as Order;

describe('open orders on a coin page with no venue trading wallet', () => {
  // Catches: a full page of other coins' orders read as proof that this coin has none.
  it('never says none when the page was full of other coins', () => {
    const page = Array.from({ length: OPEN_ORDERS_PAGE }, (_, i) => order({ id: `TEST-${i}`, symbol: 'ETH/USDT' }));
    expect(deskOrders(page, 'BTC')).toEqual({ status: 'failed' });
  });
});
