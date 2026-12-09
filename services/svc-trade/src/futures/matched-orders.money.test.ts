/**
 * Futures orders through svc-matching (futures ADR slice 6), against real trade schema and MemoryLedger.
 *
 * Every money step is checked against the ledger, not against the row alone: the hold account, the position
 * collateral pots and the available balances move by exactly the amounts the planner computes. The invariant
 * suite at the end runs many fills between many accounts and asserts the books agree after every one.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryLedger,
  futuresOrderMarginAccount,
  parseAmount,
  positionCollateralAccount,
  recipes,
  userAvailable,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import type { EngineCancelResult, EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';
import type { TradingAdmissionPort } from '../controls/trading-controls.js';
import { MatchedFuturesOrders, type MatchedOrdersDeps, type PlaceMatchedOrderInput } from './matched-orders.js';
import type { FeeRates } from './matched-order-plan.js';
import { PositionService } from './position-service.js';
import { memoryMarkBook } from './mark-source.js';
import { matchedOrderIdFor } from './ids.js';
import { orderFeeReserve, orderHoldAmount } from './matched-order-plan.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const PG_IMAGE = 'postgres:16-alpine';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  try {
    const container = await testPostgres(PG_IMAGE)
      .withDatabase('intafaced_matched_test')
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
    throw new Error(`matched futures orders need Postgres: TEST_DATABASE_URL unset and Testcontainers failed: ${msg}`);
  }
}

const A = (s: string) => parseAmount(s);
const USDT = 'USDT';
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CAROL = '33333333-3333-4333-8333-333333333333';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SYMBOL = 'BTC/USDT-PERP';
const NOW = new Date('2026-10-20T12:00:00.000Z');
const PROOF = { stub: true } as unknown as LifecycleAdmissionProof;

/** Scripted engine: each submit takes the next scripted answer, or rests the order untouched. */
class FakeEngine {
  readonly submits: EngineSubmitRequest[] = [];
  readonly script: Array<EngineSubmitResult | Error> = [];
  readonly cancels: string[] = [];
  /** What the engine would say is left of each order when it is cancelled. A test that fills an order sets it. */
  readonly remaining = new Map<string, string>();
  private seq = 1000;

  async submit(_marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    this.submits.push(request);
    const next = this.script.shift();
    if (next instanceof Error) throw next;
    if (next) return next;
    this.remaining.set(request.orderId, request.qty);
    this.seq += 1;
    return {
      accepted: true,
      sequence: this.seq,
      fills: [],
      resting: {
        kind: 'book',
        orderId: request.orderId,
        accountId: request.accountId,
        side: request.side,
        price: request.price ?? '0',
        remaining: request.qty,
        sequence: this.seq,
      },
      rejected: null,
      cancellations: [],
      triggered: [],
    };
  }

  async cancel(_marketId: string, orderId: string): Promise<EngineCancelResult> {
    this.cancels.push(orderId);
    this.seq += 1;
    const cancellation = {
      orderId,
      accountId: 'fake',
      remainingQty: this.remaining.get(orderId) ?? '0',
      sequence: this.seq,
      reason: 'cancel',
    };
    return { cancelled: true, orderId, sequence: this.seq, cancellation };
  }
}

const principal = (userId: string) => ({ userId, scopes: [] }) as unknown as Principal;

describe('svc-trade matched futures orders (slice 6, PG-backed)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  let ledger: MemoryLedger;
  let engine: FakeEngine;
  let mark: bigint;
  let admission: TradingAdmissionPort;
  /** The perpetual rates the injected schedule gives every account. */
  let feeRates: FeeRates;

  beforeEach(async () => {
    await sql`TRUNCATE trade.futures_order_fills, trade.futures_orders, trade.positions, trade.markets, trade.futures_payouts, trade.futures_fill_waits, trade.account_position_modes RESTART IDENTITY CASCADE`;
    // The listing row's maker_bps/taker_bps are not a fee schedule and are never charged: the rates come from `feeRates`
    // (the owner's perpetual schedule in production). They are zero here, so these tests prove the margin path and a zero
    // fee posts exactly what it did before fees; the trading-fee tests publish rates themselves.
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, ${SYMBOL}, 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now()
      )
    `;
    ledger = new MemoryLedger();
    engine = new FakeEngine();
    mark = A('100');
    admission = { admit: vi.fn(async () => ({})) } as unknown as TradingAdmissionPort;
    feeRates = { makerBps: 0, takerBps: 0 };
    for (const userId of [ALICE, BOB, CAROL]) {
      await ledger.post(
        recipes.deposit({ userId, assetId: USDT, amount: A('1000'), rail: 'test', railRef: `fund-${userId}-${randomUUID()}` }),
      );
    }
  });

  function build(overrides: Partial<MatchedOrdersDeps> = {}, ledgerImpl: MemoryLedgerBook = ledger): MatchedFuturesOrders {
    return new MatchedFuturesOrders({
      sql,
      ledger: tradeLedgerOver(ledgerImpl),
      matching: engine as unknown as MatchingClient,
      enabled: true,
      priceBand: A('0.05'),
      maxLeverage: A('10'),
      now: () => NOW,
      markFor: async () => mark,
      assertPositionIdle: async () => undefined,
      lifecycleProof: async () => PROOF,
      admission,
      emailProof: { get: async () => 'accepted' },
      feeRates: async () => feeRates,
      ...overrides,
    });
  }

  function order(
    overrides: Partial<PlaceMatchedOrderInput> & Pick<PlaceMatchedOrderInput, 'userId' | 'side' | 'qty' | 'clientOrderId'>,
  ): PlaceMatchedOrderInput {
    const base = { symbol: SYMBOL, type: 'limit' as const, limitPrice: A('100'), leverage: A('10'), ...overrides };
    // A market order carries no limit price: the band edge is its price. The helper must not add one.
    return base.type === 'market' && overrides.limitPrice === undefined ? { ...base, limitPrice: undefined } : base;
  }

  async function orderRow(orderId: string) {
    const [row] = await sql<
      {
        status: string;
        filled_qty: string;
        applied_amount: string;
        released_amount: string;
        refusal_code: string | null;
      }[]
    >`
      SELECT status, filled_qty, applied_amount, released_amount, refusal_code FROM trade.futures_orders WHERE id = ${orderId}
    `;
    return row!;
  }

  async function positionsOf(userId: string) {
    return sql<
      { id: string; side: string; size: string; entry_price: string; margin_current: string; margin_initial: string; status: string }[]
    >`
      SELECT id, side, size, entry_price, margin_current, margin_initial, status FROM trade.positions
       WHERE user_id = ${userId} AND market_id = ${MARKET} ORDER BY opened_at, id
    `;
  }

  async function bal(ref: Parameters<MemoryLedgerBook['balance']>[0]): Promise<bigint> {
    return (await ledger.balance(ref)).amount;
  }

  /**
   * The books agree. Long size equals short size in the market; each position's collateral pot equals its row's
   * margin; each order's hold equals what it locked less what fills applied and releases returned.
   */
  async function assertBooksAgree(): Promise<void> {
    const open = await sql<{ id: string; user_id: string; side: string; size: string; margin_current: string }[]>`
      SELECT id, user_id, side, size, margin_current FROM trade.positions WHERE market_id = ${MARKET} AND status = 'open'
    `;
    let long = 0n;
    let short = 0n;
    for (const p of open) {
      if (p.side === 'long') long += parseAmount(p.size);
      else short += parseAmount(p.size);
      const pot = await bal(positionCollateralAccount(p.user_id, USDT, p.id));
      expect(pot, `collateral pot of ${p.id} equals its margin row`).toBe(parseAmount(p.margin_current));
    }
    expect(long, 'long size equals short size in the market').toBe(short);

    const orders = await sql<
      {
        id: string;
        user_id: string;
        side: 'buy' | 'sell';
        qty: string;
        limit_price: string;
        mark_price: string;
        leverage: string;
        applied_amount: string;
        released_amount: string;
        band_high: string;
        maker_fee_bps: string;
        taker_fee_bps: string;
        fee_charged: string;
        reduce_only: boolean;
        status: string;
      }[]
    >`
      SELECT id, user_id, side, qty, limit_price, mark_price, leverage, applied_amount, released_amount,
             band_high, maker_fee_bps::text, taker_fee_bps::text, fee_charged, reduce_only, status
        FROM trade.futures_orders WHERE market_id = ${MARKET}
    `;
    for (const o of orders) {
      const held = await bal(futuresOrderMarginAccount(o.user_id, USDT, o.id));
      // The hold an order locked is a function of its terms. Only `pending`, `refused`, and `cancelled` may exist
      // without a booked hold (before the hold posted); every post-hold state must have the full hold booked.
      const mayBeUnbooked = o.status === 'pending' || o.status === 'refused' || o.status === 'cancelled';
      const booked = !o.reduce_only && (!mayBeUnbooked || (await ledger.getTxByKey(`futures.order.margin.hold:${o.id}`)) !== null);
      const locked = !booked
        ? 0n
        : orderHoldAmount({
            side: o.side,
            qty: parseAmount(o.qty),
            limit: parseAmount(o.limit_price),
            mark: parseAmount(o.mark_price),
            leverage: parseAmount(o.leverage),
          }) +
          orderFeeReserve({
            side: o.side,
            qty: parseAmount(o.qty),
            limit: parseAmount(o.limit_price),
            bandHigh: parseAmount(o.band_high),
            rates: { makerBps: Number(o.maker_fee_bps), takerBps: Number(o.taker_fee_bps) },
          });
      expect(held, `hold of ${o.id} is what it locked less applied, fees paid and released`).toBe(
        locked - parseAmount(o.applied_amount) - parseAmount(o.fee_charged) - parseAmount(o.released_amount),
      );
    }
  }

  /** Counts the futures margin applies that reach the ledger, so a replay can be shown to post none. */
  function countingLedger(inner: MemoryLedger): { ledger: MemoryLedgerBook; applies: () => number } {
    let applies = 0;
    const counted = {
      ...inner,
      post: async (request: PostRequest) => {
        if (request.reason === 'futures.order.margin.applied') applies += 1;
        return inner.post(request);
      },
      balance: (ref: Parameters<MemoryLedgerBook['balance']>[0]) => inner.balance(ref),
    } as MemoryLedgerBook;
    return { ledger: counted, applies: () => applies };
  }

  describe('placement', () => {
    it('the same clientOrderId sent twice at once places one order: no call fails on a duplicate key (#8877)', async () => {
      const svc = build();
      // Every call passes the pre-check before any has inserted. A narrow window, so 20 rounds of 8 at once; on the
      // targeted insert the losers raised 23505 futures_orders_pkey every run.
      for (let round = 0; round < 20; round += 1) {
        const clientOrderId = `at-once-${round}`;
        const input = order({ userId: ALICE, side: 'buy', qty: A('0.01'), clientOrderId });
        const outs = await Promise.allSettled(Array.from({ length: 8 }, () => svc.place(principal(ALICE), input)));
        const orderId = matchedOrderIdFor(ALICE, MARKET, clientOrderId);
        // A loser that replays while the winner's submit is in flight gets the typed in-flight refusal, as any retry
        // does then; every other call answers with the one order. Nothing else, and never a duplicate key.
        for (const out of outs) {
          if (out.status === 'fulfilled') expect(out.value.orderId).toBe(orderId);
          else expect(out.reason).toMatchObject({ code: 'trade.futures_submit_unknown', status: 503 });
        }
        expect(outs.some((o) => o.status === 'fulfilled')).toBe(true);
        const rows = await sql`SELECT id FROM trade.futures_orders WHERE user_id = ${ALICE} AND client_order_id = ${clientOrderId}`;
        expect(rows.map((r) => r.id)).toEqual([orderId]);
        expect(engine.submits.filter((s) => s.orderId === orderId)).toHaveLength(1);
        expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(A('0.1'));
      }
      await assertBooksAgree();
    }, 60_000);
  });

  describe('busy positions, fill routing, the band on resting orders, the hold round trip', () => {
    async function rest(userId: string, side: 'buy' | 'sell', clientOrderId: string, limitPrice = A('100'), qty = A('1')) {
      return build().place(principal(userId), order({ userId, side, qty, limitPrice, clientOrderId }));
    }

    /** Alice long 1 against Bob short 1, then a second resting buy from Alice and a resting sell from Carol. */
    async function aliceLongWithAnotherBuy() {
      const svc = build();
      const a1 = await rest(ALICE, 'buy', 'busy-a1');
      const b1 = await rest(BOB, 'sell', 'busy-b1');
      await svc.settleFill({ marketId: MARKET, makerOrderId: a1.orderId, takerOrderId: b1.orderId, price: '100', qty: '1', sequence: 1 });
      const [held] = await positionsOf(ALICE);
      const a2 = await rest(ALICE, 'buy', 'busy-a2');
      const c1 = await rest(CAROL, 'sell', 'busy-c1');
      return { svc, positionId: held!.id, bobPosition: (await positionsOf(BOB))[0]!.id, a2, c1 };
    }

    async function rung(positionId: string, state: string) {
      const plan = { recipes: [], reason: 'closing', fromInsurance: '0', marginAsset: USDT };
      await sql`
        INSERT INTO trade.liquidation_rungs (rung_id, position_id, liquidation_id, kind, from_size, from_margin, plan, state)
        VALUES (${randomUUID()}, ${positionId}, ${`liq:${positionId}`}, 'closing', '1', '10', ${sql.json(plan as never)}, ${state})
      `;
    }

    beforeEach(async () => {
      await sql`TRUNCATE trade.liquidation_rungs, trade.futures_adl_pairs, trade.liquidation_attempts RESTART IDENTITY CASCADE`;
    });

    it('the check also runs under the position lock when the intent is recorded', async () => {
      const { svc, positionId, a2, c1 } = await aliceLongWithAnotherBuy();
      // The rung starts after the whole-fill check and before the intent: Carol's side records first, Alice's refuses.
      const original = sql.begin.bind(sql);
      let calls = 0;
      const spy = vi.spyOn(sql, 'begin').mockImplementation(((...args: Parameters<typeof sql.begin>) => {
        calls += 1;
        if (calls === 2) return rung(positionId, 'planned').then(() => original(...args));
        return original(...args);
      }) as typeof sql.begin);
      try {
        await expect(
          svc.settleFill({ marketId: MARKET, makerOrderId: a2.orderId, takerOrderId: c1.orderId, price: '100', qty: '1', sequence: 3 }),
        ).rejects.toMatchObject({ code: 'trade.liquidation_in_progress', status: 409 });
      } finally {
        spy.mockRestore();
      }
      const fills = await sql<{ order_id: string }[]>`SELECT order_id FROM trade.futures_order_fills WHERE engine_sequence = 3`;
      expect(fills.map((f) => f.order_id)).toEqual([c1.orderId]);
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, a2.orderId))).toBe(A('10'));
    });

    it.each([
      ['buy', '0.0007', '7.77'],
      ['sell', '0.0013', '3.33'],
    ] as const)('a %s market order at the band edge holds exactly what its stored terms give back', async (side, qty, leverage) => {
      mark = A('100.37');
      const svc = build();
      const view = await svc.place(
        principal(ALICE),
        order({ userId: ALICE, side, qty: A(qty), leverage: A(leverage), type: 'market', clientOrderId: `edge-${side}` }),
      );
      const sent = engine.submits.at(-1)!;
      const posted = await bal(futuresOrderMarginAccount(ALICE, USDT, view.orderId));
      // The hold posted at placement, from the terms in memory.
      expect(posted).toBe(orderHoldAmount({ side, qty: A(qty), limit: A(sent.price!), mark: A('100.37'), leverage: A(leverage) }));
      // The same hold, from the terms after a round trip through the row.
      const [row] = await sql<{ qty: string; limit_price: string; mark_price: string; leverage: string }[]>`
        SELECT qty, limit_price, mark_price, leverage FROM trade.futures_orders WHERE id = ${view.orderId}
      `;
      expect(
        orderHoldAmount({
          side,
          qty: parseAmount(row!.qty),
          limit: parseAmount(row!.limit_price),
          mark: parseAmount(row!.mark_price),
          leverage: parseAmount(row!.leverage),
        }),
      ).toBe(posted);
      expect(parseAmount(view.holdAmount)).toBe(posted);
      // Cancelled untouched, it gives back every unit it locked.
      engine.remaining.set(view.orderId, qty);
      await svc.cancel(principal(ALICE), view.orderId);
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, view.orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
    });
  });

  describe('open-interest and share limits (D-margin-05, J-derivatives-02 #7)', () => {
    // A market limit of 10 BTC, and at most 10% of it (1 BTC) per account.
    let limits: { limit: bigint; shareBps: number } | null;
    beforeEach(() => {
      limits = { limit: A('10'), shareBps: 1_000 };
    });

    function positionsWithLimits(): PositionService {
      return new PositionService(sql, tradeLedgerOver(ledger), {
        marks: memoryMarkBook().source(),
        profitSource: null,
        maxLeverage: A('10'),
        now: () => NOW,
        matchedOrders: {
          matching: null,
          enabled: false,
          priceBand: null,
          lifecycleProof: null,
          openInterestLimits: async () => limits as never,
        },
      });
    }

    function limited(overrides: Partial<MatchedOrdersDeps> = {}): MatchedFuturesOrders {
      const positions = positionsWithLimits();
      return build({ openInterest: (input) => positions.openInterestRoom(input), ...overrides });
    }

    async function liveOrders(userId: string) {
      return sql<{ client_order_id: string; status: string; refusal_code: string | null }[]>`
        SELECT client_order_id, status, refusal_code FROM trade.futures_orders WHERE user_id = ${userId} ORDER BY client_order_id
      `;
    }

    it('an order whose hold booked before a lost reply and is then refused on retry by open interest returns its full hold (#12406)', async () => {
      let lostOnce = true;
      const lossy = new Proxy(ledger, {
        get(target, key) {
          if (key === 'post') {
            return async (request: PostRequest) => {
              const tx = await target.post(request);
              if (request.reason === 'futures.order.margin.hold' && lostOnce) {
                lostOnce = false;
                throw new Error('reply lost after the hold posted');
              }
              return tx;
            };
          }
          const value = Reflect.get(target, key) as unknown;
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
      const positions = positionsWithLimits();
      const input = order({ userId: ALICE, side: 'buy', qty: A('0.6'), clientOrderId: 'oi-lost-hold' });
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'oi-lost-hold');

      // Attempt 1: fits the 1 BTC share; the hold (6 USDT) commits on the ledger, then the reply throws.
      await expect(build({ openInterest: (oi) => positions.openInterestRoom(oi) }, lossy).place(principal(ALICE), input)).rejects.toThrow(
        'reply lost after the hold posted',
      );
      expect((await orderRow(orderId)).status).toBe('pending');
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(A('6'));
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('994'));

      // Meanwhile open interest rises and the market limit leaves no room for Alice's 0.6 BTC on retry.
      await limited().place(principal(BOB), order({ userId: BOB, side: 'sell', qty: A('0.5'), clientOrderId: 'oi-bob-grew' }));
      limits = { limit: A('1'), shareBps: 10_000 };

      // Attempt 2: retry refuses on open interest, ends in a terminal state, and returns the full 6 USDT hold.
      await expect(limited().place(principal(ALICE), input)).rejects.toMatchObject({ code: 'trade.oi_limit', status: 422 });
      const row = await orderRow(orderId);
      expect(row.status).toBe('refused');
      expect(row.refusal_code).toBe('trade.oi_limit');
      expect(parseAmount(row.released_amount)).toBe(A('6'));
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      expect(engine.submits.filter((s) => s.orderId === orderId)).toHaveLength(0);
      await assertBooksAgree();
    });
  });

  describe('cancelling pending and unsent held orders (#12406)', () => {
    function proxyLedger(overrides: Partial<Record<keyof MemoryLedgerBook, unknown>>): MemoryLedgerBook {
      return new Proxy(ledger, {
        get(target, key) {
          if (key in overrides) return overrides[key as keyof MemoryLedgerBook];
          const value = Reflect.get(target, key) as unknown;
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
    }

    it('cancelling a pending order whose hold booked reads the hold key first and returns the full hold', async () => {
      let lostOnce = true;
      const lossy = proxyLedger({
        post: async (request: PostRequest) => {
          const tx = await ledger.post(request);
          if (request.reason === 'futures.order.margin.hold' && lostOnce) {
            lostOnce = false;
            throw new Error('reply lost after the hold posted');
          }
          return tx;
        },
      });
      const input = order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: 'cancel-pending-booked' });
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'cancel-pending-booked');
      await expect(build({}, lossy).place(principal(ALICE), input)).rejects.toThrow('reply lost after the hold posted');
      expect((await orderRow(orderId)).status).toBe('pending');
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(A('20'));
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('980'));

      const readKeys: string[] = [];
      const observed = proxyLedger({
        getTxByKey: async (key: string) => {
          readKeys.push(key);
          return ledger.getTxByKey(key);
        },
      });
      const cancelled = await build({}, observed).cancel(principal(ALICE), orderId);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.releasedAmount).toBe('20');
      expect(readKeys).toContain(`futures.order.margin.hold:${orderId}`);
      expect(engine.cancels).toHaveLength(0);
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      await assertBooksAgree();
    });

    it('cancelling a pending order whose hold never booked reads the hold key, posts no release, and is idempotent', async () => {
      const failBeforeHold = proxyLedger({
        post: async (request: PostRequest) => {
          if (request.reason === 'futures.order.margin.hold') throw new Error('ledger unreachable before hold');
          return ledger.post(request);
        },
      });
      const input = order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: 'cancel-pending-unbooked' });
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'cancel-pending-unbooked');
      await expect(build({}, failBeforeHold).place(principal(ALICE), input)).rejects.toThrow('ledger unreachable before hold');
      expect((await orderRow(orderId)).status).toBe('pending');
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);

      const readKeys: string[] = [];
      const posted: string[] = [];
      const observed = proxyLedger({
        getTxByKey: async (key: string) => {
          readKeys.push(key);
          return ledger.getTxByKey(key);
        },
        post: async (request: PostRequest) => {
          posted.push(request.reason);
          return ledger.post(request);
        },
      });
      const svc = build({}, observed);
      const cancelled = await svc.cancel(principal(ALICE), orderId);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.releasedAmount).toBe('0');
      expect(readKeys).toContain(`futures.order.margin.hold:${orderId}`);
      expect(posted).toEqual([]);
      expect(engine.cancels).toHaveLength(0);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));

      // Calling cancel again on the unbooked cancelled order posts nothing and throws nothing.
      const again = await svc.cancel(principal(ALICE), orderId);
      expect(again.status).toBe('cancelled');
      expect(again.releasedAmount).toBe('0');
      expect(posted).toEqual([]);
      await assertBooksAgree();
    });

    it('cancelling a pending order whose hold key lookup fails refuses to pretend it is unbooked, and a retry releases it', async () => {
      let lostOnce = true;
      const lossy = proxyLedger({
        post: async (request: PostRequest) => {
          const tx = await ledger.post(request);
          if (request.reason === 'futures.order.margin.hold' && lostOnce) {
            lostOnce = false;
            throw new Error('reply lost after the hold posted');
          }
          return tx;
        },
      });
      const input = order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: 'cancel-pending-read-fail' });
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'cancel-pending-read-fail');
      await expect(build({}, lossy).place(principal(ALICE), input)).rejects.toThrow('reply lost after the hold posted');

      const unreadable = proxyLedger({
        getTxByKey: async () => {
          throw new Error('ledger read down');
        },
      });
      await expect(build({}, unreadable).cancel(principal(ALICE), orderId)).rejects.toThrow('ledger read down');
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(A('20'));

      const recovered = await build().cancel(principal(ALICE), orderId);
      expect(recovered.status).toBe('cancelled');
      expect(recovered.releasedAmount).toBe('20');
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      await assertBooksAgree();
    });

    it('cancelling a pending order while its hold post is in flight releases that hold once the post lands', async () => {
      let releaseHold!: () => void;
      const gate = new Promise<void>((resolve) => (releaseHold = resolve));
      let reachedPost!: () => void;
      const atPost = new Promise<void>((resolve) => (reachedPost = resolve));
      const slowHold = proxyLedger({
        post: async (request: PostRequest) => {
          if (request.reason === 'futures.order.margin.hold') {
            reachedPost();
            await gate;
          }
          return ledger.post(request);
        },
      });
      const input = order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: 'cancel-pending-race' });
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'cancel-pending-race');
      const placing = build({}, slowHold).place(principal(ALICE), input);
      await atPost;

      // Cancel wins before the hold lands on the ledger; its getTxByKey sees nothing yet.
      const cancelled = await build().cancel(principal(ALICE), orderId);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.releasedAmount).toBe('0');

      // Now the in-flight hold post lands; continueOrder sees the row is no longer pending and returns the hold.
      releaseHold();
      const placedView = await placing;
      expect(placedView.status).toBe('cancelled');
      expect(placedView.releasedAmount).toBe('20');
      expect(engine.submits).toHaveLength(0);
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      await assertBooksAgree();
    });

    it('cancelling a pending order while its hold post commits and throws still releases the hold', async () => {
      let releaseHold!: () => void;
      const gate = new Promise<void>((resolve) => (releaseHold = resolve));
      let reachedPost!: () => void;
      const atPost = new Promise<void>((resolve) => (reachedPost = resolve));
      const slowLossyHold = proxyLedger({
        post: async (request: PostRequest) => {
          if (request.reason === 'futures.order.margin.hold') {
            reachedPost();
            await gate;
            await ledger.post(request);
            throw new Error('reply lost after hold committed');
          }
          return ledger.post(request);
        },
      });
      const input = order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: 'cancel-pending-race-throw' });
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'cancel-pending-race-throw');
      const placing = build({}, slowLossyHold).place(principal(ALICE), input);
      await atPost;

      const cancelled = await build().cancel(principal(ALICE), orderId);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.releasedAmount).toBe('0');

      releaseHold();
      await expect(placing).rejects.toThrow('reply lost after hold committed');
      expect(parseAmount((await orderRow(orderId)).released_amount)).toBe(A('20'));
      expect(engine.submits).toHaveLength(0);
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      await assertBooksAgree();
    });

    it('a transient order-read failure during release propagates instead of reporting cancelled with margin still locked', async () => {
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'held-read-blip');
      await ledger.post(recipes.futuresOrderMarginHold({ orderId, userId: ALICE, assetId: USDT, amount: A('30') }));
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status
        ) VALUES (
          ${orderId}, ${ALICE}, ${MARKET}, 'held-read-blip', 'buy', 'limit', '3', '100', '100',
          '95', '105', '10', ${USDT}, 'held'
        )
      `;
      let sawCancelUpdate = false;
      let failedReleaseRead = false;
      const wrapSql = <T extends (...args: never[]) => unknown>(base: T): T =>
        new Proxy(base, {
          apply(target, thisArg, argArray: [TemplateStringsArray, ...unknown[]]) {
            const query = argArray[0].join(' ');
            if (query.includes("SET status = 'cancelled'")) sawCancelUpdate = true;
            else if (sawCancelUpdate && !failedReleaseRead && query.includes('SELECT * FROM trade.futures_orders')) {
              failedReleaseRead = true;
              const rejected = Promise.reject(new Error('transient db read error'));
              rejected.catch(() => undefined);
              return Object.assign(rejected, { strings: [...argArray[0]] });
            }
            return Reflect.apply(target, thisArg, argArray);
          },
          get(target, prop, receiver) {
            if (prop === 'begin') {
              return (...args: unknown[]) => {
                const last = args.length - 1;
                const cb = args[last];
                if (typeof cb === 'function') {
                  args[last] = (tx: (...a: never[]) => unknown) => cb(wrapSql(tx));
                }
                const beginFn = Reflect.get(target, prop, target);
                if (typeof beginFn !== 'function') throw new Error('begin missing');
                return Reflect.apply(beginFn, target, args);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
      const flakySql = wrapSql(sql);

      await expect(build({ sql: flakySql }).cancel(principal(ALICE), orderId)).rejects.toThrow('transient db read error');
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(A('30'));

      const recovered = await build().cancel(principal(ALICE), orderId);
      expect(recovered.status).toBe('cancelled');
      expect(recovered.releasedAmount).toBe('30');
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      await assertBooksAgree();
    });

    it('cancelling a held order the engine never saw cancels it locally and returns its full hold', async () => {
      // Simulate a crash between setting `held` and claiming `submitting`: the hold is booked, the row is `held`,
      // and the engine has never seen the order (so asking the engine would answer `cancelled: false`).
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'held-unsent');
      await ledger.post(recipes.futuresOrderMarginHold({ orderId, userId: ALICE, assetId: USDT, amount: A('30') }));
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status
        ) VALUES (
          ${orderId}, ${ALICE}, ${MARKET}, 'held-unsent', 'buy', 'limit', '3', '100', '100',
          '95', '105', '10', ${USDT}, 'held'
        )
      `;
      engine.cancel = async (_marketId: string, id: string) => {
        engine.cancels.push(id);
        return { cancelled: false, orderId: id, sequence: null, cancellation: null };
      };

      const cancelled = await build().cancel(principal(ALICE), orderId);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.releasedAmount).toBe('30');
      expect(engine.cancels).toHaveLength(0);
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      await assertBooksAgree();
    });
  });
});
