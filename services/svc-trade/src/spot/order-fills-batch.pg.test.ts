import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insertMarket, MARKET_ID } from './__tests__/saga-trade-fixture.js';
import { READY_MARKET_LIFECYCLE, principalFor, readyMarket } from './testing.js';
import { TradeService } from './trade-service.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '33333333-3333-4333-8333-333333333333';
const alice = principalFor(ALICE, ['trade:read', 'trade:write']);

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_order_fills_batch_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('everyFillOfOrders (PG-hard)', () => {
  let stop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;

  beforeAll(async () => {
    const admin = await openAdmin();
    stop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 30_000);

  it('reads the caller’s fills of several orders in one read, grouped by order, oldest first', async () => {
    await db.sql`TRUNCATE trade.order_replace_requests, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    const trade = new TradeService(db.sql, { marketLifecycle: READY_MARKET_LIFECYCLE });
    const market = readyMarket(MARKET_ID);
    await insertMarket(db.sql, market);
    const placed = async (id: string, clientOrderId: string) => {
      await db.sql`
        INSERT INTO trade.orders (id, user_id, market_id, side, type, tif, qty, price, status, client_order_id, hold_asset, hold_amount, fee_discount_bps)
        VALUES (${id}, ${ALICE}, ${market.id}, 'buy', 'limit', 'GTC', '1'::numeric, '50'::numeric, 'open', ${clientOrderId}, 'USDT', '50'::numeric, 0)`;
      return { id };
    };
    const a = await placed('a0000000-0000-4000-8000-00000000000a', 'ofb-a');
    const b = await placed('b0000000-0000-4000-8000-00000000000b', 'ofb-b');
    const c = await placed('c0000000-0000-4000-8000-00000000000c', 'ofb-c');

    const insert = (id: string, orderId: string, userId: string, sequence: number, qty: string, quote: string, ts: string) => db.sql`
      INSERT INTO trade.fills (id, order_id, counter_order_id, market_id, user_id, side, liquidity,
        price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence, ts)
      VALUES (${id}, ${orderId}, ${c.id}, ${market.id}, ${userId}, 'buy', 'taker',
        '50'::numeric, ${qty}::numeric, ${quote}::numeric, 'BTC', '0.0001'::numeric, 20, ${sequence}, ${ts}::timestamptz)`;
    await insert('f0000000-0000-4000-8000-000000000002', a.id, ALICE, 2, '0.4', '20', '2026-01-01T00:00:02Z');
    await insert('f0000000-0000-4000-8000-000000000001', a.id, ALICE, 1, '0.6', '30', '2026-01-01T00:00:01Z');
    await insert('f0000000-0000-4000-8000-000000000003', b.id, ALICE, 3, '1', '50', '2026-01-01T00:00:03Z');
    await insert('f0000000-0000-4000-8000-000000000004', a.id, BOB, 4, '9', '450', '2026-01-01T00:00:04Z');

    const got = await trade.everyFillOfOrders(alice, [a.id, b.id, c.id]);
    expect([...got.keys()].sort()).toEqual([a.id, b.id].sort());
    expect(got.get(a.id)!.map((f) => [f.id, f.qty])).toEqual([
      ['f0000000-0000-4000-8000-000000000001', amt('0.6')],
      ['f0000000-0000-4000-8000-000000000002', amt('0.4')],
    ]);
    expect(got.get(b.id)!.map((f) => f.quoteAmount)).toEqual([amt('50')]);
    expect(got.has(c.id)).toBe(false);
    expect((await trade.everyFillOfOrders(alice, [])).size).toBe(0);
  });
});
