import { PositionService, layeredPositionService } from '../controls/test-admission.js';
/**
 * CARD F6 money proof — hedge / one-way position mode (PTX-M10-R07).
 *
 * Hitch: installPositionMode wraps open/place before futuresMarginLock / orderHold.
 * Live boot: ledger-client.ts loads the mill next to F5. No flatten. matching/
 * and router.ts not recut. Not a redo of F5/#3742.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes, userAvailable } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { memoryMarkBook } from './mark-source.js';
import { type OpenPositionInput } from './position-service.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import {
  POSITION_MODE_MIGRATION_BLOCKED,
  POSITION_MODE_UNSET,
  POSITION_MODE_UNSUPPORTED,
  POSITION_SIDE_UNSUPPORTED,
  checkOrderSideForPositionMode,
  checkPositionMode,
  checkPositionModeMigration,
  withPositionModeOpen,
  withPositionModePlace,
} from './position-mode.js';
import { principalFor } from '../spot/testing.js';
import { bootTrade } from '../__tests__/entry.js';
import { loadsRefusing, recordingBase } from './testing/module-fence.js';
import { tradeRouterPaths } from './testing/doors.js';
import { tradeLedgerOver } from '../trade-ledger.js';

// The layers this file used to get installed on import, applied here in the same order (garden/no-runtime-swap).
const LayeredPositionService = layeredPositionService(withPositionModeOpen);

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
// The engine is the Rust crate (crates/svc-matching): its module and test files are named in snake case.
const matchingRoot = join(here, '..', '..', '..', '..', 'crates', 'svc-matching');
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
      `H8a: svc-trade position-mode is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-09-03T00:00:00.000Z');
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));
// Whole quote units (#4725 compares them): roomy enough for a 1 BTC open at 50,000.
const OWNER_PUBLISHED_F5 = { maxOrder: '1000000', maxPosition: '5000000', maxLoss: '100000' } as const;

function setCreditEnv(): void {
  process.env.TRADE_MAX_ORDER = OWNER_PUBLISHED_F5.maxOrder;
  process.env.TRADE_MAX_POSITION = OWNER_PUBLISHED_F5.maxPosition;
  process.env.TRADE_MAX_LOSS = OWNER_PUBLISHED_F5.maxLoss;
}

type LayerDoor = new () => Record<string, (...a: unknown[]) => Promise<unknown>>;

/** Members a position-mode layer may ask its base for: the money door it wraps, and the reads and the one write it needs. */
const OPEN_MEMBERS = ['open', 'readAccountMode', 'writeAccountMode'];
const PLACE_MEMBERS = ['placeOrder', 'placeCopyMirror', 'marketById', 'marketBySymbol'];

function openLayer(stored: 'one_way' | 'hedge' | null) {
  const base = recordingBase({
    open: async () => 'opened',
    readAccountMode: async () => ({ mode: stored }),
    writeAccountMode: async () => ({ mode: 'one_way' }),
  });
  const Layered: LayerDoor = withPositionModeOpen(base.Base as never) as never;
  return { door: new Layered(), touched: base.touched, Layered };
}

function placeLayer(kind: 'futures' | 'spot') {
  const base = recordingBase({
    placeOrder: async () => 'placed',
    placeCopyMirror: async () => 'mirrored',
    marketById: async () => ({ id: MARKET, kind }),
    marketBySymbol: async () => ({ id: MARKET, kind }),
  });
  const Layered: LayerDoor = withPositionModePlace(base.Base as never) as never;
  return { door: new Layered(), touched: base.touched, Layered };
}

const refusal = (run: Promise<unknown>) =>
  run.then(
    () => null,
    (err: { code?: string; message?: string }) => err,
  );

describe('position-mode layers — no flatten, refuse before the money door', () => {
  it('position-mode.ts has no flatten and refuses unset', async () => {
    // Each layer adds only its own doors.
    expect(Object.getOwnPropertyNames(openLayer(null).Layered.prototype).sort()).toEqual(['constructor', 'open']);
    expect(Object.getOwnPropertyNames(placeLayer('futures').Layered.prototype).sort()).toEqual([
      'constructor',
      'placeCopyMirror',
      'placeOrder',
    ]);
    const prev = process.env.TRADE_FUTURES_MATCHING_ENABLED;
    delete process.env.TRADE_FUTURES_MATCHING_ENABLED;
    try {
      // OPEN. A mode or a side that is refused never reaches the base's open (the lock), nor any close or cancel.
      for (const [input, code] of [
        [{ positionMode: 'dual', side: 'long' }, POSITION_MODE_UNSUPPORTED],
        [{ positionMode: 'hedge', side: 'long' }, POSITION_SIDE_UNSUPPORTED],
        [{ reduceOnly: true, positionMode: 'dual', side: 'short' }, POSITION_MODE_UNSUPPORTED],
        [{ positionMode: 'one_way', side: '' }, POSITION_SIDE_UNSUPPORTED],
      ] as const) {
        const { door, touched } = openLayer(null);
        const err = await refusal(door.open!({ userId: ALICE, clientOpenId: 'pm-refuse', ...input }));
        expect(err?.code, JSON.stringify(input)).toBe(code);
        expect(
          touched.filter((m) => m === 'open'),
          JSON.stringify(input),
        ).toEqual([]);
        expect(
          touched.every((m) => OPEN_MEMBERS.includes(m)),
          JSON.stringify(touched),
        ).toBe(true);
      }
      // An admitted open reaches the base's open once, and the only other things touched are the account-mode read and,
      // for a first open with nothing stored, the write of one_way.
      for (const [stored, input] of [
        [null, { side: 'long' }],
        ['one_way', { side: 'long' }],
        [null, { positionMode: 'one_way', side: 'short' }],
        [null, { reduceOnly: true, side: 'short' }],
      ] as const) {
        const { door, touched } = openLayer(stored);
        expect(await door.open!({ userId: ALICE, clientOpenId: 'pm-admit', ...input })).toBe('opened');
        expect(touched.filter((m) => m === 'open')).toEqual(['open']);
        expect(
          touched.every((m) => OPEN_MEMBERS.includes(m)),
          JSON.stringify(touched),
        ).toBe(true);
      }
      // PLACE. A futures order with no or an unknown mode refuses before the hold; a spot order without a mode is untouched.
      for (const [input, code] of [
        [{ marketId: MARKET, side: 'buy' }, POSITION_MODE_UNSET],
        [{ marketId: MARKET, side: 'buy', positionMode: 'dual' }, POSITION_MODE_UNSUPPORTED],
        [{ symbol: 'BTC/USDT-PERP', side: 'buy', positionMode: 'hedge' }, POSITION_SIDE_UNSUPPORTED],
      ] as const) {
        const { door, touched } = placeLayer('futures');
        const err = await refusal(door.placeOrder!(principalFor(ALICE), input));
        expect(err?.code, JSON.stringify(input)).toBe(code);
        expect(
          touched.filter((m) => m === 'placeOrder'),
          JSON.stringify(input),
        ).toEqual([]);
        expect(
          touched.every((m) => PLACE_MEMBERS.includes(m)),
          JSON.stringify(touched),
        ).toBe(true);
      }
      for (const [kind, input] of [
        ['futures', { marketId: MARKET, side: 'buy', positionMode: 'one_way' }],
        ['spot', { marketId: MARKET, side: 'buy' }],
      ] as const) {
        const { door, touched } = placeLayer(kind);
        expect(await door.placeOrder!(principalFor(ALICE), input)).toBe('placed');
        expect(touched.filter((m) => m === 'placeOrder')).toEqual(['placeOrder']);
        expect(
          touched.every((m) => PLACE_MEMBERS.includes(m)),
          JSON.stringify(touched),
        ).toBe(true);
      }
    } finally {
      if (prev === undefined) delete process.env.TRADE_FUTURES_MATCHING_ENABLED;
      else process.env.TRADE_FUTURES_MATCHING_ENABLED = prev;
    }
    // A switch with anything open refuses by name rather than flattening it.
    expect(checkPositionModeMigration({ from: 'one_way', to: 'hedge', openOrderCount: 1, openPositionCount: 0 })).toMatchObject({
      ok: false,
      code: POSITION_MODE_MIGRATION_BLOCKED,
      reason: expect.stringMatching(/will not invent a flatten/),
    });
    // The mill cannot reach the close planner (planClose): it loads with it refused.
    const fence = await loadsRefusing(
      'futures/position-mode.ts',
      ['futures/close-planner.ts'],
      ['spot/trade-service.ts', 'futures/position-service.ts'],
    );
    expect(fence.reached).toEqual([]);
    expect(fence.error).toBeNull();
    expect(fence.notInForce).toEqual([]);
  });

  it('router.ts / matching / position-service.ts / trade-service.ts not recut; index.ts applies the layers', async () => {
    // None of the three can reach the layers: each loads with position-mode.ts refused.
    for (const entry of ['router.ts', 'spot/trade-service.ts', 'futures/position-service.ts']) {
      const fence = await loadsRefusing(entry, ['futures/position-mode.ts']);
      expect(fence.reached, entry).toEqual([]);
      expect(fence.error, entry).toBeNull();
      expect(fence.notInForce, entry).toEqual([]);
    }
    // No tRPC door names a position mode.
    expect(tradeRouterPaths().filter((path) => /position.?mode/i.test(path))).toEqual([]);
    // The matching engine has no position-mode module (it is the Rust crate; its file names are listed, not read).
    const matchingFiles = readdirSync(join(matchingRoot, 'src'), { recursive: true, encoding: 'utf8' }) as string[];
    expect(matchingFiles.length).toBeGreaterThan(0);
    expect(matchingFiles.some((f) => f.includes('position-mode') || f.includes('position_mode'))).toBe(false);
    // The live boot applies both layers, each over the class the previous layer made.
    const booted = await bootTrade(
      {},
      {
        spy: {
          'futures/pretrade-credit.js': ['withPreTradeCreditPlace', 'withPreTradeCreditOpen'],
          'futures/position-mode.js': ['withPositionModePlace', 'withPositionModeOpen'],
        },
      },
    );
    try {
      expect(booted.calls.withPositionModePlace).toHaveLength(1);
      expect(booted.calls.withPositionModeOpen).toHaveLength(1);
      expect(booted.calls.withPositionModeOpen![0]![0]).toBe(booted.results.withPreTradeCreditOpen![0]);
    } finally {
      await booted.close();
    }
  }, 120_000);

  it('live boot applies it next to F5; F5 mill not recut', async () => {
    const booted = await bootTrade(
      {},
      {
        spy: {
          'ledger-client.js': ['createLedgerClient'],
          'futures/pretrade-credit.js': ['withPreTradeCreditPlace', 'installPreTradeCredit'],
          'futures/position-mode.js': ['withPositionModePlace'],
        },
      },
    );
    try {
      // The boot loads ledger-client.ts, which installs F5, and lays F6 directly over F5's place layer.
      expect(booted.calls.createLedgerClient?.length).toBeGreaterThan(0);
      expect(booted.calls.installPreTradeCredit?.length).toBeGreaterThan(0);
      expect(booted.calls.withPositionModePlace![0]![0]).toBe(booted.results.withPreTradeCreditPlace![0]);
    } finally {
      await booted.close();
    }
    // F5 cannot reach F6: pretrade-credit.ts loads with position-mode.ts refused.
    const f5 = await loadsRefusing('futures/pretrade-credit.ts', ['futures/position-mode.ts']);
    expect(f5.reached).toEqual([]);
    expect(f5.error).toBeNull();
  }, 120_000);
});

describe('position-mode mill (hermetic)', () => {
  it('unset / blank refuse; unknown is unsupported', () => {
    expect(checkPositionMode(undefined)).toMatchObject({ ok: false, code: POSITION_MODE_UNSET });
    expect(checkPositionMode(null)).toMatchObject({ ok: false, code: POSITION_MODE_UNSET });
    expect(checkPositionMode('')).toMatchObject({ ok: false, code: POSITION_MODE_UNSET });
    expect(checkPositionMode('dual')).toMatchObject({ ok: false, code: POSITION_MODE_UNSUPPORTED });
    expect(checkPositionMode('one_way')).toEqual({ ok: true, mode: 'one_way' });
    expect(checkPositionMode('hedge')).toEqual({ ok: true, mode: 'hedge' });
  });

  it('migration with open orders or positions refuses; mill does not flatten', () => {
    expect(
      checkPositionModeMigration({
        from: 'one_way',
        to: 'hedge',
        openOrderCount: 1,
        openPositionCount: 0,
      }),
    ).toMatchObject({ ok: false, code: POSITION_MODE_MIGRATION_BLOCKED });
    expect(
      checkPositionModeMigration({
        from: 'hedge',
        to: 'one_way',
        openOrderCount: 0,
        openPositionCount: 2,
      }),
    ).toMatchObject({ ok: false, code: POSITION_MODE_MIGRATION_BLOCKED });
    expect(
      checkPositionModeMigration({
        from: 'one_way',
        to: undefined,
        openOrderCount: 0,
        openPositionCount: 0,
      }),
    ).toMatchObject({ ok: false, code: POSITION_MODE_UNSET });
    expect(
      checkPositionModeMigration({
        from: 'one_way',
        to: 'hedge',
        openOrderCount: 0,
        openPositionCount: 0,
      }),
    ).toEqual({ ok: true, mode: 'hedge' });
  });

  it('order-side: hedge requires positionSide; one_way omitted or matching net', () => {
    expect(checkOrderSideForPositionMode({ mode: 'hedge', side: 'buy' })).toMatchObject({
      ok: false,
      code: POSITION_SIDE_UNSUPPORTED,
    });
    expect(checkOrderSideForPositionMode({ mode: 'hedge', side: 'buy', positionSide: 'long' })).toEqual({
      ok: true,
      mode: 'hedge',
    });
    expect(checkOrderSideForPositionMode({ mode: 'hedge', side: 'sell', positionSide: 'short' })).toEqual({
      ok: true,
      mode: 'hedge',
    });
    expect(checkOrderSideForPositionMode({ mode: 'one_way', side: 'long' })).toEqual({ ok: true, mode: 'one_way' });
    expect(checkOrderSideForPositionMode({ mode: 'one_way', side: 'buy', positionSide: 'long' })).toEqual({
      ok: true,
      mode: 'one_way',
    });
    expect(checkOrderSideForPositionMode({ mode: 'one_way', side: 'buy', positionSide: 'short' })).toMatchObject({
      ok: false,
      code: POSITION_SIDE_UNSUPPORTED,
    });
    expect(checkOrderSideForPositionMode({ mode: 'one_way', side: 'buy', positionSide: 'both' })).toMatchObject({
      ok: false,
      code: POSITION_SIDE_UNSUPPORTED,
    });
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

describe('svc-trade position-mode (H8a PG-hard)', () => {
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

  describe('svc-trade position-mode F6 money', () => {
    let ledger: MemoryLedger;
    let bus: MemoryEventBus;
    let positions: PositionService;
    let marks: ReturnType<typeof memoryMarkBook>;

    const lockPosts = () => ledger.journal().filter((tx) => tx.reason === 'futures.margin.lock');
    const avail = async () => formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount);

    async function open(extra: Record<string, unknown> = {}) {
      const input = {
        clientOpenId: String(extra.clientOpenId ?? 'f6-open'),
        userId: ALICE,
        symbol: 'BTC/USDT-PERP',
        side: 'long' as const,
        size: amt('1'),
        leverage: amt('10'),
        ...extra,
      };
      return positions.open(input as OpenPositionInput);
    }

    beforeEach(async () => {
      setCreditEnv();
      await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets, trade.account_position_modes RESTART IDENTITY CASCADE`;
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
          railRef: `f6-${Math.random()}`,
        }),
      );
    });

    it('a plain open with no mode stores one_way and does not answer position_mode_unset', async () => {
      const pos = await open({ clientOpenId: 'f6-unset' });
      expect(pos.status).toBe('open');
      expect(lockPosts()).toHaveLength(1);
      expect(await positions.readAccountMode(ALICE)).toMatchObject({ mode: 'one_way', source: 'stored' });
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(1);
    });

    it('hedge without positionSide refuses; zero lock posts', async () => {
      await expect(open({ clientOpenId: 'f6-hedge-noside', positionMode: 'hedge' })).rejects.toMatchObject({
        name: 'FuturesError',
        code: POSITION_SIDE_UNSUPPORTED,
      });
      expect(lockPosts()).toHaveLength(0);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(0);
    });

    it('explicit one_way admits open — no flatten', async () => {
      const pos = await open({ clientOpenId: 'f6-one-way', positionMode: 'one_way' });
      expect(pos.side).toBe('long');
      expect(lockPosts()).toHaveLength(1);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(1);
    });

    it('explicit hedge admits open with positionSide — test fixture only', async () => {
      const pos = await open({
        clientOpenId: 'f6-hedge-admit',
        positionMode: 'hedge',
        positionSide: 'long',
      });
      expect(pos.side).toBe('long');
      expect(lockPosts()).toHaveLength(1);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(1);
    });
  });
});
