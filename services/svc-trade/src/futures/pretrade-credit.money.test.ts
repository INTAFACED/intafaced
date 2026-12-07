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
import { bootTrade } from '../__tests__/entry.js';
import { envReadsDuring, loadsRefusing, recordingBase as recordingLayerBase } from './testing/module-fence.js';
import { runEveryFuturesJobOnce } from './testing/futures-jobs-run.js';
import { signedTradeCaller } from './testing/router-caller.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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
/** Whole quote units (#4725 compares them): roomy enough for a 1 BTC open at 50,000. */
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

/**
 * A base class that records every member a layer asks it for. `method` answers 'base-answer'; any other member is
 * recorded and answers nothing, so a layer that reached for a close, a flatten or a cancel would show here.
 */
const recordingBase = (method: 'placeOrder' | 'open') => recordingLayerBase({ [method]: async () => 'base-answer' });

type LayerDoor = new () => Record<string, (...a: unknown[]) => Promise<unknown>>;

const DIMENSION_UNSET: Array<[Record<string, string>, string]> = [
  [{}, MAX_ORDER_UNSET],
  [{ maxOrder: '' }, MAX_ORDER_UNSET],
  [{ maxOrder: '  ' }, MAX_ORDER_UNSET],
  [{ maxOrder: '10.5' }, MAX_ORDER_UNSET],
  [{ maxOrder: 'abc' }, MAX_ORDER_UNSET],
  [{ maxOrder: '3' }, MAX_POSITION_UNSET],
  [{ maxOrder: '3', maxPosition: '' }, MAX_POSITION_UNSET],
  [{ maxOrder: '3', maxPosition: '5' }, MAX_LOSS_UNSET],
  [{ maxOrder: '3', maxPosition: '5', maxLoss: 'x' }, MAX_LOSS_UNSET],
];

const NO_LIMITS = { TRADE_MAX_ORDER: undefined, TRADE_MAX_POSITION: undefined, TRADE_MAX_LOSS: undefined };

describe('pre-trade credit layers — no invented caps, no flatten', () => {
  it('pretrade-credit.ts has no default numbers and does not flatten', async () => {
    // Each layer adds one method and nothing else, and its refusal comes before the base is asked for anything.
    for (const [layer, method, refused] of [
      [withPreTradeCreditPlace, 'placeOrder', TradeError],
      [withPreTradeCreditOpen, 'open', FuturesError],
    ] as const) {
      const { Base, touched } = recordingBase(method);
      const Layered: LayerDoor = layer(Base as never) as never;
      expect(Object.getOwnPropertyNames(Layered.prototype).sort(), method).toEqual(['constructor', method].sort());
      const door = new Layered();
      for (const [dims, code] of DIMENSION_UNSET) {
        setCreditEnv(dims);
        touched.length = 0;
        const err = await door[method]!(principalFor(ALICE), { qty: amt('1') }).then(
          () => null,
          (e: unknown) => e,
        );
        expect(err, `${method} ${JSON.stringify(dims)}`).toBeInstanceOf(refused);
        expect((err as { code: string }).code, `${method} ${JSON.stringify(dims)}`).toBe(code);
        expect((err as Error).message).toMatch(/is unset — refuse new risk rather than invent/);
        expect(touched, `${method} ${JSON.stringify(dims)}`).toEqual([]);
      }
      // Published integers, 0 included, pass through to the base's own method, and to nothing else.
      for (const dims of [OWNER_PUBLISHED_F5, { maxOrder: '0', maxPosition: '0', maxLoss: '0' }]) {
        setCreditEnv(dims);
        touched.length = 0;
        expect(await door[method]!(principalFor(ALICE), { qty: amt('1') }), method).toBe('base-answer');
        expect(touched, method).toEqual([method]);
      }
    }
    // A reducing place is never refused only because a cap is unset; it goes straight to the base.
    clearCreditEnv();
    const { Base, touched } = recordingBase('placeOrder');
    const Place: LayerDoor = withPreTradeCreditPlace(Base as never) as never;
    for (const tag of [{ reduceOnly: true }, { closePosition: true }]) {
      touched.length = 0;
      expect(await new Place().placeOrder!(principalFor(ALICE), { qty: amt('1'), ...tag })).toBe('base-answer');
      expect(touched).toEqual(['placeOrder']);
    }
    // The mill names no number of its own: each dimension is the published integer, 0 is published, and anything
    // else is unset by name.
    expect(checkPreTradeCreditDimensions({ maxOrder: '0', maxPosition: '0', maxLoss: '0' })).toEqual({
      ok: true,
      maxOrder: 0,
      maxPosition: 0,
      maxLoss: 0,
    });
    expect(checkPreTradeCreditDimensions({ maxOrder: '7', maxPosition: '11', maxLoss: '13' })).toEqual({
      ok: true,
      maxOrder: 7,
      maxPosition: 11,
      maxLoss: 13,
    });
    for (const [dims, code] of DIMENSION_UNSET) {
      expect(checkPreTradeCreditDimensions(dims), JSON.stringify(dims)).toMatchObject({ ok: false, code });
    }
    // It reads exactly the three keys, as set, with no default for an unset one.
    const read = await envReadsDuring(CREDIT_KEYS, () => readOwnerPreTradeCredit(), {
      TRADE_MAX_ORDER: '7',
      TRADE_MAX_POSITION: undefined,
      TRADE_MAX_LOSS: '',
    });
    expect(read.result).toEqual({ maxOrder: '7', maxPosition: undefined, maxLoss: '' });
    expect(read.reads.map((r) => r.key).sort()).toEqual([...CREDIT_KEYS].sort());
    expect(read.writes).toEqual([]);
    // Neither mill module can reach the close planner (planClose): each loads with it refused.
    const limits = await loadsRefusing('futures/pretrade-limits.ts', ['futures/close-planner.ts']);
    expect(limits.reached).toEqual([]);
    expect(limits.error).toBeNull();
    expect(limits.notInForce).toEqual([]);
    const wrappers = await loadsRefusing(
      'futures/pretrade-credit.ts',
      ['futures/close-planner.ts'],
      ['spot/trade-service.ts', 'futures/position-service.ts'],
    );
    expect(wrappers.reached).toEqual([]);
    expect(wrappers.error).toBeNull();
    clearCreditEnv();
  });

  it('router.ts / trade-service.ts / position-service.ts not recut; index.ts applies the layers and holds no limit', async () => {
    // None of the three can reach the layers: each loads with pretrade-credit.ts refused.
    for (const entry of ['router.ts', 'spot/trade-service.ts', 'futures/position-service.ts']) {
      const fence = await loadsRefusing(entry, ['futures/pretrade-credit.ts']);
      expect(fence.reached, entry).toEqual([]);
      expect(fence.error, entry).toBeNull();
      expect(fence.notInForce, entry).toEqual([]);
    }
    // The router hands an order to the service as it came and reads no limit of its own.
    const placed: unknown[] = [];
    const routed = await envReadsDuring(
      CREDIT_KEYS,
      async () => {
        const trade = new Proxy({} as Record<string, unknown>, {
          get: (_t, key) =>
            key === 'placeOrder'
              ? async (_p: unknown, input: unknown) => {
                  placed.push(input);
                  return { id: 'order-1' };
                }
              : undefined,
        });
        const caller = signedTradeCaller(trade as never);
        return caller.orders
          .create({
            symbol: 'BTC/USDT',
            side: 'buy',
            type: 'limit',
            qty: '1',
            price: '100',
            clientOrderId: 'router-no-limit',
          })
          .then(
            (answer: unknown) => ({ answer }),
            (err: unknown) => ({ err: String(err) }),
          );
      },
      NO_LIMITS,
    );
    expect(routed.reads.filter((r) => r.file === 'router.ts')).toEqual([]);
    expect(JSON.stringify(routed.result)).not.toMatch(/max_order_unset|max_position_unset|max_loss_unset/);
    expect(placed, JSON.stringify(routed.result)).toHaveLength(1);
    // The live boot applies both layers, reads the limits only through the mill, and writes none.
    const boot = await envReadsDuring(CREDIT_KEYS, () =>
      bootTrade(NO_LIMITS, { spy: { 'futures/pretrade-credit.js': ['withPreTradeCreditPlace', 'withPreTradeCreditOpen'] } }),
    );
    try {
      expect(boot.result.calls.withPreTradeCreditPlace).toHaveLength(1);
      expect(boot.result.calls.withPreTradeCreditOpen).toHaveLength(1);
      expect(boot.writes).toEqual([]);
      const readers = [...new Set(boot.reads.map((r) => r.file))];
      expect(readers.filter((file) => file !== 'futures/pretrade-limits.ts' && !file.includes('/node_modules/'))).toEqual([]);
    } finally {
      await boot.result.close();
    }
  }, 120_000);

  it('live boot loads mill; jobs/index do not copy owner fixtures', async () => {
    // The boot loads ledger-client.ts, which installs the mill, and puts no limit into the env.
    const boot = await envReadsDuring(CREDIT_KEYS, () =>
      bootTrade(NO_LIMITS, {
        spy: { 'ledger-client.js': ['createLedgerClient'], 'futures/pretrade-credit.js': ['installPreTradeCredit'] },
      }),
    );
    try {
      expect(boot.result.calls.createLedgerClient?.length).toBeGreaterThan(0);
      expect(boot.result.calls.installPreTradeCredit?.length).toBeGreaterThan(0);
      expect(boot.writes).toEqual([]);
    } finally {
      await boot.result.close();
    }
    // With none published, the mill the boot installed refuses by name.
    clearCreditEnv();
    expect(checkPreTradeCreditDimensions(readOwnerPreTradeCredit())).toMatchObject({ ok: false, code: MAX_ORDER_UNSET });
    // The jobs cannot reach the mill or its limits (both refused, they still load), and starting them and running each
    // job once reads and writes no limit.
    const jobs = await loadsRefusing('futures/futures-jobs.ts', ['futures/pretrade-credit.ts', 'futures/pretrade-limits.ts']);
    expect(jobs.reached).toEqual([]);
    expect(jobs.error).toBeNull();
    expect(jobs.notInForce).toEqual([]);
    const ran = await envReadsDuring(CREDIT_KEYS, () => runEveryFuturesJobOnce());
    expect(ran.result.ran.length).toBeGreaterThan(0);
    expect(ran.reads).toEqual([]);
    expect(ran.writes).toEqual([]);
  }, 120_000);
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
      trade = new LayeredTradeService(sql, tradeLedgerOver(ledger), matching, perks, bus, {
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 150,
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      });
      positions = new LayeredPositionService(sql, tradeLedgerOver(ledger), {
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

    it('the bare services (no layer) read the limits only through pretrade-limits.ts and refuse only with its answer', async () => {
      const bareTrade = new TradeService(sql, tradeLedgerOver(ledger), matching, perks, bus, {
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 150,
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      });
      const barePositions = new PositionService(sql, tradeLedgerOver(ledger), {
        marks: marks.source(),
        profitSource: profitSourceFromConfig(PROFIT_SOURCE),
        maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
        bus,
        now: () => NOW,
      });
      const spot = await bareTrade.listMarket({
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
      const unset = { TRADE_MAX_ORDER: undefined, TRADE_MAX_POSITION: undefined, TRADE_MAX_LOSS: undefined };
      const place = await envReadsDuring(
        CREDIT_KEYS,
        () =>
          bareTrade
            .placeOrder(principalFor(ALICE), {
              marketId: spot.id,
              side: 'buy',
              type: 'limit',
              qty: amt('2'),
              price: amt('100'),
              clientOrderId: 'alice-bare-place-f5',
            })
            .then(
              () => null,
              (err: unknown) => err,
            ),
        unset,
      );
      const opened = await envReadsDuring(
        CREDIT_KEYS,
        () =>
          barePositions
            .open({
              clientOpenId: 'f5-bare-open',
              userId: ALICE,
              symbol: 'BTC/USDT-PERP',
              side: 'long',
              size: amt('1'),
              leverage: amt('10'),
            } as OpenPositionInput)
            .then(
              () => null,
              (err: unknown) => err,
            ),
        unset,
      );
      for (const [door, run] of [
        ['placeOrder', place],
        ['open', opened],
      ] as const) {
        // The installed mill's admission answers (pretrade-limits.ts); the service itself reads no limit and writes none.
        expect((run.result as { code?: string } | null)?.code, door).toBe(MAX_ORDER_UNSET);
        expect(run.reads.length, door).toBeGreaterThan(0);
        expect([...new Set(run.reads.map((r) => r.file))], door).toEqual(['futures/pretrade-limits.ts']);
        expect(run.writes, door).toEqual([]);
      }
      expect(holdPosts()).toHaveLength(0);
      expect(lockPosts()).toHaveLength(0);
      expect(await avail()).toBe('100000');
    });

    it('FuturesError / TradeError carry mill string codes', () => {
      const ferr = new FuturesError('max-order unset', MAX_ORDER_UNSET, 400);
      expect(ferr.code).toBe('trade.max_order_unset');
      const terr = new TradeError('max-position unset', MAX_POSITION_UNSET as 'trade.slippage_cap_unset');
      expect(terr.code).toBe('trade.max_position_unset');
    });
  });
});
