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
import { runEngineLedgerReconcileTick } from './engine-ledger-reconcile.js';
import type { Market } from './types.js';
import { orderIdFor } from './ids.js';
import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, PUBLISHED_TEST_FEE_SCHEDULE } from './testing.js';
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
      const orderId = await openAbsent('miss-old', POST_IN_FLIGHT_BOUND_SECONDS + 1);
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
      const young = await openAbsent('miss-young', POST_IN_FLIGHT_BOUND_SECONDS - 60);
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
