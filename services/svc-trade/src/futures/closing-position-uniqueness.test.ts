import { PositionService } from '../controls/test-admission.js';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes, userAvailable } from '@intafaced/ledger-client';

import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { sqlFundingPositionLoader, sqlLiquidationPositionLoader } from './position-loaders.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-08-08T12:00:00.000Z');
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-trade closing-position-uniqueness is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('closing positions and the open-unique index', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

  let ledger: MemoryLedger;
  let marks: ReturnType<typeof memoryMarkBook>;
  let service: PositionService;

  const feed = (price: string) => marks.set({ marketId: MARKET, price, quality: 'mid', asOfMs: NOW.getTime() });
  const dark = () => marks.clear(MARKET);

  const available_ = async () => formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount);

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    marks = memoryMarkBook();
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures',
        '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now()
      )
    `;
    await ledger.post(
      recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100000'), rail: 'test', railRef: `fund-${randomUUID()}` }),
    );
    service = new PositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus: null,
      now: () => NOW,
    });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  let openSeq = 0;
  const openLong = () =>
    service.open({
      clientOpenId: `t-open-closing-position-uniqueness.test-${++openSeq}`,
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });

  it('open → dark-feed freeze → open again: a second position on the same market and side is ALLOWED', async () => {
    feed('50000');
    const first = await openLong();
    expect(first.status).toBe('open');

    dark();
    const frozen = await service.close(ALICE, first.id!);
    expect(frozen.status).toBe('closing');
    expect(frozen.closingReason).toBe('trade.mark_missing');

    feed('50000');
    const second = await openLong();
    expect(second.status).toBe('open');
    expect(second.id).not.toBe(first.id);

    const live = await service.listOpen(ALICE);
    expect(live.map((p) => p.status).sort()).toEqual(['closing', 'open']);
  });

  it('the second position funds its own margin — no double count', async () => {
    feed('50000');
    const first = await openLong();
    expect(await available_()).toBe('95000');

    dark();
    await service.close(ALICE, first.id!);
    expect(await available_()).toBe('95000');

    feed('50000');
    await openLong();
    expect(await available_()).toBe('90000');
  });

  it('the liquidation scan never sees the frozen row, even beside a live one', async () => {
    feed('50000');
    const first = await openLong();
    dark();
    await service.close(ALICE, first.id!);
    feed('50000');
    const second = await openLong();

    const scanned = await sqlLiquidationPositionLoader(sql).listOpen();
    expect(scanned.map((p) => p.positionId)).toEqual([second.id]);
  });

  it('the funding loader never sees the frozen row, even beside a live one', async () => {
    feed('50000');
    const first = await openLong();
    dark();
    await service.close(ALICE, first.id!);
    feed('50000');
    const second = await openLong();

    const funded = await sqlFundingPositionLoader(sql).listOpenForMarket(MARKET);
    expect(funded.map((p) => p.positionId)).toEqual([second.id]);
  });

  it('two OPEN rows on the same (user, market, side, margin_mode) are still refused by the database', async () => {
    feed('50000');
    await openLong();

    const second = sql`
      INSERT INTO trade.positions (
        user_id, market_id, side, margin_mode, status,
        size, entry_price, leverage, margin_initial, margin_current, margin_asset, opened_at
      ) VALUES (
        ${ALICE}, ${MARKET}, 'long', 'isolated', 'open',
        '1', '50000', 10, '5000', '5000', 'USDT', now()
      )
    `;
    await expect(second).rejects.toMatchObject({
      code: '23505',
      constraint_name: 'positions_open_unique_idx',
    });
  });

  it('the index carries its decision in the schema, not only in a migration file', async () => {
    const [row] = await sql<{ comment: string | null }[]>`
      SELECT obj_description(c.oid, 'pg_class') AS comment
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'trade' AND c.relname = 'positions_open_unique_idx'
    `;
    expect(row?.comment).toBeTruthy();
    expect(row!.comment).toContain('2026-08-07');
    expect(row!.comment).toContain('closing');
  });
});
