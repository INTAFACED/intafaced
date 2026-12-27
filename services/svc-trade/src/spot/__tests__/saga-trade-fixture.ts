import { testPostgres } from '@intafaced/db/test-postgres';
import type { TestDatabase } from '@intafaced/db';
import { formatAmount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { invalidateFeeScheduleCache } from '../fee-schedule-store.js';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { readyMarket } from '../testing.js';
import type { Market } from '../types.js';

export const SECRET = 'svc-trade-test-secret-0123456789';
export const ALICE = '11111111-1111-4111-8111-111111111111';
export const BOB = '22222222-2222-4222-8222-222222222222';
export const MARKET_ID = '77777777-7777-4777-8777-777777777777';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_saga_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

export async function openTradeDatabase(): Promise<{ db: TestDatabase; stop: () => Promise<void> }> {
  const admin = await openAdmin();
  const db = await createTradeDatabase(admin.url);
  return { db, stop: admin.stop };
}

/**
 * Empties every table of the schema but `order_events`, which refuses a TRUNCATE. It names only a table
 * that has pages or whose sequence has counted: the others are as new, and there are too many to empty before every test.
 */
export async function truncateTradeExceptOrderEvents(sql: Sql): Promise<void> {
  const tables = await sql<Array<{ tablename: string }>>`
    SELECT c.relname AS tablename FROM pg_class c
    WHERE c.relnamespace = 'trade'::regnamespace AND c.relkind = 'r' AND c.relname <> 'order_events'
      AND (pg_relation_size(c.oid) > 0 OR EXISTS (
        SELECT 1 FROM pg_depend d JOIN pg_sequence s ON s.seqrelid = d.objid
        WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass AND d.refobjid = c.oid
          AND pg_sequence_last_value(s.seqrelid) IS NOT NULL))
  `;
  if (tables.length > 0) {
    const list = tables.map((table) => `"trade"."${table.tablename}"`).join(', ');
    await sql.unsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
  }
  invalidateFeeScheduleCache(sql);
}

export async function resetAndListMarket(db: TestDatabase): Promise<Market> {
  await truncateTradeExceptOrderEvents(db.sql);
  const market = readyMarket(MARKET_ID);
  await insertMarket(db.sql, market);
  return market;
}

export async function insertMarket(sql: Sql, market: Market): Promise<void> {
  await sql`
    INSERT INTO trade.markets (id, symbol, display_name, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, max_qty, min_notional,
      maker_bps, taker_bps, status, listed_at, asset_class, schedule, paper)
    VALUES (${market.id}, ${market.symbol}, ${market.displayName ?? market.symbol}, ${market.baseAsset}, ${market.quoteAsset}, ${market.kind},
      ${formatAmount(market.tickSize)}, ${formatAmount(market.lotSize)}, ${formatAmount(market.minQty)},
      ${market.maxQty === null ? null : formatAmount(market.maxQty)}, ${formatAmount(market.minNotional)},
      ${market.makerBps}, ${market.takerBps}, ${market.status}, ${market.listedAt ?? (market.status === 'active' ? new Date() : null)}, ${market.assetClass}, ${market.schedule}, ${market.paper})
  `;
}
