import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryLedger,
  formatAmount,
  futuresLossSink,
  futuresOrderMarginAccount,
  parseAmount,
  positionCollateralAccount,
  recipes,
  userAvailable,
  type LedgerClient,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import type { EngineCancelResult, EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';
import type { TradingAdmissionPort } from '../controls/trading-controls.js';
import { MatchedFuturesOrders, type MatchedOrdersDeps, type PlaceMatchedOrderInput } from './matched-orders.js';
import type { FeeRates } from './matched-order-plan.js';
import { orderFeeReserve, orderHoldAmount } from './matched-order-plan.js';
import { unrealizedPnl } from './liquidation-planner.js';
import { sqlFundingPositionLoader } from './position-loaders.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { callKey } from './close-calls.js';
import { runDatedFuturesSettlementScan } from './dated-futures-settlement.js';
import { sqlDatedSettlementPorts } from './position-loaders.js';
import { sqlFundingMarginApplier, sqlFundingPeriodStore, sqlLiquidationRungStore } from './tick-stores.js';
import { runFundingTick } from './funding-tick.js';
import { startFuturesJobs } from './futures-jobs.js';
import { DATED_FUTURES_EXPIRED } from './dated-futures.js';
import { partial } from '@intafaced/service-kit/testing';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  try {
    const container = await testPostgres('postgres:16-alpine')
      .withDatabase('intafaced_reduce_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`reduce-only futures orders need Postgres: TEST_DATABASE_URL unset and Testcontainers failed: ${msg}`);
  }
}

const A = (s: string) => parseAmount(s);
const USDT = 'USDT';
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CAROL = '33333333-3333-4333-8333-333333333333';
const MARKET = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SYMBOL = 'ETH/USDT-PERP';
const NOW = new Date('2026-10-20T12:00:00.000Z');
const PROOF = { stub: true } as unknown as LifecycleAdmissionProof;
const POT = futuresLossSink(USDT);
const REDUCE_REASONS = new Set(['futures.profit.realized', 'futures.loss.realized', 'futures.margin.release']);

class RestingEngine {
  readonly submits: EngineSubmitRequest[] = [];
  readonly cancels: string[] = [];
  private seq = 9000;

  async submit(_marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    this.submits.push(request);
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
    const sent = this.submits.find((s) => s.orderId === orderId);
    const cancellation = { orderId, accountId: 'fake', remainingQty: sent?.qty ?? '0', sequence: this.seq, reason: 'cancel' };
    return { cancelled: true, orderId, sequence: this.seq, cancellation };
  }
}

const principal = (userId: string) => ({ userId, scopes: [] }) as unknown as Principal;

describe('svc-trade reduce-only matched futures orders (slice 6b, PG-backed)', () => {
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
  let engine: RestingEngine;
  let mark: bigint;
  let admission: TradingAdmissionPort;
  let feeRates: FeeRates;
  let sequence: number;

  beforeEach(async () => {
    await sql`
      TRUNCATE trade.futures_order_fills, trade.futures_orders, trade.positions, trade.markets, trade.futures_payouts, trade.futures_fill_waits,
               trade.account_position_modes, trade.liquidation_rungs, trade.futures_adl_pairs, trade.liquidation_attempts
      RESTART IDENTITY CASCADE
    `;
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, ${SYMBOL}, 'ETH', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'ETH perpetual', now()
      )
    `;
    ledger = new MemoryLedger();
    engine = new RestingEngine();
    mark = A('100');
    sequence = 0;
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
    const base = { symbol: SYMBOL, type: 'limit' as const, limitPrice: mark, leverage: A('10'), ...overrides };
    return base.type === 'market' && overrides.limitPrice === undefined ? { ...base, limitPrice: undefined } : base;
  }

  async function place(userId: string, side: 'buy' | 'sell', qty: bigint, extra: Partial<PlaceMatchedOrderInput> = {}) {
    return build().place(principal(userId), order({ userId, side, qty, clientOrderId: `c-${randomUUID()}`, ...extra }));
  }

  async function reduce(userId: string, side: 'buy' | 'sell', qty: bigint, extra: Partial<PlaceMatchedOrderInput> = {}) {
    return place(userId, side, qty, { reduceOnly: true, ...extra });
  }

  async function settle(maker: { orderId: string }, taker: { orderId: string }, price: bigint, qty: bigint, svc = build(), seq?: number) {
    const fill = {
      marketId: MARKET,
      makerOrderId: maker.orderId,
      takerOrderId: taker.orderId,
      price: formatAmount(price),
      qty: formatAmount(qty),
      sequence: seq ?? ++sequence,
    };
    await svc.settleFill(fill);
    return fill;
  }

  async function aliceLongBobShort(qty = A('2'), price = A('100')) {
    const buy = await place(ALICE, 'buy', qty, { limitPrice: price });
    const sell = await place(BOB, 'sell', qty, { limitPrice: price });
    await settle(buy, sell, price, qty);
    return { alice: (await openOf(ALICE))[0]!, bob: (await openOf(BOB))[0]! };
  }

  async function openOf(userId: string) {
    return sql<{ id: string; side: 'long' | 'short'; size: string; entry_price: string; margin_current: string; status: string }[]>`
      SELECT id, side, size, entry_price, margin_current, status FROM trade.positions
       WHERE user_id = ${userId} AND market_id = ${MARKET} AND status = 'open' ORDER BY opened_at, id
    `;
  }

  async function positionRow(id: string) {
    const [row] = await sql<{ size: string; margin_current: string; margin_initial: string; status: string }[]>`
      SELECT size, margin_current, margin_initial, status FROM trade.positions WHERE id = ${id}
    `;
    return row!;
  }

  async function bal(ref: Parameters<LedgerClient['balance']>[0]): Promise<bigint> {
    return (await ledger.balance(ref)).amount;
  }

  function reducePosts(): string[] {
    return ledger
      .journal()
      .filter((t) => REDUCE_REASONS.has(t.reason))
      .map((t) => t.idempotencyKey);
  }

  async function payouts() {
    return sql<{ profit_id: string; amount: string; state: string }[]>`
      SELECT profit_id, amount, state FROM trade.futures_payouts ORDER BY created_at, profit_id
    `;
  }

  async function assertBooksAgree(): Promise<void> {
    const open = await sql<{ id: string; user_id: string; side: string; size: string; margin_current: string }[]>`
      SELECT id, user_id, side, size, margin_current FROM trade.positions WHERE market_id = ${MARKET} AND status = 'open'
    `;
    let long = 0n;
    let short = 0n;
    for (const p of open) {
      if (p.side === 'long') long += parseAmount(p.size);
      else short += parseAmount(p.size);
      expect(await bal(positionCollateralAccount(p.user_id, USDT, p.id)), `pot of ${p.id}`).toBe(parseAmount(p.margin_current));
    }
    expect(long, 'long size equals short size').toBe(short);
    const closed = await sql<{ id: string; user_id: string }[]>`
      SELECT id, user_id FROM trade.positions WHERE market_id = ${MARKET} AND status = 'closed'
    `;
    for (const p of closed) expect(await bal(positionCollateralAccount(p.user_id, USDT, p.id)), `closed pot ${p.id}`).toBe(0n);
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
        reduce_only: boolean;
        band_high: string;
        maker_fee_bps: string;
        taker_fee_bps: string;
        fee_charged: string;
      }[]
    >`SELECT * FROM trade.futures_orders WHERE market_id = ${MARKET}`;
    for (const o of orders) {
      const held = await bal(futuresOrderMarginAccount(o.user_id, USDT, o.id));
      const locked = o.reduce_only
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
      expect(held, `hold of ${o.id}`).toBe(
        locked - parseAmount(o.applied_amount) - parseAmount(o.fee_charged) - parseAmount(o.released_amount),
      );
    }
    expect(await sql`SELECT 1 FROM trade.futures_order_fills WHERE state = 'pending'`).toHaveLength(0);
  }

  async function assertPotIdentity(at: bigint): Promise<void> {
    const open = await sql<{ side: 'long' | 'short'; size: string; entry_price: string }[]>`
      SELECT side, size, entry_price FROM trade.positions WHERE market_id = ${MARKET} AND status = 'open'
    `;
    let unrealized = 0n;
    for (const p of open) unrealized += unrealizedPnl(p.side, parseAmount(p.size), parseAmount(p.entry_price), at);
    const [owed] = await sql<
      { owed: string | null }[]
    >`SELECT sum(amount)::text AS owed FROM trade.futures_payouts WHERE state = 'pending'`;
    const [fills] = await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM trade.futures_order_fills WHERE kind = 'reduce'`;
    const gap = (await bal(POT)) - (unrealized + parseAmount(owed?.owed ?? '0'));
    const allowed = 2n * BigInt(open.length) + BigInt(fills?.n ?? '0');
    expect(gap >= -allowed && gap <= allowed, `clearing pot = Σ unrealised + owed (gap ${gap}, rounding allowed ${allowed})`).toBe(true);
  }

  describe('reduce fills', () => {
    describe('a crash after each post: the retry finishes with one post per key', () => {
      it.each([
        ['the loss', 'futures.loss.realized', 'after'],
        ['the profit', 'futures.profit.realized', 'after'],
        ['the release', 'futures.margin.release', 'after'],
        ['the loss, before it reaches the ledger', 'futures.loss.realized', 'before'],
      ] as const)('%s', async (_name, reason, when) => {
        const { alice, bob } = await aliceLongBobShort();
        mark = A('102');
        const aR = await reduce(ALICE, 'sell', A('1'), { limitPrice: A('102') });
        const bR = await reduce(BOB, 'buy', A('1'), { limitPrice: A('102') });
        let crashed = false;
        const crashing = {
          ...ledger,
          post: async (request: PostRequest) => {
            if (!crashed && request.reason === reason && when === 'before') {
              crashed = true;
              throw new Error('ledger unreachable');
            }
            const tx = await ledger.post(request);
            if (!crashed && request.reason === reason) {
              crashed = true;
              throw new Error('simulated crash after the post');
            }
            return tx;
          },
          balance: (ref: Parameters<LedgerClient['balance']>[0]) => ledger.balance(ref),
        } as MemoryLedgerBook;
        const fill = {
          marketId: MARKET,
          makerOrderId: aR.orderId,
          takerOrderId: bR.orderId,
          price: '102',
          qty: '1',
          sequence: 777,
        };
        await expect(build({}, crashing).settleFill(fill)).rejects.toThrow();
        expect(await sql`SELECT 1 FROM trade.futures_order_fills WHERE state = 'pending'`).toHaveLength(1);
        expect(parseAmount((await positionRow(reason === 'futures.profit.realized' ? alice.id : bob.id)).size)).toBe(A('2'));

        await build().settleFill(fill);
        const keys = reducePosts();
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys).toHaveLength(4);
        expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000') - A('20') + A('10') + A('2'));
        expect(await bal(userAvailable(BOB, USDT))).toBe(A('1000') - A('20') + A('8'));
        expect((await payouts()).map((p) => p.state)).toEqual(['paid']);
        await assertBooksAgree();
        await assertPotIdentity(mark);
      });
    });
  });

  describe('dated settlement at expiry and a reduce fill of the same position (#12394)', () => {
    const SEEDER = '77777777-7777-4777-8777-777777777777';
    const EXPIRY = new Date('2026-10-20T11:00:00.000Z');

    const datedSettlementPorts = () => sqlDatedSettlementPorts(sql);

    async function someoneWaitsOnALock(): Promise<void> {
      for (let i = 0; i < 20_000; i++) {
        const [row] = await sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()
        `;
        if ((row?.n ?? 0) > 0) return;
        await new Promise((resolve) => setImmediate(resolve));
      }
      throw new Error('nothing ever waited on the row lock');
    }

    it('a reduce fill that lands while settlement posts pays the profit once, never under both keys', async () => {
      await ledger.post(recipes.deposit({ userId: SEEDER, assetId: USDT, amount: A('100'), rail: 'test', railRef: 'pot-seed' }));
      await ledger.post(recipes.futuresMarginLock({ positionId: 'pot-seed', userId: SEEDER, assetId: USDT, amount: A('100') }));
      await ledger.post(
        recipes.futuresRealizeLoss({
          positionId: 'pot-seed',
          userId: SEEDER,
          assetId: USDT,
          fromMargin: A('100'),
          fromInsurance: 0n,
          lossId: 'pot-seed',
        }),
      );
      const { alice } = await aliceLongBobShort();
      mark = A('110');
      const aR = await reduce(ALICE, 'sell', A('2'), { limitPrice: A('110') });
      const carolBuy = await place(CAROL, 'buy', A('2'), { limitPrice: A('110') });

      const base = tradeLedgerOver(ledger);
      let fillError: unknown = 'not run';
      const settlementLedger: typeof base = Object.assign(Object.create(base) as typeof base, {
        postRecipe: async (call: Parameters<typeof base.postRecipe>[0]) => {
          const posted = await base.postRecipe(call);
          if (fillError === 'not run' && callKey(call).includes(`dated-settle:${alice.id}`)) {
            fillError = await settle(aR, carolBuy, A('110'), A('2')).then(
              () => null,
              (err: unknown) => err,
            );
          }
          return posted;
        },
      });

      await runDatedFuturesSettlementScan({
        now: NOW,
        settlementFixingConfigured: 'owner',
        ownerSettlementPriceFor: () => '110',
        markets: { listExpiredDated: async () => [{ marketId: MARKET, style: 'dated', expiryAt: EXPIRY }] },
        ...datedSettlementPorts(),
        ledger: settlementLedger,
      });

      const profits = ledger.journal().filter((t) => t.reason === 'futures.profit.realized' && t.idempotencyKey.includes(alice.id));
      expect(
        profits.map((t) => t.idempotencyKey),
        'one profit for the position, under one key',
      ).toHaveLength(1);
      expect(await bal(userAvailable(ALICE, USDT)), 'margin back and the profit paid once').toBe(A('1000') + A('20'));
      expect(await bal(positionCollateralAccount(ALICE, USDT, alice.id))).toBe(0n);
      expect(await positionRow(alice.id)).toMatchObject({ status: 'closed' });
      expect(await sql`SELECT 1 FROM trade.positions WHERE id = ${alice.id} AND margin_adjust_request IS NOT NULL`).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
      expect(fillError, 'the reduce side waits while settlement is between its posts and its close').toMatchObject({
        code: 'trade.margin_adjustment_in_progress',
        status: 409,
      });
      expect(
        await sql`SELECT 1 FROM trade.futures_order_fills WHERE order_id = ${aR.orderId}`,
        'nothing of the reduce side booked',
      ).toHaveLength(0);
    });

    it('a settlement that dies after its profit posted keeps the position held: the fill waits, the next scan finishes it once', async () => {
      await ledger.post(recipes.deposit({ userId: SEEDER, assetId: USDT, amount: A('100'), rail: 'test', railRef: 'pot-seed' }));
      await ledger.post(recipes.futuresMarginLock({ positionId: 'pot-seed', userId: SEEDER, assetId: USDT, amount: A('100') }));
      await ledger.post(
        recipes.futuresRealizeLoss({
          positionId: 'pot-seed',
          userId: SEEDER,
          assetId: USDT,
          fromMargin: A('100'),
          fromInsurance: 0n,
          lossId: 'pot-seed',
        }),
      );
      const { alice } = await aliceLongBobShort();
      mark = A('110');
      const aR = await reduce(ALICE, 'sell', A('2'), { limitPrice: A('110') });
      const carolBuy = await place(CAROL, 'buy', A('2'), { limitPrice: A('110') });
      const base = tradeLedgerOver(ledger);
      const dying: typeof base = Object.assign(Object.create(base) as typeof base, {
        postRecipe: async (call: Parameters<typeof base.postRecipe>[0]) => {
          const posted = await base.postRecipe(call);
          if (callKey(call).includes(`dated-settle:${alice.id}`)) throw new Error('the process died after the post');
          return posted;
        },
      });
      const scan = (ledgerFor: typeof base) =>
        runDatedFuturesSettlementScan({
          now: NOW,
          settlementFixingConfigured: 'owner',
          ownerSettlementPriceFor: () => '110',
          markets: { listExpiredDated: async () => [{ marketId: MARKET, style: 'dated', expiryAt: EXPIRY }] },
          ...datedSettlementPorts(),
          ledger: ledgerFor,
        });

      const first = await scan(dying);
      expect(first[0]).toMatchObject({
        status: 'settled',
        unsettled: [{ positionId: alice.id, code: 'trade.dated_futures_settlement_failed' }],
      });
      expect(await positionRow(alice.id)).toMatchObject({ status: 'open' });
      await expect(settle(aR, carolBuy, A('110'), A('2'))).rejects.toMatchObject({
        code: 'trade.margin_adjustment_in_progress',
        status: 409,
      });

      const second = await scan(base);
      expect(second[0]).toMatchObject({ status: 'settled', unsettled: [] });
      expect(second[0]).toMatchObject({ settledPositionIds: expect.arrayContaining([alice.id]) });
      const profits = ledger.journal().filter((t) => t.reason === 'futures.profit.realized' && t.idempotencyKey.includes(alice.id));
      expect(profits, 'the replay posted the same profit under the same key, once').toHaveLength(1);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000') + A('20'));
      expect(await positionRow(alice.id)).toMatchObject({ status: 'closed' });
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a margin adjustment between its post and its row write keeps the position out of settlement', async () => {
      const { alice, bob } = await aliceLongBobShort();
      await sql`UPDATE trade.positions SET margin_adjust_request = 'adj-in-flight' WHERE id = ${alice.id}`;
      const results = await runDatedFuturesSettlementScan({
        now: NOW,
        settlementFixingConfigured: 'owner',
        ownerSettlementPriceFor: () => '110',
        markets: { listExpiredDated: async () => [{ marketId: MARKET, style: 'dated', expiryAt: EXPIRY }] },
        ...datedSettlementPorts(),
        ledger: tradeLedgerOver(ledger),
      });
      expect(results[0]).toMatchObject({ status: 'settled', settledPositionIds: [bob.id], unsettled: [] });
      expect(ledger.journal().filter((t) => t.idempotencyKey.includes(`dated-settle:${alice.id}`))).toEqual([]);
      expect(await positionRow(alice.id)).toMatchObject({ status: 'open' });
    });

    it('a rung planned while settlement waits for the row lock keeps the position out of settlement', async () => {
      const { alice, bob } = await aliceLongBobShort();
      const ports = datedSettlementPorts();
      let holder: Promise<unknown> = Promise.resolve();
      const results = await runDatedFuturesSettlementScan({
        now: NOW,
        settlementFixingConfigured: 'owner',
        ownerSettlementPriceFor: () => '110',
        markets: { listExpiredDated: async () => [{ marketId: MARKET, style: 'dated', expiryAt: EXPIRY }] },
        positions: {
          listOpenForMarket: async (marketId) => {
            const listed = await ports.positions.listOpenForMarket(marketId);
            let locked = (): void => undefined;
            const isLocked = new Promise<void>((resolve) => {
              locked = resolve;
            });
            holder = sql.begin(async (tx) => {
              await tx`SELECT id FROM trade.positions WHERE id = ${alice.id} FOR UPDATE`;
              locked();
              await someoneWaitsOnALock();
              await tx`
                INSERT INTO trade.liquidation_rungs (rung_id, position_id, liquidation_id, kind, from_size, from_margin, plan, state)
                VALUES (${randomUUID()}, ${alice.id}, ${`liq:${alice.id}`}, 'partial', '2', '20', ${sql.json({})}, 'planned')
              `;
            });
            await isLocked;
            return listed;
          },
        },
        claim: ports.claim,
        ledger: tradeLedgerOver(ledger),
      });
      await holder;
      expect(results[0]).toMatchObject({ status: 'settled', settledPositionIds: [bob.id], unsettled: [] });
      expect(ledger.journal().filter((t) => t.idempotencyKey.includes(`dated-settle:${alice.id}`))).toEqual([]);
      expect((await positionRow(alice.id)).status).toBe('open');
      expect((await positionRow(bob.id)).status).toBe('closed');
    });

    it('a matched liquidation that reaches the row while settlement posts is turned away, so no rung is left on the settled position', async () => {
      const { alice } = await aliceLongBobShort();
      const rungs = sqlLiquidationRungStore(sql);
      const read = await positionRow(alice.id);
      let begun: Awaited<ReturnType<typeof rungs.begin>> | 'not run' = 'not run';
      const base = tradeLedgerOver(ledger);
      const settlementLedger: typeof base = Object.assign(Object.create(base) as typeof base, {
        postRecipe: async (call: Parameters<typeof base.postRecipe>[0]) => {
          if (begun === 'not run' && JSON.stringify(call, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)).includes(alice.id)) {
            begun = await rungs.begin({
              rungId: randomUUID(),
              positionId: alice.id,
              liquidationId: `liq:${alice.id}`,
              kind: 'matched',
              fromSize: parseAmount(read.size),
              fromMargin: parseAmount(read.margin_current),
              plan: {
                calls: [],
                sizeClosed: parseAmount(read.size),
                marginRemaining: 0n,
                marginTaken: 0n,
                releaseShort: 0n,
                lossShort: 0n,
                reason: 'maintenance_breach',
                fromInsurance: 0n,
                marginAsset: USDT,
                markPrice: A('100'),
              },
            });
          }
          return base.postRecipe(call);
        },
      });

      const results = await runDatedFuturesSettlementScan({
        now: NOW,
        settlementFixingConfigured: 'owner',
        ownerSettlementPriceFor: () => '100',
        markets: { listExpiredDated: async () => [{ marketId: MARKET, style: 'dated', expiryAt: EXPIRY }] },
        ...datedSettlementPorts(),
        ledger: settlementLedger,
      });

      expect(results[0]).toMatchObject({ status: 'settled', settledPositionIds: expect.arrayContaining([alice.id]), unsettled: [] });
      expect(begun, 'settlement ends the position, so a rung begun under its mark could never be worked').toMatchObject({
        status: 'changed',
      });
      expect(
        await sql`SELECT state FROM trade.liquidation_rungs WHERE position_id = ${alice.id}`,
        'no rung, live or otherwise, on the settled position',
      ).toHaveLength(0);
      expect(await positionRow(alice.id)).toMatchObject({ status: 'closed' });
      expect(await bal(userAvailable(ALICE, USDT)), 'margin back once, nothing else').toBe(A('1000'));
      expect(await bal(positionCollateralAccount(ALICE, USDT, alice.id))).toBe(0n);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('funding frozen before settlement and posted after it pays nothing into a settled position: a dated contract carries no funding', async () => {
      const { alice, bob } = await aliceLongBobShort();
      await sql`
        UPDATE trade.markets
           SET futures_contract_style = 'dated', futures_expiry_at = ${EXPIRY}, futures_settlement_fixing = 'owner'
         WHERE id = ${MARKET}
      `;
      const periodId = `${MARKET}:2026-10-20T08:00:00.000Z`;
      const basePeriods = sqlFundingPeriodStore(sql);
      let settled = false;
      const settleAlice = async (): Promise<void> => {
        settled = true;
        await sql`UPDATE trade.positions SET margin_adjust_request = 'adj-in-flight' WHERE id = ${bob.id}`;
        await runDatedFuturesSettlementScan({
          now: NOW,
          settlementFixingConfigured: 'owner',
          ownerSettlementPriceFor: () => '100',
          markets: { listExpiredDated: async () => [{ marketId: MARKET, style: 'dated', expiryAt: EXPIRY }] },
          ...datedSettlementPorts(),
          ledger: tradeLedgerOver(ledger),
        });
        await sql`UPDATE trade.positions SET margin_adjust_request = NULL WHERE id = ${bob.id}`;
      };
      const periods: typeof basePeriods = {
        ...basePeriods,
        freezeMembership: async (id, candidates) => {
          const members = await basePeriods.freezeMembership(id, candidates);
          await settleAlice();
          return members;
        },
      };

      const tick = await runFundingTick(
        {
          rates: { quote: async ({ marketId }: { marketId: string }) => ({ rate: '-0.01', periodId, marketId }) },
          positions: sqlFundingPositionLoader(sql),
          periods,
          margins: sqlFundingMarginApplier(sql),
          ledger: tradeLedgerOver(ledger),
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      );
      if (!settled) await settleAlice();

      expect(await positionRow(alice.id)).toMatchObject({ status: 'closed' });
      expect(
        ledger.journal().filter((t) => t.idempotencyKey.includes(periodId)),
        'no funding leg on a dated contract',
      ).toEqual([]);
      expect(await bal(positionCollateralAccount(ALICE, USDT, alice.id)), 'nothing paid into the settled position').toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      expect(await bal(positionCollateralAccount(BOB, USDT, bob.id)), "Bob's margin untouched").toBe(parseAmount(bob.margin_current));
      expect(tick, 'funding lists no position of a dated contract').toMatchObject({ status: 'skipped', reason: 'no_positions' });
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    const BEFORE_EXPIRY = new Date('2026-10-20T10:59:00.000Z');

    async function makeMarketDated(expiryAt = EXPIRY) {
      await sql`
        UPDATE trade.markets
           SET futures_contract_style = 'dated', futures_expiry_at = ${expiryAt}, futures_settlement_fixing = 'owner'
         WHERE id = ${MARKET}
      `;
    }

    async function seedPot(amount = A('100')) {
      await ledger.post(recipes.deposit({ userId: SEEDER, assetId: USDT, amount, rail: 'test', railRef: `pot-seed-${randomUUID()}` }));
      const posId = `pot-seed-${randomUUID()}`;
      await ledger.post(recipes.futuresMarginLock({ positionId: posId, userId: SEEDER, assetId: USDT, amount }));
      await ledger.post(
        recipes.futuresRealizeLoss({
          positionId: posId,
          userId: SEEDER,
          assetId: USDT,
          fromMargin: amount,
          fromInsurance: 0n,
          lossId: posId,
        }),
      );
    }

    async function orderRow(id: string) {
      const [row] = await sql<
        {
          status: string;
          refusal_code: string | null;
          engine_filled_qty: string | null;
          released_amount: string;
        }[]
      >`
        SELECT status, refusal_code, engine_filled_qty, released_amount FROM trade.futures_orders WHERE id = ${id}
      `;
      return row!;
    }

    function runDatedSettlementTick(input: {
      svc: MatchedFuturesOrders;
      now: Date;
      settlementFixing: string;
      ownerSettlementPriceFor?: () => string | null;
      ledger?: ReturnType<typeof tradeLedgerOver<MemoryLedger>>;
      onError?: (name: string, err: unknown) => void;
    }) {
      const timers: Array<() => Promise<unknown>> = [];
      const handle = startFuturesJobs({
        sql,
        ledger: input.ledger ?? tradeLedgerOver(ledger),
        matching: partial<MatchingClient>({
          submit: (marketId, request) => engine.submit(marketId, request),
          cancel: (marketId, orderId) => engine.cancel(marketId, orderId),
        }),
        bus: null,
        now: () => input.now,
        matchedLiquidation: { current: input.svc.liquidationPort },
        ...(input.ownerSettlementPriceFor ? { ownerSettlementPriceFor: input.ownerSettlementPriceFor } : {}),
        ...(input.onError ? { onError: input.onError } : {}),
        setIntervalFn: partial<typeof setInterval>((fn: () => Promise<unknown>) => {
          timers.push(fn);
          return timers.length;
        }),
        clearIntervalFn: (() => undefined) as typeof clearInterval,
        config: {
          enabled: true,
          liqIntervalMs: 15_000,
          fundingIntervalMs: null,
          fundingMarketIds: [],
          fundingMaxAbsRate: null,
          settlementFixing: input.settlementFixing,
        },
      });
      const idx = handle.host.list().indexOf('futures.dated_settlement');
      return {
        run: () => timers[idx]!(),
        stop: () => handle.stop(),
      };
    }

    it('dated settlement cancels resting reduce-only, opening and held orders before settling, releasing opening holds', async () => {
      await makeMarketDated();
      await seedPot();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const [alice] = await openOf(ALICE);
      const [bob] = await openOf(BOB);
      expect(alice && bob).toBeTruthy();

      mark = A('110');
      const aR = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'sell', qty: A('2'), limitPrice: A('110'), reduceOnly: true, clientOrderId: `ar-${randomUUID()}` }),
      );
      mark = A('100');
      const cO = await beforeSvc.place(
        principal(CAROL),
        order({ userId: CAROL, side: 'buy', qty: A('2'), limitPrice: A('100'), clientOrderId: `co-${randomUUID()}` }),
      );
      const heldId = randomUUID();
      const heldHold = orderHoldAmount({
        side: 'buy',
        qty: A('1'),
        limit: A('100'),
        mark: A('100'),
        leverage: A('10'),
      });
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status, reduce_only
        ) VALUES (
          ${heldId}, ${CAROL}, ${MARKET}, ${`ch-${randomUUID()}`}, 'buy', 'limit', '1', '100', '100',
          '95', '105', '10', ${USDT}, 'held', false
        )
      `;
      await ledger.post(recipes.futuresOrderMarginHold({ orderId: heldId, userId: CAROL, assetId: USDT, amount: heldHold }));
      expect(await bal(futuresOrderMarginAccount(CAROL, USDT, cO.orderId))).toBeGreaterThan(0n);
      expect(await bal(futuresOrderMarginAccount(CAROL, USDT, heldId))).toBe(heldHold);

      const events: string[] = [];
      const origCancel = engine.cancel.bind(engine);
      engine.cancel = async (marketId, orderId) => {
        events.push(`cancel:${orderId}`);
        return origCancel(marketId, orderId);
      };
      const baseLedger = tradeLedgerOver(ledger);
      const trackingLedger: typeof baseLedger = Object.assign(Object.create(baseLedger) as typeof baseLedger, {
        postRecipe: async (call: Parameters<typeof baseLedger.postRecipe>[0]) => {
          const key = callKey(call);
          if (key.includes('dated-settle:')) events.push(`settle:${key}`);
          return baseLedger.postRecipe(call);
        },
      });

      const afterSvc = build({ now: () => NOW });
      const job = runDatedSettlementTick({
        svc: afterSvc,
        now: NOW,
        settlementFixing: 'owner',
        ownerSettlementPriceFor: () => '110',
        ledger: trackingLedger,
      });
      try {
        await job.run();
        expect(engine.cancels).toEqual(expect.arrayContaining([aR.orderId, cO.orderId]));
        expect(engine.cancels).not.toContain(heldId);
        const firstSettle = events.findIndex((e) => e.startsWith('settle:'));
        expect(firstSettle).toBeGreaterThan(0);
        expect(events.slice(0, firstSettle)).toEqual(expect.arrayContaining([`cancel:${aR.orderId}`, `cancel:${cO.orderId}`]));

        expect(await orderRow(aR.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await orderRow(cO.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        const heldAfter = await orderRow(heldId);
        expect(heldAfter).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(parseAmount(heldAfter.engine_filled_qty!)).toBe(0n);

        expect(await bal(futuresOrderMarginAccount(CAROL, USDT, cO.orderId))).toBe(0n);
        expect(await bal(futuresOrderMarginAccount(CAROL, USDT, heldId))).toBe(0n);
        expect(await bal(userAvailable(CAROL, USDT)), 'both opening holds released back to Carol').toBe(A('1000'));

        expect(await positionRow(alice!.id)).toMatchObject({ status: 'closed' });
        expect(await positionRow(bob!.id)).toMatchObject({ status: 'closed' });
        expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000') + A('20'));
        expect(await bal(POT), 'pot debited once for Alice profit and credited once for Bob loss').toBe(A('100'));
        expect(ledger.reconcile()).toEqual({ ok: true });

        const cancelsBefore = engine.cancels.length;
        const journalBefore = ledger.journal().length;
        await job.run();
        expect(engine.cancels.length).toBe(cancelsBefore);
        expect(ledger.journal().length).toBe(journalBefore);
      } finally {
        job.stop();
      }
    });

    it('blank fixing at expiry still cancels resting orders and releases opening holds while positions stay open', async () => {
      await makeMarketDated();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const [alice] = await openOf(ALICE);
      const aR = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'sell', qty: A('2'), limitPrice: A('100'), reduceOnly: true, clientOrderId: `ar-${randomUUID()}` }),
      );
      const cO = await beforeSvc.place(
        principal(CAROL),
        order({ userId: CAROL, side: 'buy', qty: A('2'), limitPrice: A('100'), clientOrderId: `co-${randomUUID()}` }),
      );
      expect(await bal(futuresOrderMarginAccount(CAROL, USDT, cO.orderId))).toBeGreaterThan(0n);

      const job = runDatedSettlementTick({
        svc: build({ now: () => NOW }),
        now: NOW,
        settlementFixing: '',
        ownerSettlementPriceFor: () => '110',
      });
      try {
        await job.run();
        expect(engine.cancels).toEqual(expect.arrayContaining([aR.orderId, cO.orderId]));
        expect(await orderRow(aR.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await orderRow(cO.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await bal(futuresOrderMarginAccount(CAROL, USDT, cO.orderId))).toBe(0n);
        expect(await bal(userAvailable(CAROL, USDT))).toBe(A('1000'));
        expect(await positionRow(alice!.id)).toMatchObject({ status: 'open' });
        expect(ledger.journal().filter((t) => t.idempotencyKey.includes('dated-settle:'))).toEqual([]);
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        job.stop();
      }
    });

    it('when cancelling a resting order times out at expiry, settlement waits and reports the error; the next tick cancels and settles once', async () => {
      await makeMarketDated();
      await seedPot();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const [alice] = await openOf(ALICE);
      const [bob] = await openOf(BOB);
      const aR = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'sell', qty: A('2'), limitPrice: A('100'), reduceOnly: true, clientOrderId: `ar-${randomUUID()}` }),
      );
      const cO = await beforeSvc.place(
        principal(CAROL),
        order({ userId: CAROL, side: 'buy', qty: A('2'), limitPrice: A('100'), clientOrderId: `co-${randomUUID()}` }),
      );

      let failAlice = true;
      const origCancel = engine.cancel.bind(engine);
      engine.cancel = async (marketId, orderId) => {
        if (failAlice && orderId === aR.orderId) throw new Error('engine cancel timeout');
        return origCancel(marketId, orderId);
      };

      const errors: Array<{ name: string; message: string }> = [];
      const job = runDatedSettlementTick({
        svc: build({ now: () => NOW }),
        now: NOW,
        settlementFixing: 'owner',
        ownerSettlementPriceFor: () => '110',
        onError: (name, err) => errors.push({ name, message: err instanceof Error ? err.message : String(err) }),
      });
      try {
        await job.run();
        expect(await orderRow(cO.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await bal(userAvailable(CAROL, USDT))).toBe(A('1000'));
        expect(await orderRow(aR.orderId)).toMatchObject({ status: 'open' });
        expect(await positionRow(alice!.id)).toMatchObject({ status: 'open' });
        expect(await positionRow(bob!.id)).toMatchObject({ status: 'open' });
        expect(ledger.journal().filter((t) => t.idempotencyKey.includes('dated-settle:'))).toEqual([]);
        expect(errors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ name: 'futures.dated_settlement', message: expect.stringContaining(aR.orderId) }),
          ]),
        );

        failAlice = false;
        await job.run();
        expect(await orderRow(aR.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await positionRow(alice!.id)).toMatchObject({ status: 'closed' });
        expect(await positionRow(bob!.id)).toMatchObject({ status: 'closed' });
        expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000') + A('20'));
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        job.stop();
      }
    });

    it('when an open order is already off the engine book (in-flight fill), settlement waits until the fill lands and never pays twice', async () => {
      await makeMarketDated();
      await seedPot();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const [alice] = await openOf(ALICE);
      const [bob] = await openOf(BOB);
      mark = A('110');
      const aR = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'sell', qty: A('2'), limitPrice: A('110'), reduceOnly: true, clientOrderId: `ar-${randomUUID()}` }),
      );
      const cB = await beforeSvc.place(
        principal(CAROL),
        order({ userId: CAROL, side: 'buy', qty: A('2'), limitPrice: A('110'), clientOrderId: `cb-${randomUUID()}` }),
      );

      const origCancel = engine.cancel.bind(engine);
      engine.cancel = async (marketId, orderId) => {
        if (orderId === aR.orderId || orderId === cB.orderId) return { cancelled: false, orderId, sequence: 9999, cancellation: null };
        return origCancel(marketId, orderId);
      };

      const afterSvc = build({ now: () => NOW });
      const job = runDatedSettlementTick({
        svc: afterSvc,
        now: NOW,
        settlementFixing: 'owner',
        ownerSettlementPriceFor: () => '110',
      });
      try {
        await job.run();
        expect(await positionRow(alice!.id), 'settlement waits while open order has not confirmed off-book').toMatchObject({
          status: 'open',
        });
        expect(ledger.journal().filter((t) => t.idempotencyKey.includes('dated-settle:'))).toEqual([]);

        await settle(aR, cB, A('110'), A('2'), afterSvc);
        expect(await orderRow(aR.orderId)).toMatchObject({ status: 'filled' });
        expect(await orderRow(cB.orderId)).toMatchObject({ status: 'filled' });
        expect(await positionRow(alice!.id)).toMatchObject({ status: 'closed' });

        await job.run();
        expect(await positionRow(bob!.id)).toMatchObject({ status: 'closed' });
        const profits = ledger.journal().filter((t) => t.reason === 'futures.profit.realized' && t.idempotencyKey.includes(alice!.id));
        expect(profits).toHaveLength(1);
        expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000') + A('20'));
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        job.stop();
      }
    });

    it('a partially filled opening order cancelled at expiry releases only the unfilled margin hold', async () => {
      await makeMarketDated();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const cO = await beforeSvc.place(
        principal(CAROL),
        order({ userId: CAROL, side: 'buy', qty: A('2'), limitPrice: A('100'), clientOrderId: `co-${randomUUID()}` }),
      );
      const bS = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('1'), limitPrice: A('100'), clientOrderId: `bs-${randomUUID()}` }),
      );
      await settle(cO, bS, A('100'), A('1'), beforeSvc);
      expect(await orderRow(cO.orderId)).toMatchObject({ status: 'open' });
      expect(await bal(futuresOrderMarginAccount(CAROL, USDT, cO.orderId))).toBe(A('10'));

      const origCancel = engine.cancel.bind(engine);
      engine.cancel = async (marketId, orderId) => {
        if (orderId === cO.orderId) {
          engine.cancels.push(orderId);
          return {
            cancelled: true,
            orderId,
            sequence: 9999,
            cancellation: { orderId, accountId: CAROL, remainingQty: '1', sequence: 9999, reason: 'cancel' },
          };
        }
        return origCancel(marketId, orderId);
      };

      const job = runDatedSettlementTick({
        svc: build({ now: () => NOW }),
        now: NOW,
        settlementFixing: 'owner',
        ownerSettlementPriceFor: () => '100',
      });
      try {
        await job.run();
        const cOAfter = await orderRow(cO.orderId);
        expect(cOAfter).toMatchObject({
          status: 'cancelled',
          refusal_code: DATED_FUTURES_EXPIRED,
        });
        expect(parseAmount(cOAfter.engine_filled_qty!)).toBe(A('1'));
        expect(parseAmount(cOAfter.released_amount)).toBe(A('10'));
        expect(await bal(futuresOrderMarginAccount(CAROL, USDT, cO.orderId))).toBe(0n);
        expect(await bal(userAvailable(CAROL, USDT))).toBe(A('1000'));
        expect(await openOf(CAROL)).toEqual([]);
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        job.stop();
      }
    });

    it('an in-flight order resumed after expiry is cancelled before reaching the engine, and a live liquidation IOC is untouched', async () => {
      await makeMarketDated();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const [alice] = await openOf(ALICE);

      const clientOrderId = `cross-${randomUUID()}`;
      const hold = orderHoldAmount({ side: 'buy', qty: A('1'), limit: A('100'), mark: A('100'), leverage: A('10') });
      const heldId = randomUUID();
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status, reduce_only
        ) VALUES (
          ${heldId}, ${CAROL}, ${MARKET}, ${clientOrderId}, 'buy', 'limit', '1', '100', '100',
          '95', '105', '10', ${USDT}, 'held', false
        )
      `;
      await ledger.post(recipes.futuresOrderMarginHold({ orderId: heldId, userId: CAROL, assetId: USDT, amount: hold }));

      const submitsBefore = engine.submits.length;
      const afterSvc = build({ now: () => NOW });
      await expect(
        afterSvc.place(principal(CAROL), order({ userId: CAROL, side: 'buy', qty: A('1'), limitPrice: A('100'), clientOrderId })),
      ).rejects.toMatchObject({ code: DATED_FUTURES_EXPIRED, status: 403 });
      expect(engine.submits.length, 'never submitted to the engine after expiry').toBe(submitsBefore);
      expect(await orderRow(heldId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
      expect(await bal(futuresOrderMarginAccount(CAROL, USDT, heldId))).toBe(0n);
      expect(await bal(userAvailable(CAROL, USDT))).toBe(A('1000'));

      const rungId = randomUUID();
      await sql`
        INSERT INTO trade.liquidation_rungs (rung_id, position_id, liquidation_id, kind, from_size, from_margin, plan, state)
        VALUES (${rungId}, ${alice!.id}, ${`liq:${alice!.id}`}, 'matched', '2', '20', ${sql.json({})}, 'planned')
      `;
      const liqOrderId = randomUUID();
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status, reduce_only, position_id, bankruptcy_price, liquidation_rung_id, origin, origin_ref
        ) VALUES (
          ${liqOrderId}, ${ALICE}, ${MARKET}, ${`liq:${rungId}`}, 'sell', 'market', '2', '95', '100',
          '95', '105', '10', ${USDT}, 'open', true, ${alice!.id}, '90', ${rungId}, 'liquidation', ${rungId}
        )
      `;
      const traderOrder = await beforeSvc.place(
        principal(CAROL),
        order({ userId: CAROL, side: 'buy', qty: A('1'), limitPrice: A('100'), clientOrderId: `tr-${randomUUID()}` }),
      );
      const job = runDatedSettlementTick({
        svc: afterSvc,
        now: NOW,
        settlementFixing: '',
      });
      try {
        await job.run();
        expect(await orderRow(traderOrder.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await orderRow(liqOrderId), 'live liquidation IOC is owned by its rung').toMatchObject({ status: 'open' });
        expect(engine.cancels).not.toContain(liqOrderId);
      } finally {
        job.stop();
      }
    });

    it('cancelOutsideBand cancels resting orders on an expired dated market without needing a mark or settlement job', async () => {
      await makeMarketDated();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const aR = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'sell', qty: A('2'), limitPrice: A('100'), reduceOnly: true, clientOrderId: `ar-${randomUUID()}` }),
      );
      const cO = await beforeSvc.place(
        principal(CAROL),
        order({ userId: CAROL, side: 'buy', qty: A('2'), limitPrice: A('100'), clientOrderId: `co-${randomUUID()}` }),
      );

      const afterSvc = build({
        now: () => NOW,
        priceBand: null,
        markFor: async () => {
          throw new Error('mark unavailable');
        },
      });
      const sweep = await afterSvc.cancelOutsideBand();
      expect(sweep.skipped).toEqual([]);
      expect(sweep.cancelled).toEqual(expect.arrayContaining([aR.orderId, cO.orderId]));
      expect(await orderRow(aR.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
      expect(await orderRow(cO.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
      expect(await bal(futuresOrderMarginAccount(CAROL, USDT, cO.orderId))).toBe(0n);
      expect(await bal(userAvailable(CAROL, USDT))).toBe(A('1000'));
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('when a successful cancel reports a partial fill not yet applied, settlement waits until that fill arrives and never pays twice', async () => {
      await makeMarketDated();
      await seedPot();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const [alice] = await openOf(ALICE);
      const [bob] = await openOf(BOB);
      mark = A('110');
      const aR = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'sell', qty: A('2'), limitPrice: A('110'), reduceOnly: true, clientOrderId: `ar-${randomUUID()}` }),
      );
      const cB = await beforeSvc.place(
        principal(CAROL),
        order({ userId: CAROL, side: 'buy', qty: A('2'), limitPrice: A('110'), clientOrderId: `cb-${randomUUID()}` }),
      );

      const origCancel = engine.cancel.bind(engine);
      engine.cancel = async (marketId, orderId) => {
        if (orderId === aR.orderId || orderId === cB.orderId) {
          engine.cancels.push(orderId);
          return {
            cancelled: true,
            orderId,
            sequence: 9999,
            cancellation: {
              orderId,
              accountId: orderId === aR.orderId ? ALICE : CAROL,
              remainingQty: '1',
              sequence: 9999,
              reason: 'cancel',
            },
          };
        }
        return origCancel(marketId, orderId);
      };

      const errors: Array<{ name: string; message: string }> = [];
      const afterSvc = build({ now: () => NOW });
      const job = runDatedSettlementTick({
        svc: afterSvc,
        now: NOW,
        settlementFixing: 'owner',
        ownerSettlementPriceFor: () => '110',
        onError: (name, err) => errors.push({ name, message: err instanceof Error ? err.message : String(err) }),
      });
      try {
        await job.run();
        expect(await orderRow(aR.orderId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await positionRow(alice!.id), 'settlement waits while 1-unit fill has not been applied').toMatchObject({ status: 'open' });
        expect(ledger.journal().filter((t) => t.idempotencyKey.includes('dated-settle:'))).toEqual([]);
        expect(errors.some((e) => e.message.includes('trade.dated_futures_fills_pending'))).toBe(true);

        await job.run();
        expect(await positionRow(alice!.id)).toMatchObject({ status: 'open' });
        expect(ledger.journal().filter((t) => t.idempotencyKey.includes('dated-settle:'))).toEqual([]);

        await settle(aR, cB, A('110'), A('1'), afterSvc);
        expect(parseAmount((await positionRow(alice!.id)).size)).toBe(A('1'));

        await job.run();
        expect(await positionRow(alice!.id)).toMatchObject({ status: 'closed' });
        expect(await positionRow(bob!.id)).toMatchObject({ status: 'closed' });
        expect(await bal(futuresOrderMarginAccount(CAROL, USDT, cB.orderId))).toBe(0n);
        expect(await bal(userAvailable(ALICE, USDT)), '10 from pre-expiry fill + 10 from settlement of remainder, never paid twice').toBe(
          A('1000') + A('20'),
        );
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        job.stop();
      }
    });

    it('when releasing an unsent opening order hold fails on a ledger outage, the next scan retries and releases the hold', async () => {
      await makeMarketDated();
      await seedPot();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const [alice] = await openOf(ALICE);

      const heldId = randomUUID();
      const hold = orderHoldAmount({ side: 'buy', qty: A('1'), limit: A('100'), mark: A('100'), leverage: A('10') });
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status, reduce_only
        ) VALUES (
          ${heldId}, ${CAROL}, ${MARKET}, ${`ho-${randomUUID()}`}, 'buy', 'limit', '1', '100', '100',
          '95', '105', '10', ${USDT}, 'held', false
        )
      `;
      await ledger.post(recipes.futuresOrderMarginHold({ orderId: heldId, userId: CAROL, assetId: USDT, amount: hold }));

      let failRelease = true;
      const baseLedger = tradeLedgerOver(ledger);
      const flakyLedger: typeof baseLedger = Object.assign(Object.create(baseLedger) as typeof baseLedger, {
        postRecipe: async (call: Parameters<typeof baseLedger.postRecipe>[0]) => {
          if (failRelease && callKey(call).includes(`futures.order.margin.release:${heldId}`)) {
            throw new Error('ledger temporarily unavailable');
          }
          return baseLedger.postRecipe(call);
        },
      });
      const flakySvc = new MatchedFuturesOrders({
        sql,
        ledger: flakyLedger,
        matching: partial<MatchingClient>({
          submit: (marketId, request) => engine.submit(marketId, request),
          cancel: (marketId, orderId) => engine.cancel(marketId, orderId),
        }),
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
      });

      const errors: Array<{ name: string; message: string }> = [];
      const job = runDatedSettlementTick({
        svc: flakySvc,
        now: NOW,
        settlementFixing: 'owner',
        ownerSettlementPriceFor: () => '110',
        onError: (name, err) => errors.push({ name, message: err instanceof Error ? err.message : String(err) }),
      });
      try {
        await job.run();
        expect(await orderRow(heldId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await bal(futuresOrderMarginAccount(CAROL, USDT, heldId)), 'hold still locked during ledger outage').toBe(hold);
        expect(errors.some((e) => e.message.includes('trade.dated_futures_release_failed'))).toBe(true);

        failRelease = false;
        await job.run();
        expect(await bal(futuresOrderMarginAccount(CAROL, USDT, heldId))).toBe(0n);
        expect(await bal(userAvailable(CAROL, USDT))).toBe(A('1000'));
        expect(await positionRow(alice!.id)).toMatchObject({ status: 'closed' });
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        job.stop();
      }
    });

    it('when expiry passes during the held-to-submitting claim, the order is cancelled without reaching the engine and its hold is released', async () => {
      await makeMarketDated();
      const clientOrderId = `claim-cross-${randomUUID()}`;
      const heldId = randomUUID();
      const hold = orderHoldAmount({ side: 'buy', qty: A('1'), limit: A('100'), mark: A('100'), leverage: A('10') });
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status, reduce_only
        ) VALUES (
          ${heldId}, ${CAROL}, ${MARKET}, ${clientOrderId}, 'buy', 'limit', '1', '100', '100',
          '95', '105', '10', ${USDT}, 'held', false
        )
      `;
      await ledger.post(recipes.futuresOrderMarginHold({ orderId: heldId, userId: CAROL, assetId: USDT, amount: hold }));

      let nowCalls = 0;
      const crossingSvc = build({
        now: () => {
          nowCalls += 1;
          return nowCalls <= 2 ? BEFORE_EXPIRY : NOW;
        },
      });
      const submitsBefore = engine.submits.length;
      await expect(
        crossingSvc.place(principal(CAROL), order({ userId: CAROL, side: 'buy', qty: A('1'), limitPrice: A('100'), clientOrderId })),
      ).rejects.toMatchObject({ code: DATED_FUTURES_EXPIRED, status: 403 });
      expect(engine.submits.length, 'must never reach matching.submit after claim crosses expiry').toBe(submitsBefore);
      const after = await orderRow(heldId);
      expect(after).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
      expect(parseAmount(after.engine_filled_qty!)).toBe(0n);
      expect(await bal(futuresOrderMarginAccount(CAROL, USDT, heldId))).toBe(0n);
      expect(await bal(userAvailable(CAROL, USDT))).toBe(A('1000'));
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('when matching explicitly rejects a cancel (maintenance) on a submit_unknown order, settlement defers until it is confirmed off-book', async () => {
      await makeMarketDated();
      await seedPot();
      const beforeSvc = build({ now: () => BEFORE_EXPIRY });
      const buy = await beforeSvc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: `a-${randomUUID()}` }),
      );
      const sell = await beforeSvc.place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), clientOrderId: `b-${randomUUID()}` }),
      );
      await settle(buy, sell, A('100'), A('2'), beforeSvc);
      const [alice] = await openOf(ALICE);
      const [bob] = await openOf(BOB);

      const unknownId = randomUUID();
      const hold = orderHoldAmount({ side: 'buy', qty: A('1'), limit: A('100'), mark: A('100'), leverage: A('10') });
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status, reduce_only
        ) VALUES (
          ${unknownId}, ${CAROL}, ${MARKET}, ${`su-${randomUUID()}`}, 'buy', 'limit', '1', '100', '100',
          '95', '105', '10', ${USDT}, 'submit_unknown', false
        )
      `;
      await ledger.post(recipes.futuresOrderMarginHold({ orderId: unknownId, userId: CAROL, assetId: USDT, amount: hold }));

      let inMaintenance = true;
      const origCancel = engine.cancel.bind(engine);
      engine.cancel = async (marketId, orderId) => {
        if (orderId === unknownId && inMaintenance) {
          const refused = {
            cancelled: false,
            orderId,
            sequence: null,
            cancellation: null,
            rejected: { code: 'maintenance', message: 'market in maintenance' },
          };
          return refused;
        }
        if (orderId === unknownId) {
          engine.cancels.push(orderId);
          return {
            cancelled: true,
            orderId,
            sequence: 9999,
            cancellation: { orderId, accountId: CAROL, remainingQty: '1', sequence: 9999, reason: 'cancel' },
          };
        }
        return origCancel(marketId, orderId);
      };

      const errors: Array<{ name: string; message: string }> = [];
      const job = runDatedSettlementTick({
        svc: build({ now: () => NOW }),
        now: NOW,
        settlementFixing: 'owner',
        ownerSettlementPriceFor: () => '110',
        onError: (name, err) => errors.push({ name, message: err instanceof Error ? err.message : String(err) }),
      });
      try {
        await job.run();
        expect(await positionRow(alice!.id), 'settlement defers while engine rejected cancel during maintenance').toMatchObject({
          status: 'open',
        });
        expect(await positionRow(bob!.id)).toMatchObject({ status: 'open' });
        expect(ledger.journal().filter((t) => t.idempotencyKey.includes('dated-settle:'))).toEqual([]);
        expect(errors.some((e) => e.message.includes('trade.dated_futures_cancel_rejected') && e.message.includes('maintenance'))).toBe(
          true,
        );

        inMaintenance = false;
        await job.run();
        expect(await orderRow(unknownId)).toMatchObject({ status: 'cancelled', refusal_code: DATED_FUTURES_EXPIRED });
        expect(await bal(futuresOrderMarginAccount(CAROL, USDT, unknownId))).toBe(0n);
        expect(await bal(userAvailable(CAROL, USDT))).toBe(A('1000'));
        expect(await positionRow(alice!.id)).toMatchObject({ status: 'closed' });
        expect(await positionRow(bob!.id)).toMatchObject({ status: 'closed' });
        expect(ledger.reconcile()).toEqual({ ok: true });
      } finally {
        job.stop();
      }
    });
  });
});
