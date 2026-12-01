import { TradeService } from '../controls/test-admission.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import {
  MemoryLedger,
  formatAmount,
  parseAmount as amt,
  recipes,
  userAvailable,
  orderHoldAccount,
  type LedgerClient,
} from '@intafaced/ledger-client';
import { fillsProveNoFill } from './trade-service.js';
import { runEngineLedgerReconcileTick } from './engine-ledger-reconcile.js';
import { HOLD_UNKNOWN_IN_FLIGHT_BOUND_SECONDS } from './hold-outcome.js';
import type { Market } from './types.js';
import { orderIdFor } from './ids.js';
import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor, PUBLISHED_TEST_FEE_SCHEDULE } from './testing.js';
import { tradeLedgerOver } from '../trade-ledger.js';

/**
 * CX-9 reconcile — Plan P1-5.
 *
 * Three Spec cases: orphan pending · open+hold no engine · open+engine no hold (fail closed).
 */

/**
 * A PER-RUN DATABASE, created and dropped by this suite.
 *
 * trade's SQL is schema-qualified (`trade.…`) on purpose — §2 keeps a service
 * physically unable to reach outside its own schema. That is exactly why
 * `createTestDb`'s generated schema (`test_trade_4711_1`) cannot host it, and
 * why this suite used to share the one real `trade` schema in `intafaced_test`
 * with every other worktree on the machine — truncating their rows mid-test.
 *
 * `createTestDatabase` moves the isolation boundary from the schema to the
 * DATABASE and creates the schema under its real name inside it. Every
 * statement below, and every migration, is unchanged.
 *
 * The URL is the ADMIN one (`TEST_DATABASE_URL`), not `TEST_DATABASE_URL_TRADE`: creating a
 * database needs CREATEDB, which the per-service roles deliberately lack. It
 * must still name a `*_test` database — `assertTestDatabase` refuses anything
 * else, and asks the server rather than trusting the string.
 */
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
      `H8a: svc-trade order-route-reconcile is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';

describe('H8a money suite is not skip-green', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('fillsProveNoFill — trade.fills evidence for engine-miss', () => {
  it('empty fills and filled_qty 0 is proven empty', () => {
    expect(fillsProveNoFill(0n, { count: 0, qty: 0n })).toBe(true);
  });

  it('any fill row or filled_qty is not proof of no fill', () => {
    expect(fillsProveNoFill(0n, { count: 1, qty: 0n })).toBe(false);
    expect(fillsProveNoFill(0n, { count: 1, qty: 1n })).toBe(false);
    expect(fillsProveNoFill(1n, { count: 0, qty: 0n })).toBe(false);
  });
});

describe('svc-trade order-route-reconcile (H8a PG-hard)', () => {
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

  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let matching: StubMatching;
  let perks: StubPerks;
  let trade: TradeService;
  let btcusdt: Market;

  async function fund(userId: string, assetId: string, amount: string) {
    await ledger.post(
      recipes.deposit({
        userId,
        assetId,
        amount: amt(amount),
        rail: 'test',
        railRef: `${userId}:${assetId}:${amount}:${Math.random()}`,
      }),
    );
  }

  const avail = async (userId: string, assetId: string) => formatAmount((await ledger.balance(userAvailable(userId, assetId))).amount);
  const heldFor = async (userId: string, assetId: string, orderId: string) =>
    formatAmount((await ledger.balance(orderHoldAccount(userId, assetId, orderId))).amount);

  beforeEach(async () => {
    await sql`TRUNCATE trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-trade');
    matching = new StubMatching();
    perks = new StubPerks();
    trade = new TradeService(sql, tradeLedgerOver(ledger), matching, perks, bus, {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 200,
    });
    btcusdt = await trade.listMarket({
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
  });

  /**
   * 30s, not vitest's default 10s. Dropping a DATABASE is heavier than closing a
   * pool, and when several suite files tear down at the same moment Postgres
   * serialises the drops. The work still finishes well inside this; the default
   * was sized for `sql.end()`, which is all this hook used to do.
   */

  describe('CX-9 reconcile — orphan pending', () => {
    it('deletes a pending row with no hold (never funded)', async () => {
      const orderId = orderIdFor(ALICE, btcusdt.id, 'orphan-pending');
      await sql`
        INSERT INTO trade.orders (
          id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
          hold_asset, hold_amount, fee_discount_bps
        ) VALUES (
          ${orderId}, ${ALICE}, ${btcusdt.id}, 'orphan-pending', 'buy', 'limit',
          ${'100'}::numeric, ${'2'}::numeric, 'pending', 'GTC',
          'USDT', ${'200'}::numeric, 0
        )
      `;

      await sql`
        UPDATE trade.orders
           SET updated_at = now() - make_interval(secs => ${HOLD_UNKNOWN_IN_FLIGHT_BOUND_SECONDS + 1})
         WHERE id = ${orderId}
      `;

      const result = await trade.reconcileOrder(orderId);
      expect(result.case).toBe('orphan_pending');
      expect(result.action).toBe('deleted');
      expect(result.holdBefore).toBe('0');
      expect(await trade.findOrder(orderId)).toBeNull();
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
    });

    it('keeps a pending row still inside the hold in-flight bound', async () => {
      const orderId = orderIdFor(ALICE, btcusdt.id, 'orphan-young');
      await sql`
        INSERT INTO trade.orders (
          id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
          hold_asset, hold_amount, fee_discount_bps
        ) VALUES (
          ${orderId}, ${ALICE}, ${btcusdt.id}, 'orphan-young', 'buy', 'limit',
          ${'100'}::numeric, ${'2'}::numeric, 'pending', 'GTC',
          'USDT', ${'200'}::numeric, 0
        )
      `;

      const result = await trade.reconcileOrder(orderId);
      expect(result.case).toBe('pending_in_flight');
      expect(result.action).toBe('none');
      expect(result.holdBefore).toBe('0');
      expect(result.engineLive).toBeNull();
      expect((await trade.findOrder(orderId))?.status).toBe('pending');
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
    });

    it('leaves the row when a hold commits after the balance read', async () => {
      await fund(ALICE, 'USDT', '1000');
      const orderId = orderIdFor(ALICE, btcusdt.id, 'orphan-late-hold');
      await sql`
        INSERT INTO trade.orders (
          id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
          hold_asset, hold_amount, fee_discount_bps
        ) VALUES (
          ${orderId}, ${ALICE}, ${btcusdt.id}, 'orphan-late-hold', 'buy', 'limit',
          ${'100'}::numeric, ${'2'}::numeric, 'pending', 'GTC',
          'USDT', ${'200'}::numeric, 0
        )
      `;

      const wrapped: LedgerClient = {
        post: (req) => ledger.post(req),
        balance: async (ref) => {
          const snap = await ledger.balance(ref);
          if (ref.kind === 'hold' && ref.purpose === `order:${orderId}` && snap.amount === 0n) {
            await ledger.post(recipes.orderHold({ orderId, userId: ALICE, assetId: 'USDT', amount: amt('200') }));
            return snap;
          }
          return ledger.balance(ref);
        },
        balances: (ownerType, ownerId) => ledger.balances(ownerType, ownerId),
        getTx: (id) => ledger.getTx(id),
        getTxByKey: (key) => ledger.getTxByKey(key),
      };
      const svc = new TradeService(sql, tradeLedgerOver(wrapped), matching, perks, bus, {
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 200,
      });

      const result = await svc.reconcileOrder(orderId);
      expect(result.case).toBe('pending_in_flight');
      expect(result.action).toBe('none');
      expect(result.holdBefore).toBe('0');
      expect((await trade.findOrder(orderId))?.status).toBe('pending');
      expect(await heldFor(ALICE, 'USDT', orderId)).toBe('200');
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });

  describe('CX-9 reconcile — open+hold no engine', () => {
    it('releases remainder once when engine misses and trade.fills prove empty, on a miss first sighted the floor ago', async () => {
      await fund(ALICE, 'USDT', '1000');
      const order = await trade.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('2'),
        price: amt('100'),
        clientOrderId: 'open-hold-no-engine',
      });
      expect(order.status).toBe('open');
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('200');

      matching.scriptCancelMiss(order.id);
      // The first look at the miss records it and keeps the hold: a full fill may still be settling (#8560).
      const first = await trade.reconcileOrder(order.id, { engineMissFloorSeconds: 60 });
      expect(first.case).toBe('open_hold_no_engine_unknown');
      expect(first.action).toBe('fail_closed');
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('200');
      // The owner's floor later, the book still misses it and trade.fills still show no fill.
      // Time passing moves the order's last change back with it, the sighting still after it (#2658).
      await sql`UPDATE trade.orders SET updated_at = now() - interval '62 seconds' WHERE id = ${order.id}`;
      await sql`UPDATE trade.operator_sweep_sightings SET first_seen_at = now() - interval '61 seconds' WHERE order_id = ${order.id}`;
      const result = await trade.reconcileOrder(order.id, { engineMissFloorSeconds: 60 });

      expect(result.case).toBe('open_hold_no_engine');
      expect(result.action).toBe('released');
      expect(result.engineLive).toBe(false);
      // List miss → cancel must not run (non-destructive probe).
      expect(matching.cancelledOrders).toEqual([]);
      expect(matching.listedMarkets).toContain(btcusdt.id);
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('0');
      expect(await avail(ALICE, 'USDT')).toBe('1000');
      const closed = await trade.findOrder(order.id);
      expect(closed?.status).toBe('cancelled');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('does not release when engine misses and trade.fills do not prove no fill', async () => {
      await fund(ALICE, 'USDT', '1000');
      const order = await trade.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('2'),
        price: amt('100'),
        clientOrderId: 'open-hold-unknown-fills',
      });
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('200');

      const counterId = '22222222-2222-4222-8222-222222222222';
      const fillId = '33333333-3333-4333-8333-333333333333';
      await sql`
        INSERT INTO trade.fills (
          id, order_id, counter_order_id, market_id, user_id, side, liquidity,
          price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence
        ) VALUES (
          ${fillId}, ${order.id}, ${counterId}, ${btcusdt.id}, ${ALICE}, 'buy', 'taker',
          ${'100'}::numeric, ${'0.5'}::numeric, ${'50'}::numeric, 'USDT', ${'0'}::numeric, 0, 1
        )
      `;

      matching.scriptCancelMiss(order.id);
      const journalBefore = ledger.journal().length;
      const result = await trade.reconcileOrder(order.id);

      expect(result.case).toBe('open_hold_no_engine_unknown');
      expect(result.action).toBe('fail_closed');
      expect(result.engineLive).toBe(false);
      expect(result.detail).toContain('trade.reconcile_unknown_engine_miss');
      expect(matching.cancelledOrders).toEqual([]);
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('200');
      expect(await avail(ALICE, 'USDT')).toBe('800');
      expect((await trade.findOrder(order.id))?.status).toBe('open');
      expect(ledger.journal().length).toBe(journalBefore);
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('lists before cancel when engine is live (open+hold)', async () => {
      await fund(ALICE, 'USDT', '1000');
      const order = await trade.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('2'),
        price: amt('100'),
        clientOrderId: 'open-hold-engine-live',
      });
      // placeOrder seeds liveById; list must fire before cancel.
      matching.listedMarkets.length = 0;
      matching.cancelledOrders.length = 0;

      const result = await trade.reconcileOrder(order.id);

      expect(result.case).toBe('open_hold_engine_cleared');
      expect(result.engineLive).toBe(true);
      expect(matching.listedMarkets[0]).toBe(btcusdt.id);
      expect(matching.cancelledOrders).toEqual([order.id]);
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });

  describe('CX-9 reconcile — open+engine no hold (fail closed)', () => {
    it('never invents a hold; terminalizes and reports fail_closed', async () => {
      await fund(ALICE, 'USDT', '1000');
      const order = await trade.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('2'),
        price: amt('100'),
        clientOrderId: 'open-engine-no-hold',
      });
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('200');

      // Simulate hold drained without a terminal order status (the forbidden dual-state).
      await ledger.post(
        recipes.orderHoldRelease({
          orderId: order.id,
          userId: ALICE,
          assetId: 'USDT',
          amount: amt('200'),
          sequence: 0,
        }),
      );
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('0');
      expect((await trade.findOrder(order.id))?.status).toBe('open');

      // Engine still considers the order live (default stub cancel → cancelled true).
      const result = await trade.reconcileOrder(order.id);

      expect(result.case).toBe('open_engine_no_hold');
      expect(result.action).toBe('fail_closed');
      expect(result.engineLive).toBe(true);
      expect(result.holdBefore).toBe('0');
      // No second hold invented — available stays whole after the manual release.
      expect(await avail(ALICE, 'USDT')).toBe('1000');
      expect(await heldFor(ALICE, 'USDT', order.id)).toBe('0');
      expect((await trade.findOrder(order.id))?.status).toBe('cancelled');
      // Only one order.hold and one order.hold.released for this order.
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });

  describe('scheduled reconcile age floor', () => {
    async function insertPending(clientOrderId: string): Promise<string> {
      const orderId = orderIdFor(ALICE, btcusdt.id, clientOrderId);
      await sql`
        INSERT INTO trade.orders (
          id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
          hold_asset, hold_amount, fee_discount_bps
        ) VALUES (
          ${orderId}, ${ALICE}, ${btcusdt.id}, ${clientOrderId}, 'buy', 'limit',
          ${'100'}::numeric, ${'2'}::numeric, 'pending', 'GTC',
          'USDT', ${'200'}::numeric, 0
        )
      `;
      return orderId;
    }

    function tickMatching(orderId: string, afterPlan?: () => Promise<void>) {
      return {
        listMarkets: async () => ({ markets: [btcusdt.id] }),
        reconcile: async () => {
          if (afterPlan) await afterPlan();
          return {
            checked: 1,
            agreed: 0,
            refusals: 0,
            ok: true,
            findings: [
              {
                orderId,
                case: 'counterpart_unfunded_engine_missing' as const,
                verdict: 'auto' as const,
                engine: 'engine: NOT LIVE',
                counterpart: 'counterpart: PENDING funded=false',
                reason: 'intent row the ledger never funded',
              },
            ],
          };
        },
      };
    }

    it('keeps a pending row younger than the floor', async () => {
      const orderId = await insertPending('tick-young');
      const result = await runEngineLedgerReconcileTick({
        sql,
        ledger,
        matching: tickMatching(orderId),
      });
      expect(result.deleted).toEqual([]);
      expect(result.plan.deleteUnfundedPendingIds).toEqual([orderId]);
      expect((await trade.findOrder(orderId))?.status).toBe('pending');
      expect(await heldFor(ALICE, 'USDT', orderId)).toBe('0');
    });

    it('deletes a pending row older than the floor', async () => {
      const orderId = await insertPending('tick-old');
      await sql`
        UPDATE trade.orders
           SET updated_at = now() - make_interval(secs => ${HOLD_UNKNOWN_IN_FLIGHT_BOUND_SECONDS + 1})
         WHERE id = ${orderId}
      `;
      const result = await runEngineLedgerReconcileTick({
        sql,
        ledger,
        matching: tickMatching(orderId),
      });
      expect(result.deleted).toEqual([orderId]);
      expect(await trade.findOrder(orderId)).toBeNull();
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
    });

    it('leaves the row when a hold commits after the plan read', async () => {
      await fund(ALICE, 'USDT', '1000');
      const orderId = await insertPending('tick-late-hold');
      const result = await runEngineLedgerReconcileTick({
        sql,
        ledger,
        matching: tickMatching(orderId, async () => {
          await ledger.post(recipes.orderHold({ orderId, userId: ALICE, assetId: 'USDT', amount: amt('200') }));
        }),
      });
      expect(result.plan.deleteUnfundedPendingIds).toEqual([orderId]);
      expect(result.deleted).toEqual([]);
      expect((await trade.findOrder(orderId))?.status).toBe('pending');
      expect(await heldFor(ALICE, 'USDT', orderId)).toBe('200');
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });

  // #7025: a cancel that found the engine without the order marks it for reconciliation only when someone cancels
  // again past the in-flight bound. The scheduled tick marks it by itself, and keeps its hold: the fill may still land.
  describe('scheduled reconcile: an engine miss past the in-flight bound', () => {
    const quiet = {
      listMarkets: async () => ({ markets: [btcusdt.id] }),
      reconcile: async () => ({ checked: 1, agreed: 1, refusals: 0, ok: true, findings: [] }),
    };

    async function openAbsent(clientOrderId: string, absentForSeconds: number | null): Promise<string> {
      await fund(ALICE, 'USDT', '1000');
      const orderId = orderIdFor(ALICE, btcusdt.id, clientOrderId);
      await sql`
        INSERT INTO trade.orders (
          id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
          hold_asset, hold_amount, fee_discount_bps, engine_absent_at_cancel, engine_absent_since
        ) VALUES (
          ${orderId}, ${ALICE}, ${btcusdt.id}, ${clientOrderId}, 'buy', 'limit',
          ${'100'}::numeric, ${'2'}::numeric, 'open', 'GTC',
          'USDT', ${'200'}::numeric, 0, ${absentForSeconds !== null},
          ${absentForSeconds === null ? null : sql`now() - make_interval(secs => ${absentForSeconds})`}
        )
      `;
      await ledger.post(recipes.orderHold({ orderId, userId: ALICE, assetId: 'USDT', amount: amt('200') }));
      return orderId;
    }

    it('moves an order missed past the bound to recovery_required, hold kept, nothing posted', async () => {
      const orderId = await openAbsent('miss-old', HOLD_UNKNOWN_IN_FLIGHT_BOUND_SECONDS + 1);
      const posts = ledger.journal().length;
      const result = await runEngineLedgerReconcileTick({ sql, ledger, matching: quiet });
      expect(result.markedRecoveryRequired).toEqual([orderId]);
      const [row] = await sql<Array<{ status: string; recovery_reason: string; reconciliation_key: string }>>`
        SELECT status, recovery_reason, reconciliation_key FROM trade.orders WHERE id = ${orderId}
      `;
      expect(row).toEqual({
        status: 'recovery_required',
        recovery_reason: 'RECONCILIATION_REQUIRED',
        reconciliation_key: `trade.order.reconcile:${orderId}:RECONCILIATION_REQUIRED`,
      });
      expect(await heldFor(ALICE, 'USDT', orderId)).toBe('200');
      expect(ledger.journal()).toHaveLength(posts);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('leaves an order missed inside the bound, and one never missed, open', async () => {
      const young = await openAbsent('miss-young', HOLD_UNKNOWN_IN_FLIGHT_BOUND_SECONDS - 60);
      const never = await openAbsent('miss-never', null);
      const result = await runEngineLedgerReconcileTick({ sql, ledger, matching: quiet });
      expect(result.markedRecoveryRequired).not.toContain(young);
      expect(result.markedRecoveryRequired).not.toContain(never);
      expect((await trade.findOrder(young))?.status).toBe('open');
      expect((await trade.findOrder(never))?.status).toBe('open');
      expect(await heldFor(ALICE, 'USDT', young)).toBe('200');
    });
  });
});
