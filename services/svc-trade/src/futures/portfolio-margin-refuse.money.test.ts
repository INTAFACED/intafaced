import { PositionService } from '../controls/test-admission.js';
/**
 * CARD F1 money proof — portfolio / cross refuse before IM hold.
 *
 * Hitch (`checkMarginModeForFuturesOpen` before `recipes.futuresMarginLock`) is
 * already on origin/main `position-service.ts`. This file does not recut that
 * host, `router.ts`, `trade-service.ts`, or `types.ts`. Mill string codes stay
 * mill string codes — FuturesError carries them without a TradeErrorCode add.
 *
 * Isolated remains the live IM product. Cross / multi-collateral / PM stay
 * named refuses. Owner portfolio scenarios stay unset even given an env blob.
 * ORE is not this card.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes, userAvailable } from '@intafaced/ledger-client';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadsRefusing, srcFile } from './testing/module-fence.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import {
  CROSS_MARGIN_UNSUPPORTED,
  MARGIN_PRODUCTS_2X2,
  PORTFOLIO_MARGIN_UNSET,
  checkMarginModeForFuturesOpen,
  ownerPortfolioScenarioSet,
} from './margin-mode.js';
import { memoryMarkBook } from './mark-source.js';
import { FuturesError, type OpenPositionInput } from './position-service.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { doorHeaders, privateRestDoor, tradeRouterPaths } from './testing/doors.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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
      `H8a: svc-trade portfolio-margin-refuse is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-08-06T12:00:00.000Z');
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));

describe('portfolio-margin refuse hitch (source)', () => {
  it('router.ts has no margin-mode recut', () => {
    // No tRPC procedure switches, previews or aggregates a margin mode, or offers portfolio margin.
    expect(
      tradeRouterPaths().filter((path) => /marginMode|MarginMode|margin_mode|portfolio_?[mM]argin|PortfolioMargin|2x2/.test(path)),
    ).toEqual([]);
  });

  it('POST /positions/margin-mode stays 501 — isolated-at-open only', async () => {
    const app = await privateRestDoor();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/positions/margin-mode',
      headers: doorHeaders(),
      payload: { symbol: 'BTC/USDT-PERP', marginMode: 'portfolio' },
    });
    await app.close();
    expect(res.statusCode).toBe(501);
    expect(res.json()).toMatchObject({ code: 'NotSupported', intafacedCode: 'trade.margin_mode_unsupported' });
  });

  it('names all four segregation × calculation combinations', () => {
    expect(MARGIN_PRODUCTS_2X2).toHaveLength(4);
    const cells = MARGIN_PRODUCTS_2X2.map((p) => `${p.segregation}×${p.calculation}`).sort();
    expect(cells).toEqual(['cross_collateral×portfolio', 'cross_collateral×standard', 'segregated×portfolio', 'segregated×standard']);
    expect(MARGIN_PRODUCTS_2X2.find((p) => p.segregation === 'segregated' && p.calculation === 'standard')?.namedMode).toBe('isolated');
    expect(MARGIN_PRODUCTS_2X2.find((p) => p.segregation === 'cross_collateral' && p.calculation === 'standard')?.namedMode).toBe('cross');
    expect(MARGIN_PRODUCTS_2X2.filter((p) => p.calculation === 'portfolio').map((p) => p.namedMode)).toEqual(['portfolio', 'portfolio']);
  });

  it('ownerPortfolioScenarioSet stays false even with a fake env blob', () => {
    expect(ownerPortfolioScenarioSet()).toBe(false);
    expect(
      ownerPortfolioScenarioSet({
        TRADE_FUTURES_PORTFOLIO_SCENARIO: '{"shocks":[{"spot":"-0.15"}]}',
        TRADE_FUTURES_PORTFOLIO_ENABLED: 'true',
      }),
    ).toBe(false);
    expect(checkMarginModeForFuturesOpen('isolated')).toEqual({ ok: true });
    expect(checkMarginModeForFuturesOpen(undefined)).toEqual({ ok: true });
    expect(checkMarginModeForFuturesOpen('cross')).toMatchObject({ ok: false, code: CROSS_MARGIN_UNSUPPORTED });
    expect(checkMarginModeForFuturesOpen('portfolio')).toMatchObject({ ok: false, code: PORTFOLIO_MARGIN_UNSET });
  });
});

describe('H8a money suite is not skip-green', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('svc-trade portfolio-margin-refuse (H8a PG-hard)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('svc-trade portfolio-margin F1 money', () => {
    let ledger: MemoryLedger;
    let bus: MemoryEventBus;
    let positions: PositionService;
    let marks: ReturnType<typeof memoryMarkBook>;

    function feed(price: string, quality: 'index' | 'mid' | 'last' = 'mid', at: Date = NOW) {
      marks.set({ marketId: MARKET, price, quality, asOfMs: at.getTime() });
    }

    function build() {
      return new PositionService(sql, tradeLedgerOver(ledger), {
        marks: marks.source(),
        profitSource: profitSourceFromConfig(PROFIT_SOURCE),
        maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
        bus,
        now: () => NOW,
      });
    }

    const lockPosts = () => ledger.journal().filter((tx) => tx.reason === 'futures.margin.lock');
    const avail = async () => formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount);

    async function open(marginMode?: string, clientOpenId = `f1-${marginMode ?? 'omit'}`) {
      const input = {
        clientOpenId,
        userId: ALICE,
        symbol: 'BTC/USDT-PERP',
        side: 'long' as const,
        size: amt('1'),
        leverage: amt('10'),
        ...(marginMode !== undefined ? { marginMode } : {}),
      };
      return positions.open(input as OpenPositionInput);
    }

    beforeEach(async () => {
      await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
      ledger = new MemoryLedger();
      bus = new MemoryEventBus('svc-trade');
      marks = memoryMarkBook();
      positions = build();
      feed('50000');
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
          railRef: `f1-${Math.random()}`,
        }),
      );
    });

    it('isolated open is admitted and posts futures.margin.lock', async () => {
      const pos = await open('isolated', 'f1-isolated-ok');
      expect(pos.contracts).toBe('1');
      expect(pos.side).toBe('long');
      expect(lockPosts()).toHaveLength(1);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(1);
      expect(await avail()).not.toBe('100000');
    });

    it('omitted marginMode is isolated-at-open and still locks', async () => {
      const pos = await open(undefined, 'f1-omit-ok');
      expect(pos.contracts).toBe('1');
      expect(lockPosts()).toHaveLength(1);
    });

    it('cross refuses trade.cross_margin_unsupported with zero lock posts', async () => {
      await expect(open('cross', 'f1-cross-refuse')).rejects.toMatchObject({
        name: 'FuturesError',
        code: CROSS_MARGIN_UNSUPPORTED,
        status: 400,
      });
      expect(lockPosts()).toHaveLength(0);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(0);
      expect(await avail()).toBe('100000');
      expect(ledger.journal().every((tx) => tx.reason !== 'futures.margin.lock')).toBe(true);
    });

    it('portfolio refuses trade.portfolio_margin_unset with zero lock posts', async () => {
      await expect(open('portfolio', 'f1-portfolio-refuse')).rejects.toMatchObject({
        name: 'FuturesError',
        code: PORTFOLIO_MARGIN_UNSET,
        status: 400,
      });
      expect(lockPosts()).toHaveLength(0);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(0);
      expect(await avail()).toBe('100000');
    });

    it('open path calls checkMarginModeForFuturesOpen before futuresMarginLock', async () => {
      // Every mode the check refuses is refused by open with the check's own code, before any lock or row.
      for (const mode of ['cross', 'portfolio', 'cash', 'bogus']) {
        const check = checkMarginModeForFuturesOpen(mode);
        expect(check.ok, mode).toBe(false);
        await expect(open(mode, `f1-order-${mode}`), mode).rejects.toMatchObject({ code: check.ok ? '' : check.code });
        expect(lockPosts(), mode).toHaveLength(0);
        expect(await sql`SELECT id FROM trade.positions`, mode).toHaveLength(0);
      }
      expect(await avail()).toBe('100000');
      // The mode the check admits reaches the lock.
      expect(checkMarginModeForFuturesOpen('isolated')).toEqual({ ok: true });
      await open('isolated', 'f1-order-isolated');
      expect(lockPosts()).toHaveLength(1);
    });

    it('FuturesError carries mill string codes — no TradeErrorCode add', () => {
      const err = new FuturesError('portfolio unset', PORTFOLIO_MARGIN_UNSET, 400);
      expect(err.code).toBe('trade.portfolio_margin_unset');
      expect(err).toBeInstanceOf(Error);
    });
  });
});

describe('margin mode is chosen at open only, on every door', () => {
  it('router.ts has no margin-mode recut: it cannot reach the margin-mode mill', async () => {
    // margin-mode.ts refused; the three modules that use it on their own doors stood in.
    const fence = await loadsRefusing(
      'router.ts',
      ['futures/margin-mode.ts'],
      ['futures/position-service.ts', 'futures/matched-orders.ts', 'private-rest.ts'],
    );
    expect(fence.reached).toEqual([]);
    expect(fence.error).toBeNull();
    expect(fence.notInForce).toEqual([]);
  });

  it('POST /positions/margin-mode stays 501 for every mode, and the private REST door refuses to mount unless the arm is 501', async () => {
    const app = await privateRestDoor();
    for (const marginMode of ['portfolio', 'cross', 'isolated', 'cash', 'bogus', undefined]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/positions/margin-mode',
        headers: doorHeaders(),
        payload: { symbol: 'BTC/USDT-PERP', ...(marginMode ? { marginMode } : {}) },
      });
      expect(res.statusCode, String(marginMode)).toBe(501);
      expect(res.json(), String(marginMode)).toMatchObject({ code: 'NotSupported', intafacedCode: 'trade.margin_mode_unsupported' });
    }
    await app.close();
    // The door mounts only while the published setMarginMode arm is 501 NotSupported: any other arm stops it.
    for (const arm of [{ httpStatus: 200, ccxtCode: 'NotSupported' }, { httpStatus: 501, ccxtCode: 'BadRequest' }, null]) {
      vi.resetModules();
      vi.doMock(srcFile('ccxt-capability-matrix.ts'), async (importOriginal) => {
        const real = await importOriginal<typeof import('../ccxt-capability-matrix.js')>();
        return {
          ...real,
          refuseArmById: (id: string) =>
            id === 'setMarginMode' ? (arm ? { ...real.refuseArmById(id)!, ...arm } : null) : real.refuseArmById(id),
        };
      });
      try {
        const { registerPrivateRest } = await import('../private-rest.js');
        expect(
          () =>
            registerPrivateRest(Fastify(), { edgeSecret: 'dev-only-arm-check-edge-secret-0123456789', serviceName: 'svc-trade' } as never),
          JSON.stringify(arm),
        ).toThrow(/setMarginMode must stay 501 NotSupported/);
      } finally {
        vi.doUnmock(srcFile('ccxt-capability-matrix.ts'));
        vi.resetModules();
      }
    }
  });
});
