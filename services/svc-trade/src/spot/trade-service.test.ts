import { TradeService, layeredTradeService } from '../controls/test-admission.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { InsufficientFundsError, LedgerError, stampPostAttempts, MemoryLedger, formatAmount, houseFees, parseAmount as amt, recipes, userAvailable, orderHoldAccount, type MemoryLedgerBook, type LedgerTx, type PostRequest, provesPostNotCommitted, POST_IN_FLIGHT_BOUND_SECONDS } from '@intafaced/ledger-client';

import { TradeError, type Market } from './types.js';
import { type HoldUnknownAlert } from './hold-outcome.js';
import { fakeOrder, presentCcxtOrder } from '../private-rest.js';
import {} from '../mm/fill-account.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor, restsInFull } from './testing.js';
import {} from './fee-schedule.js';
import { withBracketPlace } from './bracket-place.js';
import { withOcoPlace } from './oco-place.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const LayeredTradeService = layeredTradeService(withBracketPlace, withOcoPlace);

const TRADE_READ = ['trade:read'] as const;

/**
 * A PER-RUN DATABASE, created and dropped by this suite.
 *
 * This test applies every forward migration, which means it MUTATES THE SCHEMA
 * of whatever it points at. Pointed at the shared `intafaced` database it
 * applied an unmerged branch's migration there, and `main`'s own svc-trade
 * tests began failing on a branch that had never touched them. A test that
 * changes shared state is not a test, it is a deployment. #211 moved it to
 * `intafaced_test`, which fixed that and left the smaller version of it:
 * `intafaced_test` is shared across worktrees too, so two agents running THIS
 * FILE still truncated each other's `trade.orders` mid-test.
 *
 * trade's SQL is schema-qualified (`trade.…`) on purpose — §2 keeps a service
 * physically unable to reach outside its own schema. That is exactly why
 * `createTestDb`'s generated schema (`test_trade_4711_1`) cannot host it, the
 * way it hosts svc-ledger. `createTestDatabase` moves the isolation boundary
 * from the schema to the DATABASE and creates `trade` under its real name
 * inside it. Every statement below, and every migration, is unchanged.
 *
 * The URL is the ADMIN one (`TEST_DATABASE_URL`), not `TEST_DATABASE_URL_TRADE`:
 * creating a database needs CREATEDB, which the per-service roles deliberately
 * lack. It must still name a `*_test` database — `assertTestDatabase` refuses
 * anything else, and asks the server rather than trusting the string.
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
      `H8a: svc-trade trade-service is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CAROL = '33333333-3333-4333-8333-333333333333';


describe('svc-trade trade-service (H8a PG-hard)', () => {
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
  let ethusdt: Market;

  async function fund(userId: string, assetId: string, amount: string) {
    await ledger.post(
      recipes.deposit({ userId, assetId, amount: amt(amount), rail: 'test', railRef: `${userId}:${assetId}:${amount}:${Math.random()}` }),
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
  const fees = async (assetId: string) => formatAmount((await ledger.balance(houseFees('trade', assetId))).amount);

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
    await sql`TRUNCATE trade.convert_quotes, trade.order_replace_requests, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-trade');
    matching = new StubMatching();
    perks = new StubPerks();
    trade = new LayeredTradeService(sql, tradeLedgerOver(ledger), matching, perks, bus, {
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 150,
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      paperOptionsStartBalance: amt('1000'),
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

    ethusdt = await trade.listMarket({
      symbol: 'ETH/USDT',
      baseAsset: 'ETH',
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.001'),
      minQty: amt('0.001'),
      maxQty: null,
      minNotional: amt('1'),
      makerBps: 100,
      takerBps: 200,
    });
  });

  describe('place → hold → fill → settle', () => {
    it('holds, matches, settles six entries, and the books close', async () => {
      await fund(BOB, 'BTC', '5');
      await fund(ALICE, 'USDT', '1000');

      const maker = await rest(BOB, btcusdt, 'sell', '2', '100', 'bob-1');
      expect(maker.status).toBe('open');
      expect(maker.lifecycleProof?.action).toBe('PLACE');
      expect(maker.lifecycleProof?.decision).toBe('ELIGIBLE');
      const persistedProof = await sql<Array<{ kind: string; action: string | null; decision: string | null }>>`
        SELECT jsonb_typeof(lifecycle_proof) AS kind, lifecycle_proof->>'action' AS action, lifecycle_proof->>'decision' AS decision
        FROM trade.orders WHERE id = ${maker.id}
      `;
      expect(persistedProof[0]).toEqual({ kind: 'object', action: 'PLACE', decision: 'ELIGIBLE' });
      expect(await held(BOB, 'BTC')).toBe('2');
      expect(await avail(BOB, 'BTC')).toBe('3');

      matching.scriptFills([{ makerOrderId: maker.id, makerAccountId: BOB, price: '100', qty: '2' }]);

      const taker = await trade.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('2'),
        price: amt('100'),
        clientOrderId: 'alice-1',
      });

      expect(taker.status).toBe('filled');
      expect(formatAmount(taker.filledQty)).toBe('2');

      expect(await avail(ALICE, 'USDT')).toBe('800');
      expect(await held(ALICE, 'USDT')).toBe('0');
      expect(await avail(ALICE, 'BTC')).toBe('1.996');

      expect(await avail(BOB, 'BTC')).toBe('3');
      expect(await held(BOB, 'BTC')).toBe('0');
      expect(await avail(BOB, 'USDT')).toBe('199.8');

      expect(await fees('BTC')).toBe('0.004');
      expect(await fees('USDT')).toBe('0.2');

      expect(ledger.totalsByAsset()).toEqual({ BTC: '0', USDT: '0' });
      expect(ledger.reconcile()).toEqual({ ok: true });
      expect(ledger.verifyChain()).toEqual({ ok: true });
    });









  });


  describe('cancel before fill', () => {






    it('mass-cancel pulls the authenticated account and leaves another owner', async () => {
      await fund(ALICE, 'USDT', '1000');
      await fund(BOB, 'USDT', '1000');
      const alice = await rest(ALICE, btcusdt, 'buy', '2', '100', 'alice-mass');
      const bob = await rest(BOB, btcusdt, 'buy', '1', '99', 'bob-mass');

      const pulled = await trade.massCancelOrders(principalFor(ALICE), btcusdt.id);

      expect(pulled.map((o) => o.id)).toEqual([alice.id]);
      expect(pulled[0]!.status).toBe('cancelled');
      expect(matching.massCancels).toEqual([{ marketId: btcusdt.id, accountId: ALICE }]);
      expect(JSON.stringify(matching.massCancels[0])).not.toContain('sessionId');
      expect(await held(ALICE, 'USDT')).toBe('0');
      expect(await avail(ALICE, 'USDT')).toBe('1000');
      expect((await trade.getOrder(principalFor(BOB, TRADE_READ), bob.id)).status).toBe('open');
      expect(await held(BOB, 'USDT')).toBe('99');
    });

    it('mass-cancel for another principal does not pull this account', async () => {
      await fund(ALICE, 'USDT', '1000');
      const alice = await rest(ALICE, btcusdt, 'buy', '2', '100', 'alice-keep');
      const pulled = await trade.massCancelOrders(principalFor(CAROL), btcusdt.id);
      expect(pulled).toEqual([]);
      expect(matching.massCancels).toEqual([{ marketId: btcusdt.id, accountId: CAROL }]);
      expect((await trade.getOrder(principalFor(ALICE, TRADE_READ), alice.id)).status).toBe('open');
      expect(await held(ALICE, 'USDT')).toBe('200');
    });

    it('keeps the hold when the engine says the order is not live, and sends it to reconciliation past the in-flight bound', async () => {
      await fund(ALICE, 'USDT', '1000');
      const order = await rest(ALICE, btcusdt, 'buy', '2', '100', 'alice-1');
      matching.scriptCancelMiss(order.id);

      expect((await trade.cancelOrder(principalFor(ALICE), order.id)).status).toBe('open');
      expect(await held(ALICE, 'USDT')).toBe('200');

      await sql`UPDATE trade.orders SET engine_absent_since = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 1}) WHERE id = ${order.id}`;
      expect((await trade.cancelOrder(principalFor(ALICE), order.id)).status).toBe('recovery_required');
      expect(await held(ALICE, 'USDT')).toBe('200');
    });
  });


  describe('native amend', () => {




    it('qty-down stores committed fill sum plus the new remaining when filled_qty is stale', async () => {
      await fund(BOB, 'BTC', '10');
      await fund(ALICE, 'USDT', '1000');
      const maker = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-stale-fill');
      const taker = await rest(ALICE, btcusdt, 'buy', '10', '100', 'alice-stale-fill');

      const post = ledger.post.bind(ledger);
      ledger.post = async (request) => {
        if (request.reason === 'trade.fill') throw new Error('died before tradeFill');
        return post(request);
      };
      const fill = {
        marketId: btcusdt.id,
        makerOrderId: maker.id,
        takerOrderId: taker.id,
        price: '100',
        qty: '4',
        sequence: 42,
      };
      await expect(trade.settleFillEvent(fill)).rejects.toThrow('died before tradeFill');
      ledger.post = post;
      await sql`
        UPDATE trade.orders
           SET filled_qty = 0
         WHERE id IN (${maker.id}, ${taker.id})
      `;

      const [sumRow] = await sql<Array<{ qty: string }>>`
        SELECT COALESCE(SUM(qty), 0)::text AS qty
          FROM trade.fills
         WHERE order_id = ${taker.id}
      `;
      const committedFillQty = amt(sumRow?.qty ?? '0');
      expect(formatAmount(committedFillQty)).toBe('4');
      expect(postsWithReason('trade.fill')).toHaveLength(0);

      const outcome = await trade.amendOrder(principalFor(ALICE), taker.id, { qty: amt('1') });

      expect(outcome).toMatchObject({ accepted: true, code: 'AMENDED' });
      expect(formatAmount(outcome.order.qty)).toBe(formatAmount(committedFillQty + amt('1')));
      const [amendEvent] = await sql<Array<{ quantity: string }>>`
        SELECT quantity::text AS quantity
          FROM trade.order_events
         WHERE order_id = ${taker.id}
           AND kind = 'amend'
      `;
      expect(formatAmount(amt(amendEvent?.quantity ?? '0'))).toBe('5');

      await trade.settleFillEvent(fill);

      const settled = await trade.getOrder(principalFor(ALICE, ['trade:read']), taker.id);
      expect(settled.filledQty <= settled.qty).toBe(true);
      expect(formatAmount(settled.filledQty)).toBe('4');
      expect(postsWithReason('trade.fill')).toHaveLength(1);
      expect(await heldFor(ALICE, 'USDT', taker.id)).toBe('100');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('does not pay a qty-down again when an unsettled fill leaves the hold pot above the stale remainder', async () => {
      await fund(BOB, 'BTC', '10');
      await fund(ALICE, 'USDT', '1000');
      const maker = await rest(BOB, btcusdt, 'sell', '4', '100', 'bob-unsettled-release');
      const taker = await rest(ALICE, btcusdt, 'buy', '4', '100', 'alice-unsettled-release');
      expect(await heldFor(ALICE, 'USDT', taker.id)).toBe('400');
      expect(await avail(ALICE, 'USDT')).toBe('600');

      const post = ledger.post.bind(ledger);
      ledger.post = async (request) => {
        if (request.reason === 'trade.fill') throw new Error('died before tradeFill');
        return post(request);
      };
      const fill = {
        marketId: btcusdt.id,
        makerOrderId: maker.id,
        takerOrderId: taker.id,
        price: '100',
        qty: '2',
        sequence: 77,
      };
      await expect(trade.settleFillEvent(fill)).rejects.toThrow('died before tradeFill');
      ledger.post = post;
      expect(postsWithReason('trade.fill')).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', taker.id)).toBe('400');

      const versionKey = `order.release:${taker.id}:2`;
      ledger.post = async (request) => {
        const posted = await post(request);
        if (request.idempotencyKey === versionKey) throw new Error('crash after versioned release committed');
        return posted;
      };
      await expect(trade.amendOrder(principalFor(ALICE), taker.id, { qty: amt('1') })).rejects.toThrow(
        'crash after versioned release committed',
      );
      ledger.post = post;

      expect(await heldFor(ALICE, 'USDT', taker.id)).toBe('300');
      expect(await avail(ALICE, 'USDT')).toBe('700');

      expect((await trade.cancelOrder(principalFor(ALICE), taker.id)).status).toBe('open');
      expect(await heldFor(ALICE, 'USDT', taker.id)).toBe('300');
      expect(postsWithReason('order.hold.released').map((tx) => tx.idempotencyKey)).toEqual([versionKey]);

      expect(await trade.sweepUnbookedFills({ minAgeSeconds: 0 })).toMatchObject({ paid: 1, unpaid: [] });
      if ((await trade.getOrder(principalFor(ALICE, ['trade:read']), taker.id)).status === 'open') {
        await trade.cancelOrder(principalFor(ALICE), taker.id);
      }
      expect(await avail(ALICE, 'USDT')).toBe('800');
      expect(await heldFor(ALICE, 'USDT', taker.id)).toBe('0');
      const releases = postsWithReason('order.hold.released');
      expect(releases.map((tx) => tx.idempotencyKey).sort()).toEqual([`order.release:${taker.id}:0`, versionKey].sort());
      const terminal = releases.find((tx) => tx.idempotencyKey === `order.release:${taker.id}:0`);
      const terminalAmount = terminal?.entries.find((entry) => entry.direction === 'credit')?.amount;
      expect(formatAmount(terminalAmount ?? 0n)).toBe('100');
      const versioned = releases.find((tx) => tx.idempotencyKey === versionKey);
      const versionedAmount = versioned?.entries.find((entry) => entry.direction === 'credit')?.amount;
      expect(formatAmount(versionedAmount ?? 0n)).toBe('100');
      expect(postsWithReason('trade.fill')).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a cancel that crashes after the sequence-0 release posted retries with the same amount', async () => {
      await fund(BOB, 'BTC', '10');
      await fund(ALICE, 'USDT', '1000');
      const maker = await rest(BOB, btcusdt, 'sell', '4', '100', 'bob-retry-key');
      const taker = await rest(ALICE, btcusdt, 'buy', '4', '100', 'alice-retry-key');

      const post = ledger.post.bind(ledger);
      ledger.post = async (request) => {
        if (request.reason === 'trade.fill') throw new Error('died before tradeFill');
        return post(request);
      };
      await expect(
        trade.settleFillEvent({
          marketId: btcusdt.id,
          makerOrderId: maker.id,
          takerOrderId: taker.id,
          price: '100',
          qty: '1',
          sequence: 88,
        }),
      ).rejects.toThrow('died before tradeFill');
      ledger.post = post;
      const terminalKey = `order.release:${taker.id}:0`;
      expect((await trade.cancelOrder(principalFor(ALICE), taker.id)).status).toBe('open');
      expect(postsWithReason('order.hold.released').filter((tx) => tx.idempotencyKey === terminalKey)).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', taker.id)).toBe('400');

      ledger.post = async (request) => {
        const posted = await post(request);
        if (request.idempotencyKey === terminalKey) throw new Error('crash after terminal release committed');
        return posted;
      };
      expect(await trade.sweepUnbookedFills({ minAgeSeconds: 0 })).toMatchObject({
        paid: 1,
        unpaid: [],
        unclosed: [{ orderId: taker.id, error: 'crash after terminal release committed' }],
      });
      ledger.post = post;
      expect((await trade.getOrder(principalFor(ALICE, ['trade:read']), taker.id)).status).toBe('open');

      const retried: bigint[] = [];
      ledger.post = async (request) => {
        if (request.idempotencyKey === terminalKey) {
          retried.push(request.entries.find((entry) => entry.direction === 'credit')?.amount ?? -1n);
        }
        return post(request);
      };
      await trade.cancelOrder(principalFor(ALICE), taker.id);
      ledger.post = post;
      expect(retried).toEqual([amt('300')]);

      const order = await trade.getOrder(principalFor(ALICE, ['trade:read']), taker.id);
      expect(order.status).toBe('cancelled');
      const terminal = postsWithReason('order.hold.released').filter((tx) => tx.idempotencyKey === terminalKey);
      expect(terminal).toHaveLength(1);
      expect(formatAmount(terminal[0]?.entries.find((entry) => entry.direction === 'credit')?.amount ?? 0n)).toBe('300');
      expect(await heldFor(ALICE, 'USDT', taker.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('qty-down amend ahead of an unsettled engine fill refuses without releasing the fill hold, and the fill settles in full afterwards', async () => {
      await fund(ALICE, 'USDT', '1000');
      await fund(BOB, 'BTC', '10');
      const buy = await rest(ALICE, btcusdt, 'buy', '10', '100', 'alice-ahead-fill');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-ahead-fill');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('1000');

      matching.liveRemaining.set(buy.id, '6');

      const refused = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('3') });
      expect(refused).toMatchObject({
        accepted: false,
        code: 'NOT_AMENDABLE',
        reasonCode: 'trade.amend_ahead_of_fill',
        reconciliationRequired: false,
      });
      expect(matching.amended).toHaveLength(0);
      expect(postsWithReason('order.hold.released')).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('1000');
      expect(formatAmount(refused.order.qty)).toBe('10');

      await trade.settleFillEvent({
        marketId: btcusdt.id,
        makerOrderId: buy.id,
        takerOrderId: sell.id,
        price: '100',
        qty: '4',
        sequence: 91,
        makerAccountId: ALICE,
        takerAccountId: BOB,
      });
      expect(postsWithReason('trade.fill')).toHaveLength(1);
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('600');
      expect(await avail(ALICE, 'BTC')).toBe('3.996');

      const amended = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('3') });
      expect(amended).toMatchObject({ accepted: true, code: 'AMENDED' });
      expect(formatAmount(amended.order.qty)).toBe('7');
      expect(formatAmount(amended.order.filledQty)).toBe('4');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('300');
      expect(await avail(ALICE, 'USDT')).toBe('300');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('same-remainder amend ahead of an unsettled engine fill refuses without releasing the fill hold', async () => {
      await fund(ALICE, 'USDT', '1000');
      await fund(BOB, 'BTC', '10');
      const buy = await rest(ALICE, btcusdt, 'buy', '10', '100', 'alice-same-rem-ahead');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-same-rem-ahead');

      matching.liveRemaining.set(buy.id, '6');

      const refused = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('6') });
      expect(refused).toMatchObject({
        accepted: false,
        code: 'NOT_AMENDABLE',
        reasonCode: 'trade.amend_ahead_of_fill',
        reconciliationRequired: false,
      });
      expect(postsWithReason('order.hold.released')).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('1000');
      expect(formatAmount(refused.order.qty)).toBe('10');

      await trade.settleFillEvent({
        marketId: btcusdt.id,
        makerOrderId: buy.id,
        takerOrderId: sell.id,
        price: '100',
        qty: '4',
        sequence: 92,
        makerAccountId: ALICE,
        takerAccountId: BOB,
      });
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('600');

      const retry = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('6') });
      expect(retry).toMatchObject({ accepted: true, idempotent: true, code: 'IDEMPOTENT_RETRY' });
      expect(postsWithReason('order.hold.released')).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('600');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a fill crossing between listOrders and matching.amend is refused without releasing the fill hold', async () => {
      await fund(ALICE, 'USDT', '1000');
      await fund(BOB, 'BTC', '10');
      const buy = await rest(ALICE, btcusdt, 'buy', '10', '100', 'alice-toctou-amend');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-toctou-amend');

      const baseAmend = matching.amend.bind(matching);
      matching.amendScript = async (marketId, orderId, request) => {
        matching.amendScript = null;
        matching.liveRemaining.set(buy.id, '6');
        return baseAmend(marketId, orderId, request);
      };

      const refused = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('3') });
      expect(refused).toMatchObject({
        accepted: false,
        code: 'NOT_AMENDABLE',
        reasonCode: 'trade.amend_ahead_of_fill',
        reconciliationRequired: false,
      });
      expect(postsWithReason('order.hold.released')).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('1000');
      expect(formatAmount(refused.order.qty)).toBe('10');

      await trade.settleFillEvent({
        marketId: btcusdt.id,
        makerOrderId: buy.id,
        takerOrderId: sell.id,
        price: '100',
        qty: '4',
        sequence: 93,
        makerAccountId: ALICE,
        takerAccountId: BOB,
      });
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('600');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a lost amend release reply while a concurrent fill debits the same pot still records amend_released once', async () => {
      await fund(BOB, 'BTC', '10');
      await fund(ALICE, 'USDT', '1000');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-lost-reply-landed');
      const buy = await rest(ALICE, btcusdt, 'buy', '10', '100', 'alice-lost-reply-landed');

      const post = ledger.post.bind(ledger);
      let capturedFillPost: PostRequest | null = null;
      ledger.post = async (request) => {
        if (request.reason === 'trade.fill') {
          capturedFillPost = request;
          throw new Error('died before tradeFill');
        }
        return post(request);
      };
      const fill = {
        marketId: btcusdt.id,
        makerOrderId: buy.id,
        takerOrderId: sell.id,
        price: '100',
        qty: '2',
        sequence: 94,
        makerAccountId: ALICE,
        takerAccountId: BOB,
      };
      await expect(trade.settleFillEvent(fill)).rejects.toThrow('died before tradeFill');
      if (!capturedFillPost) throw new Error('expected fill post');
      const fillPost = capturedFillPost;
      ledger.post = post;
      matching.liveRemaining.set(buy.id, '8');

      const versionKey = `order.release:${buy.id}:2`;
      ledger.post = async (request) => {
        const posted = await post(request);
        if (request.idempotencyKey === versionKey) {
          ledger.post = post;
          await post(fillPost);
          throw new Error('reply lost after release committed');
        }
        return posted;
      };

      await expect(trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('3') })).rejects.toThrow('reply lost after release committed');
      ledger.post = post;

      const afterAmend = await trade.getOrder(principalFor(ALICE, ['trade:read']), buy.id);
      expect(formatAmount(afterAmend.amendReleased)).toBe('500');
      expect(formatAmount(afterAmend.qty)).toBe('5');
      expect(afterAmend.engineVersion).toBe(2);
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('300');
      expect(await avail(ALICE, 'USDT')).toBe('500');

      const cancelled = await trade.cancelOrder(principalFor(ALICE), buy.id);
      expect(cancelled.status).toBe('cancelled');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('0');
      expect(await avail(ALICE, 'USDT')).toBe('800');
      const releases = postsWithReason('order.hold.released');
      expect(releases.map((tx) => tx.idempotencyKey).sort()).toEqual([`order.release:${buy.id}:0`, versionKey].sort());
      const terminal = releases.find((tx) => tx.idempotencyKey === `order.release:${buy.id}:0`);
      expect(formatAmount(terminal?.entries.find((e) => e.direction === 'credit')?.amount ?? 0n)).toBe('300');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a failed amend release while a concurrent fill debits the same amount from the pot does not record amend_released', async () => {
      await fund(BOB, 'BTC', '10');
      await fund(ALICE, 'USDT', '1000');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-lost-reply-missed');
      const buy = await rest(ALICE, btcusdt, 'buy', '10', '100', 'alice-lost-reply-missed');

      const post = ledger.post.bind(ledger);
      let capturedFillPost: PostRequest | null = null;
      ledger.post = async (request) => {
        if (request.reason === 'trade.fill') {
          capturedFillPost = request;
          throw new Error('died before tradeFill');
        }
        return post(request);
      };
      const fill = {
        marketId: btcusdt.id,
        makerOrderId: buy.id,
        takerOrderId: sell.id,
        price: '100',
        qty: '4',
        sequence: 95,
        makerAccountId: ALICE,
        takerAccountId: BOB,
      };
      await expect(trade.settleFillEvent(fill)).rejects.toThrow('died before tradeFill');
      if (!capturedFillPost) throw new Error('expected fill post');
      const fillPost = capturedFillPost;
      ledger.post = post;
      matching.liveRemaining.set(buy.id, '6');

      const versionKey = `order.release:${buy.id}:2`;
      ledger.post = async (request) => {
        if (request.idempotencyKey === versionKey) {
          ledger.post = post;
          await post(fillPost);
          throw new Error('release never reached ledger');
        }
        return post(request);
      };

      await expect(trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('2') })).rejects.toThrow('release never reached ledger');
      ledger.post = post;

      const afterAmend = await trade.getOrder(principalFor(ALICE, ['trade:read']), buy.id);
      expect(formatAmount(afterAmend.amendReleased)).toBe('0');
      expect(formatAmount(afterAmend.qty)).toBe('6');
      expect(afterAmend.engineVersion).toBe(2);
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('600');
      expect(postsWithReason('order.hold.released')).toHaveLength(0);

      const retried = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('2') });
      expect(retried).toMatchObject({ accepted: true, idempotent: true, code: 'IDEMPOTENT_RETRY' });
      expect(formatAmount(retried.order.amendReleased)).toBe('400');
      expect(formatAmount(retried.order.qty)).toBe('6');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('200');
      expect(await avail(ALICE, 'USDT')).toBe('400');
      expect(postsWithReason('order.hold.released').map((tx) => tx.idempotencyKey)).toEqual([versionKey]);

      const cancelled = await trade.cancelOrder(principalFor(ALICE), buy.id);
      expect(cancelled.status).toBe('cancelled');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('0');
      expect(await avail(ALICE, 'USDT')).toBe('600');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('cancelling after a failed amend release with the engine still at version 2 releases the full remaining hold', async () => {
      await fund(BOB, 'BTC', '10');
      await fund(ALICE, 'USDT', '1000');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-cancel-after-failed-release');
      const buy = await rest(ALICE, btcusdt, 'buy', '10', '100', 'alice-cancel-after-failed-release');

      await trade.settleFillEvent({
        marketId: btcusdt.id,
        makerOrderId: buy.id,
        takerOrderId: sell.id,
        price: '100',
        qty: '4',
        sequence: 96,
        makerAccountId: ALICE,
        takerAccountId: BOB,
      });
      matching.liveRemaining.set(buy.id, '6');

      const post = ledger.post.bind(ledger);
      const versionKey = `order.release:${buy.id}:2`;
      ledger.post = async (request) => {
        if (request.idempotencyKey === versionKey) throw new Error('release never reached ledger');
        return post(request);
      };
      await expect(trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('2') })).rejects.toThrow('release never reached ledger');
      ledger.post = post;

      const cancelled = await trade.cancelOrder(principalFor(ALICE), buy.id);
      expect(cancelled.status).toBe('cancelled');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('0');
      expect(await avail(ALICE, 'USDT')).toBe('600');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a fill committing after PATCH acceptance and before local hold update is not double-counted into qty', async () => {
      await fund(BOB, 'BTC', '10');
      await fund(ALICE, 'USDT', '1000');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-post-patch-fill');
      const buy = await rest(ALICE, btcusdt, 'buy', '10', '100', 'alice-post-patch-fill');

      const baseAmend = matching.amend.bind(matching);
      matching.amendScript = async (marketId, orderId, request) => {
        matching.amendScript = null;
        const result = await baseAmend(marketId, orderId, request);
        matching.liveRemaining.set(buy.id, '2');
        await trade.settleFillEvent({
          marketId: btcusdt.id,
          makerOrderId: buy.id,
          takerOrderId: sell.id,
          price: '100',
          qty: '1',
          sequence: 97,
          makerAccountId: ALICE,
          takerAccountId: BOB,
        });
        return result;
      };

      const amended = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('3') });
      expect(amended).toMatchObject({ accepted: true, code: 'AMENDED' });
      expect(formatAmount(amended.order.qty)).toBe('3');
      expect(formatAmount(amended.order.filledQty)).toBe('1');
      expect(formatAmount(amended.order.amendReleased)).toBe('700');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('200');
      expect(await avail(ALICE, 'USDT')).toBe('700');

      const second = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('1') });
      expect(second).toMatchObject({ accepted: true, code: 'AMENDED' });
      expect(formatAmount(second.order.qty)).toBe('2');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('100');
      expect(await avail(ALICE, 'USDT')).toBe('800');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });

  describe('partial fill then cancel', () => {



    it('a cancel event that arrives before its fill keeps the hold, and the fill still settles', async () => {
      await fund(ALICE, 'USDT', '1000');
      await fund(BOB, 'BTC', '10');
      const buy = await rest(ALICE, btcusdt, 'buy', '4', '100', 'alice-bid');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-sell');
      expect(await heldFor(BOB, 'BTC', sell.id)).toBe('10');

      await expect(trade.releaseOnCancelEvent(sell.id, '6')).rejects.toMatchObject({ code: 'trade.cancel_ahead_of_fill' });
      expect(await heldFor(BOB, 'BTC', sell.id)).toBe('10');
      expect(postsWithReason('order.hold.released')).toHaveLength(0);

      await trade.settleFillEvent({
        marketId: btcusdt.id,
        makerOrderId: buy.id,
        takerOrderId: sell.id,
        price: '100',
        qty: '4',
        sequence: 1,
        makerAccountId: ALICE,
        takerAccountId: BOB,
      });
      await trade.releaseOnCancelEvent(sell.id, '6');

      expect(await heldFor(BOB, 'BTC', sell.id)).toBe('0');
      expect(await avail(BOB, 'BTC')).toBe('6');
      expect(await held(ALICE, 'USDT')).toBe('0');
      expect(await avail(ALICE, 'USDT')).toBe('600');
      expect(postsWithReason('trade.fill')).toHaveLength(1);
      expect((await trade.getOrder(principalFor(BOB, ['trade:read']), sell.id)).status).toBe('cancelled');
      expect((await trade.getOrder(principalFor(ALICE, ['trade:read']), buy.id)).status).toBe('filled');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a cancel event ahead of its fill also keeps the hold of an order waiting on recovery', async () => {
      await fund(BOB, 'BTC', '10');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-recovery');
      await sql`UPDATE trade.orders SET status = 'recovery_required', recovery_reason = 'SUBMIT_UNKNOWN', reconciliation_key = ${'reconcile:' + sell.id} WHERE id = ${sell.id}`;
      await expect(trade.releaseOnCancelEvent(sell.id, '6')).rejects.toMatchObject({ code: 'trade.cancel_ahead_of_fill' });
      expect(await heldFor(BOB, 'BTC', sell.id)).toBe('10');
      expect(postsWithReason('order.hold.released')).toHaveLength(0);
    });

    it('a cancel event with nothing filled releases the whole hold, as before', async () => {
      await fund(BOB, 'BTC', '10');
      const sell = await rest(BOB, btcusdt, 'sell', '10', '100', 'bob-sell');
      await trade.releaseOnCancelEvent(sell.id, '10');
      expect(await avail(BOB, 'BTC')).toBe('10');
      expect(postsWithReason('order.hold.released')).toHaveLength(1);
    });

  });

  describe('paper orders are not live fills', () => {
    const grid = {
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.0001'),
      minQty: amt('0.0001'),
      maxQty: amt('1000'),
      minNotional: amt('1'),
      makerBps: 10,
      takerBps: 20,
    };

    async function listPaperOption(): Promise<Market> {
      const listed = await trade.listMarket({
        ...grid,
        symbol: 'BTC/USDC-OPT-PAPER',
        quoteAsset: 'USDC',
        kind: 'options',
        optionType: 'call',
        optionStrike: amt('100'),
        optionExpiryAt: new Date(Date.now() + 30 * 86_400_000),
        paper: true,
      });
      await sql`UPDATE trade.markets SET contract_size = 1 WHERE id = ${listed.id}`;
      return (await trade.marketById(listed.id)) ?? listed;
    }

    async function fillCount(): Promise<string> {
      const rows = await sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.fills`;
      return rows[0]?.n ?? '0';
    }

    it('inserts a paper option limit at hold 0 and does not call matching.submit', async () => {
      const paper = await listPaperOption();
      expect(paper.paper).toBe(true);

      const maker = await rest(BOB, paper, 'buy', '1', '10', 'bob-paper-opt');
      const taker = await rest(ALICE, paper, 'buy', '1', '10', 'alice-paper-opt');

      expect(matching.submitted).toEqual([]);
      expect(maker.status).toBe('open');
      expect(taker.status).toBe('open');
      expect(maker.holdAmount).toBe(0n);
      expect(taker.holdAmount).toBe(0n);
      expect(maker.price).toBe(amt('10'));
      expect(maker.protectionPrice).toBeNull();
      expect(taker.protectionPrice).toBeNull();
      expect(postsWithReason('order.hold')).toHaveLength(0);
      expect(postsWithReason('trade.fill')).toHaveLength(0);
      expect(ledger.journal()).toEqual([]);
      expect(await heldFor(BOB, 'USDC', maker.id)).toBe('0');
      expect(await heldFor(ALICE, 'USDC', taker.id)).toBe('0');
      const stored = await sql<Array<{ kind: string; action: string | null }>>`
        SELECT jsonb_typeof(lifecycle_proof) AS kind, lifecycle_proof->>'action' AS action FROM trade.orders WHERE id = ${maker.id}
      `;
      expect(stored[0]).toEqual({ kind: 'object', action: 'PLACE' });
    });

    it('refuses a paper fill before trade.fills and before recipes.tradeFill', async () => {
      const paper = await listPaperOption();
      const maker = await rest(BOB, paper, 'buy', '1', '10', 'bob-paper-fill');
      const taker = await rest(ALICE, paper, 'buy', '1', '10', 'alice-paper-fill');

      let caught: unknown;
      try {
        await trade.settleFillEvent({
          marketId: paper.id,
          makerOrderId: maker.id,
          takerOrderId: taker.id,
          price: '10',
          qty: '1',
          sequence: 1,
          makerAccountId: BOB,
          takerAccountId: ALICE,
        });
      } catch (err) {
        caught = err;
      }

      expect(await fillCount()).toBe('0');
      expect(postsWithReason('trade.fill')).toHaveLength(0);
      expect(postsWithReason('order.hold')).toHaveLength(0);
      expect(ledger.journal()).toEqual([]);
      expect(caught).toBeInstanceOf(TradeError);
      expect((caught as TradeError).code).toBe('trade.paper_fill_refused');
      const makerAfter = await trade.getOrder(principalFor(BOB, ['trade:read']), maker.id);
      const takerAfter = await trade.getOrder(principalFor(ALICE, ['trade:read']), taker.id);
      expect(makerAfter.filledQty).toBe(0n);
      expect(takerAfter.filledQty).toBe(0n);
      expect(makerAfter.holdAmount).toBe(0n);
      expect(takerAfter.holdAmount).toBe(0n);
    });

    it('refuses a paper spot fill the same way', async () => {
      const paper = await trade.listMarket({
        ...grid,
        symbol: 'BTC/USDT-PAPER',
        paper: true,
      });
      const maker = await rest(BOB, paper, 'sell', '1', '10', 'bob-paper-spot');
      const taker = await rest(ALICE, paper, 'buy', '1', '10', 'alice-paper-spot');

      let caught: unknown;
      try {
        await trade.settleFillEvent({
          marketId: paper.id,
          makerOrderId: maker.id,
          takerOrderId: taker.id,
          price: '10',
          qty: '1',
          sequence: 1,
          makerAccountId: BOB,
          takerAccountId: ALICE,
        });
      } catch (err) {
        caught = err;
      }

      expect(await fillCount()).toBe('0');
      expect(postsWithReason('trade.fill')).toHaveLength(0);
      expect(caught).toBeInstanceOf(TradeError);
      expect((caught as TradeError).code).toBe('trade.paper_fill_refused');
    });

    it('does not throw trade.hold_uncovered when a paper order never filled', async () => {
      const paper = await listPaperOption();
      const maker = await rest(BOB, paper, 'buy', '1', '10', 'bob-paper-cancel');
      const taker = await rest(ALICE, paper, 'buy', '1', '10', 'alice-paper-cancel');

      await trade
        .settleFillEvent({
          marketId: paper.id,
          makerOrderId: maker.id,
          takerOrderId: taker.id,
          price: '10',
          qty: '1',
          sequence: 1,
          makerAccountId: BOB,
          takerAccountId: ALICE,
        })
        .catch(() => undefined);

      const engineCancel = vi.spyOn(matching, 'cancel').mockRejectedValue(new Error('svc-matching is unreachable'));
      const cancelled = await trade.cancelOrder(principalFor(BOB), maker.id);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.filledQty).toBe(0n);
      expect(cancelled.holdAmount).toBe(0n);
      expect(engineCancel).not.toHaveBeenCalled();

      await trade.releaseOnCancelEvent(taker.id, '1');
      const takerAfter = await trade.getOrder(principalFor(ALICE, ['trade:read']), taker.id);
      expect(takerAfter.status).toBe('cancelled');
      expect(takerAfter.filledQty).toBe(0n);
      expect(takerAfter.holdAmount).toBe(0n);
      expect(await fillCount()).toBe('0');
      expect(postsWithReason('trade.fill')).toHaveLength(0);
      expect(postsWithReason('order.hold')).toHaveLength(0);
      expect(postsWithReason('order.hold.released')).toHaveLength(0);
      expect(ledger.journal()).toEqual([]);
    });
  });

  describe('lost order.hold reply', () => {
    function lostConnection(): Error {
      return Object.assign(new Error('connect ECONNRESET'), { code: 'ECONNRESET' });
    }

    function neverSent(): Error {
      const err = Object.assign(new Error('fetch failed'), {
        cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:4001'), { code: 'ECONNREFUSED' }),
      });
      stampPostAttempts(err, 1);
      return err;
    }

    function holdLedger(
      inner: MemoryLedger,
      hooks: {
        onHoldPost?: (booked: () => Promise<LedgerTx>) => Promise<LedgerTx>;
        onReadKey?: (key: string) => Promise<LedgerTx | null>;
      },
    ): MemoryLedgerBook {
      return {
        post: (req: PostRequest) => {
          if (req.reason === 'order.hold' && hooks.onHoldPost) return hooks.onHoldPost(() => inner.post(req));
          return inner.post(req);
        },
        balance: (ref) => inner.balance(ref),
        balances: (ownerType, ownerId) => inner.balances(ownerType, ownerId),
        getTx: (id) => inner.getTx(id),
        getTxByKey: (key) => (hooks.onReadKey ? hooks.onReadKey(key) : inner.getTxByKey(key)),
      };
    }

    function serviceFor(client: MemoryLedgerBook, alerts: HoldUnknownAlert[], overrides: { spotEnabled?: boolean } = {}) {
      return new LayeredTradeService(sql, tradeLedgerOver(client), matching, perks, bus, {
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: overrides.spotEnabled ?? true,
        marketSlippageCapBps: 150,
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        onHoldUnknownAlert: (alert) => alerts.push(alert),
      });
    }

    const limitBuy = (clientOrderId: string, tif?: 'GTC' | 'IOC' | 'FOK') => ({
      marketId: btcusdt.id,
      side: 'buy' as const,
      type: 'limit' as const,
      qty: amt('0.1'),
      price: amt('100'),
      clientOrderId,
      ...(tif ? { tif } : {}),
    });

    async function fundInner(inner: MemoryLedger, amount = '5000') {
      await inner.post(
        recipes.deposit({
          userId: ALICE,
          assetId: 'USDT',
          amount: amt(amount),
          rail: 'test',
          railRef: `hold-unknown:${amount}:${Math.random()}`,
        }),
      );
    }

    it('timeout after the hold is booked keeps the funds and opens the order', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      const alerts: HoldUnknownAlert[] = [];
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async (book) => {
            await book();
            throw lostConnection();
          },
        }),
        alerts,
      );
      matching.script1((req, next) => restsInFull(req, next()));

      const order = await svc.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('0.1'),
        price: amt('100'),
        clientOrderId: 'timeout-after',
      });

      expect(order.status).toBe('open');
      expect(await sql`SELECT status FROM trade.orders WHERE id = ${order.id}`).toEqual([{ status: 'open' }]);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', order.id))).amount)).toBe('10');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(matching.submitted).toHaveLength(1);
      expect(alerts).toEqual([]);
    });

    it('keeps the row when a hold commits after the read said absent, then the sweep books it', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      let reads = 0;
      const alerts: HoldUnknownAlert[] = [];
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async () => {
            throw lostConnection();
          },
          onReadKey: async (key) => {
            reads += 1;
            if (reads === 1) return null;
            return inner.getTxByKey(key);
          },
        }),
        alerts,
      );

      await expect(svc.placeOrder(principalFor(ALICE), limitBuy('late-commit'))).rejects.toThrow(/wait \d+ seconds/);

      const stuck = await sql<Array<{ id: string; status: string }>>`
        SELECT id, status::text FROM trade.orders WHERE client_order_id = 'late-commit'
      `;
      expect(stuck).toEqual([{ id: stuck[0]!.id, status: 'hold_unknown' }]);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', stuck[0]!.id))).amount)).toBe('0');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.submitted).toHaveLength(0);

      await inner.post(recipes.orderHold({ orderId: stuck[0]!.id, userId: ALICE, assetId: 'USDT', amount: amt('10') }));
      matching.script1((req, next) => restsInFull(req, next()));
      const swept = await svc.sweepHoldUnknown();

      expect(swept.booked).toEqual([stuck[0]!.id]);
      expect(await sql`SELECT status FROM trade.orders WHERE id = ${stuck[0]!.id}`).toEqual([{ status: 'open' }]);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', stuck[0]!.id))).amount)).toBe('10');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.submitted).toHaveLength(1);
    });

    it('a definite refusal still deletes the pending row', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner, '1');
      const alerts: HoldUnknownAlert[] = [];
      const svc = serviceFor(holdLedger(inner, {}), alerts);

      await expect(
        svc.placeOrder(principalFor(ALICE), {
          marketId: btcusdt.id,
          side: 'buy',
          type: 'limit',
          qty: amt('2'),
          price: amt('100'),
          clientOrderId: 'refused',
        }),
      ).rejects.toBeInstanceOf(InsufficientFundsError);

      expect(await sql`SELECT id FROM trade.orders`).toHaveLength(0);
      expect(await sql`SELECT id FROM trade.orders WHERE status = 'hold_unknown'`).toHaveLength(0);
      expect(matching.submitted).toHaveLength(0);
      expect(alerts).toEqual([]);
    });

    it('a retried hold post whose last attempt is refused or never connects keeps the row in hold_unknown (#12410)', async () => {
      const retriedRefusal = (): Error => {
        const err = new InsufficientFundsError('acct', 'USDT', '10', '1');
        stampPostAttempts(err, 2);
        return err;
      };
      const retriedNeverSent = (): Error => {
        const err = neverSent();
        stampPostAttempts(err, 2);
        return err;
      };
      const doorRefusal = (): Error => {
        const err = new LedgerError('rotated key', 'ledger.unauthenticated');
        stampPostAttempts(err, 1);
        return err;
      };
      for (const [clientOrderId, failure] of [
        ['retried-refused', retriedRefusal],
        ['retried-unsent', retriedNeverSent],
        ['door-refused', doorRefusal],
      ] as const) {
        const inner = new MemoryLedger();
        await fundInner(inner);
        const alerts: HoldUnknownAlert[] = [];
        const svc = serviceFor(
          holdLedger(inner, {
            onHoldPost: async () => {
              throw failure();
            },
            onReadKey: async () => null,
          }),
          alerts,
        );

        await expect(svc.placeOrder(principalFor(ALICE), limitBuy(clientOrderId))).rejects.toMatchObject({ code: 'trade.hold_unknown' });

        const kept = await sql<Array<{ status: string }>>`
          SELECT status::text FROM trade.orders WHERE client_order_id = ${clientOrderId}
        `;
        expect(kept).toEqual([{ status: 'hold_unknown' }]);
        expect(matching.submitted).toHaveLength(0);
      }
    });

    it('a ledger timeout leaves hold_unknown and the same clientOrderId posts the hold once', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      let attempts = 0;
      const alerts: HoldUnknownAlert[] = [];
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async (book) => {
            attempts += 1;
            if (attempts === 1) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
            return book();
          },
        }),
        alerts,
      );
      matching.script1((req, next) => restsInFull(req, next()));

      await expect(svc.placeOrder(principalFor(ALICE), limitBuy('ledger-timeout'))).rejects.toMatchObject({
        code: 'trade.hold_unknown',
      });

      const stuck = await sql<Array<{ id: string; status: string }>>`
        SELECT id, status::text FROM trade.orders WHERE client_order_id = 'ledger-timeout'
      `;
      expect(stuck).toEqual([{ id: stuck[0]!.id, status: 'hold_unknown' }]);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
      expect(provesPostNotCommitted(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))).toBe(false);

      const retried = await svc.placeOrder(principalFor(ALICE), limitBuy('ledger-timeout'));
      expect(retried.id).toBe(stuck[0]!.id);
      expect(retried.status).toBe('open');
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', retried.id))).amount)).toBe('10');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(matching.submitted).toHaveLength(1);

      const again = await svc.placeOrder(principalFor(ALICE), limitBuy('ledger-timeout'));
      expect(again.id).toBe(retried.id);
      expect(again.status).toBe('open');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(attempts).toBe(2);
      expect(alerts.some((alert) => alert.orderId === retried.id && alert.resolution === 'still_unknown')).toBe(true);
    });

    it('retries the same clientOrderId once the hold key can be read', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      let reads = 0;
      const alerts: HoldUnknownAlert[] = [];
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async (book) => {
            await book();
            throw lostConnection();
          },
          onReadKey: async (key) => {
            reads += 1;
            if (reads === 1) throw lostConnection();
            return inner.getTxByKey(key);
          },
        }),
        alerts,
      );
      matching.script1((req, next) => restsInFull(req, next()));

      await expect(
        svc.placeOrder(principalFor(ALICE), {
          marketId: btcusdt.id,
          side: 'buy',
          type: 'limit',
          qty: amt('0.1'),
          price: amt('100'),
          clientOrderId: 'same-key',
        }),
      ).rejects.toMatchObject({ code: 'trade.hold_unknown' });

      const stuck = await sql<Array<{ id: string; status: string }>>`
        SELECT id, status FROM trade.orders WHERE client_order_id = 'same-key'
      `;
      expect(stuck).toEqual([{ id: stuck[0]!.id, status: 'hold_unknown' }]);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', stuck[0]!.id))).amount)).toBe('10');
      expect(matching.submitted).toHaveLength(0);

      const retried = await svc.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt('0.1'),
        price: amt('100'),
        clientOrderId: 'same-key',
      });

      expect(retried.id).toBe(stuck[0]!.id);
      expect(retried.status).toBe('open');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(matching.submitted).toHaveLength(1);
      expect(alerts.some((alert) => alert.resolution === 'still_unknown' && alert.orderId === retried.id)).toBe(true);
    });

    it('sweep recovers a booked hold and deletes an unfunded intent', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      let reads = 0;
      const alerts: HoldUnknownAlert[] = [];
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async (book) => {
            await book();
            throw lostConnection();
          },
          onReadKey: async (key) => {
            reads += 1;
            if (reads === 1) throw lostConnection();
            return inner.getTxByKey(key);
          },
        }),
        alerts,
      );

      await expect(
        svc.placeOrder(principalFor(ALICE), {
          marketId: btcusdt.id,
          side: 'buy',
          type: 'limit',
          qty: amt('0.1'),
          price: amt('100'),
          clientOrderId: 'sweep-booked',
        }),
      ).rejects.toMatchObject({ code: 'trade.hold_unknown' });

      matching.script1((req, next) => restsInFull(req, next()));
      const recovered = await svc.sweepHoldUnknown();
      expect(recovered.booked).toHaveLength(1);
      expect(recovered.stillUnknown).toEqual([]);
      expect(recovered.alerts.some((alert) => alert.resolution === 'booked')).toBe(true);
      const open = await sql<Array<{ status: string }>>`SELECT status FROM trade.orders WHERE client_order_id = 'sweep-booked'`;
      expect(open).toEqual([{ status: 'open' }]);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(matching.submitted).toHaveLength(1);

      const absentInner = new MemoryLedger();
      await fundInner(absentInner);
      let absentReads = 0;
      const absentAlerts: HoldUnknownAlert[] = [];
      const absentSvc = serviceFor(
        holdLedger(absentInner, {
          onHoldPost: async () => {
            throw lostConnection();
          },
          onReadKey: async (key) => {
            absentReads += 1;
            if (absentReads === 1) throw lostConnection();
            return absentInner.getTxByKey(key);
          },
        }),
        absentAlerts,
      );
      await expect(
        absentSvc.placeOrder(principalFor(ALICE), {
          marketId: btcusdt.id,
          side: 'buy',
          type: 'limit',
          qty: amt('0.1'),
          price: amt('100'),
          clientOrderId: 'sweep-absent',
        }),
      ).rejects.toMatchObject({ code: 'trade.hold_unknown' });

      const kept = await absentSvc.sweepHoldUnknown();
      expect(kept.absent).toHaveLength(0);
      expect(kept.stillUnknown).toHaveLength(1);
      const stuck = await sql<Array<{ id: string; status: string }>>`
        SELECT id, status::text FROM trade.orders WHERE client_order_id = 'sweep-absent'
      `;
      expect(stuck).toEqual([{ id: stuck[0]!.id, status: 'hold_unknown' }]);
      expect(formatAmount((await absentInner.balance(orderHoldAccount(ALICE, 'USDT', stuck[0]!.id))).amount)).toBe('0');
      expect(absentInner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
      expect(absentInner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.submitted).toHaveLength(1);

      await sql`
        UPDATE trade.orders
           SET updated_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 1})
         WHERE id = ${stuck[0]!.id}
      `;
      const swept = await absentSvc.sweepHoldUnknown();
      expect(swept.absent).toEqual([stuck[0]!.id]);
      expect(await sql`SELECT id FROM trade.orders WHERE client_order_id = 'sweep-absent'`).toHaveLength(0);
      expect(absentInner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
      expect(absentInner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.submitted).toHaveLength(1);
    });

    it('cancel on hold_unknown follows the read: unknown, absent inside the bound, absent past it, and present', async () => {
      const unknownInner = new MemoryLedger();
      await fundInner(unknownInner);
      const unknownSvc = serviceFor(
        holdLedger(unknownInner, {
          onHoldPost: async (book) => {
            await book();
            throw lostConnection();
          },
          onReadKey: async () => {
            throw lostConnection();
          },
        }),
        [],
      );
      await expect(unknownSvc.placeOrder(principalFor(ALICE), limitBuy('cancel-unknown'))).rejects.toMatchObject({
        code: 'trade.hold_unknown',
      });
      const unknownRow = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'cancel-unknown'`;
      await expect(unknownSvc.cancelOrder(principalFor(ALICE), unknownRow[0]!.id)).rejects.toMatchObject({
        code: 'trade.hold_unknown',
      });
      expect(await sql`SELECT status FROM trade.orders WHERE id = ${unknownRow[0]!.id}`).toEqual([{ status: 'hold_unknown' }]);
      expect(formatAmount((await unknownInner.balance(orderHoldAccount(ALICE, 'USDT', unknownRow[0]!.id))).amount)).toBe('10');
      expect(unknownInner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(unknownInner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.submitted).toHaveLength(0);
      expect(matching.cancelledOrders).toHaveLength(0);

      const inside = new MemoryLedger();
      await fundInner(inside);
      const insideSvc = serviceFor(
        holdLedger(inside, {
          onHoldPost: async () => {
            throw lostConnection();
          },
          onReadKey: async () => null,
        }),
        [],
      );
      await expect(insideSvc.placeOrder(principalFor(ALICE), limitBuy('cancel-inside'))).rejects.toThrow(/wait \d+ seconds/);
      const insideRow = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'cancel-inside'`;
      await expect(insideSvc.cancelOrder(principalFor(ALICE), insideRow[0]!.id)).rejects.toThrow(/wait \d+ seconds/);
      expect(await sql`SELECT status FROM trade.orders WHERE id = ${insideRow[0]!.id}`).toEqual([{ status: 'hold_unknown' }]);
      expect(formatAmount((await inside.balance(orderHoldAccount(ALICE, 'USDT', insideRow[0]!.id))).amount)).toBe('0');
      expect(inside.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
      expect(inside.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.cancelledOrders).toHaveLength(0);

      const past = new MemoryLedger();
      await fundInner(past);
      const pastSvc = serviceFor(
        holdLedger(past, {
          onHoldPost: async () => {
            throw lostConnection();
          },
          onReadKey: async () => null,
        }),
        [],
      );
      await expect(pastSvc.placeOrder(principalFor(ALICE), limitBuy('cancel-past'))).rejects.toMatchObject({ code: 'trade.hold_unknown' });
      const pastRow = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'cancel-past'`;
      await sql`
        UPDATE trade.orders
           SET updated_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 1})
         WHERE id = ${pastRow[0]!.id}
      `;
      const cancelled = await pastSvc.cancelOrder(principalFor(ALICE), pastRow[0]!.id);
      expect(cancelled.status).toBe('cancelled');
      expect(formatAmount((await past.balance(orderHoldAccount(ALICE, 'USDT', pastRow[0]!.id))).amount)).toBe('0');
      expect(past.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
      expect(past.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.submitted).toHaveLength(0);
      expect(matching.cancelledOrders).toHaveLength(0);

      const present = new MemoryLedger();
      await fundInner(present);
      let presentReads = 0;
      const presentSvc = serviceFor(
        holdLedger(present, {
          onHoldPost: async (book) => {
            await book();
            throw lostConnection();
          },
          onReadKey: async (key) => {
            presentReads += 1;
            if (presentReads === 1) throw lostConnection();
            return present.getTxByKey(key);
          },
        }),
        [],
      );
      await expect(presentSvc.placeOrder(principalFor(ALICE), limitBuy('cancel-present'))).rejects.toMatchObject({
        code: 'trade.hold_unknown',
      });
      const presentRow = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'cancel-present'`;
      const released = await presentSvc.cancelOrder(principalFor(ALICE), presentRow[0]!.id);
      expect(released.status).toBe('cancelled');
      expect(formatAmount((await present.balance(orderHoldAccount(ALICE, 'USDT', presentRow[0]!.id))).amount)).toBe('0');
      expect(formatAmount((await present.balance(userAvailable(ALICE, 'USDT'))).amount)).toBe('5000');
      expect(present.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(present.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(1);
      expect(matching.submitted).toHaveLength(0);
      expect(matching.cancelledOrders).toHaveLength(0);
    });

    it('sweep with spot disabled releases a booked hold and does not submit', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      let reads = 0;
      const alerts: HoldUnknownAlert[] = [];
      const client = holdLedger(inner, {
        onHoldPost: async (book) => {
          await book();
          throw lostConnection();
        },
        onReadKey: async (key) => {
          reads += 1;
          if (reads === 1) throw lostConnection();
          return inner.getTxByKey(key);
        },
      });
      const placer = serviceFor(client, alerts, { spotEnabled: true });
      await expect(placer.placeOrder(principalFor(ALICE), limitBuy('sweep-killed'))).rejects.toMatchObject({
        code: 'trade.hold_unknown',
      });
      const sweeper = serviceFor(client, alerts, { spotEnabled: false });
      const swept = await sweeper.sweepHoldUnknown();
      const row = await sql<Array<{ id: string; status: string }>>`
        SELECT id, status::text FROM trade.orders WHERE client_order_id = 'sweep-killed'
      `;
      expect(row).toEqual([{ id: row[0]!.id, status: 'rejected' }]);
      expect(swept.booked).toEqual([row[0]!.id]);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', row[0]!.id))).amount)).toBe('0');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(1);
      expect(matching.submitted).toHaveLength(0);
      expect(alerts.some((alert) => alert.resolution === 'booked' && alert.detail.includes('spot trading is disabled'))).toBe(true);
    });

    it('releases a taker order older than the cap instead of submitting it', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      let reads = 0;
      const alerts: HoldUnknownAlert[] = [];
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async (book) => {
            await book();
            throw lostConnection();
          },
          onReadKey: async (key) => {
            reads += 1;
            if (reads === 1) throw lostConnection();
            return inner.getTxByKey(key);
          },
        }),
        alerts,
      );
      await expect(svc.placeOrder(principalFor(ALICE), limitBuy('stale-taker', 'IOC'))).rejects.toMatchObject({
        code: 'trade.hold_unknown',
      });
      await sql`
        UPDATE trade.orders SET created_at = now() - interval '60 seconds' WHERE client_order_id = 'stale-taker'
      `;
      const swept = await svc.sweepHoldUnknown();
      const row = await sql<Array<{ id: string; status: string }>>`
        SELECT id, status::text FROM trade.orders WHERE client_order_id = 'stale-taker'
      `;
      expect(row).toEqual([{ id: row[0]!.id, status: 'rejected' }]);
      expect(swept.booked).toEqual([row[0]!.id]);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', row[0]!.id))).amount)).toBe('0');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(1);
      expect(matching.submitted).toHaveLength(0);
      expect(alerts.some((alert) => alert.resolution === 'booked' && alert.detail.includes('taker order is older'))).toBe(true);
    });

    it('deletes the pending row when the hold was refused before any byte was sent', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async () => {
            throw neverSent();
          },
        }),
        [],
      );
      await expect(svc.placeOrder(principalFor(ALICE), limitBuy('never-sent'))).rejects.toThrow('fetch failed');
      expect(await sql`SELECT id FROM trade.orders`).toHaveLength(0);
      expect(formatAmount((await inner.balance(userAvailable(ALICE, 'USDT'))).amount)).toBe('5000');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.submitted).toHaveLength(0);
    });

    it('re-posts the same hold once when a retry reads absent inside the bound', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      let posts = 0;
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async (book) => {
            posts += 1;
            if (posts === 1) throw lostConnection();
            return book();
          },
          onReadKey: async () => null,
        }),
        [],
      );
      await expect(svc.placeOrder(principalFor(ALICE), limitBuy('repost-once'))).rejects.toMatchObject({
        code: 'trade.hold_unknown',
      });
      matching.script1((req, next) => restsInFull(req, next()));
      const retried = await svc.placeOrder(principalFor(ALICE), limitBuy('repost-once'));
      expect(retried.status).toBe('open');
      expect(posts).toBe(2);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', retried.id))).amount)).toBe('10');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
      expect(matching.submitted).toHaveLength(1);
      expect(await sql`SELECT status FROM trade.orders WHERE id = ${retried.id}`).toEqual([{ status: 'open' }]);
    });

    it('maps hold_unknown to recoveryRequired', () => {
      const wire = presentCcxtOrder(fakeOrder({ status: 'hold_unknown' }), 'BTC/USDT');
      expect(wire.recoveryRequired).toBe(true);
      expect(wire.holdUnknown).toBe(true);
    });

    it('sweep rejects a booked hold_unknown order when the venue schedule is closed', async () => {
      const saturday = new Date('2026-01-10T12:00:00Z');
      const inner = new MemoryLedger();
      await fundInner(inner, '20');
      await inner.post(
        recipes.deposit({
          userId: ALICE,
          assetId: 'USD',
          amount: amt('20'),
          rail: 'test',
          railRef: `closed-venue-usd:${Math.random()}`,
        }),
      );
      const alerts: HoldUnknownAlert[] = [];
      const svc = new LayeredTradeService(sql, tradeLedgerOver(inner), matching, perks, bus, {
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 150,
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        now: () => saturday,
        onHoldUnknownAlert: (alert) => alerts.push(alert),
      });
      matching.script1((req, next) => restsInFull(req, next()));
      const proofOrder = await svc.placeOrder(principalFor(ALICE), limitBuy('closed-proof'));
      const proofRows = await sql<Array<{ proof: string }>>`
        SELECT lifecycle_proof::text AS proof FROM trade.orders WHERE id = ${proofOrder.id}
      `;
      const eurusd = await svc.listMarket({
        symbol: 'EUR/USD',
        baseAsset: 'EUR',
        quoteAsset: 'USD',
        tickSize: amt('0.00001'),
        lotSize: amt('1'),
        minQty: amt('1'),
        maxQty: null,
        minNotional: amt('1'),
        makerBps: 10,
        takerBps: 20,
        assetClass: 'forex',
        schedule: 'fx-global',
        paper: true,
      });
      const orderId = '44444444-4444-4444-8444-444444444444';
      await sql`
        INSERT INTO trade.orders (
          id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
          hold_asset, hold_amount, fee_discount_bps, seeded, lifecycle_proof, session_id
        ) VALUES (
          ${orderId}, ${ALICE}, ${eurusd.id}, 'sweep-closed', 'buy', 'limit',
          ${'1.10000'}::numeric, ${'1'}::numeric, 'hold_unknown', 'GTC',
          'USD', ${'10'}::numeric, 0, false, ${proofRows[0]!.proof}::jsonb,
          ${principalFor(ALICE).sid}
        )
      `;
      await inner.post(recipes.orderHold({ orderId, userId: ALICE, assetId: 'USD', amount: amt('10') }));
      const submittedBefore = matching.submitted.length;
      const swept = await svc.sweepHoldUnknown();
      const row = await sql<Array<{ status: string }>>`SELECT status::text FROM trade.orders WHERE id = ${orderId}`;
      expect(row).toEqual([{ status: 'rejected' }]);
      expect(swept.booked).toEqual([orderId]);
      const releases = inner.journal().filter((tx) => tx.reason === 'order.hold.released' && tx.idempotencyKey.includes(orderId));
      expect(releases).toHaveLength(1);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USD', orderId))).amount)).toBe('0');
      expect(matching.submitted.slice(submittedBefore).filter((call) => call.request.orderId === orderId)).toHaveLength(0);
      expect(alerts.some((alert) => alert.orderId === orderId && alert.detail.includes('is closed'))).toBe(true);
    });

    it('past-bound delete and cancel leave a fresh hold_unknown row and write one that is 8 minutes old', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async () => {
            throw lostConnection();
          },
          onReadKey: async () => null,
        }),
        [],
      );
      await expect(svc.placeOrder(principalFor(ALICE), limitBuy('bound-fresh'))).rejects.toMatchObject({ code: 'trade.hold_unknown' });
      const fresh = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'bound-fresh'`;
      const freshId = fresh[0]!.id;
      const writers = svc as unknown as {
        deleteAbsentHoldUnknownPastBound(orderId: string, readStartedAt: string): Promise<number>;
        cancelAbsentHoldUnknownPastBound(orderId: string, readStartedAt: string): Promise<number>;
      };
      const dbNow = async (): Promise<string> => {
        const [clock] = await sql<Array<{ at: string }>>`SELECT now()::text AS at`;
        return clock!.at;
      };

      const freshReadAt = await dbNow();
      expect(await writers.deleteAbsentHoldUnknownPastBound(freshId, freshReadAt)).toBe(0);
      expect(await writers.cancelAbsentHoldUnknownPastBound(freshId, freshReadAt)).toBe(0);
      expect(await sql`SELECT status::text FROM trade.orders WHERE id = ${freshId}`).toEqual([{ status: 'hold_unknown' }]);

      await sql`UPDATE trade.orders SET updated_at = now() - interval '8 minutes' WHERE id = ${freshId}`;
      const staleReadAt = (
        await sql<Array<{ at: string }>>`SELECT (updated_at + interval '6 minutes')::text AS at FROM trade.orders WHERE id = ${freshId}`
      )[0]!.at;
      expect(await writers.deleteAbsentHoldUnknownPastBound(freshId, staleReadAt)).toBe(0);
      expect(await writers.cancelAbsentHoldUnknownPastBound(freshId, staleReadAt)).toBe(0);
      expect(await writers.deleteAbsentHoldUnknownPastBound(freshId, await dbNow())).toBe(1);
      expect(await sql`SELECT id FROM trade.orders WHERE id = ${freshId}`).toHaveLength(0);

      await expect(svc.placeOrder(principalFor(ALICE), limitBuy('bound-cancel'))).rejects.toMatchObject({ code: 'trade.hold_unknown' });
      const past = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'bound-cancel'`;
      const pastId = past[0]!.id;
      await sql`UPDATE trade.orders SET updated_at = now() - interval '8 minutes' WHERE id = ${pastId}`;
      const pastStaleReadAt = (
        await sql<Array<{ at: string }>>`SELECT (updated_at + interval '6 minutes')::text AS at FROM trade.orders WHERE id = ${pastId}`
      )[0]!.at;
      expect(await writers.cancelAbsentHoldUnknownPastBound(pastId, pastStaleReadAt)).toBe(0);
      expect(await writers.cancelAbsentHoldUnknownPastBound(pastId, await dbNow())).toBe(1);
      expect(await sql`SELECT status::text FROM trade.orders WHERE id = ${pastId}`).toEqual([{ status: 'cancelled' }]);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(0);
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(0);
    });

    it('cancel-all cancels the older open order when a newer hold_unknown row refuses', async () => {
      const inner = new MemoryLedger();
      await fundInner(inner);
      let posts = 0;
      const svc = serviceFor(
        holdLedger(inner, {
          onHoldPost: async (book) => {
            posts += 1;
            if (posts === 1) return book();
            throw lostConnection();
          },
          onReadKey: async () => null,
        }),
        [],
      );
      matching.script1((req, next) => restsInFull(req, next()));
      const older = await svc.placeOrder(principalFor(ALICE), limitBuy('cancel-all-older'));
      await sql`UPDATE trade.orders SET created_at = now() - interval '1 minute' WHERE id = ${older.id}`;
      await expect(svc.placeOrder(principalFor(ALICE), limitBuy('cancel-all-unknown'))).rejects.toMatchObject({
        code: 'trade.hold_unknown',
      });

      await expect(svc.cancelAllOrders(principalFor(ALICE))).rejects.toMatchObject({ code: 'trade.hold_unknown' });

      expect(await sql`SELECT status::text FROM trade.orders WHERE id = ${older.id}`).toEqual([{ status: 'cancelled' }]);
      expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', older.id))).amount)).toBe('0');
      expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released' && tx.idempotencyKey.includes(older.id))).toHaveLength(1);
      const unknown = await sql<Array<{ id: string; status: string }>>`
        SELECT id, status::text FROM trade.orders WHERE client_order_id = 'cancel-all-unknown'
      `;
      expect(unknown).toEqual([{ id: unknown[0]!.id, status: 'hold_unknown' }]);
      expect(
        inner.journal().filter((tx) => tx.reason === 'order.hold' && tx.idempotencyKey === `order.hold:${unknown[0]!.id}`),
      ).toHaveLength(0);
      expect(
        inner.journal().filter((tx) => tx.reason === 'order.hold.released' && tx.idempotencyKey.includes(unknown[0]!.id)),
      ).toHaveLength(0);
    });
  });
});
