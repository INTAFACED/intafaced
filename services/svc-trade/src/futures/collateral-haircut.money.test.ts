import { PositionService, layeredPositionService } from '../controls/test-admission.js';
/**
 * CARD F8 money proof — collateral haircuts (PTX-M08-R03 PTX-M08-R11).
 *
 * Hitch: installCollateralHaircut wraps open before futuresMarginLock.
 * Haircuts are OWNER. Yield/staked refuse. Posted margin is not a loan.
 * Not a redo of F7/#3767 or F1/#3727. router.ts / margin-mode.ts not recut.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run `createTestDatabase`, not shared table mutations).
 * Local without that env starts Testcontainers `postgres:16-alpine`. Docker/PG
 * down is a failed suite, not a green skip.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { memoryMarkBook } from './mark-source.js';
import { type OpenPositionInput } from './position-service.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { HAIRCUT_UNSET, checkPostedMarginCollateral, withCollateralHaircutOpen } from './collateral-haircut.js';
import { tradeLedgerOver } from '../trade-ledger.js';

// The layers this file used to get installed on import, applied here in the same order (garden/no-runtime-swap).
const LayeredPositionService = layeredPositionService(withCollateralHaircutOpen);

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-09-03T00:00:00.000Z');
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));
const CREDIT_KEYS = ['TRADE_MAX_ORDER', 'TRADE_MAX_POSITION', 'TRADE_MAX_LOSS'] as const;
const H8A_IMAGE = 'postgres:16-alpine';

function setCreditEnv(): void {
  // Whole quote units (#4725 compares them): roomy enough for a 1 BTC open at 50,000.
  process.env.TRADE_MAX_ORDER = '1000000';
  process.env.TRADE_MAX_POSITION = '5000000';
  process.env.TRADE_MAX_LOSS = '100000';
}

function clearHaircutEnv(): void {
  delete process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
}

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
      `H8a: svc-trade collateral-haircut is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('collateral haircut mill (hermetic)', () => {
  it('blank haircut refuses and does not invent 0 or 10; a published 0 is the owner zero', () => {
    delete process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
    expect(checkPostedMarginCollateral({ haircutBps: '' })).toMatchObject({ ok: false, code: HAIRCUT_UNSET });
    expect(checkPostedMarginCollateral({ haircutBps: 'abc' })).toMatchObject({ ok: false, code: HAIRCUT_UNSET });
    expect(checkPostedMarginCollateral({ haircutBps: '-1' })).toMatchObject({ ok: false, code: HAIRCUT_UNSET });
    expect(checkPostedMarginCollateral({ collateralClass: 'cash' })).toMatchObject({ ok: false, code: HAIRCUT_UNSET });
    expect(checkPostedMarginCollateral({ haircutBps: '0' })).toMatchObject({ ok: true, haircutBps: 0 });
  });
});

describe('svc-trade collateral haircut F8 money', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let positions: PositionService;
  let marks: ReturnType<typeof memoryMarkBook>;

  const lockPosts = () => ledger.journal().filter((tx) => tx.reason === 'futures.margin.lock');

  async function open(extra: Record<string, unknown> = {}) {
    const input = {
      clientOpenId: String(extra.clientOpenId ?? 'f8-open'),
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long' as const,
      size: amt('1'),
      leverage: amt('10'),
      positionMode: 'one_way',
      ...extra,
    };
    return positions.open(input as OpenPositionInput);
  }

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    clearHaircutEnv();
    setCreditEnv();
    for (const key of CREDIT_KEYS) expect(process.env[key]).toBeTruthy();
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-trade');
    marks = memoryMarkBook();
    positions = new LayeredPositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
    marks.set({ marketId: MARKET, price: '50000', quality: 'mid', asOfMs: NOW.getTime() });
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET},
        'BTC/USDT-PERP',
        'BTC',
        'USDT',
        'futures',
        '0.01',
        '0.0001',
        '0.0001',
        '1',
        10,
        20,
        'active',
        'BTC perpetual',
        now()
      )
    `;
    await ledger.post(
      recipes.deposit({
        userId: ALICE,
        assetId: 'USDT',
        amount: amt('100000'),
        rail: 'test',
        railRef: `f8-${Math.random()}`,
      }),
    );
  });

  afterAll(async () => {
    clearHaircutEnv();
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('invalid or blank haircut refuses before futuresMarginLock', async () => {
    await expect(open({ clientOpenId: 'f8-bad-cut', haircutBps: 'nope' })).rejects.toMatchObject({
      name: 'FuturesError',
      code: HAIRCUT_UNSET,
    });
    await expect(open({ clientOpenId: 'f8-blank', collateralClass: 'cash' })).rejects.toMatchObject({
      name: 'FuturesError',
      code: HAIRCUT_UNSET,
    });
    expect(lockPosts()).toHaveLength(0);
    expect(await sql`SELECT id FROM trade.positions`).toHaveLength(0);
  });
});
