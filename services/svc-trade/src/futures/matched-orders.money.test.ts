import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { InsufficientFundsError, MemoryLedger, futuresOrderMarginAccount, parseAmount, positionCollateralAccount, recipes, stampPostAttempts, userAvailable, type MemoryLedgerBook, type PostRequest } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import type { EngineCancelResult, EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';
import type { TradingAdmissionPort } from '../controls/trading-controls.js';
import { MatchedFuturesOrders, splitRequestTag, type MatchedOrdersDeps, type PlaceMatchedOrderInput } from './matched-orders.js';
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

class FakeEngine {
  readonly submits: EngineSubmitRequest[] = [];
  readonly script: Array<EngineSubmitResult | Error> = [];
  readonly cancels: string[] = [];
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
  let feeRates: FeeRates;

  beforeEach(async () => {
    await sql`TRUNCATE trade.futures_order_fills, trade.futures_orders, trade.positions, trade.markets, trade.futures_payouts, trade.futures_fill_waits, trade.account_position_modes RESTART IDENTITY CASCADE`;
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

  describe('refusals before anything is locked', () => {











    it('a retried hold refused after its earlier attempt booked: the order is never refused, and stays pending for recovery', async () => {
      let lostReply = true;
      const retrying: MemoryLedgerBook = {
        ...ledger,
        post: async (request: PostRequest) => {
          const tx = await ledger.post(request);
          if (!(lostReply && request.reason === 'futures.order.margin.hold')) return tx;
          lostReply = false;
          const err = new InsufficientFundsError('test', 'USDT', '1000', '0');
          stampPostAttempts(err, 2);
          throw err;
        },
        balance: (ref) => ledger.balance(ref),
        getTxByKey: (key) => ledger.getTxByKey(key),
      } as MemoryLedgerBook;
      await expect(
        build({}, retrying).place(principal(CAROL), order({ userId: CAROL, side: 'buy', qty: A('5'), clientOrderId: 'retried-hold' })),
      ).rejects.toMatchObject({ code: 'ledger.insufficient_funds' });
      expect(engine.submits).toHaveLength(0);
      const row = await sql<{ status: string; refusal_code: string | null }[]>`
        SELECT status, refusal_code FROM trade.futures_orders WHERE id = ${matchedOrderIdFor(CAROL, MARKET, 'retried-hold')}
      `;
      expect(row[0]).toEqual({ status: 'pending', refusal_code: null });
    });
  });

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
      for (let round = 0; round < 20; round += 1) {
        const clientOrderId = `at-once-${round}`;
        const input = order({ userId: ALICE, side: 'buy', qty: A('0.01'), clientOrderId });
        const outs = await Promise.allSettled(Array.from({ length: 8 }, () => svc.place(principal(ALICE), input)));
        const orderId = matchedOrderIdFor(ALICE, MARKET, clientOrderId);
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








  });



  describe('collateral (D-margin-02): what an opening order is posted from, and the owner’s haircut', () => {
    const saved: Record<string, string | undefined> = {};
    const ENV = ['TRADE_COLLATERAL_HAIRCUT_BPS', 'TRADE_FUTURES_ENABLED', 'TRADE_FUTURES_JOBS_ENABLED'] as const;
    beforeEach(() => {
      for (const key of ENV) saved[key] = process.env[key];
      process.env.TRADE_FUTURES_ENABLED = 'true';
      process.env.TRADE_FUTURES_JOBS_ENABLED = 'true';
      delete process.env.TRADE_COLLATERAL_HAIRCUT_BPS;
    });
    afterEach(() => {
      for (const key of ENV) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    });

    function positions(ledgerPort: MemoryLedgerBook = ledger): PositionService {
      const marks = memoryMarkBook();
      marks.set({ marketId: MARKET, symbol: SYMBOL, price: '100', quality: 'mid', asOfMs: NOW.getTime() });
      marks.set({ marketId: ETH_MARKET, symbol: ETH_SYMBOL, price: '100', quality: 'mid', asOfMs: NOW.getTime() });
      return new PositionService(sql, tradeLedgerOver(ledgerPort), {
        marks: marks.source(),
        profitSource: null,
        maxLeverage: A('10'),
        now: () => NOW,
        accountAdmission: admission,
        emailProof: { get: async () => 'accepted' } as never,
        matchedOrders: {
          matching: engine as unknown as MatchingClient,
          enabled: true,
          priceBand: A('0.05'),
          lifecycleProof: async () => PROOF,
          feeRates: async () => feeRates,
        },
      });
    }

    const ordersOf = (userId: string) =>
      sql<{ client_order_id: string; status: string; refusal_code: string | null }[]>`
        SELECT client_order_id, status, refusal_code FROM trade.futures_orders WHERE user_id = ${userId} ORDER BY client_order_id
      `;




    it('a leverage change counts what live opening orders hold and commit, so it cannot spend credit they rely on', async () => {
      process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
      const svc = positions();
      const target = await aliceWithRestingOrder(svc);
      expect(await svc.collateralFigures(ALICE, USDT)).toMatchObject({ free: A('120'), committed: A('880'), buyingPower: A('20') });
      await expect(svc.setLeverage({ ...target, leverage: A('2'), clientAdjustmentId: 'lev-2x' }, principal(ALICE))).rejects.toMatchObject({
        code: 'trade.haircut_credit_short',
      });
      expect(parseAmount((await positionsOf(ALICE))[0]!.margin_current)).toBe(A('20'));
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('120'));
      await svc.setLeverage({ ...target, leverage: A('5'), clientAdjustmentId: 'lev-5x' }, principal(ALICE));
      expect(parseAmount((await positionsOf(ALICE))[0]!.margin_current)).toBe(A('40'));
      expect((await svc.collateralFigures(ALICE, USDT)).buyingPower).toBe(0n);
      await assertBooksAgree();
    });

    async function aliceWithRestingOrder(svc: PositionService) {
      const buy = await svc.placeMatchedOrder(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('2'), clientOrderId: 'pos-open' }),
      );
      const sell = await build().place(
        principal(BOB),
        order({ userId: BOB, side: 'sell', qty: A('2'), limitPrice: A('100'), clientOrderId: 'pos-bob' }),
      );
      await build().settleFill({
        marketId: MARKET,
        makerOrderId: buy.orderId,
        takerOrderId: sell.orderId,
        price: '100',
        qty: '2',
        sequence: 1,
      });
      await svc.placeMatchedOrder(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('86'), clientOrderId: 'pos-rest' }));
      const [position] = await positionsOf(ALICE);
      return { userId: ALICE, symbol: SYMBOL, positionId: position!.id };
    }

    const ETH_MARKET = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const ETH_SYMBOL = 'ETH/USDT-PERP';

    it('an opening order checked while a leverage change is still writing waits for it, so both cannot take the last of the credit', async () => {
      process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
      await sql`
        INSERT INTO trade.markets (
          id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
          maker_bps, taker_bps, status, display_name, listed_at
        ) VALUES (
          ${ETH_MARKET}, ${ETH_SYMBOL}, 'ETH', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'ETH perpetual', now()
        )
      `;
      const target = await aliceWithRestingOrder(positions());
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let posting!: () => void;
      const reachedPost = new Promise<void>((resolve) => (posting = resolve));
      const slowPost = withLedger({
        post: async (req: Parameters<MemoryLedgerBook['post']>[0]) => {
          posting();
          await gate;
          return ledger.post(req);
        },
      });
      const leverage = positions(slowPost).setLeverage({ ...target, leverage: A('5'), clientAdjustmentId: 'race-5x' }, principal(ALICE));
      await reachedPost;
      const placing = positions().placeMatchedOrder(
        principal(ALICE),
        order({ userId: ALICE, symbol: ETH_SYMBOL, side: 'buy', qty: A('2'), clientOrderId: 'race-eth' }),
      );
      await Promise.race([placing.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 500))]);
      release();
      await leverage;
      await expect(placing).rejects.toMatchObject({ code: 'trade.haircut_credit_short' });
      expect(parseAmount((await positionsOf(ALICE))[0]!.margin_current)).toBe(A('40'));
      const figures = await positions().collateralFigures(ALICE, USDT);
      expect(figures).toMatchObject({ committed: A('900'), credit: A('900'), buyingPower: 0n });
      await assertBooksAgree();
    });

    it('a leverage change whose collateral read fails refuses trade.collateral_unreadable (503) and moves nothing', async () => {
      process.env.TRADE_COLLATERAL_HAIRCUT_BPS = '1000';
      const target = await aliceWithRestingOrder(positions());
      const down = positions(withLedger({ balances: async () => Promise.reject(new Error('ledger down')) }));
      await expect(
        down.setLeverage({ ...target, leverage: A('5'), clientAdjustmentId: 'down-5x' }, principal(ALICE)),
      ).rejects.toMatchObject({
        code: 'trade.collateral_unreadable',
        status: 503,
      });
      expect(parseAmount((await positionsOf(ALICE))[0]!.margin_current)).toBe(A('20'));
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('120'));
      await positions().setLeverage({ ...target, leverage: A('5'), clientAdjustmentId: 'down-5x' }, principal(ALICE));
      expect(parseAmount((await positionsOf(ALICE))[0]!.margin_current)).toBe(A('40'));
      await assertBooksAgree();
    });

    function withLedger(overrides: Partial<Record<keyof MemoryLedgerBook, unknown>>): MemoryLedgerBook {
      return new Proxy(ledger, {
        get(target, key) {
          if (key in overrides) return overrides[key as keyof MemoryLedgerBook];
          const value = Reflect.get(target, key) as unknown;
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
    }




  });

  describe('the confirm step before a higher margin tier (D-orders-10, J-derivatives-02 #6)', () => {
    const POLICY = {
      tiers: [
        { uptoDepthBps: 500, maintenanceBps: 50 },
        { uptoDepthBps: 2_000, maintenanceBps: 100 },
        { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 500 },
      ],
      marginCallBps: 12_000,
      targetBps: 15_000,
      maxTrancheBps: 2_500,
    };
    let depth: bigint | null;
    beforeEach(() => {
      depth = A('1000');
    });

    function tiered(overrides: Partial<MatchedOrdersDeps> = {}): MatchedFuturesOrders {
      const positions = new PositionService(sql, tradeLedgerOver(ledger), {
        marks: memoryMarkBook().source(),
        profitSource: null,
        maxLeverage: A('10'),
        now: () => NOW,
        ladder: {
          depth: {
            depthNotional: async () => {
              if (depth === null) throw new Error('depth read failed');
              return depth;
            },
          },
          policy: POLICY,
        },
      });
      return build({ riskTier: (input) => positions.riskTierCrossing(input), ...overrides });
    }

    async function ordersOf(userId: string) {
      return sql<{ client_order_id: string; qty: string }[]>`
        SELECT client_order_id, qty FROM trade.futures_orders WHERE user_id = ${userId} ORDER BY created_at, client_order_id
      `;
    }

    it('an order that stays in tier 1 places without a confirm', async () => {
      const placed = await tiered().place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.4'), clientOrderId: 't1' }));
      expect(placed.status).toBe('open');
      expect(engine.submits).toHaveLength(1);
    });

    it('adding size past the tier the side sits in refuses naming the new tier and its leverage; nothing is held', async () => {
      const svc = tiered();
      await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.4'), clientOrderId: 'add-1' }));
      const free = await bal(userAvailable(ALICE, USDT));
      const add = order({ userId: ALICE, side: 'buy', qty: A('0.4'), clientOrderId: 'add-2' });
      const refused = svc.place(principal(ALICE), add);
      await expect(refused).rejects.toMatchObject({ code: 'trade.risk_limit_confirm_required', status: 409 });
      await expect(refused).rejects.toThrow(
        'this order moves the position from tier 1 into tier 2 (maintenance 1.00%) at 10x leverage; every tier answers to the listing cap of 10x. Send confirmTier 2 to place it',
      );
      expect(engine.submits).toHaveLength(1);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(free);
      expect((await ordersOf(ALICE)).map((o) => o.client_order_id)).toEqual(['add-1']);

      await expect(svc.place(principal(ALICE), { ...add, confirmTier: 1 })).rejects.toMatchObject({
        code: 'trade.risk_limit_confirm_required',
      });
      const placed = await svc.place(principal(ALICE), { ...add, confirmTier: 2 });
      expect(placed.clientOrderId).toBe('add-2');
      expect(engine.submits).toHaveLength(2);
      await assertBooksAgree();

      await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.5'), clientOrderId: 'add-3' }));
      await expect(
        svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('1'), clientOrderId: 'add-4', confirmTier: 2 })),
      ).rejects.toThrow('from tier 2 into tier 3 (maintenance 5.00%)');
    });

    it('a filled position counts, and the other side and other accounts do not', async () => {
      const svc = tiered();
      const a = await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.4'), clientOrderId: 'pos-a' }));
      const b = await svc.place(principal(BOB), order({ userId: BOB, side: 'sell', qty: A('0.4'), clientOrderId: 'pos-b' }));
      await svc.settleFill({ marketId: MARKET, makerOrderId: a.orderId, takerOrderId: b.orderId, price: '100', qty: '0.4', sequence: 7 });
      expect(parseAmount((await positionsOf(ALICE))[0]!.size)).toBe(A('0.4'));
      await svc.place(principal(CAROL), order({ userId: CAROL, side: 'buy', qty: A('0.4'), clientOrderId: 'pos-c' }));
      await expect(
        svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.2'), clientOrderId: 'pos-a2' })),
      ).rejects.toMatchObject({ code: 'trade.risk_limit_confirm_required' });
      await assertBooksAgree();
    });

    it('a first order straight into a high tier asks too, naming the tier it opens in', async () => {
      const big = order({ userId: ALICE, side: 'buy', qty: A('3'), clientOrderId: 'big' });
      await expect(tiered().place(principal(ALICE), big)).rejects.toThrow('this order opens the position in tier 3 (maintenance 5.00%)');
      expect(engine.submits).toHaveLength(0);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      expect((await tiered().place(principal(ALICE), { ...big, confirmTier: 3 })).status).toBe('open');
    });

    it('two orders placed together cannot each stay inside the tier and together cross it: the later rating refuses', async () => {
      const positions = new PositionService(sql, tradeLedgerOver(ledger), {
        marks: memoryMarkBook().source(),
        profitSource: null,
        maxLeverage: A('10'),
        now: () => NOW,
        ladder: { depth: { depthNotional: async () => A('1000') }, policy: POLICY },
      });
      let racing = true;
      const svc: MatchedFuturesOrders = build({
        riskTier: async (input) => {
          const crossing = await positions.riskTierCrossing(input);
          if (racing && input.excludeOrderId === undefined) {
            racing = false;
            await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.3'), clientOrderId: 'race-b' }));
          }
          return crossing;
        },
      });
      const a = order({ userId: ALICE, side: 'buy', qty: A('0.3'), clientOrderId: 'race-a' });
      await expect(svc.place(principal(ALICE), a)).rejects.toMatchObject({ code: 'trade.risk_limit_confirm_required', status: 409 });
      const rows = await sql<{ client_order_id: string; status: string; refusal_code: string | null }[]>`
        SELECT client_order_id, status, refusal_code FROM trade.futures_orders WHERE user_id = ${ALICE} ORDER BY client_order_id
      `;
      expect(rows).toEqual([
        { client_order_id: 'race-a', status: 'refused', refusal_code: 'trade.risk_limit_confirm_required' },
        { client_order_id: 'race-b', status: 'open', refusal_code: null },
      ]);
      expect(engine.submits).toHaveLength(1);
      await assertBooksAgree();
    });

    it('a confirmTier above the ladder names no tier and refuses before any hold', async () => {
      await expect(
        tiered().place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.1'), clientOrderId: 'tier-9', confirmTier: 9 })),
      ).rejects.toMatchObject({ code: 'trade.confirm_tier_invalid', status: 400 });
      expect(engine.submits).toHaveLength(0);
      expect(await ordersOf(ALICE)).toHaveLength(0);
    });

    it('an unreadable depth refuses before any hold: no tier can be named', async () => {
      depth = null;
      await expect(
        tiered().place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.1'), clientOrderId: 'no-depth' })),
      ).rejects.toMatchObject({ code: 'trade.depth_unknown', status: 503 });
      expect(engine.submits).toHaveLength(0);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      expect(await ordersOf(ALICE)).toHaveLength(0);
    });

    it('a reduce-only order is never asked to confirm a tier', async () => {
      const svc = tiered();
      const a = await svc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'buy', qty: A('3'), clientOrderId: 'ro-a', confirmTier: 3 }),
      );
      const b = await svc.place(principal(BOB), order({ userId: BOB, side: 'sell', qty: A('3'), clientOrderId: 'ro-b', confirmTier: 3 }));
      await svc.settleFill({ marketId: MARKET, makerOrderId: a.orderId, takerOrderId: b.orderId, price: '100', qty: '3', sequence: 9 });
      const close = await svc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'sell', qty: A('1'), clientOrderId: 'ro-close', reduceOnly: true, type: 'market' }),
      );
      expect(close.reduceOnly).toBe(true);
    });

    describe('through the split door', () => {
      const saved = process.env.TRADE_MAX_ORDER;
      afterEach(() => {
        if (saved === undefined) delete process.env.TRADE_MAX_ORDER;
        else process.env.TRADE_MAX_ORDER = saved;
      });

      it('the whole order is rated before any child is placed, and a confirm places every child', async () => {
        process.env.TRADE_MAX_ORDER = '105';
        const svc = tiered();
        const whole = order({ userId: ALICE, side: 'buy', qty: A('3'), clientOrderId: 'split-tier' });
        await expect(svc.placeSplit(principal(ALICE), whole)).rejects.toMatchObject({
          code: 'trade.risk_limit_confirm_required',
          status: 409,
        });
        expect(engine.submits).toHaveLength(0);
        expect(await ordersOf(ALICE)).toHaveLength(0);

        const out = await svc.placeSplit(principal(ALICE), { ...whole, confirmTier: 3 });
        expect(out.stopped).toBeNull();
        expect(out.orders.map((o) => o.qty)).toEqual(['1', '1', '1']);
        const tag = splitRequestTag(whole);
        expect(out.orders.map((o) => o.clientOrderId)).toEqual([1, 2, 3].map((n) => `split-tier:${n}:${tag}`));
        await assertBooksAgree();
      });
    });
  });

  describe('open-interest and share limits (D-margin-05, J-derivatives-02 #7)', () => {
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

    it('an open past the account share refuses with the room left; nothing is held or written', async () => {
      const svc = limited();
      await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.6'), clientOrderId: 'oi-1' }));
      const free = await bal(userAvailable(ALICE, USDT));
      const over = svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.5'), clientOrderId: 'oi-2' }));
      await expect(over).rejects.toMatchObject({ code: 'trade.oi_share_limit', status: 422 });
      await expect(over).rejects.toThrow(
        "this order would take your open interest on this market to 1.1 BTC, past the 1 BTC one account may hold (10% of the market's limit of 10 BTC); room left 0.4 BTC",
      );
      expect(engine.submits).toHaveLength(1);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(free);
      expect((await liveOrders(ALICE)).map((o) => o.client_order_id)).toEqual(['oi-1']);
      await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.4'), clientOrderId: 'oi-3' }));
      expect(engine.submits).toHaveLength(2);
      await assertBooksAgree();
    });

    it("filled positions count on both sides, and another account's share is its own", async () => {
      const svc = limited();
      const a = await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('1'), clientOrderId: 'oi-pa' }));
      const b = await svc.place(principal(BOB), order({ userId: BOB, side: 'sell', qty: A('1'), clientOrderId: 'oi-pb' }));
      await svc.settleFill({ marketId: MARKET, makerOrderId: a.orderId, takerOrderId: b.orderId, price: '100', qty: '1', sequence: 11 });
      await expect(
        svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.0001'), clientOrderId: 'oi-pa2' })),
      ).rejects.toMatchObject({ code: 'trade.oi_share_limit' });
      await expect(
        svc.place(principal(BOB), order({ userId: BOB, side: 'sell', qty: A('0.0001'), clientOrderId: 'oi-pb2' })),
      ).rejects.toMatchObject({ code: 'trade.oi_share_limit' });
      await svc.place(principal(CAROL), order({ userId: CAROL, side: 'buy', qty: A('1'), clientOrderId: 'oi-pc' }));
      await assertBooksAgree();
    });

    it("the market's limit refuses with the market's room when it is the nearer one", async () => {
      limits = { limit: A('2'), shareBps: 10_000 };
      const svc = limited();
      await svc.place(principal(BOB), order({ userId: BOB, side: 'sell', qty: A('1.5'), clientOrderId: 'oi-mb' }));
      await expect(
        svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.6'), clientOrderId: 'oi-ma' })),
      ).rejects.toThrow("this order would take the market's open interest to 2.1 BTC, past its limit of 2 BTC; room left 0.5 BTC");
      await expect(
        svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.6'), clientOrderId: 'oi-ma' })),
      ).rejects.toMatchObject({ code: 'trade.oi_limit', status: 422 });
    });

    it('a blank limit refuses every open on the market before any hold; a close still goes', async () => {
      const svc = limited();
      const a = await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.5'), clientOrderId: 'oi-ua' }));
      const b = await svc.place(principal(BOB), order({ userId: BOB, side: 'sell', qty: A('0.5'), clientOrderId: 'oi-ub' }));
      await svc.settleFill({ marketId: MARKET, makerOrderId: a.orderId, takerOrderId: b.orderId, price: '100', qty: '0.5', sequence: 12 });
      limits = null;
      const free = await bal(userAvailable(CAROL, USDT));
      await expect(
        svc.place(principal(CAROL), order({ userId: CAROL, side: 'buy', qty: A('0.1'), clientOrderId: 'oi-uc' })),
      ).rejects.toMatchObject({ code: 'trade.oi_limit_unset', status: 503 });
      expect(await bal(userAvailable(CAROL, USDT))).toBe(free);
      expect(await liveOrders(CAROL)).toHaveLength(0);
      const close = await svc.place(
        principal(ALICE),
        order({ userId: ALICE, side: 'sell', qty: A('0.5'), clientOrderId: 'oi-close', reduceOnly: true, type: 'market' }),
      );
      expect(close.reduceOnly).toBe(true);
    });

    it('two opens placed together near the share: the later check, after its row is written, refuses', async () => {
      const positions = positionsWithLimits();
      let racing = true;
      const svc: MatchedFuturesOrders = build({
        openInterest: async (input) => {
          const room = await positions.openInterestRoom(input);
          if (racing && input.excludeOrderId === undefined) {
            racing = false;
            await svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.6'), clientOrderId: 'oi-race-b' }));
          }
          return room;
        },
      });
      await expect(
        svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.6'), clientOrderId: 'oi-race-a' })),
      ).rejects.toMatchObject({ code: 'trade.oi_share_limit' });
      expect(await liveOrders(ALICE)).toEqual([
        { client_order_id: 'oi-race-a', status: 'refused', refusal_code: 'trade.oi_share_limit' },
        { client_order_id: 'oi-race-b', status: 'open', refusal_code: null },
      ]);
      expect(engine.submits).toHaveLength(1);
      await assertBooksAgree();
    });

    it('a limit blanked between the first check and the row check refuses the order and keeps its row, refused', async () => {
      const positions = positionsWithLimits();
      const svc = build({
        openInterest: async (input) => {
          if (input.excludeOrderId !== undefined) limits = null;
          return positions.openInterestRoom(input);
        },
      });
      await expect(
        svc.place(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('0.1'), clientOrderId: 'oi-blanked' })),
      ).rejects.toMatchObject({ code: 'trade.oi_limit_unset', status: 503 });
      expect(await liveOrders(ALICE)).toEqual([{ client_order_id: 'oi-blanked', status: 'refused', refusal_code: 'trade.oi_limit_unset' }]);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      await assertBooksAgree();
    });

    describe('through the split door', () => {
      const saved = process.env.TRADE_MAX_ORDER;
      afterEach(() => {
        if (saved === undefined) delete process.env.TRADE_MAX_ORDER;
        else process.env.TRADE_MAX_ORDER = saved;
      });

      it('the whole order is checked before any child is placed', async () => {
        process.env.TRADE_MAX_ORDER = '50';
        const svc = limited();
        await expect(
          svc.placeSplit(principal(ALICE), order({ userId: ALICE, side: 'buy', qty: A('1.2'), clientOrderId: 'oi-split' })),
        ).rejects.toMatchObject({ code: 'trade.oi_share_limit' });
        expect(engine.submits).toHaveLength(0);
        expect(await liveOrders(ALICE)).toHaveLength(0);
        const out = await svc.placeSplit(
          principal(ALICE),
          order({ userId: ALICE, side: 'buy', qty: A('1'), clientOrderId: 'oi-split-ok' }),
        );
        expect(out.stopped).toBeNull();
        expect(out.orders.length).toBeGreaterThan(1);
        await assertBooksAgree();
      });
    });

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

      await expect(build({ openInterest: (oi) => positions.openInterestRoom(oi) }, lossy).place(principal(ALICE), input)).rejects.toThrow(
        'reply lost after the hold posted',
      );
      expect((await orderRow(orderId)).status).toBe('pending');
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(A('6'));
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('994'));

      await limited().place(principal(BOB), order({ userId: BOB, side: 'sell', qty: A('0.5'), clientOrderId: 'oi-bob-grew' }));
      limits = { limit: A('1'), shareBps: 10_000 };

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

      const cancelled = await build().cancel(principal(ALICE), orderId);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.releasedAmount).toBe('0');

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

    it('two concurrent releaseWhenDone paths serialize under the order row lock and post the release once', async () => {
      const orderId = matchedOrderIdFor(ALICE, MARKET, 'concurrent-release');
      await ledger.post(recipes.futuresOrderMarginHold({ orderId, userId: ALICE, assetId: USDT, amount: A('30') }));
      await sql`
        INSERT INTO trade.futures_orders (
          id, user_id, market_id, client_order_id, side, order_type, qty, limit_price, mark_price,
          band_low, band_high, leverage, hold_asset, status, engine_filled_qty
        ) VALUES (
          ${orderId}, ${ALICE}, ${MARKET}, 'concurrent-release', 'buy', 'limit', '3', '100', '100',
          '95', '105', '10', ${USDT}, 'cancelled', '0'
        )
      `;
      let releasePosts = 0;
      let secondCancel: Promise<unknown> | null = null;
      const instrumentedClient: MemoryLedgerBook = {
        ...ledger,
        balance: (ref) => ledger.balance(ref),
        balances: (t, id) => ledger.balances(t, id),
        getTx: (id) => ledger.getTx(id),
        getTxByKey: (k) => ledger.getTxByKey(k),
        post: async (req) => {
          if (req.idempotencyKey.startsWith('futures.order.margin.release:')) {
            releasePosts += 1;
            if (releasePosts === 1) {
              secondCancel = build({ ledger: instrumented }).cancel(principal(ALICE), orderId);
              for (let i = 0; i < 20_000; i += 1) {
                if (releasePosts > 1) break;
                const [waiting] = await sql<{ n: number }[]>`
                  SELECT count(*)::int AS n FROM pg_stat_activity
                   WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()
                `;
                if ((waiting?.n ?? 0) > 0) break;
                await new Promise((resolve) => setImmediate(resolve));
              }
            }
          }
          return ledger.post(req);
        },
      };
      const instrumented = tradeLedgerOver(instrumentedClient);

      const first = await build({ ledger: instrumented }).cancel(principal(ALICE), orderId);
      expect(secondCancel).not.toBeNull();
      await secondCancel;
      expect(first.releasedAmount).toBe('30');
      expect(releasePosts).toBe(1);
      expect(await bal(futuresOrderMarginAccount(ALICE, USDT, orderId))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000'));
      await assertBooksAgree();
    });
  });
});

