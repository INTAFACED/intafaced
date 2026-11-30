/**
 * Unit card — GET ticker does not invent 24h rollups
 * 1. Promise: presentTicker's high/low/vwap/volume/open/change/percentage come only
 *    from real 24 h fill stats; with no stats they are null, never the last print
 * 2. Break: fill high from last print or invent a 24h window
 * 3. Done bar: no stats → those fields are null; last/close may be the print
 * 4. Class N
 * 5. Paths: svc-trade/src/public-rest.ts, svc-trade/src/spot/ticker-stats.ts
 * 6. RED: high: lastPrice
 * 7. Collision: none — public-rest.test.ts covers the stats-present path at runtime
 */

import { parseAmount } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import { fakeMarket, presentTicker } from '../public-rest.js';
import { publicRestDoor } from './testing/doors.js';

const print = {
  id: 'p1',
  side: 'buy' as const,
  price: parseAmount('100.5'),
  qty: parseAmount('1'),
  quoteAmount: parseAmount('100.5'),
  sequence: 1,
  ts: new Date(1_700_000_000_000),
};

describe('presentTicker does not invent 24h rollups', () => {
  it('with no 24 h stats, high, low, vwap, open, volumes, change and percentage are null', () => {
    for (const stats of [undefined, null]) {
      const wire = presentTicker('BTC/USDT', { bids: [], asks: [], sequence: 0 }, print, 1_700_000_000_000, stats);
      expect(wire.last).toBe('100.5');
      for (const field of ['high', 'low', 'vwap', 'open', 'baseVolume', 'quoteVolume', 'change', 'percentage', 'average'] as const) {
        expect(wire[field]).toBeNull();
      }
    }
  });
});

const ROLLUPS = ['high', 'low', 'vwap', 'open', 'baseVolume', 'quoteVolume', 'change', 'percentage', 'average'] as const;

describe('both ticker doors serve null rollups, never the last print, when no 24 h stats are read', () => {
  it('GET /ticker/:symbol and GET /tickers, with no stats reader, a failing one and one with no row for the market', async () => {
    const market = fakeMarket({ id: 'mkt-1', symbol: 'BTC/USDT' });
    const base = {
      markets: async () => [market],
      marketBySymbol: async (symbol: string) => (symbol === market.symbol ? market : null),
      depth: async () => ({ bids: [], asks: [], sequence: 1 }),
      publicTape: async () => [print],
    };
    const readers = {
      none: {},
      failing: { tickerStats: async () => Promise.reject(new Error('stats down')) },
      empty: { tickerStats: async () => new Map() },
    };
    for (const [name, reader] of Object.entries(readers)) {
      const app = await publicRestDoor({ ...base, ...reader });
      const one = await app.inject({ method: 'GET', url: `/api/v1/ticker/${encodeURIComponent(market.symbol)}` });
      const many = await app.inject({ method: 'GET', url: '/api/v1/tickers?limit=10' });
      expect(one.statusCode, name).toBe(200);
      expect(many.statusCode, name).toBe(200);
      for (const wire of [one.json(), many.json()[market.symbol]]) {
        expect(wire.last, name).toBe('100.5');
        for (const field of ROLLUPS) expect(wire[field], `${name} ${field}`).toBeNull();
      }
      await app.close();
    }
  });
});
