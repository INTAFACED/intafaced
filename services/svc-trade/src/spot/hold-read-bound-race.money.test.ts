/**
 * Stale absent-read race against `POST_IN_FLIGHT_BOUND_SECONDS`.
 *
 * When a hold-key or hold-balance read observes absent while the row is still
 * inside `POST_IN_FLIGHT_BOUND_SECONDS`, the earlier hold post can book right
 * after that read. Even if the row crosses the bound before the delete/cancel
 * write runs, the write must compare `updated_at` against a cutoff taken BEFORE
 * the ledger read — never `now()` at write time — so a booked hold is never
 * stranded without an order row or left unreturned on a cancelled/ended row.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { testPostgres } from '@intafaced/db/test-postgres';
import { MemoryEventBus } from '@intafaced/events';
import {
  formatAmount,
  MemoryLedger,
  orderHoldAccount,
  parseAmount as amt,
  POST_IN_FLIGHT_BOUND_SECONDS,
  recipes,
  type LedgerClient,
  type MemoryLedgerBook,
  type LedgerTx,
  type PostRequest,
} from '@intafaced/ledger-client';
import { TradeService, readyTestAdmission } from '../controls/test-admission.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { runEngineLedgerReconcileTick } from './engine-ledger-reconcile.js';
import type { HoldUnknownAlert } from './hold-outcome.js';
import { orderIdFor } from './ids.js';
import { principalFor, PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, restsInFull, StubMatching, StubPerks } from './testing.js';
import type { Market } from './types.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const HEADROOM_SECONDS = 2;

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_hold_read_bound_race_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

function lostConnection(): Error {
  return new Error('socket hang up before ledger answer');
}

function holdLedger(
  inner: MemoryLedger,
  hooks: {
    onHoldPost?: (book: () => Promise<LedgerTx>, req: PostRequest) => Promise<LedgerTx>;
    onReadKey?: (key: string) => Promise<LedgerTx | null>;
    onBalance?: (account: Parameters<LedgerClient['balance']>[0]) => ReturnType<LedgerClient['balance']>;
  },
): MemoryLedgerBook {
  return {
    post: async (req) => {
      if (req.reason === 'order.hold' && hooks.onHoldPost) {
        return hooks.onHoldPost(() => inner.post(req), req);
      }
      return inner.post(req);
    },
    balance: (account) => (hooks.onBalance ? hooks.onBalance(account) : inner.balance(account)),
    balances: (ownerType, ownerId) => inner.balances(ownerType, ownerId),
    getTx: (id) => inner.getTx(id),
    getTxByKey: (key) => (hooks.onReadKey ? hooks.onReadKey(key) : inner.getTxByKey(key)),
  };
}

async function fundUser(inner: MemoryLedger, userId = ALICE): Promise<void> {
  await inner.post(
    recipes.deposit({
      userId,
      assetId: 'USDT',
      amount: amt('1000'),
      rail: 'test',
      railRef: `fund:${userId}:${randomUUID()}`,
    }),
  );
}

async function setUpdatedInsideBound(sql: Sql, table: 'orders' | 'convert_limits', id: string): Promise<void> {
  if (table === 'orders') {
    await sql`
      UPDATE trade.orders
         SET updated_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS - HEADROOM_SECONDS})
       WHERE id = ${id}
    `;
  } else {
    await sql`
      UPDATE trade.convert_limits
         SET updated_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS - HEADROOM_SECONDS})
       WHERE id = ${id}
    `;
  }
}

async function isPastBoundNow(sql: Sql, table: 'orders' | 'convert_limits', id: string): Promise<boolean> {
  const [row] =
    table === 'orders'
      ? await sql<Array<{ past: boolean }>>`
          SELECT (updated_at <= now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})) AS past
            FROM trade.orders WHERE id = ${id}
        `
      : await sql<Array<{ past: boolean }>>`
          SELECT (updated_at < now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})) AS past
            FROM trade.convert_limits WHERE id = ${id}
        `;
  return row?.past === true;
}

async function waitUntilPastBound(sql: Sql, table: 'orders' | 'convert_limits', id: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await isPastBoundNow(sql, table, id)) return;
    await sql`SELECT pg_sleep(0.05)`;
  }
  throw new Error(`${table} row ${id} did not cross POST_IN_FLIGHT_BOUND_SECONDS`);
}

describe('stale absent read of order.hold cannot delete, cancel, or end a row after its hold books (#12462)', () => {
  let stopAdmin: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let sql: Sql;
  let matching: StubMatching;
  let btcusdt: Market;

  function serviceFor(client: MemoryLedgerBook, alerts: HoldUnknownAlert[] = []): TradeService {
    return new TradeService(sql, tradeLedgerOver(client), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      convertEnabled: true,
      convertSpreadBps: 20,
      convertQuoteTtlMs: 15_000,
      convertLimitSweepMs: 2_000,
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      accountAdmission: readyTestAdmission(),
      onHoldUnknownAlert: (alert) => alerts.push(alert),
    });
  }

  function limitBuy(clientOrderId: string) {
    return {
      marketId: btcusdt.id,
      side: 'buy' as const,
      type: 'limit' as const,
      qty: amt('0.1'),
      price: amt('100'),
      clientOrderId,
    };
  }

  beforeAll(async () => {
    const admin = await openAdmin();
    stopAdmin = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  });

  afterAll(async () => {
    await db?.drop();
    await stopAdmin();
  });

  beforeEach(async () => {
    await sql`TRUNCATE trade.convert_limits, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    matching = new StubMatching();
    const base = serviceFor(new MemoryLedger());
    btcusdt = await base.listMarket({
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

  it('hold-unknown sweep keeps the row when the absent read occurred inside the bound and the hold booked before the delete', async () => {
    const inner = new MemoryLedger();
    await fundUser(inner);
    let armed = false;
    let bookedRequest: PostRequest | null = null;
    const alerts: HoldUnknownAlert[] = [];
    const svc = serviceFor(
      holdLedger(inner, {
        onHoldPost: async (_book, req) => {
          bookedRequest = req;
          throw lostConnection();
        },
        onReadKey: async (key) => {
          const tx = await inner.getTxByKey(key);
          if (!armed) return tx;
          armed = false;
          expect(tx).toBeNull();
          const orderId = key.replace('order.hold:', '');
          expect(await isPastBoundNow(sql, 'orders', orderId)).toBe(false);
          await inner.post(bookedRequest!);
          await waitUntilPastBound(sql, 'orders', orderId);
          return null;
        },
      }),
      alerts,
    );

    await expect(svc.placeOrder(principalFor(ALICE), limitBuy('race-sweep'))).rejects.toMatchObject({ code: 'trade.hold_unknown' });
    const [row] = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'race-sweep'`;
    const orderId = row!.id;

    await setUpdatedInsideBound(sql, 'orders', orderId);
    armed = true;

    const swept = await svc.sweepHoldUnknown();
    expect(swept.absent).toEqual([]);
    expect(swept.stillUnknown).toEqual([orderId]);
    expect(await sql<Array<{ status: string }>>`SELECT status::text FROM trade.orders WHERE id = ${orderId}`).toEqual([
      { status: 'hold_unknown' },
    ]);
    expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', orderId))).amount)).toBe('10');

    matching.script1((req, next) => restsInFull(req, next()));
    const resolved = await svc.sweepHoldUnknown();
    expect(resolved.booked).toEqual([orderId]);
    expect(await sql<Array<{ status: string }>>`SELECT status::text FROM trade.orders WHERE id = ${orderId}`).toEqual([{ status: 'open' }]);
    expect(inner.reconcile()).toEqual({ ok: true });
  });

  it('same-key retry resolves as booked instead of deleting when the absent read occurred inside the bound and the hold booked before the write', async () => {
    const inner = new MemoryLedger();
    await fundUser(inner);
    let armed = false;
    let firstPost = true;
    let bookedRequest: PostRequest | null = null;
    const svc = serviceFor(
      holdLedger(inner, {
        onHoldPost: async (book, req) => {
          if (firstPost) {
            firstPost = false;
            bookedRequest = req;
            throw lostConnection();
          }
          return book();
        },
        onReadKey: async (key) => {
          const tx = await inner.getTxByKey(key);
          if (!armed) return tx;
          armed = false;
          expect(tx).toBeNull();
          const orderId = key.replace('order.hold:', '');
          expect(await isPastBoundNow(sql, 'orders', orderId)).toBe(false);
          await inner.post(bookedRequest!);
          await waitUntilPastBound(sql, 'orders', orderId);
          return null;
        },
      }),
    );

    await expect(svc.placeOrder(principalFor(ALICE), limitBuy('race-retry'))).rejects.toMatchObject({ code: 'trade.hold_unknown' });
    const [row] = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'race-retry'`;
    const orderId = row!.id;

    await setUpdatedInsideBound(sql, 'orders', orderId);
    armed = true;
    matching.script1((req, next) => restsInFull(req, next()));

    const retried = await svc.placeOrder(principalFor(ALICE), limitBuy('race-retry'));
    expect(retried.id).toBe(orderId);
    expect(retried.status).toBe('open');
    expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', orderId))).amount)).toBe('10');
    expect(inner.journal().filter((tx) => tx.reason === 'order.hold')).toHaveLength(1);
    expect(matching.submitted).toHaveLength(1);
    expect(inner.reconcile()).toEqual({ ok: true });
  });

  it('cancel of hold_unknown refuses instead of cancelling unreturned when the absent read occurred inside the bound and the hold booked before the write', async () => {
    const inner = new MemoryLedger();
    await fundUser(inner);
    let armed = false;
    let bookedRequest: PostRequest | null = null;
    const svc = serviceFor(
      holdLedger(inner, {
        onHoldPost: async (_book, req) => {
          bookedRequest = req;
          throw lostConnection();
        },
        onReadKey: async (key) => {
          const tx = await inner.getTxByKey(key);
          if (!armed) return tx;
          armed = false;
          expect(tx).toBeNull();
          const orderId = key.replace('order.hold:', '');
          expect(await isPastBoundNow(sql, 'orders', orderId)).toBe(false);
          await inner.post(bookedRequest!);
          await waitUntilPastBound(sql, 'orders', orderId);
          return null;
        },
      }),
    );

    await expect(svc.placeOrder(principalFor(ALICE), limitBuy('race-cancel'))).rejects.toMatchObject({ code: 'trade.hold_unknown' });
    const [row] = await sql<Array<{ id: string }>>`SELECT id FROM trade.orders WHERE client_order_id = 'race-cancel'`;
    const orderId = row!.id;

    await setUpdatedInsideBound(sql, 'orders', orderId);
    armed = true;

    await expect(svc.cancelOrder(principalFor(ALICE), orderId)).rejects.toMatchObject({ code: 'trade.hold_unknown' });
    expect(await sql<Array<{ status: string }>>`SELECT status::text FROM trade.orders WHERE id = ${orderId}`).toEqual([
      { status: 'hold_unknown' },
    ]);
    expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', orderId))).amount)).toBe('10');

    const cancelled = await svc.cancelOrder(principalFor(ALICE), orderId);
    expect(cancelled.status).toBe('cancelled');
    expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', orderId))).amount)).toBe('0');
    expect(inner.journal().filter((tx) => tx.reason === 'order.hold.released')).toHaveLength(1);
    expect(inner.reconcile()).toEqual({ ok: true });
  });

  it('scheduled pending-order reconcile keeps the pending row when the zero-hold balance read occurred inside the bound and the hold booked before DELETE', async () => {
    const inner = new MemoryLedger();
    await fundUser(inner);
    const orderId = orderIdFor(ALICE, btcusdt.id, 'race-reconcile-tick');
    await sql`
      INSERT INTO trade.orders (
        id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
        hold_asset, hold_amount, fee_discount_bps
      ) VALUES (
        ${orderId}, ${ALICE}, ${btcusdt.id}, 'race-reconcile-tick', 'buy', 'limit',
        ${'100'}::numeric, ${'0.1'}::numeric, 'pending', 'GTC',
        'USDT', ${'10'}::numeric, 0
      )
    `;
    await setUpdatedInsideBound(sql, 'orders', orderId);

    let armed = true;
    const client = holdLedger(inner, {
      onBalance: async (account) => {
        const bal = await inner.balance(account);
        if (!armed) return bal;
        armed = false;
        expect(bal.amount).toBe(0n);
        expect(await isPastBoundNow(sql, 'orders', orderId)).toBe(false);
        await inner.post(recipes.orderHold({ orderId, userId: ALICE, assetId: 'USDT', amount: amt('10') }));
        await waitUntilPastBound(sql, 'orders', orderId);
        return bal;
      },
    });

    const result = await runEngineLedgerReconcileTick({
      sql,
      ledger: client,
      matching: {
        listMarkets: async () => ({ markets: [btcusdt.id] }),
        reconcile: async () => ({
          checked: 1,
          agreed: 0,
          refusals: 0,
          ok: true,
          findings: [
            {
              orderId,
              case: 'counterpart_unfunded_engine_missing',
              verdict: 'auto',
              engine: 'engine: NOT LIVE',
              counterpart: 'counterpart: PENDING funded=false',
              reason: 'intent',
            },
          ],
        }),
      },
    });

    expect(result.deleted).toEqual([]);
    expect(await sql<Array<{ status: string }>>`SELECT status::text FROM trade.orders WHERE id = ${orderId}`).toEqual([
      { status: 'pending' },
    ]);
    expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', orderId))).amount)).toBe('10');
    expect(inner.reconcile()).toEqual({ ok: true });
  });

  it('single-order reconcileOrder keeps the pending row when the zero-hold balance read occurred inside the bound and the hold booked before DELETE', async () => {
    const inner = new MemoryLedger();
    await fundUser(inner);
    const orderId = orderIdFor(ALICE, btcusdt.id, 'race-reconcile-single');
    await sql`
      INSERT INTO trade.orders (
        id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
        hold_asset, hold_amount, fee_discount_bps
      ) VALUES (
        ${orderId}, ${ALICE}, ${btcusdt.id}, 'race-reconcile-single', 'buy', 'limit',
        ${'100'}::numeric, ${'0.1'}::numeric, 'pending', 'GTC',
        'USDT', ${'10'}::numeric, 0
      )
    `;
    await setUpdatedInsideBound(sql, 'orders', orderId);

    let armed = true;
    const svc = serviceFor(
      holdLedger(inner, {
        onBalance: async (account) => {
          const bal = await inner.balance(account);
          if (!armed) return bal;
          armed = false;
          expect(bal.amount).toBe(0n);
          expect(await isPastBoundNow(sql, 'orders', orderId)).toBe(false);
          await inner.post(recipes.orderHold({ orderId, userId: ALICE, assetId: 'USDT', amount: amt('10') }));
          await waitUntilPastBound(sql, 'orders', orderId);
          return bal;
        },
      }),
    );

    const result = await svc.reconcileOrder(orderId);
    expect(result.case).toBe('pending_in_flight');
    expect(result.action).toBe('none');
    expect(await sql<Array<{ status: string }>>`SELECT status::text FROM trade.orders WHERE id = ${orderId}`).toEqual([
      { status: 'pending' },
    ]);
    expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', orderId))).amount)).toBe('10');
    expect(inner.reconcile()).toEqual({ ok: true });
  });

  it('limit-convert placing sweep keeps the row when the absent read occurred inside the bound and the hold booked before the UPDATE', async () => {
    const inner = new MemoryLedger();
    await fundUser(inner);
    let armed = false;
    let bookedRequest: PostRequest | null = null;
    const svc = serviceFor(
      holdLedger(inner, {
        onHoldPost: async (_book, req) => {
          bookedRequest = req;
          throw lostConnection();
        },
        onReadKey: async (key) => {
          const tx = await inner.getTxByKey(key);
          if (!armed) return tx;
          armed = false;
          expect(tx).toBeNull();
          const limitId = key.replace('order.hold:', '');
          expect(await isPastBoundNow(sql, 'convert_limits', limitId)).toBe(false);
          await inner.post(bookedRequest!);
          await waitUntilPastBound(sql, 'convert_limits', limitId);
          return null;
        },
      }),
    );

    matching.asks = [['100', '5']];
    matching.bids = [['99', '5']];
    await expect(
      svc.placeLimitConvert(principalFor(ALICE, ['trade:read', 'trade:write']), {
        symbol: 'BTC/USDT',
        side: 'buy',
        amount: amt('20'),
        targetRate: amt('99'),
        clientLimitId: 'race-limit-convert',
      }),
    ).rejects.toThrow(/socket hang up/);

    const [row] = await sql<Array<{ id: string; status: string }>>`
      SELECT id, status::text FROM trade.convert_limits WHERE client_limit_id = 'race-limit-convert'
    `;
    expect(row?.status).toBe('placing');
    const limitId = row!.id;

    await setUpdatedInsideBound(sql, 'convert_limits', limitId);
    armed = true;

    await svc.sweepLimitConverts();
    expect(await sql<Array<{ status: string }>>`SELECT status::text FROM trade.convert_limits WHERE id = ${limitId}`).toEqual([
      { status: 'placing' },
    ]);
    expect(formatAmount((await inner.balance(orderHoldAccount(ALICE, 'USDT', limitId))).amount)).toBe('20');

    await svc.sweepLimitConverts();
    expect(await sql<Array<{ status: string }>>`SELECT status::text FROM trade.convert_limits WHERE id = ${limitId}`).toEqual([
      { status: 'waiting' },
    ]);
    expect(inner.reconcile()).toEqual({ ok: true });
  });
});
