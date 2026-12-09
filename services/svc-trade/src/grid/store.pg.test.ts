/**
 * The grid store on real PostgreSQL (CB-bots-02): the migration's checks, the one-transaction create under the
 * reserve lock, the idempotent order save, and the unused-reserve sum. Rows are TEST.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { SqlGridStore } from './store.js';
import { gridClientOrderId, gridReserveKey, type GridBot, type GridOrder, type GridReserve } from './types.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.');
  const url = new URL(raw);
  if (url.pathname === '/test') url.pathname = '/intafaced_test';
  return url.toString();
}

const A = (v: string) => parseAmount(v);
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOT = '5a5a5a5a-0000-5000-8000-000000000001';
const AT = new Date('2026-10-29T12:00:00Z');

function bot(botId = BOT): GridBot {
  return {
    botId,
    userId: ALICE,
    clientRequestId: `req-${botId}`,
    requestHash: 'h',
    marketId: 'BTC-USDT',
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    lowerPrice: A('60000'),
    upperPrice: A('70000'),
    gridCount: 2,
    investment: A('200'),
    levels: [
      { index: 0, price: A('60000'), qty: A('0.00166'), hold: A('99.6') },
      { index: 1, price: A('70000'), qty: A('0.00142'), hold: A('99.4') },
    ],
    reinitCount: 0,
    exitBelow: null,
    exitAbove: null,
    status: 'running',
    statusReason: null,
    placeGrant: { scopes: ['trade:write'], sid: 'sid-test', tier: 'full', mfa: false },
    createdAt: AT,
    updatedAt: AT,
  };
}

const reserve = (botId = BOT, amount = '200'): GridReserve => ({
  reserveKey: gridReserveKey(botId),
  botId,
  userId: ALICE,
  asset: 'USDT',
  amount: A(amount),
  heldAt: AT,
  releasedAt: null,
});

const buy = (botId = BOT, hold = '99.6'): GridOrder => ({
  clientOrderId: gridClientOrderId(botId, 0, 'buy', 0),
  botId,
  levelIndex: 0,
  side: 'buy',
  cycle: 0,
  orderId: `o-${botId}`,
  price: A('60000'),
  qty: A('0.00166'),
  holdAmount: A(hold),
  status: 'open',
  pairProfit: null,
  placedAt: AT,
  closedAt: null,
});

describe('SqlGridStore (shared test postgres)', () => {
  let db: TestDatabase;
  let store: SqlGridStore;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: testDatabaseUrl(), migrations });
    store = new SqlGridStore(db.sql);
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  beforeEach(async () => {
    await db.sql`TRUNCATE trade.grid_bot_top_ups, trade.grid_bot_withdrawals, trade.grid_bot_orders, trade.grid_bot_reserves, trade.grid_bots`;
  });

  it('the same order saved twice at once stores one row and answers both, never a 23505 on grid_bot_orders_pair_uq', async () => {
    // Two stop() calls (a double Stop press) or a fill tick racing a stop both save the same recovered slot. One
    // round is a narrow window; 40 rounds of 8 at once lost the race on main.
    await store.createWithReserve(bot(), reserve(), async () => {});
    for (let cycle = 0; cycle < 40; cycle += 1) {
      const order: GridOrder = { ...buy(), cycle, clientOrderId: gridClientOrderId(BOT, 0, 'buy', cycle) };
      const outs = await Promise.allSettled(Array.from({ length: 8 }, () => store.saveOrder(order)));
      const failed = outs.filter((o) => o.status === 'rejected').map((o) => String((o as PromiseRejectedResult).reason));
      expect(failed).toEqual([]);
      for (const out of outs) expect((out as PromiseFulfilledResult<GridOrder>).value).toEqual(order);
    }
    expect(await store.listOrders(BOT)).toHaveLength(40);
  }, 60_000);
});
