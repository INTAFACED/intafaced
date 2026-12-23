import { describe, expect, it } from 'vitest';
import { createVenueTradeAdapter } from './factory.js';
import { mapBybitSpotOrder } from './bybit-spot-trade.js';
import { mapOkxSpotOrder } from './okx-spot-trade.js';

const now = new Date('2026-08-20T00:00:00.000Z');

const bybitOrder = () => ({
  orderStatus: 'PartiallyFilled',
  qty: '2',
  cumExecQty: '0.5',
  avgPrice: '30000.125',
  orderType: 'Limit',
  price: '30001',
  createdTime: '1700000000000',
  orderId: 'venue-1',
  orderLinkId: 'client-1',
  side: 'Buy',
});

const okxOrder = () => ({
  state: 'partially_filled',
  sz: '2',
  accFillSz: '0.5',
  avgPx: '30000.125',
  ordType: 'limit',
  px: '30001',
  cTime: '1700000000000',
  ordId: 'venue-1',
  clOrdId: 'client-1',
  side: 'buy',
});

describe('signed venue order normalization refuses plausible malformed data', () => {
  const corruptions: Array<[string, (row: Record<string, unknown>) => void]> = [
    ['unknown side', (row) => (row.side = 'hold')],
    ['unknown type', (row) => (row.orderType = row.ordType = 'iceberg')],
    ['zero amount', (row) => (row.qty = row.sz = '0')],
    ['negative fill', (row) => (row.cumExecQty = row.accFillSz = '-1')],
    ['fill above amount', (row) => (row.cumExecQty = row.accFillSz = '3')],
    ['missing venue id', (row) => (row.orderId = row.ordId = '')],
    ['missing client id', (row) => (row.orderLinkId = row.clOrdId = '')],
    ['zero average after fill', (row) => (row.avgPrice = row.avgPx = '0')],
    ['zero limit price', (row) => (row.price = row.px = '0')],
  ];

  for (const [name, corrupt] of corruptions) {
    it(`refuses ${name} for Bybit and OKX`, () => {
      const bybit = bybitOrder() as Record<string, unknown>;
      const okx = okxOrder() as Record<string, unknown>;
      corrupt(bybit);
      corrupt(okx);
      expect(() => mapBybitSpotOrder(bybit, 'BTC/USDT', now)).toThrow();
      expect(() => mapOkxSpotOrder(okx, 'BTC/USDT', now)).toThrow();
    });
  }
});

describe('signed venue factories expose exactly the coherent three-venue surface', () => {
  it('refuses credential venue confusion and withdrawal-capable keys at load time', () => {
    for (const id of ['binance-spot', 'bybit-spot', 'okx-spot']) {
      const wrongVenue = { venueId: 'wrong-spot', apiKey: 'k', apiSecret: 's', scopes: ['read', 'trade'] };
      const dangerous = { venueId: id, apiKey: 'k', apiSecret: 's', scopes: ['read', 'trade', 'WITHDRAW'] };
      expect(() => createVenueTradeAdapter(id, wrongVenue)).toThrow();
      expect(() => createVenueTradeAdapter(id, dangerous)).toThrow();
    }
  });
});

describe('signed adapter input refusal before transport', () => {
  it('retains outcome-unknown errors for a sized partial fill without a price', () => {
    expect(() => mapBybitSpotOrder({ ...bybitOrder(), avgPrice: '0' }, 'BTC/USDT', now)).toThrow(/outcome unknown, not a fill/);
    expect(() => mapOkxSpotOrder({ ...okxOrder(), avgPx: '0' }, 'BTC/USDT', now)).toThrow(/outcome unknown, not a fill/);
  });
});
