import { describe, expect, it } from 'vitest';
import type { Trade } from '@intafaced/exchange-contract/schemas';
import type { Order } from './deps';
import { receiptFrom } from './receipt';

/** A market buy as the service really returns it (checked on the local stack): cost from the reserved price, no average, no fee, no fills. */
const order = (overrides: Partial<Order> = {}): Order =>
  ({
    id: 'o-1',
    clientOrderId: 'buy:abc',
    timestamp: 1,
    datetime: '2026-10-14T00:00:00.000Z',
    lastTradeTimestamp: null,
    symbol: 'BTC/USDT',
    type: 'market',
    side: 'buy',
    timeInForce: 'IOC',
    postOnly: false,
    reduceOnly: false,
    price: null,
    stopPrice: null,
    average: null,
    amount: '0.00015',
    filled: '0.00015',
    remaining: '0',
    cost: '9.800889',
    status: 'closed',
    fee: null,
    trades: [],
    recoveryRequired: false,
    recoveryReason: null,
    reconciliationKey: null,
    ...overrides,
  }) as Order;

const trade = (overrides: Partial<Trade> = {}): Trade => ({
  id: 't-1',
  order: 'o-1',
  timestamp: 1,
  datetime: '2026-10-14T00:00:00.000Z',
  symbol: 'BTC/USDT',
  type: null,
  side: 'buy',
  takerOrMaker: 'taker',
  price: '65014.18',
  amount: '0.00015',
  cost: '9.752127',
  fee: { cost: '0.00000015', currency: 'BTC', rate: '0.001' },
  ...overrides,
});

describe('receiptFrom', () => {
  it("says what a fee in the coin is worth in dollars, at the fills' average price (#10702)", () => {
    // 0.00000015 BTC at 65,014.18 = 0.009752127
    expect(receiptFrom(order(), [trade()]).fee).toEqual({ cost: '0.00000015', currency: 'BTC', usd: '0.009752127' });
    // A fee in the dollar coin is that many dollars.
    const sell = receiptFrom(order({ side: 'sell' }), [trade({ fee: { cost: '0.04915925', currency: 'USDT', rate: '0.001' } })]);
    expect(sell.fee).toEqual({ cost: '0.04915925', currency: 'USDT', usd: '0.04915925' });
  });
});
