/**
 * Liquidation through the book (futures ADR slice 7), against the real trade schema and MemoryLedger.
 *
 * While matched orders are on, a liquidation rung works its tranche with one reduce-only IOC at the bankruptcy price,
 * widened by what the insurance fund holds, and hands what the book does not take to ADL at the bankruptcy price.
 * Every case is checked against the ledger: collateral pots, the clearing pot, the insurance fund, available balances
 * and the journal's keys. The engine here is a small price-time book, so every fill names a real counterparty order.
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
  formatAmount,
  futuresLossSink,
  futuresOrderMarginAccount,
  parseAmount,
  positionCollateralAccount,
  recipes,
  userAvailable,
  type AccountRef,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import type { EngineCancelResult, EngineFill, EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';
import type { TradingAdmissionPort } from '../controls/trading-controls.js';
import { MatchedFuturesOrders, type MatchedOrdersDeps, type PlaceMatchedOrderInput } from './matched-orders.js';
import type { FeeRates } from './matched-order-plan.js';
import { orderFeeReserve, orderHoldAmount, liquidationClientOrderId } from './matched-order-plan.js';
import { matchedOrderIdFor } from './ids.js';
import { unrealizedPnl } from './liquidation-planner.js';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import { DEFAULT_FUTURES_LADDER_POLICY } from './ladder-policy.test-harness.js';
import { runLiquidationTick, type LiquidationAdlDeps, type LiquidationTickDeps, type QuotedMarkSource } from './liquidation-tick.js';
import { runFundingTick } from './funding-tick.js';
import { sqlFundingPositionLoader, sqlLiquidationPositionLoader } from './position-loaders.js';
import {
  sqlFundingMarginApplier,
  sqlFundingPeriodStore,
  sqlLiquidationAttemptStore,
  sqlLiquidationRungStore,
  sqlPositionCloser,
  sqlPositionReducer,
} from './tick-stores.js';
import { memoryAdlDisclosureStore, type AdlDisclosureStore } from './adl-disclosure.js';
import { memoryAdlDisclosureEventStore } from './adl-last-resort.js';
import { TEST_ADL_RANKING, sqlAdlCandidates, sqlAdlPairReducer } from './adl-pairing.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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
      .withDatabase('intafaced_liq_book_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`liquidation through the book needs Postgres: TEST_DATABASE_URL unset and Testcontainers failed: ${msg}`);
  }
}

const A = (s: string) => parseAmount(s);
const USDT = 'USDT';
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CAROL = '33333333-3333-4333-8333-333333333333';
const DAVE = '44444444-4444-4444-8444-444444444444';
const FEE_PAYER = '55555555-5555-4555-8555-555555555555';
const MARKET = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SYMBOL = 'SOL/USDT-PERP';
const NOW = new Date('2026-10-20T12:00:00.000Z');
const PROOF = { stub: true } as unknown as LifecycleAdmissionProof;
const POT = futuresLossSink(USDT);
const MONEY_REASONS = new Set(['futures.profit.realized', 'futures.loss.realized', 'futures.margin.release']);
const FULL_CLOSE_LADDER = { ...DEFAULT_FUTURES_LADDER_POLICY, maxTrancheBps: 10_000 };

interface Resting {
  orderId: string;
  accountId: string;
  side: 'buy' | 'sell';
  price: bigint;
  remaining: bigint;
  seq: number;
}

/**
 * A price-time book: an incoming order fills against the best opposite resting orders at their prices, an IOC's
 * remainder is cancelled, a GTC's rests. `crashAfterAccept` makes the next submit match and then lose its reply, the
 * way a transport failure after the engine accepted would.
 */
class BookEngine {
  readonly submits: EngineSubmitRequest[] = [];
  readonly cancels: string[] = [];
  readonly book: Resting[] = [];
  /** What the engine printed for each submit, as its events would carry it. */
  readonly printed: { fills: EngineFill[]; cancellations: { orderId: string; remainingQty: string }[] }[] = [];
  crashAfterAccept = false;
  private seq = 9000;

  async submit(_marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    this.submits.push(request);
    const limit = parseAmount(request.price ?? '0');
    let remaining = parseAmount(request.qty);
    const fills: EngineFill[] = [];
    const crosses = (r: Resting) => r.side !== request.side && (request.side === 'buy' ? r.price <= limit : r.price >= limit);
    for (;;) {
      if (remaining === 0n) break;
      const best = this.book
        .filter(crosses)
        .sort((x, y) =>
          x.price === y.price ? x.seq - y.seq : request.side === 'buy' ? (x.price < y.price ? -1 : 1) : x.price > y.price ? -1 : 1,
        )[0];
      if (!best) break;
      const qty = remaining < best.remaining ? remaining : best.remaining;
      this.seq += 1;
      fills.push({
        sequence: this.seq,
        makerOrderId: best.orderId,
        makerAccountId: best.accountId,
        takerOrderId: request.orderId,
        takerAccountId: request.accountId,
        takerSide: request.side,
        price: formatAmount(best.price),
        qty: formatAmount(qty),
      });
      best.remaining -= qty;
      remaining -= qty;
      if (best.remaining === 0n) this.book.splice(this.book.indexOf(best), 1);
    }
    this.seq += 1;
    const cancellations =
      remaining > 0n && request.tif === 'IOC'
        ? [
            {
              orderId: request.orderId,
              accountId: request.accountId,
              remainingQty: formatAmount(remaining),
              sequence: this.seq,
              reason: 'ioc',
            },
          ]
        : [];
    const resting =
      remaining > 0n && request.tif !== 'IOC'
        ? {
            kind: 'book' as const,
            orderId: request.orderId,
            accountId: request.accountId,
            side: request.side,
            price: formatAmount(limit),
            remaining: formatAmount(remaining),
            sequence: this.seq,
          }
        : null;
    if (resting)
      this.book.push({
        orderId: request.orderId,
        accountId: request.accountId,
        side: request.side,
        price: limit,
        remaining,
        seq: this.seq,
      });
    this.printed.push({ fills, cancellations: cancellations.map((c) => ({ orderId: c.orderId, remainingQty: c.remainingQty })) });
    if (this.crashAfterAccept) {
      this.crashAfterAccept = false;
      throw new Error('engine reply lost after it accepted the order');
    }
    return { accepted: true, sequence: this.seq, fills, resting, rejected: null, cancellations, triggered: [] };
  }

  async cancel(_marketId: string, orderId: string): Promise<EngineCancelResult> {
    this.cancels.push(orderId);
    this.seq += 1;
    const at = this.book.findIndex((r) => r.orderId === orderId);
    if (at < 0) return { cancelled: false, orderId, sequence: null, cancellation: null };
    const [gone] = this.book.splice(at, 1);
    return {
      cancelled: true,
      orderId,
      sequence: this.seq,
      cancellation: {
        orderId,
        accountId: gone!.accountId,
        remainingQty: formatAmount(gone!.remaining),
        sequence: this.seq,
        reason: 'cancel',
      },
    };
  }
}

const principal = (userId: string) => ({ userId, scopes: [] }) as unknown as Principal;

function quotedAt(price: () => bigint): QuotedMarkSource {
  return {
    async markPrice() {
      return formatAmount(price());
    },
    async quote({ marketId, symbol, at }) {
      return { marketId, symbol, price: price(), asOf: at, quality: 'mid' };
    },
  };
}

describe('svc-trade liquidation by reduce-only IOC in the book (slice 7, PG-backed)', () => {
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
  let engine: BookEngine;
  let mark: bigint;
  let admission: TradingAdmissionPort;
  /** The perpetual rates the injected schedule gives every account. */
  let feeRates: FeeRates;
  let acks: AdlDisclosureStore;
  let acceptedMarks: ReturnType<typeof memoryAcceptedMarkStore>;
  let eventSeq: number;

  beforeEach(async () => {
    await sql`
      TRUNCATE trade.futures_order_fills, trade.futures_orders, trade.positions, trade.markets, trade.futures_payouts,
               trade.futures_fill_waits, trade.account_position_modes, trade.liquidation_rungs, trade.futures_adl_pairs,
               trade.liquidation_attempts, trade.funding_periods, trade.funding_period_membership,
               trade.funding_period_rates, trade.funding_period_skips, trade.position_funding_applied
      RESTART IDENTITY CASCADE
    `;
    // The listing row's maker_bps/taker_bps are not a fee schedule and are never charged: the rates come from `feeRates`
    // (the owner's perpetual schedule in production). They are zero here, so these tests prove the margin path and a zero
    // fee posts exactly what it did before fees; the trading-fee tests publish rates themselves.
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, ${SYMBOL}, 'SOL', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'SOL perpetual', now()
      )
    `;
    ledger = new MemoryLedger();
    engine = new BookEngine();
    mark = A('100');
    eventSeq = 0;
    acks = memoryAdlDisclosureStore();
    acceptedMarks = memoryAcceptedMarkStore();
    admission = { admit: vi.fn(async () => ({})) } as unknown as TradingAdmissionPort;
    feeRates = { makerBps: 0, takerBps: 0 };
    for (const userId of [ALICE, BOB, CAROL, DAVE]) {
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

  async function place(userId: string, side: 'buy' | 'sell', qty: bigint, price: bigint, extra: Partial<PlaceMatchedOrderInput> = {}) {
    return build().place(principal(userId), {
      userId,
      symbol: SYMBOL,
      side,
      type: 'limit',
      qty,
      limitPrice: price,
      leverage: A('10'),
      clientOrderId: `c-${randomUUID()}`,
      ...extra,
    });
  }

  /** Alice long `qty` against Bob short `qty`, both at 100 with 10x: each holds `qty × 10` of margin. */
  async function aliceLongBobShort(qty = A('2')) {
    await place(ALICE, 'buy', qty, A('100'));
    await place(BOB, 'sell', qty, A('100'));
    return { alice: (await openOf(ALICE))[0]!, bob: (await openOf(BOB))[0]! };
  }

  /** Carol rests a bid: the liquidity a long's liquidation sells into. Her fill opens her own long. */
  async function carolBids(qty: bigint, price: bigint, at: bigint = price) {
    const saved = mark;
    mark = at;
    const view = await place(CAROL, 'buy', qty, price);
    mark = saved;
    return view;
  }

  async function fundInsurance(amount: string) {
    await ledger.post(
      recipes.deposit({ userId: FEE_PAYER, assetId: USDT, amount: A(amount), rail: 'test', railRef: `fee-${randomUUID()}` }),
    );
    const id = randomUUID();
    await ledger.post(
      recipes.feeCharge({ chargeId: `fee-${id}`, userId: FEE_PAYER, module: 'trade', mode: 'asset', assetId: USDT, amount: A(amount) }),
    );
    await ledger.post(recipes.futuresInsuranceTopup({ topupId: `top-${id}`, assetId: USDT, amount: A(amount) }));
  }

  function adlDeps(ledgerImpl: Pick<MemoryLedgerBook, 'post' | 'balance' | 'getTxByKey'> = ledger): LiquidationAdlDeps {
    const reducer = sqlAdlPairReducer(sql, tradeLedgerOver(ledgerImpl));
    return {
      policy: { maxReduceBps: 10_000 },
      ranking: TEST_ADL_RANKING,
      candidates: sqlAdlCandidates(sql, TEST_ADL_RANKING),
      disclosureAcks: acks,
      events: memoryAdlDisclosureEventStore(),
      reducer,
      replayPlanned: reducer.replayPlanned,
      newEventId: () => `evt-${++eventSeq}`,
    };
  }

  /** `preRungPull: false` leaves out the tick's pull of increasing orders before a rung, so only the in-rung pull runs. */
  function tick(over: Partial<LiquidationTickDeps> & { svc?: MatchedFuturesOrders; preRungPull?: boolean } = {}) {
    const { svc, preRungPull = true, ...rest } = over;
    const port = svc ?? build();
    return runLiquidationTick({
      marks: quotedAt(() => mark),
      positions: sqlLiquidationPositionLoader(sql),
      closer: sqlPositionCloser(sql),
      attempts: sqlLiquidationAttemptStore(sql),
      rungs: sqlLiquidationRungStore(sql),
      acceptedMarks,
      ladder: {
        depth: { depthNotional: async () => A('1000000') },
        reducer: sqlPositionReducer(sql),
        policy: FULL_CLOSE_LADDER,
      },
      ledger: tradeLedgerOver(ledger),
      now: () => NOW,
      // As production wires it (futures-jobs.ts): the port, and its book of the account's resting orders.
      matched: port.liquidationPort,
      ...(preRungPull ? { increasingOrders: port.increasingOrderBook } : {}),
      ...rest,
    });
  }

  async function openOf(userId: string) {
    return sql<{ id: string; side: 'long' | 'short'; size: string; entry_price: string; margin_current: string; status: string }[]>`
      SELECT id, side, size, entry_price, margin_current, status FROM trade.positions
       WHERE user_id = ${userId} AND market_id = ${MARKET} AND status = 'open' ORDER BY opened_at, id
    `;
  }

  async function positionRow(id: string) {
    const [row] = await sql<{ size: string; margin_current: string; status: string }[]>`
      SELECT size, margin_current, status FROM trade.positions WHERE id = ${id}
    `;
    return row!;
  }

  async function bal(ref: AccountRef): Promise<bigint> {
    return (await ledger.balance(ref)).amount;
  }

  async function rungs() {
    return sql<{ rung_id: string; kind: string; state: string }[]>`
      SELECT rung_id, kind, state FROM trade.liquidation_rungs ORDER BY created_at, rung_id
    `;
  }

  async function liquidationOrders() {
    return sql<
      {
        id: string;
        client_order_id: string;
        status: string;
        qty: string;
        filled_qty: string;
        limit_price: string;
        bankruptcy_price: string;
        refusal_code: string | null;
        liquidation_rung_id: string;
      }[]
    >`SELECT * FROM trade.futures_orders WHERE liquidation_rung_id IS NOT NULL ORDER BY created_at, id`;
  }

  function moneyKeys(): string[] {
    return ledger
      .journal()
      .filter((t) => MONEY_REASONS.has(t.reason))
      .map((t) => t.idempotencyKey);
  }

  /**
   * The books agree: long size equals short size, each open position's collateral pot equals its margin row, every
   * finished position's pot is empty, each order hold equals what it locked less what fills applied and releases
   * returned, no intent is pending, and the ledger replays to its own balances.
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
      expect(await bal(positionCollateralAccount(p.user_id, USDT, p.id)), `pot of ${p.id}`).toBe(parseAmount(p.margin_current));
    }
    expect(long, 'long size equals short size').toBe(short);
    const finished = await sql<{ id: string; user_id: string }[]>`
      SELECT id, user_id FROM trade.positions WHERE market_id = ${MARKET} AND status IN ('closed', 'liquidated')
    `;
    for (const p of finished) expect(await bal(positionCollateralAccount(p.user_id, USDT, p.id)), `finished pot ${p.id}`).toBe(0n);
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
    expect(ledger.reconcile()).toEqual({ ok: true });
  }

  /**
   * ADR section 3: the clearing pot equals the open positions' unrealised PnL at any mark plus the profit still owed.
   * The insurance fund's draws are inside it (they pay a bankrupt's loss past its margin, which a winner is owed). The
   * gap allowed is rounding only: two units per open position, one per reduce fill and two per ADL pair.
   */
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
    const [pairs] = await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM trade.futures_adl_pairs WHERE state = 'applied'`;
    const gap = (await bal(POT)) - (unrealized + parseAmount(owed?.owed ?? '0'));
    const allowed = 2n * BigInt(open.length) + BigInt(fills?.n ?? '0') + 2n * BigInt(pairs?.n ?? '0');
    expect(gap >= -allowed && gap <= allowed, `clearing pot = Σ unrealised + owed (gap ${gap}, rounding allowed ${allowed})`).toBe(true);
  }

  describe('a crash at each step finishes on the next tick, once', () => {
    it.each([
      ['the fill intent, before its first post', 'futures.loss.realized', 'before'],
      ['the loss post', 'futures.loss.realized', 'after'],
      ['the closing release post', 'futures.margin.release', 'after'],
    ] as const)('after %s: the redelivered fill posts each key once', async (_name, reason, when) => {
      const { alice } = await aliceLongBobShort();
      await carolBids(A('2'), A('91'));
      mark = A('89');
      let crashed = false;
      const crashing = {
        ...ledger,
        balance: (ref: AccountRef) => ledger.balance(ref),
        getTxByKey: (k: string) => ledger.getTxByKey(k),
        post: async (request: PostRequest) => {
          const liquidating = request.entries.some((e) => e.account.kind === 'collateral' && e.account.ownerId === ALICE);
          if (!crashed && liquidating && request.reason === reason && when === 'before') {
            crashed = true;
            throw new Error('ledger unreachable');
          }
          const tx = await ledger.post(request);
          if (!crashed && liquidating && request.reason === reason) {
            crashed = true;
            throw new Error('simulated crash after the post');
          }
          return tx;
        },
      } as MemoryLedgerBook;
      const first = await tick({ svc: build({}, crashing) });
      expect(first.items.find((i) => i.positionId === alice.id)).toMatchObject({ outcome: 'errored' });
      expect(await sql`SELECT 1 FROM trade.futures_order_fills WHERE state = 'pending'`).toHaveLength(1);
      // The rung still holds the position and its IOC is not sent again.
      expect((await tick()).items.find((i) => i.positionId === alice.id)).toMatchObject({
        outcome: 'errored',
        reason: 'trade.futures_submit_unknown',
      });
      expect(engine.submits.filter((s) => s.tif === 'IOC')).toHaveLength(1);

      const svc = build();
      for (const f of engine.printed.at(-1)!.fills) {
        await svc.settleFillOrWait({
          marketId: MARKET,
          makerOrderId: f.makerOrderId,
          takerOrderId: f.takerOrderId,
          price: f.price,
          qty: f.qty,
          sequence: f.sequence,
        });
      }
      // The redelivered closing fill liquidates the row and finishes its rung in the same transaction: the closed
      // position leaves the scan with no live rung behind it.
      expect(await positionRow(alice.id)).toMatchObject({ status: 'liquidated' });
      expect(await rungs()).toMatchObject([{ kind: 'matched', state: 'applied' }]);
      expect(await sql`SELECT 1 FROM trade.liquidation_attempts WHERE liquidation_id = ${`liq:${alice.id}`}`).toHaveLength(1);
      expect((await tick()).items.find((i) => i.positionId === alice.id)).toBeUndefined();
      expect(engine.submits.filter((s) => s.tif === 'IOC')).toHaveLength(1);
      const keys = moneyKeys();
      expect(new Set(keys).size).toBe(keys.length);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000') - A('20') + A('2'));
      expect(await bal(POT)).toBe(A('18'));
      await assertBooksAgree();
      await assertPotIdentity(mark);
    });

    const chargeFunding = async (
      payerPositionId: string,
      payerUserId: string,
      payeePositionId: string,
      payeeUserId: string,
      amount: bigint,
      periodId: string,
    ) => {
      await tradeLedgerOver(ledger).postRecipe({
        recipe: 'futuresFundingPay',
        input: {
          fundingId: `${periodId}:${payerPositionId}:${payeePositionId}`,
          payerUserId,
          payerPositionId,
          payeeUserId,
          payeePositionId,
          assetId: USDT,
          amount: formatAmount(amount),
        },
      });
      await sqlFundingMarginApplier(sql).applyFundingNets(
        [
          { positionId: payerPositionId, paid: amount },
          { positionId: payeePositionId, paid: -amount },
        ],
        periodId,
      );
    };

    it('a funding charge applied between the release post and the row update still lets the rung reach posted with row and pot equal (#12407)', async () => {
      const { alice, bob } = await aliceLongBobShort();
      await carolBids(A('1'), A('91'));
      mark = A('89');
      let charged = false;
      const midFunding = {
        ...ledger,
        balance: (ref: AccountRef) => ledger.balance(ref),
        getTxByKey: (k: string) => ledger.getTxByKey(k),
        post: async (r: PostRequest) => {
          const tx = await ledger.post(r);
          if (!charged && r.idempotencyKey.includes(':settle:release')) {
            charged = true;
            await chargeFunding(alice.id, ALICE, bob.id, BOB, A('0.5'), `${MARKET}:p-mid-settle`);
          }
          return tx;
        },
      } as MemoryLedgerBook;

      let stateAtAdl: string | undefined;
      let marginAtAdl: string | undefined;
      let potAtAdl: bigint | undefined;
      const adl: LiquidationAdlDeps = {
        ...adlDeps(),
        candidates: async () => {
          stateAtAdl = (await rungs())[0]?.state;
          marginAtAdl = (await positionRow(alice.id))?.margin_current;
          potAtAdl = await bal(positionCollateralAccount(ALICE, USDT, alice.id));
          return [];
        },
      };

      const res = await tick({ svc: build({}, midFunding), adl });
      expect(charged).toBe(true);
      expect(res.items.find((i) => i.positionId === alice.id)).toMatchObject({
        positionId: alice.id,
        outcome: 'skipped_insurance_underfunded',
      });
      // Right after settleLiquidationBook: rung reached posted, and row (9.5) equals collateral pot (9.5).
      expect(stateAtAdl).toBe('posted');
      expect(marginAtAdl).toBe('9.500000000000000000');
      expect(potAtAdl).toBe(A('9.5'));
      expect(await positionRow(alice.id)).toMatchObject({
        status: 'open',
        size: '1.000000000000000000',
        margin_current: '9.500000000000000000',
      });
      expect(await bal(positionCollateralAccount(ALICE, USDT, alice.id))).toBe(A('9.5'));
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000') - A('20') + A('1'));
      expect(await bal(userAvailable(BOB, USDT))).toBe(A('1000') - A('20') + A('0.5'));
      await assertBooksAgree();
      await assertPotIdentity(mark);
    });

    it('a replay after a crash between the settlement posts and the row update re-posts identical bodies under the same keys (#12407)', async () => {
      const { alice, bob } = await aliceLongBobShort();
      await carolBids(A('1'), A('91'));
      mark = A('89');
      const settlePosts: PostRequest[] = [];
      let crashed = false;
      const recording = {
        ...ledger,
        balance: (ref: AccountRef) => ledger.balance(ref),
        getTxByKey: (k: string) => ledger.getTxByKey(k),
        post: async (r: PostRequest) => {
          if (r.idempotencyKey.includes(':settle:')) settlePosts.push(r);
          const tx = await ledger.post(r);
          if (!crashed && r.idempotencyKey.includes(':settle:release')) {
            crashed = true;
            throw new Error('process crashed after settlement release post');
          }
          return tx;
        },
      } as MemoryLedgerBook;

      const first = await tick({ svc: build({}, recording) });
      expect(first.items.find((i) => i.positionId === alice.id)).toMatchObject({ outcome: 'errored' });
      expect(await rungs()).toMatchObject([{ kind: 'matched', state: 'planned' }]);
      expect(settlePosts).toHaveLength(1);

      // Funding lands while the rung is still planned after the crash: row drops from 11 to 10.5, pot from 10 to 9.5.
      await chargeFunding(alice.id, ALICE, bob.id, BOB, A('0.5'), `${MARKET}:p-crash-replay`);
      expect(await positionRow(alice.id)).toMatchObject({ margin_current: '10.500000000000000000' });

      // Replay must re-post the exact same body under the same key — no idempotency conflict — and finish cleanly.
      const second = await tick({ svc: build({}, recording) });
      expect(second.items.find((i) => i.positionId === alice.id)).toMatchObject({
        positionId: alice.id,
        outcome: 'skipped_insurance_underfunded',
        reason: 'trade.adl_unconfigured',
      });
      expect(settlePosts).toHaveLength(2);
      expect(settlePosts[1]!.idempotencyKey).toBe(settlePosts[0]!.idempotencyKey);
      expect(settlePosts[1]!.entries).toEqual(settlePosts[0]!.entries);
      expect(await rungs()).toMatchObject([{ kind: 'matched', state: 'applied' }]);
      expect(await positionRow(alice.id)).toMatchObject({
        status: 'open',
        size: '1.000000000000000000',
        margin_current: '9.500000000000000000',
      });
      expect(await bal(positionCollateralAccount(ALICE, USDT, alice.id))).toBe(A('9.5'));
      await assertBooksAgree();
      await assertPotIdentity(mark);
    });

    it('funding skips a position with a live liquidation rung (planned or posted) and resumes once it finishes (#12407)', async () => {
      const { alice, bob } = await aliceLongBobShort();
      await carolBids(A('1'), A('91'));
      mark = A('89');
      const fundedIds = async () => (await sqlFundingPositionLoader(sql).listOpenForMarket(MARKET)).map((p) => p.positionId);
      const staleCandidates = await sqlFundingPositionLoader(sql).listOpenForMarket(MARKET);
      expect(staleCandidates.map((p) => p.positionId)).toEqual(expect.arrayContaining([alice.id, bob.id]));

      // Planned rung: crash before IOC submit leaves the rung planned.
      let dead = true;
      const beforeSubmit = build({
        lifecycleProof: async () => {
          if (dead) throw new Error('process died before submit');
          return PROOF;
        },
      });
      await tick({ svc: beforeSubmit });
      expect(await rungs()).toMatchObject([{ kind: 'matched', state: 'planned' }]);
      expect(await fundedIds()).not.toContain(alice.id);
      expect(await fundedIds()).toContain(bob.id);
      // Even a funding freeze given stale pre-rung candidates excludes Alice under the row lock.
      const periods = sqlFundingPeriodStore(sql);
      const frozenDuringPlanned = await periods.freezeMembership(`${MARKET}:p-during-planned`, staleCandidates);
      expect(frozenDuringPlanned.map((p) => p.positionId)).toEqual([bob.id]);
      await periods.markSettled(`${MARKET}:p-during-planned`, { legCount: 0, totalPosted: 0 });

      // Posted rung: let the book settle, then crash before ADL so the rung stays posted.
      dead = false;
      const beforeAdl: LiquidationAdlDeps = {
        ...adlDeps(),
        candidates: async () => {
          throw new Error('process died before ADL');
        },
      };
      await tick({ svc: beforeSubmit, adl: beforeAdl });
      expect(await rungs()).toMatchObject([{ kind: 'matched', state: 'posted' }]);
      expect(await fundedIds()).not.toContain(alice.id);
      expect(await fundedIds()).toContain(bob.id);

      // Once the rung finishes (applied), Alice's open remainder is back in funding.
      await tick();
      expect(await rungs()).toMatchObject([{ kind: 'matched', state: 'applied' }]);
      expect(await fundedIds()).toContain(alice.id);
      expect(await fundedIds()).toContain(bob.id);
      await assertBooksAgree();
    });

    it('a funding charge that leaves less than the saved release amends the unposted release to the remaining pot (#12407)', async () => {
      const { alice, bob } = await aliceLongBobShort();
      await carolBids(A('1'), A('91'));
      mark = A('89');
      let charged = false;
      const beforeRelease = {
        ...ledger,
        balance: (ref: AccountRef) => ledger.balance(ref),
        getTxByKey: (k: string) => ledger.getTxByKey(k),
        post: async (r: PostRequest) => {
          if (!charged && r.idempotencyKey.includes(':settle:release')) {
            charged = true;
            // Funding takes 10.5 out of the 11 pot after bookSettlement saved release=1, leaving only 0.5.
            await chargeFunding(alice.id, ALICE, bob.id, BOB, A('10.5'), `${MARKET}:p-before-release`);
          }
          return ledger.post(r);
        },
      } as MemoryLedgerBook;

      const res = await tick({ svc: build({}, beforeRelease) });
      expect(charged).toBe(true);
      expect(res.items.find((i) => i.positionId === alice.id)).toMatchObject({
        positionId: alice.id,
        outcome: 'skipped_insurance_underfunded',
        reason: 'trade.adl_unconfigured',
      });
      expect(await rungs()).toMatchObject([{ kind: 'matched', state: 'applied' }]);
      expect(await positionRow(alice.id)).toMatchObject({
        status: 'open',
        size: '1.000000000000000000',
        margin_current: '0.000000000000000000',
      });
      expect(await bal(positionCollateralAccount(ALICE, USDT, alice.id))).toBe(0n);
      expect(await bal(userAvailable(ALICE, USDT))).toBe(A('1000') - A('20') + A('0.5'));
      expect(await bal(userAvailable(BOB, USDT))).toBe(A('1000') - A('20') + A('10.5'));
      await assertBooksAgree();
      await assertPotIdentity(mark);
    });

    it('an upgrade replay of a rung whose release booked before bookSettlement existed recovers the booked release (#12407)', async () => {
      const { alice, bob } = await aliceLongBobShort();
      await carolBids(A('1'), A('91'));
      mark = A('89');
      let crashed = false;
      const crashOnce = {
        ...ledger,
        balance: (ref: AccountRef) => ledger.balance(ref),
        getTxByKey: (k: string) => ledger.getTxByKey(k),
        post: async (r: PostRequest) => {
          const tx = await ledger.post(r);
          if (!crashed && r.idempotencyKey.includes(':settle:release')) {
            crashed = true;
            throw new Error('pre-patch crash after release post');
          }
          return tx;
        },
      } as MemoryLedgerBook;

      expect((await tick({ svc: build({}, crashOnce) })).items.find((i) => i.positionId === alice.id)).toMatchObject({
        outcome: 'errored',
      });
      // Strip bookSettlement to model a rung that posted under the previous release before this patch landed.
      await sql`UPDATE trade.liquidation_rungs SET plan = plan - 'bookSettlement'`;

      await chargeFunding(alice.id, ALICE, bob.id, BOB, A('0.5'), `${MARKET}:p-upgrade-replay`);
      expect(await positionRow(alice.id)).toMatchObject({ margin_current: '10.500000000000000000' });

      const recovered = await tick();
      expect(recovered.items.find((i) => i.positionId === alice.id)).toMatchObject({
        positionId: alice.id,
        outcome: 'skipped_insurance_underfunded',
        reason: 'trade.adl_unconfigured',
      });
      expect(await rungs()).toMatchObject([{ kind: 'matched', state: 'applied' }]);
      expect(await positionRow(alice.id)).toMatchObject({
        status: 'open',
        size: '1.000000000000000000',
        margin_current: '9.500000000000000000',
      });
      expect(await bal(positionCollateralAccount(ALICE, USDT, alice.id))).toBe(A('9.5'));
      await assertBooksAgree();
      await assertPotIdentity(mark);
    });

    it('an already-frozen funding period still recovers when every open position in the market has a live rung (#12407)', async () => {
      const { alice, bob } = await aliceLongBobShort();
      const periods = sqlFundingPeriodStore(sql);
      const periodId = `${MARKET}:p-all-rungs-live`;
      const frozen = await sqlFundingPositionLoader(sql).listOpenForMarket(MARKET);
      await periods.freezeMembership(periodId, frozen);
      await periods.freezeRate(periodId, '0.0025');

      // Put both positions under live planned rungs so sqlFundingPositionLoader returns no candidates.
      const rungStore = sqlLiquidationRungStore(sql);
      for (const pos of [alice, bob]) {
        const begun = await rungStore.begin({
          rungId: randomUUID(),
          positionId: pos.id,
          liquidationId: `liq:${pos.id}`,
          kind: 'matched',
          fromSize: A('2'),
          fromMargin: A('20'),
          plan: {
            calls: [],
            sizeClosed: A('1'),
            marginRemaining: 0n,
            marginTaken: 0n,
            releaseShort: 0n,
            lossShort: 0n,
            reason: 'test',
            fromInsurance: 0n,
            marginAsset: USDT,
            markPrice: A('89'),
          },
        });
        expect(begun.status).toBe('created');
      }
      expect(await sqlFundingPositionLoader(sql).listOpenForMarket(MARKET)).toEqual([]);

      const funded = await runFundingTick(
        {
          rates: {
            async quote() {
              return { marketId: MARKET, periodId, rate: '0.0025' };
            },
          },
          positions: sqlFundingPositionLoader(sql),
          periods,
          ledger: tradeLedgerOver(ledger),
          margins: sqlFundingMarginApplier(sql),
          maxAbsRate: '0.05',
          now: () => NOW,
        },
        MARKET,
      );
      expect(funded.status).toBe('settled');
      expect(await periods.isSettled(periodId)).toBe(true);
      expect(await positionRow(alice.id)).toMatchObject({ margin_current: '19.500000000000000000' });
      expect(await bal(positionCollateralAccount(ALICE, USDT, alice.id))).toBe(A('19.5'));
      await assertBooksAgree();
    });

    it('two processes driving one rung’s IOC at once: one order row and one send, never a duplicate key (#8877)', async () => {
      const { alice } = await aliceLongBobShort();
      mark = A('89');
      // Two replicas of the liquidation job drive the same rung: the order id, client id and rung id are all equal. A
      // narrow window, so 20 rounds of 8 at once; on the targeted insert the losers raised 23505 every run.
      const port = build().liquidationPort;
      for (let round = 0; round < 20; round += 1) {
        const rungId = randomUUID();
        const liquidationId = `liq:${alice.id}`;
        const orderId = matchedOrderIdFor(ALICE, MARKET, liquidationClientOrderId(liquidationId, rungId));
        const input = { rungId, liquidationId, positionId: alice.id, sizeClosed: A('2'), closesPosition: true, mark };
        const outs = await Promise.allSettled(Array.from({ length: 8 }, () => port.driveBook(input)));
        const failed = outs.filter((o) => o.status === 'rejected').map((o) => String((o as PromiseRejectedResult).reason));
        expect(failed).toEqual([]);
        for (const out of outs) expect((out as PromiseFulfilledResult<{ orderId: string }>).value.orderId).toBe(orderId);
        const rows = await sql`SELECT id FROM trade.futures_orders WHERE liquidation_rung_id = ${rungId}`;
        expect(rows.map((r) => r.id)).toEqual([orderId]);
        expect(engine.submits.filter((s) => s.orderId === orderId)).toHaveLength(1);
      }
    }, 60_000);
  });
});
