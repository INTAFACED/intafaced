import { PositionService, TradeService, layeredTradeService, layeredPositionService } from '../controls/test-admission.js';
/**
 * CARD F5 money proof — pre-trade credit dimensions refuse unset (PTX-M09-R10).
 *
 * Hitch: `installPreTradeCredit` wraps place/open so the mill runs BEFORE
 * `recipes.orderHold` / `recipes.futuresMarginLock`. Live boot: index.ts imports
 * ledger-client.ts which loads the mill. Mill has no default numbers and does
 * not flatten. Not a redo of F4/#3737. router.ts / trade-service.ts /
 * position-service.ts / index.ts not recut.
 *
 * Owner-published integers below are TEST FIXTURES only — never product law.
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
import { FuturesError, type OpenPositionInput } from './position-service.js';
import type { TradeService as TradeServiceType } from '../spot/trade-service.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import {
  MAX_LOSS_UNSET,
  MAX_ORDER_UNSET,
  MAX_POSITION_UNSET,
  checkPreTradeCreditDimensions,
  installPreTradeCredit,
  readOwnerPreTradeCredit,
  withPreTradeCreditPlace,
  withPreTradeCreditOpen,
} from './pretrade-credit.js';

import { TradeError } from '../spot/types.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from '../spot/testing.js';
import type { FuturesJobsDeps } from './futures-jobs.js';
import {
  bootLive,
  classChain,
  codeOf,
  driveTradeRouter,
  envReads,
  liveOpenInput,
  livePlaceInput,
  readersOf,
  runFuturesJobsOnce,
  watchModules,
} from './testing/reach.js';

const BOOT_MS = 180_000;
/** Every refusal the credit mill gives. */
const CREDIT_CODES = /max_(order|position|loss)_unset/;

/** A base class for one layer: `placeOrder` and `open` record their input and answer; any other method is recorded. */
function recordingBase() {
  const calls: string[] = [];
  const seen: Record<string, unknown> = {};
  const record: { calls: string[]; seen: Record<string, unknown>; principal: unknown } = { calls, seen, principal: undefined };
  class Base {
    async placeOrder(principal: unknown, input: unknown) {
      calls.push('placeOrder');
      seen.placeOrder = input;
      record.principal = principal;
      return { placed: true };
    }
    async open(input: unknown, principal?: unknown) {
      calls.push('open');
      seen.open = input;
      if (principal !== undefined) record.principal = principal;
      return { opened: true };
    }
  }
  Object.setPrototypeOf(
    Base.prototype,
    new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? async () => void calls.push(`other:${key}`) : undefined) }),
  );
  return Object.assign(record, { Base });
}

// The layers this file used to get installed on import, applied here in the same order (garden/no-runtime-swap).
const LayeredTradeService = layeredTradeService(withPreTradeCreditPlace);
const LayeredPositionService = layeredPositionService(withPreTradeCreditOpen);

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
      `H8a: svc-trade pretrade-credit is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-09-03T00:00:00.000Z');
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));
const CREDIT_KEYS = ['TRADE_MAX_ORDER', 'TRADE_MAX_POSITION', 'TRADE_MAX_LOSS'] as const;

/** Owner-published F5 fixtures — test labels only, never product law. Never copy into jobs/index. */
const OWNER_PUBLISHED_F5 = { maxOrder: '3', maxPosition: '5', maxLoss: '8' } as const;
/** Whole quote units (the limits compare them): roomy enough for a 1 BTC open at 50,000. */
const ROOMY_F5 = { maxOrder: '1000000', maxPosition: '5000000', maxLoss: '100000' } as const;

function clearCreditEnv(): void {
  for (const key of CREDIT_KEYS) delete process.env[key];
}

function setCreditEnv(dims: { maxOrder?: string; maxPosition?: string; maxLoss?: string }): void {
  clearCreditEnv();
  if (dims.maxOrder !== undefined) process.env.TRADE_MAX_ORDER = dims.maxOrder;
  if (dims.maxPosition !== undefined) process.env.TRADE_MAX_POSITION = dims.maxPosition;
  if (dims.maxLoss !== undefined) process.env.TRADE_MAX_LOSS = dims.maxLoss;
}

installPreTradeCredit();

describe('pre-trade credit hitch (source) — no invented caps, no flatten', () => {
  it('pretrade-credit.ts has no default numbers and does not flatten', async () => {
    // Each dimension, unset, blank or not an integer, refuses by its own name, whatever the others say; the reason
    // names the variable. No value is a default: a published 0 or a negative is passed through as published.
    const DIMS = [
      ['maxOrder', MAX_ORDER_UNSET, 'TRADE_MAX_ORDER'],
      ['maxPosition', MAX_POSITION_UNSET, 'TRADE_MAX_POSITION'],
      ['maxLoss', MAX_LOSS_UNSET, 'TRADE_MAX_LOSS'],
    ] as const;
    for (const [index, [dim, code, key]] of DIMS.entries()) {
      for (const bad of [undefined, null, '', '  ', 'abc', '10.5', '1e3', '9007199254740993']) {
        const dims = { maxOrder: '7', maxPosition: '11', maxLoss: '13', [dim]: bad };
        const check = checkPreTradeCreditDimensions(dims);
        expect(check, `${dim}=${String(bad)}`).toMatchObject({ ok: false, code });
        expect((check as { reason: string }).reason).toMatch(new RegExp(`^${key} is unset`));
        // An earlier dimension unset answers first.
        if (index > 0) expect(checkPreTradeCreditDimensions({ ...dims, maxOrder: bad })).toMatchObject({ code: MAX_ORDER_UNSET });
      }
      for (const published of ['0', ' 42 ', 42]) {
        const check = checkPreTradeCreditDimensions({ maxOrder: '7', maxPosition: '11', maxLoss: '13', [dim]: published });
        expect(check, `${dim}=${String(published)}`).toEqual({
          ok: true,
          maxOrder: 7,
          maxPosition: 11,
          maxLoss: 13,
          [dim]: Number(String(published).trim()),
        });
      }
    }
    expect(checkPreTradeCreditDimensions({ maxOrder: '0', maxPosition: '0', maxLoss: '0' })).toEqual({
      ok: true,
      maxOrder: 0,
      maxPosition: 0,
      maxLoss: 0,
    });
    // The reader is the env, key for key, with nothing filled in.
    expect(readOwnerPreTradeCredit({})).toEqual({ maxOrder: undefined, maxPosition: undefined, maxLoss: undefined });
    expect(readOwnerPreTradeCredit({ TRADE_MAX_ORDER: '1', TRADE_MAX_POSITION: '2', TRADE_MAX_LOSS: '3' })).toEqual({
      maxOrder: '1',
      maxPosition: '2',
      maxLoss: '3',
    });
    // The mill offers no flatten, close or cancel.
    for (const mod of [await import('./pretrade-credit.js'), await import('./pretrade-limits.js')]) {
      expect(Object.keys(mod).filter((name) => /flatten|close|cancel/i.test(name))).toEqual([]);
    }

    // The layers: the check runs before the base place or open, a refusal stops there, and a pass hands the base the
    // same principal and input and returns its answer. The base is asked nothing else: no close, no cancel, no flatten.
    const layers = () => {
      const base = recordingBase();
      return {
        base,
        place: Reflect.construct(withPreTradeCreditPlace(base.Base as never), []) as TradeServiceType,
        open: Reflect.construct(withPreTradeCreditOpen(base.Base as never), []) as PositionService,
      };
    };
    const order = { marketId: MARKET, side: 'buy', type: 'limit', qty: amt('1'), price: amt('1'), clientOrderId: 'f5-layer' };
    const opening = { clientOpenId: 'f5-layer', userId: ALICE };
    const principal = principalFor(ALICE);
    for (const [dims, code] of [
      [{}, MAX_ORDER_UNSET],
      [{ maxOrder: '3' }, MAX_POSITION_UNSET],
      [{ maxOrder: '3', maxPosition: '5' }, MAX_LOSS_UNSET],
      [{ maxOrder: '3', maxPosition: '5', maxLoss: ' ' }, MAX_LOSS_UNSET],
    ] as const) {
      setCreditEnv(dims);
      const { base, place, open } = layers();
      await expect(place.placeOrder(principal, order as never)).rejects.toMatchObject({ name: 'TradeError', code });
      await expect(open.open(opening as never)).rejects.toMatchObject({ name: 'FuturesError', code, status: 400 });
      expect(base.calls, JSON.stringify(dims)).toEqual([]);
      // Reducing is never refused because a cap is unset: a reduce-only or close order reaches the base as sent.
      for (const tag of [{ reduceOnly: true }, { closePosition: true }]) {
        const reduce = layers();
        await expect(reduce.place.placeOrder(principal, { ...order, ...tag } as never)).resolves.toEqual({ placed: true });
        expect(reduce.base.calls).toEqual(['placeOrder']);
        expect(reduce.base.seen.placeOrder).toEqual({ ...order, ...tag });
        expect(reduce.base.principal).toBe(principal);
      }
    }
    for (const dims of [OWNER_PUBLISHED_F5, { maxOrder: '0', maxPosition: '0', maxLoss: '0' }]) {
      setCreditEnv(dims);
      const { base, place, open } = layers();
      await expect(place.placeOrder(principal, order as never)).resolves.toEqual({ placed: true });
      await expect(open.open(opening as never, principal)).resolves.toEqual({ opened: true });
      expect(base.calls).toEqual(['placeOrder', 'open']);
      expect(base.seen).toEqual({ placeOrder: order, open: opening });
      expect(base.principal).toBe(principal);
    }
    // Read when asked, never kept: published then unset refuses again.
    clearCreditEnv();
    const later = layers();
    await expect(later.open.open(opening as never)).rejects.toMatchObject({ code: MAX_ORDER_UNSET });
  });

  it(
    'router.ts / trade-service.ts / position-service.ts not recut; index.ts applies the layers and holds no limit',
    { timeout: BOOT_MS },
    async () => {
      // The router: loading it never loads the credit mill; no procedure, signed in with every scope it checks, calls
      // a limits export, reads a limit from the env, or refuses with a credit code.
      const watch = watchModules(['./pretrade-credit.js', './pretrade-limits.js']);
      try {
        const { answer: drive, readers } = await envReads(() => driveTradeRouter());
        expect(drive.services.length).toBeGreaterThan(0);
        expect(watch.loaded).toContain('./pretrade-limits.js');
        expect(watch.loaded).not.toContain('./pretrade-credit.js');
        expect(watch.called).toEqual([]);
        expect(readersOf(readers, CREDIT_KEYS)).toEqual([]);
        expect(drive.codes.filter((c) => CREDIT_CODES.test(c))).toEqual([]);
      } finally {
        watch.release();
      }
      // The trade service and the position service never load the credit mill (it builds on them, not they on it).
      for (const module of ['../spot/trade-service.js', './position-service.js']) {
        const services = watchModules(['./pretrade-credit.js', './pretrade-limits.js']);
        try {
          await import(module);
          expect(services.loaded, module).toContain('./pretrade-limits.js');
          expect(services.loaded, module).not.toContain('./pretrade-credit.js');
        } finally {
          services.release();
        }
      }
      // The live entry, booted with the limits published and with them unset: both build the services with the credit
      // layers, and what decides is the env when the order comes, read by the limits mill alone, never a value the
      // entry kept or holds.
      for (const bootEnv of [{ TRADE_MAX_ORDER: '1000000', TRADE_MAX_POSITION: '5000000', TRADE_MAX_LOSS: '100000' }, {}]) {
        const live = await bootLive(bootEnv);
        try {
          expect(classChain(live.trade)).toContain('PreTradeCreditPlace');
          expect(classChain(live.positions)).toContain('PreTradeCreditOpen');
          process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
          clearCreditEnv();
          const unset = await envReads(async () => [
            await codeOf(() => live.trade.placeOrder(principalFor(ALICE), livePlaceInput())),
            await codeOf(() => live.positions.open(liveOpenInput())),
          ]);
          expect(unset.answer, JSON.stringify(bootEnv)).toEqual([MAX_ORDER_UNSET, MAX_ORDER_UNSET]);
          expect(readersOf(unset.readers, CREDIT_KEYS)).toEqual(['futures/pretrade-limits.ts']);
          expect(live.ledgerCalls).toEqual([]);
          expect(live.booted.queries.filter((q) => /INSERT INTO trade\.(orders|positions)/.test(q))).toEqual([]);
          setCreditEnv(ROOMY_F5);
          const published = await envReads(async () => [
            await codeOf(() => live.trade.placeOrder(principalFor(ALICE), livePlaceInput())),
            await codeOf(() => live.positions.open(liveOpenInput())),
          ]);
          for (const answer of published.answer) expect(answer, JSON.stringify(bootEnv)).not.toMatch(CREDIT_CODES);
          expect(readersOf(published.readers, CREDIT_KEYS)).toEqual(['futures/pretrade-limits.ts']);
        } finally {
          clearCreditEnv();
          delete process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
          await live.close();
        }
      }
    },
  );

  it('live boot loads mill; jobs/index do not copy owner fixtures', { timeout: BOOT_MS }, async () => {
    // The boot installs the mill once, through the ledger client it loads.
    const live = await bootLive({}, { './futures/pretrade-credit.js': ['installPreTradeCredit'] });
    try {
      expect(live.booted.calls.installPreTradeCredit).toEqual([[]]);
      // With nothing published the entry admits nothing: no fixture or other number stands in for a limit.
      clearCreditEnv();
      process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
      expect(await codeOf(() => live.positions.open(liveOpenInput()))).toBe(MAX_ORDER_UNSET);
      for (const fixture of [OWNER_PUBLISHED_F5, ROOMY_F5]) {
        // Each fixture dimension published alone still refuses the next one: the entry fills in none of them.
        setCreditEnv({ maxOrder: fixture.maxOrder });
        expect(await codeOf(() => live.positions.open(liveOpenInput()))).toBe(MAX_POSITION_UNSET);
        setCreditEnv({ maxOrder: fixture.maxOrder, maxPosition: fixture.maxPosition });
        expect(await codeOf(() => live.trade.placeOrder(principalFor(ALICE), livePlaceInput()))).toBe(MAX_LOSS_UNSET);
      }
      expect(live.ledgerCalls).toEqual([]);
    } finally {
      clearCreditEnv();
      delete process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
      await live.close();
    }
    // The futures jobs, run once with every job on, never load the credit or limits mill and read no limit: a close,
    // a liquidation or a funding payment is never held to a limit, fixture or otherwise.
    const watch = watchModules(['./pretrade-credit.js', './pretrade-limits.js', './funding-tick.js']);
    try {
      const { answer: run, readers } = await envReads(() => runFuturesJobsOnce());
      expect(run.jobs.length).toBeGreaterThan(1);
      expect(run.queries.length).toBeGreaterThan(0);
      expect(watch.loaded).toContain('./funding-tick.js');
      expect(watch.loaded).not.toContain('./pretrade-credit.js');
      expect(watch.loaded).not.toContain('./pretrade-limits.js');
      expect(readersOf(readers, CREDIT_KEYS)).toEqual([]);
    } finally {
      watch.release();
    }
    // The jobs' deps have no slot a limit could be handed through.
    const base: FuturesJobsDeps = {
      sql: {} as never,
      ledger: {} as never,
      matching: {} as never,
      bus: null,
      config: { enabled: false, liqIntervalMs: 1000, fundingIntervalMs: null, fundingMarketIds: [], fundingMaxAbsRate: null },
    };
    // @ts-expect-error FuturesJobsDeps has no pre-trade credit limits
    const withLimits: FuturesJobsDeps = { ...base, preTradeCredit: OWNER_PUBLISHED_F5 };
    // @ts-expect-error FuturesJobsConfig has no max-order
    const withMaxOrder: FuturesJobsDeps = { ...base, config: { ...base.config, maxOrder: 3 } };
    expect([withLimits, withMaxOrder]).toHaveLength(2);
  });
});

describe('pre-trade credit mill (hermetic)', () => {
  it('unset / null / blank / non-integer each dimension refuse by name', () => {
    expect(checkPreTradeCreditDimensions({})).toMatchObject({ ok: false, code: MAX_ORDER_UNSET });
    expect(checkPreTradeCreditDimensions({ maxOrder: null })).toMatchObject({ ok: false, code: MAX_ORDER_UNSET });
    expect(checkPreTradeCreditDimensions({ maxOrder: '' })).toMatchObject({ ok: false, code: MAX_ORDER_UNSET });
    expect(checkPreTradeCreditDimensions({ maxOrder: '  ' })).toMatchObject({ ok: false, code: MAX_ORDER_UNSET });
    expect(checkPreTradeCreditDimensions({ maxOrder: 'abc' })).toMatchObject({ ok: false, code: MAX_ORDER_UNSET });
    expect(checkPreTradeCreditDimensions({ maxOrder: '10.5' })).toMatchObject({ ok: false, code: MAX_ORDER_UNSET });
    expect(checkPreTradeCreditDimensions({ maxOrder: '3' })).toMatchObject({ ok: false, code: MAX_POSITION_UNSET });
    expect(checkPreTradeCreditDimensions({ maxOrder: '3', maxPosition: '5' })).toMatchObject({
      ok: false,
      code: MAX_LOSS_UNSET,
    });
  });

  it('published owner integers including 0 pass through — mill does not flatten or default', () => {
    const admitted = checkPreTradeCreditDimensions(OWNER_PUBLISHED_F5);
    expect(admitted).toEqual({ ok: true, maxOrder: 3, maxPosition: 5, maxLoss: 8 });
    expect(checkPreTradeCreditDimensions({ maxOrder: '0', maxPosition: '5', maxLoss: '8' })).toEqual({
      ok: true,
      maxOrder: 0,
      maxPosition: 5,
      maxLoss: 8,
    });
  });

  it('readOwnerPreTradeCredit does not invent env defaults', () => {
    clearCreditEnv();
    expect(readOwnerPreTradeCredit()).toEqual({
      maxOrder: undefined,
      maxPosition: undefined,
      maxLoss: undefined,
    });
    expect(checkPreTradeCreditDimensions(readOwnerPreTradeCredit())).toMatchObject({ ok: false, code: MAX_ORDER_UNSET });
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

describe('svc-trade pretrade-credit (H8a PG-hard)', () => {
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
    clearCreditEnv();
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('svc-trade pre-trade credit F5 money', () => {
    let ledger: MemoryLedger;
    let bus: MemoryEventBus;
    let matching: StubMatching;
    let perks: StubPerks;
    let trade: TradeService;
    let positions: PositionService;
    let marks: ReturnType<typeof memoryMarkBook>;

    function feed(price: string, quality: 'index' | 'mid' | 'last' = 'mid', at: Date = NOW) {
      marks.set({ marketId: MARKET, price, quality, asOfMs: at.getTime() });
    }

    const lockPosts = () => ledger.journal().filter((tx) => tx.reason === 'futures.margin.lock');
    const holdPosts = () => ledger.journal().filter((tx) => tx.reason === 'order.hold');
    const avail = async () => formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount);

    async function open(clientOpenId = 'f5-open') {
      const input = {
        clientOpenId,
        userId: ALICE,
        symbol: 'BTC/USDT-PERP',
        side: 'long' as const,
        size: amt('1'),
        leverage: amt('10'),
      };
      return positions.open(input as OpenPositionInput);
    }

    beforeEach(async () => {
      clearCreditEnv();
      await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
      ledger = new MemoryLedger();
      bus = new MemoryEventBus('svc-trade');
      matching = new StubMatching();
      perks = new StubPerks();
      marks = memoryMarkBook();
      trade = new LayeredTradeService(sql, ledger, matching, perks, bus, {
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 150,
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      });
      positions = new LayeredPositionService(sql, ledger, {
        marks: marks.source(),
        profitSource: profitSourceFromConfig(PROFIT_SOURCE),
        maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
        bus,
        now: () => NOW,
      });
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
          railRef: `f5-${Math.random()}`,
        }),
      );
    });

    it('unset max-order refuses place before orderHold; zero ledger posts', async () => {
      const spot = await trade.listMarket({
        symbol: 'BTC/USDT',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        tickSize: amt('0.01'),
        lotSize: amt('0.0001'),
        minQty: amt('0.0001'),
        maxQty: amt('1000'),
        minNotional: amt('1'),
        makerBps: 10,
        takerBps: 20,
      });
      await expect(
        trade.placeOrder(principalFor(ALICE), {
          marketId: spot.id,
          side: 'buy',
          type: 'limit',
          qty: amt('2'),
          price: amt('100'),
          clientOrderId: 'alice-credit-unset-f5',
        }),
      ).rejects.toMatchObject({ name: 'TradeError', code: MAX_ORDER_UNSET });
      expect(await sql`SELECT id FROM trade.orders`).toHaveLength(0);
      expect(matching.submitted).toHaveLength(0);
      expect(holdPosts()).toHaveLength(0);
      expect(await avail()).toBe('100000');
    });

    it('unset max-order refuses open before futuresMarginLock; zero lock posts', async () => {
      await expect(open('f5-unset-all')).rejects.toMatchObject({
        name: 'FuturesError',
        code: MAX_ORDER_UNSET,
        status: 400,
      });
      expect(lockPosts()).toHaveLength(0);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(0);
      expect(await avail()).toBe('100000');
    });

    it('unset max-position / max-loss refuse new risk with zero lock posts', async () => {
      setCreditEnv({ maxOrder: OWNER_PUBLISHED_F5.maxOrder });
      await expect(open('f5-unset-position')).rejects.toMatchObject({
        name: 'FuturesError',
        code: MAX_POSITION_UNSET,
      });
      setCreditEnv({ maxOrder: OWNER_PUBLISHED_F5.maxOrder, maxPosition: OWNER_PUBLISHED_F5.maxPosition });
      await expect(open('f5-unset-loss')).rejects.toMatchObject({
        name: 'FuturesError',
        code: MAX_LOSS_UNSET,
      });
      expect(lockPosts()).toHaveLength(0);
      expect(holdPosts()).toHaveLength(0);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(0);
      expect(await avail()).toBe('100000');
    });

    it('published owner integers (test fixtures) admit open — no flatten', async () => {
      setCreditEnv(ROOMY_F5);
      const pos = await open('f5-published-admit');
      expect(pos.contracts).toBe('1');
      expect(pos.side).toBe('long');
      expect(lockPosts()).toHaveLength(1);
      expect(await sql`SELECT id FROM trade.positions`).toHaveLength(1);
    });

    it('FuturesError / TradeError carry mill string codes', () => {
      const ferr = new FuturesError('max-order unset', MAX_ORDER_UNSET, 400);
      expect(ferr.code).toBe('trade.max_order_unset');
      const terr = new TradeError('max-position unset', MAX_POSITION_UNSET as 'trade.slippage_cap_unset');
      expect(terr.code).toBe('trade.max_position_unset');
    });
  });
});
