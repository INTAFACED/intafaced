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
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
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
import type { TradeService } from '../spot/trade-service.js';
import {
  bootLive,
  classChain,
  codeOf,
  driveTradeRouter,
  liveOpenInput,
  livePlaceInput,
  REACH_PRINCIPAL as PRINCIPAL,
  watchModules,
} from './testing/reach.js';

const BOOT_MS = 180_000;
/** Every refusal the position-mode mill can give. */
const POSITION_MODE_CODES = /position_mode|position_side/;

/** Remove what a live test set in the env. */
function clearLiveEnv(): void {
  for (const key of ['TRADE_MAX_ORDER', 'TRADE_MAX_POSITION', 'TRADE_MAX_LOSS', 'TRADE_COLLATERAL_HAIRCUT_BPS']) delete process.env[key];
}

/**
 * A base class for one layer: each method it has records its name (and the input `open` / `placeOrder` got) and
 * answers; any other method a layer calls (a close, a cancel, a flatten) is recorded as `other:<name>`.
 */
function recordingBase(over: { stored?: 'one_way' | 'hedge' | null; market?: { kind: string } | null } = {}) {
  const calls: string[] = [];
  const seen: Record<string, unknown> = {};
  class Base {
    async open(input: unknown) {
      calls.push('open');
      seen.open = input;
      return { opened: true };
    }
    async placeOrder(_principal: unknown, input: unknown) {
      calls.push('placeOrder');
      seen.placeOrder = input;
      return { placed: true };
    }
    async readAccountMode() {
      calls.push('readAccountMode');
      return { mode: over.stored ?? null, source: over.stored ? 'stored' : 'none' };
    }
    async writeAccountMode() {
      calls.push('writeAccountMode');
    }
    async marketById() {
      calls.push('marketById');
      return over.market ?? null;
    }
    async marketBySymbol() {
      calls.push('marketBySymbol');
      return over.market ?? null;
    }
  }
  Object.setPrototypeOf(
    Base.prototype,
    new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? async () => void calls.push(`other:${key}`) : undefined) }),
  );
  return { Base, calls, seen };
}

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
// Whole quote units (the limits compare them): roomy enough for a 1 BTC open at 50,000.
const OWNER_PUBLISHED_F5 = { maxOrder: '1000000', maxPosition: '5000000', maxLoss: '100000' } as const;

function setCreditEnv(): void {
  process.env.TRADE_MAX_ORDER = OWNER_PUBLISHED_F5.maxOrder;
  process.env.TRADE_MAX_POSITION = OWNER_PUBLISHED_F5.maxPosition;
  process.env.TRADE_MAX_LOSS = OWNER_PUBLISHED_F5.maxLoss;
}

describe('position-mode hitch (source) — no flatten, matching not recut', () => {
  it('position-mode.ts has no flatten and refuses unset', async () => {
    // A migration with anything open refuses by name; nothing is cancelled or closed to make room.
    for (const [openOrderCount, openPositionCount] of [
      [1, 0],
      [0, 1],
      [3, 2],
    ] as const) {
      const blocked = checkPositionModeMigration({ from: 'one_way', to: 'hedge', openOrderCount, openPositionCount });
      expect(blocked).toMatchObject({ ok: false, code: POSITION_MODE_MIGRATION_BLOCKED });
      expect((blocked as { reason: string }).reason).toMatch(/will not invent a flatten/);
    }
    // The mill offers no flatten, close or cancel of its own.
    const mill = await import('./position-mode.js');
    expect(Object.keys(mill).filter((name) => /flatten|close|cancel|planClose/i.test(name))).toEqual([]);

    // The open layer: each refusal comes before the base open, and the only base calls are the mode read, the open
    // and the mode write: never a close, a cancel or anything else (every other method is recorded).
    const opened = async (input: Record<string, unknown>, stored: 'one_way' | 'hedge' | null = null) => {
      const base = recordingBase({ stored });
      const layer = Reflect.construct(withPositionModeOpen(base.Base as never), []) as PositionService;
      const answer = await codeOf(() => layer.open({ userId: ALICE, side: 'long', clientOpenId: 'f6-layer', ...input } as never));
      return { answer, calls: base.calls, seen: base.seen };
    };
    for (const positionMode of ['bogus', 'dual', '  ', 7]) {
      expect(await opened({ positionMode }), String(positionMode)).toMatchObject({
        answer: POSITION_MODE_UNSUPPORTED,
        calls: ['readAccountMode'],
      });
      // A reduce-only open with a mode named checks that mode before the base open.
      expect(await opened({ positionMode, reduceOnly: true }), String(positionMode)).toMatchObject({
        answer: checkPositionMode(positionMode).ok ? 'admitted' : (checkPositionMode(positionMode) as { code: string }).code,
        calls: [],
      });
    }
    expect(await opened({ positionMode: 'one_way', positionSide: 'short' })).toMatchObject({
      answer: POSITION_SIDE_UNSUPPORTED,
      calls: ['readAccountMode'],
    });
    expect(await opened({ reduceOnly: true })).toMatchObject({ answer: 'admitted', calls: ['open'] });
    expect(await opened({ positionMode: 'one_way' })).toMatchObject({ answer: 'admitted', calls: ['readAccountMode', 'open'] });
    // No mode named and none stored: one_way, opened as one_way, and remembered.
    const plain = await opened({});
    expect(plain).toMatchObject({ answer: 'admitted', calls: ['readAccountMode', 'open', 'writeAccountMode'] });
    expect(plain.seen.open).toMatchObject({ positionMode: 'one_way' });
    expect(await opened({}, 'one_way')).toMatchObject({ answer: 'admitted', calls: ['readAccountMode', 'open'] });

    // The place layer: a futures order with no mode refuses unset before the base place; a spot order with none passes.
    const placed = async (input: Record<string, unknown>, kind: 'futures' | 'spot') => {
      const base = recordingBase({ market: { kind } });
      const layer = Reflect.construct(withPositionModePlace(base.Base as never), []) as TradeService;
      const answer = await codeOf(() => layer.placeOrder(PRINCIPAL, { marketId: MARKET, side: 'buy', ...input } as never));
      return { answer, calls: base.calls };
    };
    delete process.env.TRADE_FUTURES_MATCHING_ENABLED;
    for (const positionMode of [undefined, null, '', '  ']) {
      expect(await placed({ positionMode }, 'futures'), String(positionMode)).toEqual({
        answer: POSITION_MODE_UNSET,
        calls: ['marketById'],
      });
    }
    expect(await placed({ positionMode: 'bogus' }, 'futures')).toEqual({ answer: POSITION_MODE_UNSUPPORTED, calls: ['marketById'] });
    expect(await placed({ positionMode: 'hedge' }, 'futures')).toEqual({ answer: POSITION_SIDE_UNSUPPORTED, calls: ['marketById'] });
    expect(await placed({ positionMode: 'hedge', positionSide: 'long' }, 'futures')).toEqual({
      answer: 'admitted',
      calls: ['marketById', 'placeOrder'],
    });
    expect(await placed({ positionMode: 'one_way' }, 'futures')).toEqual({ answer: 'admitted', calls: ['marketById', 'placeOrder'] });
    expect(await placed({}, 'spot')).toEqual({ answer: 'admitted', calls: ['marketById', 'placeOrder'] });
    expect(await placed({ positionMode: 'bogus' }, 'spot')).toEqual({ answer: POSITION_MODE_UNSUPPORTED, calls: ['marketById'] });
  });

  it(
    'router.ts / matching / position-service.ts / trade-service.ts not recut; index.ts applies the layers',
    { timeout: BOOT_MS },
    async () => {
      // The router: loading it never loads the position-mode mill, and no procedure, signed in with every scope it
      // checks, refuses with a position-mode code.
      const routerWatch = watchModules(['./position-mode.js', './account-mode.js']);
      try {
        const drive = await driveTradeRouter();
        expect(drive.services.length).toBeGreaterThan(0);
        expect(routerWatch.loaded).toContain('./account-mode.js');
        expect(routerWatch.loaded).not.toContain('./position-mode.js');
        expect(drive.codes.filter((c) => POSITION_MODE_CODES.test(c))).toEqual([]);
      } finally {
        routerWatch.release();
      }
      // The position service and the trade service: loading either never loads the mill; the rule is only the layer's.
      for (const module of ['./position-service.js', '../spot/trade-service.js']) {
        const watch = watchModules(['./position-mode.js', './margin-mode.js']);
        try {
          await import(module);
          expect(watch.loaded, module).toContain('./margin-mode.js');
          expect(watch.loaded, module).not.toContain('./position-mode.js');
        } finally {
          watch.release();
        }
      }
      // The live entry builds both services with the mode layers, and their answers are the mill's own, value by value.
      const live = await bootLive();
      try {
        expect(classChain(live.positions)).toContain('PositionModeOpen');
        expect(classChain(live.trade)).toContain('PositionModePlace');
        setCreditEnv();
        process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
        for (const positionMode of ['bogus', 'dual', ' ']) {
          const check = checkPositionMode(positionMode);
          expect(check.ok).toBe(false);
          expect(await codeOf(() => live.positions.open(liveOpenInput({ positionMode })))).toBe(POSITION_MODE_UNSUPPORTED);
          expect(await codeOf(() => live.trade.placeOrder(PRINCIPAL, livePlaceInput({ positionMode })))).toBe(
            (check as { code: string }).code,
          );
        }
        expect(await codeOf(() => live.positions.open(liveOpenInput({ positionMode: 'one_way', positionSide: 'short' })))).toBe(
          POSITION_SIDE_UNSUPPORTED,
        );
        expect(await codeOf(() => live.trade.placeOrder(PRINCIPAL, livePlaceInput({ positionMode: 'hedge' })))).toBe(
          POSITION_SIDE_UNSUPPORTED,
        );
        // An admitted mode is not refused by the entry for its mode: it goes on to the open itself.
        expect(await codeOf(() => live.positions.open(liveOpenInput({ positionMode: 'one_way' })))).not.toMatch(POSITION_MODE_CODES);
        expect(live.ledgerCalls).toEqual([]);
      } finally {
        clearLiveEnv();
        await live.close();
      }
    },
  );

  it('matching is not recut: the engine has no position-mode module', () => {
    const matchingSrc = join(matchingRoot, 'src');
    const matchingFiles = readdirSync(matchingSrc, { recursive: true, encoding: 'utf8' }) as string[];
    expect(matchingFiles.length).toBeGreaterThan(0);
    expect(matchingFiles.some((f) => f.includes('position-mode') || f.includes('position_mode'))).toBe(false);
  });

  it('live boot applies it next to F5; F5 mill not recut', { timeout: BOOT_MS }, async () => {
    // The boot loads the credit mill (ledger-client.ts installs it) and applies the credit layer inside the mode layer,
    // on both services: the mode is checked first, then the credit.
    const live = await bootLive({}, { './futures/pretrade-credit.js': ['installPreTradeCredit'] });
    try {
      expect(live.booted.calls.installPreTradeCredit).toEqual([[]]);
      const trade = classChain(live.trade);
      const positions = classChain(live.positions);
      expect(trade.indexOf('PositionModePlace')).toBeGreaterThan(-1);
      expect(trade.indexOf('PreTradeCreditPlace')).toBeGreaterThan(trade.indexOf('PositionModePlace'));
      expect(positions.indexOf('PositionModeOpen')).toBeGreaterThan(-1);
      expect(positions.indexOf('PreTradeCreditOpen')).toBeGreaterThan(positions.indexOf('PositionModeOpen'));
      clearLiveEnv();
      process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
      // Credit unset and a bad mode: the mode answers first. Credit unset and a good mode: the credit answers.
      expect(await codeOf(() => live.trade.placeOrder(PRINCIPAL, livePlaceInput({ positionMode: 'bogus' })))).toBe(
        POSITION_MODE_UNSUPPORTED,
      );
      expect(await codeOf(() => live.trade.placeOrder(PRINCIPAL, livePlaceInput()))).toBe('trade.max_order_unset');
      expect(await codeOf(() => live.positions.open(liveOpenInput({ positionMode: 'bogus' })))).toBe(POSITION_MODE_UNSUPPORTED);
      expect(await codeOf(() => live.positions.open(liveOpenInput({ positionMode: 'one_way' })))).toBe('trade.max_order_unset');
      expect(live.ledgerCalls).toEqual([]);
    } finally {
      clearLiveEnv();
      await live.close();
    }
    // The credit mill knows nothing of modes: it never loads the position-mode mill, and its layers hand a published
    // order or open, whatever mode it names, to the base unchanged.
    const watch = watchModules(['./position-mode.js']);
    try {
      const credit = await import('./pretrade-credit.js');
      expect(watch.loaded).toEqual([]);
      setCreditEnv();
      for (const positionMode of ['bogus', 'hedge', undefined]) {
        const base = recordingBase();
        const open = Reflect.construct(credit.withPreTradeCreditOpen(base.Base as never), []) as PositionService;
        expect(await codeOf(() => open.open({ positionMode } as never))).toBe('admitted');
        const place = Reflect.construct(credit.withPreTradeCreditPlace(base.Base as never), []) as TradeService;
        expect(await codeOf(() => place.placeOrder(PRINCIPAL, { positionMode } as never))).toBe('admitted');
        expect(base.calls).toEqual(['open', 'placeOrder']);
        expect(base.seen).toEqual({ open: { positionMode }, placeOrder: { positionMode } });
      }
    } finally {
      clearLiveEnv();
      watch.release();
    }
  });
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
      positions = new LayeredPositionService(sql, ledger, {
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
