import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { MemoryLedger } from '@intafaced/ledger-client';
import { parseAmount } from '@intafaced/ledger-client/money';
import { truncateTradeExceptOrderEvents } from '../orders/order-events.js';
import { ALICE, openTradeDatabase, resetAndListMarket } from '../spot/__tests__/saga-trade-fixture.js';
import { StubMatching, principalFor } from '../spot/testing.js';
import { LeadTrading, type LeadOrderAsk, type LeadTradingDeps } from './lead-trading.js';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const YESTERDAY = new Date('2026-12-21T12:00:00.000Z');
const lead = principalFor(ALICE, ['trade:read', 'trade:write']);

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
let marketId = '';
const sql = () => {
  if (!db) throw new Error('database not ready');
  return db.sql;
};

beforeAll(async () => {
  const opened = await openTradeDatabase();
  db = opened.db;
  stop = opened.stop;
}, 120_000);
afterAll(async () => {
  await db?.drop();
  await stop();
}, 30_000);
beforeEach(async () => {
  await truncateTradeExceptOrderEvents(sql());
  marketId = (await resetAndListMarket(db!, new MemoryLedger(), new StubMatching())).id;
});

const desk = (over: Partial<LeadTradingDeps> = {}) =>
  new LeadTrading({
    sql: sql(),
    now: () => NOW,
    listing: async () => ({ state: 'listed', assets: ['BTC/USDT'] }),
    minVenueUsdc: parseAmount('1000'),
    venueUsdc: async () => ({ state: 'read', owner: '0xtest', test: true, usdc: parseAmount('1000'), asOf: NOW }),
    limits: { dailyBuyCap: parseAmount('500'), pairHolding: new Map([['BTC/USDT', parseAmount('800')]]) },
    ownerDay: { published: true, offsetMinutes: 0 },
    ...over,
  });

const ask = (over: Partial<LeadOrderAsk> = {}): LeadOrderAsk => ({
  orderId: randomUUID(),
  symbol: 'BTC/USDT',
  side: 'buy',
  price: parseAmount('100'),
  amount: parseAmount('1'),
  iceberg: false,
  lead: true,
  ...over,
});

async function placed(qty: string, filled: string, status: 'open' | 'filled' | 'cancelled', at: Date) {
  const order = ask({ amount: parseAmount(qty) });
  await sql()`INSERT INTO trade.orders (
    id, user_id, market_id, client_order_id, side, type, price, qty, filled_qty, status, tif, hold_asset, hold_amount, fee_discount_bps, created_at
  ) VALUES (${order.orderId}, ${ALICE}, ${marketId}, ${order.orderId}, 'buy', 'limit', 100, ${qty}, ${filled}, ${status}, 'GTC', 'USDT', 100, 0, ${at.toISOString()})`;
  await desk({ now: () => at }).record(lead, order, { lead: true, reason: null });
}

describe('the limits on a lead trade', () => {
  // Catches: a limit that is blank or crossed letting the trade through (a flipped compare, a skipped check); no other kept test runs decide.
  it.each<[string, Partial<LeadTradingDeps>, Partial<LeadOrderAsk>]>([
    ['trade.copy_lead_not_listed', { listing: async () => ({ state: 'suspended', assets: ['BTC/USDT'] }) }, {}],
    ['trade.copy_leader_instruments_not_set', { listing: async () => ({ state: 'listed', assets: [] }) }, {}],
    ['trade.copy_lead_instrument_unlisted', {}, { symbol: 'ETH/USDT' }],
    ['trade.copy_lead_price_required', {}, { price: null }],
    ['trade.copy_leader_limit_not_set', { minVenueUsdc: null }, {}],
    [
      'trade.copy_leader_equity_below_min',
      { venueUsdc: async () => ({ state: 'read', owner: '0xtest', test: true, usdc: parseAmount('999.99'), asOf: NOW }) },
      {},
    ],
    [
      'trade.copy_lead_venue_unreadable',
      {
        venueUsdc: async () => {
          throw new Error('venue down');
        },
      },
      {},
    ],
    ['trade.copy_pair_limit_not_set', { limits: { dailyBuyCap: parseAmount('500'), pairHolding: null } }, {}],
    ['trade.copy_leader_limit_not_set', { limits: { dailyBuyCap: null, pairHolding: new Map([['BTC/USDT', parseAmount('800')]]) } }, {}],
    ['trade.copy_day_not_set', { ownerDay: { published: false } }, {}],
  ])('refuses with %s', async (code, deps, order) => {
    await expect(desk(deps).decide(lead, ask(order))).rejects.toMatchObject({ code });
  });

  // Catches: open orders, the unfilled part of a cancelled order or yesterday's buys counted wrongly against a cap; the sums live in SQL, out of reach of types.
  it('counts what is held and what was bought today, to the exact limit', async () => {
    await placed('2', '2', 'filled', YESTERDAY);
    await placed('3', '0', 'open', NOW);
    await placed('5', '1', 'cancelled', NOW);
    // Held: 200 + 300 + 100 of 800. Bought today: 300 + 100 of 500.
    await expect(desk().decide(lead, ask({ amount: parseAmount('1') }))).resolves.toEqual({ lead: true, reason: null });
    await expect(desk().decide(lead, ask({ amount: parseAmount('1.0001') }))).rejects.toMatchObject({ code: 'trade.copy_daily_buy_cap' });
    const wide = { limits: { dailyBuyCap: parseAmount('5000'), pairHolding: new Map([['BTC/USDT', parseAmount('800')]]) } };
    await expect(desk(wide).decide(lead, ask({ amount: parseAmount('2') }))).resolves.toEqual({ lead: true, reason: null });
    await expect(desk(wide).decide(lead, ask({ amount: parseAmount('2.0001') }))).rejects.toMatchObject({
      code: 'trade.copy_pair_holding_limit',
    });
  });
});
