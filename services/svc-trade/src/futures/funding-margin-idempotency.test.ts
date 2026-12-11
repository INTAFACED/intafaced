import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sqlFundingMarginApplier, sqlFundingPeriodStore } from './tick-stores.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));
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
      `H8a: svc-trade funding-margin-idempotency is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ALICE = '11111111-1111-4111-8111-111111111111';
const PERIOD = 'BTC/USDT-PERP:2026-08-08T00:00:00.000Z';


describe('funding margin idempotency (Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let applier!: ReturnType<typeof sqlFundingMarginApplier>;

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
    applier = sqlFundingMarginApplier(sql);
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function openPosition(side: 'long' | 'short' = 'long'): Promise<string> {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO trade.positions (
        user_id, market_id, side, status, margin_mode, size, entry_price, leverage,
        margin_initial, margin_current, margin_asset, funding_paid
      ) VALUES (
        ${ALICE}, ${MARKET}, ${side}, 'open', 'isolated', '1', '50000', '5',
        '100', '100', 'USDT', '0'
      )
      RETURNING id
    `;
    return row!.id;
  }

  async function readPosition(id: string) {
    const [row] = await sql<{ margin_current: string; funding_paid: string }[]>`
      SELECT margin_current, funding_paid FROM trade.positions WHERE id = ${id}
    `;
    return row!;
  }

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures',
        '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC Perpetual', now()
      )
    `;
  });



  describe('funding period rate freeze', () => {
    it('keeps the first rate for a period; a second rate is ignored (race-safe insert)', async () => {
      const periods = sqlFundingPeriodStore(sql);
      expect(await periods.peekRate(PERIOD)).toBeNull();
      expect(await periods.freezeRate(PERIOD, '0.0001')).toBe('0.0001');
      expect(await periods.peekRate(PERIOD)).toBe('0.0001');
      expect(await periods.freezeRate(PERIOD, '0.0003')).toBe('0.0001');
      const racing = 'BTC/USDT-PERP:2026-08-08T08:00:00.000Z';
      const got = await Promise.all(['0.0002', '0.0004', '0.0006'].map((r) => periods.freezeRate(racing, r)));
      expect(new Set(got).size).toBe(1);
      const rows = await sql`SELECT rate FROM trade.funding_period_rates WHERE period_id = ${racing}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.rate).toBe(got[0]);
    });
  });
});
