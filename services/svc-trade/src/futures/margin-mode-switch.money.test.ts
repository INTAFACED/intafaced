import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { readIsolatedMarginAggregation } from './margin-mode.js';
import { bootTrade } from '../__tests__/entry.js';
import { envReadsDuring, loadsRefusing } from './testing/module-fence.js';
import { bootHeaders } from './testing/router-caller.js';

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
      `H8a: svc-trade margin-mode-switch is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-08-06T12:00:00.000Z');
const MARKET_A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MARKET_B = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('svc-trade margin-mode switch F2 money', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    if (!db || !sql) throw new Error('H8a: svc-trade margin-mode-switch PG was not opened');
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    await sql`DROP TABLE IF EXISTS trade.margin_mode_switch_audit`;
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES
        (${MARKET_A}, 'BTC/USDT-PERP', 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now()),
        (${MARKET_B}, 'ETH/USDT-PERP', 'ETH', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'ETH perpetual', now())
    `;
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('two isolated SQL rows do not aggregate as one cross book / shared IM', async () => {
    await sql`
        INSERT INTO trade.positions (
          user_id, market_id, side, margin_mode, status,
          size, entry_price, leverage, margin_initial, margin_current, margin_asset, opened_at
        ) VALUES
          (${ALICE}, ${MARKET_A}, 'long', 'isolated', 'open', '1', '50000', 5, '10000', '10000', 'USDT', ${NOW}),
          (${ALICE}, ${MARKET_B}, 'long', 'isolated', 'open', '2', '3000', 5, '25000', '25000', 'USDT', ${NOW})
      `;
    const rows = await sql<{ id: string; margin_mode: string; margin_initial: string }[]>`
        SELECT id, margin_mode, margin_initial::text AS margin_initial
        FROM trade.positions
        WHERE user_id = ${ALICE} AND status = 'open'
        ORDER BY market_id ASC
      `;
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.margin_mode === 'isolated')).toBe(true);
    const agg = readIsolatedMarginAggregation(rows.map((r) => ({ id: r.id, marginMode: r.margin_mode, initialMargin: r.margin_initial })));
    expect(agg.ok).toBe(true);
    if (!agg.ok) return;
    expect(agg.book).toBe('isolated');
    expect(agg.crossBook).toBe(false);
    expect(agg.sharedInitialMargin).toBeNull();
    expect(agg.positions).toHaveLength(2);
    expect(agg.positions.every((p) => p.marginMode === 'isolated')).toBe(true);
    expect(JSON.stringify(agg)).not.toMatch(/35000/);
  });
});

describe('the switch stays a check-then-audit mill on every path: no live host, router or job calls it', () => {
  const SWITCH = ['checkMarginModeSwitch', 'attemptMarginModeSwitch', 'readIsolatedMarginAggregation', 'auditSwitchAttempt'];

  it('owner numbers not invented — no new bps/haircut constants copied into jobs/index', async () => {
    const mill = await import('./margin-mode.js');
    expect(Object.entries(mill).filter(([, value]) => typeof value === 'number' || typeof value === 'bigint')).toEqual([]);
    expect(Object.keys(mill).filter((name) => /haircut|bps/i.test(name))).toEqual([]);
    const jobs = await loadsRefusing('futures/futures-jobs.ts', ['futures/margin-mode.ts']);
    expect(jobs.reached).toEqual([]);
    expect(jobs.error).toBeNull();
    expect(jobs.notInForce).toEqual([]);
    const boot = await envReadsDuring(['TRADE_COLLATERAL_HAIRCUT_BPS'], () =>
      bootTrade(
        {},
        {
          spy: {
            'futures/margin-mode.js': SWITCH,
            'futures/position-mode.js': ['withPositionModeOpen'],
            'futures/collateral-haircut.js': ['withCollateralHaircutOpen'],
          },
        },
      ),
    );
    try {
      for (const name of SWITCH) expect(boot.result.calls[name] ?? [], name).toEqual([]);
      expect(boot.result.calls.withCollateralHaircutOpen).toEqual([[boot.result.results.withPositionModeOpen![0]]]);
      expect(boot.writes).toEqual([]);
      const readers = boot.reads.filter((r) => r.file !== '__tests__/entry.ts' && !r.file.includes('/node_modules/'));
      expect(readers.filter((r) => !r.file.startsWith('futures/collateral-haircut'))).toEqual([]);
      const res = await boot.result.request('/api/v1/positions/margin-mode', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bootHeaders() },
        body: JSON.stringify({ symbol: 'BTC/USDT-PERP', marginMode: 'cross' }),
      });
      expect(res.status).toBe(501);
      expect((boot.result.calls.attemptMarginModeSwitch ?? []).length).toBeLessThanOrEqual(1);
      expect(boot.result.calls.readIsolatedMarginAggregation ?? []).toEqual([]);
      expect(boot.result.calls.auditSwitchAttempt ?? []).toEqual([]);
    } finally {
      await boot.result.close();
    }
  }, 120_000);
});
