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
  POST_IN_FLIGHT_BOUND_SECONDS,
} from '@intafaced/ledger-client';

import type { Market } from './types.js';
import { orderIdFor } from './ids.js';
import {
  READY_MARKET_LIFECYCLE,
  StubMatching,
  StubPerks,
  SubmitUnknownThenAbsentMatching,
  principalFor,
  PUBLISHED_TEST_FEE_SCHEDULE,
} from './testing.js';
import { tradeLedgerOver } from '../trade-ledger.js';

/**
 * Order-route chaos spine (Spec CX-7 · Plan P1-1 / P1-4 · Architect Seam B1).
 *
 * In-process: real TradeService + MemoryLedger + StubMatching. Steady state S:
 * ledger conserved, no double hold/fill/release, open orders reconcilable.
 *
 * Catalog coverage:
 *   F1 concurrent clientOrderId · F2 fill redelivery · F3 partial cancel
 *   F4 matching transport fail · F5 trade die after accept (H8c hold stays) · F6 matching restart
 *   F7 kill-switch · F8 seed public volume (order-route-seed.test.ts)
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
      `H8a: svc-trade order-route-chaos is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';

describe('svc-trade order-route-chaos (H8a PG-hard)', () => {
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
  const held = async (userId: string, assetId: string) => {
    const all = await ledger.balances('user', userId);
    return formatAmount(
      all.filter((b) => b.account.kind === 'hold' && b.account.assetId === assetId).reduce((acc, b) => acc + b.amount, 0n),
    );
  };
  const heldFor = async (userId: string, assetId: string, orderId: string) =>
    formatAmount((await ledger.balance(orderHoldAccount(userId, assetId, orderId))).amount);
  const postsWithReason = (reason: string) => ledger.journal().filter((tx) => tx.reason === reason);

  async function rest(userId: string, market: Market, side: 'buy' | 'sell', qty: string, price: string, clientOrderId: string) {
    return trade.placeOrder(principalFor(userId), {
      marketId: market.id,
      side,
      type: 'limit',
      qty: amt(qty),
      price: amt(price),
      clientOrderId,
    });
  }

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

  describe('chaos F4 — matching transport fail after hold', () => {
    it('order stays open with hold; cancel recovers full funds', async () => {
      const submitUnknown = new SubmitUnknownThenAbsentMatching();
      const service = new TradeService(sql, tradeLedgerOver(ledger), submitUnknown, perks, bus, {
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
      });
      await fund(ALICE, 'USDT', '1000');

      // #3199: the stub now throws "submit response timed out after possible dispatch" (unknown-submission recovery).
      await expect(
        service.placeOrder(principalFor(ALICE), {
          marketId: btcusdt.id,
          side: 'buy',
          type: 'limit',
          qty: amt('2'),
          price: amt('100'),
          clientOrderId: 'chaos-f4',
        }),
      ).rejects.toThrow(/timed out after possible dispatch/);

      const orderId = orderIdFor(ALICE, btcusdt.id, 'chaos-f4');
      const order = await service.findOrder(orderId);
      expect(order?.status).toBe('recovery_required');
      expect(order?.recoveryReason).toBe('SUBMIT_UNKNOWN');
      expect(order?.reconciliationKey).toBe(`trade.order.reconcile:${orderId}:SUBMIT_UNKNOWN`);
      expect(await heldFor(ALICE, 'USDT', orderId)).toBe('200');
      expect(await held(ALICE, 'USDT')).toBe('200');

      // A cancel: the engine answers not-live, so it may still have matched the order with the fill on its way. The
      // hold stays (#6874), past the in-flight bound too.
      expect((await service.cancelOrder(principalFor(ALICE), orderId)).status).toBe('recovery_required');
      await sql`UPDATE trade.orders SET engine_absent_since = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 1}) WHERE id = ${orderId}`;
      expect((await service.cancelOrder(principalFor(ALICE), orderId)).status).toBe('recovery_required');
      expect(await heldFor(ALICE, 'USDT', orderId)).toBe('200');

      // Recovery: reconcile reads the engine and the fills; nothing was matched, so the hold comes back once. Its first
      // look at the miss records it and keeps the hold (a full fill may still be settling, #8560); the owner's floor
      // later, with no listing in between and no fill, it releases.
      expect(await service.reconcileOrder(orderId, { engineMissFloorSeconds: 60 })).toMatchObject({ action: 'fail_closed' });
      expect(await heldFor(ALICE, 'USDT', orderId)).toBe('200');
      // Time passing moves the order's last change back with it, the sighting still after it (#2658).
      await sql`UPDATE trade.orders SET updated_at = now() - interval '62 seconds' WHERE id = ${orderId}`;
      await sql`UPDATE trade.operator_sweep_sightings SET first_seen_at = now() - interval '61 seconds' WHERE order_id = ${orderId}`;
      expect(await service.reconcileOrder(orderId, { engineMissFloorSeconds: 60 })).toMatchObject({ action: 'released' });
      expect(await avail(ALICE, 'USDT')).toBe('1000');
      expect(await held(ALICE, 'USDT')).toBe('0');
      expect(postsWithReason('order.hold.released')).toHaveLength(1);
      expect(ledger.totalsByAsset().USDT).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });
});
