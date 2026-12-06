/**
 * Futures funding shortfall and closing reduce-fill serialisation, against real Postgres and MemoryLedger.
 *
 * Covers the three invariants on the real SQL stores and ledger:
 * 1. A funding period where one payer's leg is refused still updates margin_current for every
 *    booked leg (margin_current === collateral pot for every payer), settles the period so replays
 *    do not fail forever, and leaves other payers able to close.
 * 2. A closing reduce fill recorded between the funding list and its posts either settles fully or
 *    waits until funding finishes; neither post is refused.
 * 3. Funding never plans a leg larger than the payer's pot.
 *
 * H8a PG-hard: never skip-green when Postgres is down.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { partial } from '@intafaced/service-kit/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InsufficientFundsError,
  MemoryLedger,
  POST_IN_FLIGHT_BOUND_SECONDS,
  parseAmount,
  positionCollateralAccount,
  recipes,
  userAvailable,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import { recipePosterOver } from '@intafaced/ledger-client/post-recipe';
import type { Principal } from '@intafaced/auth';
import { MemoryEventBus } from '@intafaced/events';
import { PositionService } from '../controls/test-admission.js';
import type { EngineCancelResult, EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';
import type { TradingAdmissionPort } from '../controls/trading-controls.js';
import { MatchedFuturesOrders, type MatchedOrdersDeps, type PlaceMatchedOrderInput } from './matched-orders.js';
import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { runFundingTick } from './funding-tick.js';
import { sqlFundingPositionLoader } from './position-loaders.js';
import { sqlFundingMarginApplier, sqlFundingPeriodStore } from './tick-stores.js';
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
      .withDatabase('intafaced_funding_shortfall_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`funding shortfall suite needs Postgres: TEST_DATABASE_URL unset and Testcontainers failed: ${msg}`);
  }
}

const A = (s: string) => parseAmount(s);
const USDT = 'USDT';
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CAROL = '33333333-3333-4333-8333-333333333333';
const DAVE = '44444444-4444-4444-8444-444444444444';
const EVE = '55555555-5555-4555-8555-555555555555';
const MARKET = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SYMBOL = 'ETH/USDT-PERP';
const NOW = new Date('2026-12-02T04:00:00.000Z');
const PROOF = partial<LifecycleAdmissionProof>({});
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount(USDT));

class RestingEngine {
  readonly submits: EngineSubmitRequest[] = [];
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
    this.seq += 1;
    const sent = this.submits.find((s) => s.orderId === orderId);
    return {
      cancelled: true,
      orderId,
      sequence: this.seq,
      cancellation: { orderId, accountId: 'fake', remainingQty: sent?.qty ?? '0', sequence: this.seq, reason: 'cancel' },
    };
  }
}

const principal = (userId: string) => partial<Principal>({ userId, scopes: [] });

describe('futures funding shortfall and closing reduce-fill race (#12405)', () => {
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
  let marks: ReturnType<typeof memoryMarkBook>;
  let bus: MemoryEventBus;
  let admission: TradingAdmissionPort;
  let sequence: number;

  beforeEach(async () => {
    await sql`
      TRUNCATE trade.funding_periods, trade.funding_period_membership, trade.funding_period_rates,
               trade.funding_period_skips, trade.position_funding_applied,
               trade.futures_order_fills, trade.futures_orders, trade.positions, trade.markets,
               trade.futures_payouts, trade.futures_fill_waits, trade.account_position_modes,
               trade.liquidation_rungs, trade.futures_adl_pairs, trade.liquidation_attempts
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
    marks = memoryMarkBook();
    marks.set({ marketId: MARKET, price: '100', quality: 'mid', asOfMs: NOW.getTime() });
    bus = new MemoryEventBus('svc-trade');
    sequence = 0;
    admission = partial<TradingAdmissionPort>({
      admit: vi.fn(async () => partial<Awaited<ReturnType<TradingAdmissionPort['admit']>>>({})),
    });
    for (const userId of [ALICE, BOB, CAROL, DAVE, EVE]) {
      await ledger.post(
        recipes.deposit({ userId, assetId: USDT, amount: A('10000'), rail: 'test', railRef: `fund-${userId}-${randomUUID()}` }),
      );
    }
  });

  function buildMatched(overrides: Partial<MatchedOrdersDeps> = {}, ledgerImpl: MemoryLedgerBook = ledger): MatchedFuturesOrders {
    return new MatchedFuturesOrders({
      sql,
      ledger: tradeLedgerOver(ledgerImpl),
      matching: partial<MatchingClient>(engine),
      enabled: true,
      priceBand: A('0.05'),
      maxLeverage: A('10'),
      now: () => NOW,
      markFor: async () => A('100'),
      assertPositionIdle: async () => undefined,
      lifecycleProof: async () => PROOF,
      admission,
      emailProof: { get: async () => 'accepted' },
      feeRates: async () => ({ makerBps: 0, takerBps: 0 }),
      ...overrides,
    });
  }

  function buildPositionService(): PositionService {
    return new PositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
  }

  async function seedOpenPosition(input: {
    userId: string;
    side: 'long' | 'short';
    size: string;
    entryPrice: string;
    margin: string;
    openedAt: Date;
  }): Promise<string> {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO trade.positions (
        user_id, market_id, side, status, margin_mode, size, entry_price, leverage,
        margin_initial, margin_current, margin_asset, funding_paid, opened_at
      ) VALUES (
        ${input.userId}, ${MARKET}, ${input.side}, 'open', 'isolated',
        ${input.size}, ${input.entryPrice}, '10',
        ${input.margin}, ${input.margin}, ${USDT}, '0', ${input.openedAt}
      )
      RETURNING id
    `;
    const id = row!.id;
    const marginAmt = A(input.margin);
    if (marginAmt > 0n) {
      await ledger.post(recipes.futuresMarginLock({ positionId: id, userId: input.userId, assetId: USDT, amount: marginAmt }));
    }
    return id;
  }

  async function readPosition(id: string) {
    const [row] = await sql<{ status: string; margin_current: string; funding_paid: string; user_id: string }[]>`
      SELECT status, margin_current::text, funding_paid::text, user_id FROM trade.positions WHERE id = ${id}
    `;
    return row!;
  }

  async function potOf(userId: string, positionId: string): Promise<bigint> {
    return (await ledger.balance(positionCollateralAccount(userId, USDT, positionId))).amount;
  }

  function fixedRate(rate: string, periodId: string) {
    return {
      async quote({ marketId }: { marketId: string }) {
        return { rate, periodId, marketId };
      },
    };
  }

  function countingLedger(base: MemoryLedgerBook = ledger) {
    const refused: PostRequest[] = [];
    const wrapped: MemoryLedgerBook = {
      ...base,
      async post(req: PostRequest) {
        try {
          return await base.post(req);
        } catch (err) {
          if (err instanceof InsufficientFundsError) refused.push(req);
          throw err;
        }
      },
      balance: (ref) => base.balance(ref),
      getTxByKey: (key) => base.getTxByKey(key),
      balances: (ownerType, ownerId) => base.balances(ownerType, ownerId),
    };
    return { ledger: wrapped, refused };
  }

  it('done bar 1: a refused leg after freeze still updates margin_current for booked legs, settles the period, and lets other payers close', async () => {
    // Three longs (A: 400 notional → 4 USDT, B: 300 notional → 3 USDT, C: 300 notional → 3 USDT) vs short D (1000 notional).
    const posA = await seedOpenPosition({
      userId: ALICE,
      side: 'long',
      size: '4',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 3000),
    });
    const posB = await seedOpenPosition({
      userId: BOB,
      side: 'long',
      size: '3',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 2000),
    });
    const posC = await seedOpenPosition({
      userId: CAROL,
      side: 'long',
      size: '3',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 1000),
    });
    const posD = await seedOpenPosition({
      userId: DAVE,
      side: 'short',
      size: '10',
      entryPrice: '100',
      margin: '100',
      openedAt: new Date(NOW.getTime() - 4000),
    });

    const periodId = `${MARKET}:2026-12-02T00:00:00.000Z`;
    const basePeriods = sqlFundingPeriodStore(sql);
    let drained = false;
    // Simulate B's pot being drained (e.g. liquidation rung took 8 USDT, leaving 2 USDT < 3 USDT leg) after membership froze.
    const periods = {
      ...basePeriods,
      async freezeMembership(pid: string, candidates: Parameters<typeof basePeriods.freezeMembership>[1]) {
        const frozen = await basePeriods.freezeMembership(pid, candidates);
        if (!drained) {
          drained = true;
          await ledger.post(
            recipes.futuresRealizeLoss({
              positionId: posB,
              userId: BOB,
              assetId: USDT,
              fromMargin: A('8'),
              fromInsurance: 0n,
              lossId: 'post-freeze-drain-b',
            }),
          );
          await sql`UPDATE trade.positions SET margin_current = '2' WHERE id = ${posB}`;
        }
        return frozen;
      },
    };

    const daveAvailBefore = (await ledger.balance(userAvailable(DAVE, USDT))).amount;

    let tickErr: unknown;
    let tickResult: Awaited<ReturnType<typeof runFundingTick>> | undefined;
    try {
      tickResult = await runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: sqlFundingPositionLoader(sql),
          periods,
          margins: sqlFundingMarginApplier(sql),
          ledger: recipePosterOver(ledger),
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      );
    } catch (err) {
      tickErr = err;
    }

    expect(tickErr).toBeUndefined();
    expect(tickResult?.status).toBe('settled');

    // Every payer's margin_current equals its ledger collateral pot — no leg booked without its row update.
    expect(parseAmount((await readPosition(posA)).margin_current)).toBe(await potOf(ALICE, posA));
    expect(await potOf(ALICE, posA)).toBe(A('6'));
    expect(parseAmount((await readPosition(posB)).margin_current)).toBe(await potOf(BOB, posB));
    expect(await potOf(BOB, posB)).toBe(A('2'));
    expect(parseAmount((await readPosition(posC)).margin_current)).toBe(await potOf(CAROL, posC));
    expect(await potOf(CAROL, posC)).toBe(A('7'));

    // Payee received exactly what posted (4 + 3 = 7 USDT) and its row matches.
    expect((await ledger.balance(userAvailable(DAVE, USDT))).amount - daveAvailBefore).toBe(A('7'));
    expect(parseAmount((await readPosition(posD)).funding_paid)).toBe(-A('7'));

    // Shortfall is durably recorded in trade.funding_shortfalls before settlement.
    const shortfalls = await sql<{ payer_position_id: string; payee_position_id: string; reason: string; shortfall_amount: string }[]>`
      SELECT payer_position_id, payee_position_id, reason, shortfall_amount::text AS shortfall_amount
        FROM trade.funding_shortfalls
       WHERE period_id = ${periodId}
    `;
    expect(shortfalls).toHaveLength(1);
    expect(shortfalls[0]).toMatchObject({
      payer_position_id: posB,
      payee_position_id: posD,
      reason: 'ledger_insufficient_funds',
    });
    expect(parseAmount(shortfalls[0]!.shortfall_amount)).toBe(A('3'));

    // Period reached a terminal settled state: replay skips cleanly instead of failing forever.
    expect(await basePeriods.isSettled(periodId)).toBe(true);
    const replay = await runFundingTick(
      {
        rates: fixedRate('0.01', periodId),
        positions: sqlFundingPositionLoader(sql),
        periods: basePeriods,
        margins: sqlFundingMarginApplier(sql),
        ledger: recipePosterOver(ledger),
        maxAbsRate: '1',
        now: () => NOW,
      },
      MARKET,
    );
    expect(replay).toEqual({ status: 'skipped', reason: 'already_settled', periodId });

    // Long A's later close releases exactly its remaining 6 USDT pot without refusal.
    const closed = await buildPositionService().close(ALICE, posA);
    expect(closed.status).toBe('closed');
    expect(await potOf(ALICE, posA)).toBe(0n);
  });

  it('done bar 3: funding never plans a leg larger than a payer pot already drained by earlier periods', async () => {
    // Long B's pot already holds only 2 USDT against a theoretical 3 USDT funding share.
    const posA = await seedOpenPosition({
      userId: ALICE,
      side: 'long',
      size: '4',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 3000),
    });
    const posB = await seedOpenPosition({
      userId: BOB,
      side: 'long',
      size: '3',
      entryPrice: '100',
      margin: '2',
      openedAt: new Date(NOW.getTime() - 2000),
    });
    const posC = await seedOpenPosition({
      userId: CAROL,
      side: 'long',
      size: '3',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 1000),
    });
    const posD = await seedOpenPosition({
      userId: DAVE,
      side: 'short',
      size: '10',
      entryPrice: '100',
      margin: '100',
      openedAt: new Date(NOW.getTime() - 4000),
    });

    const periodId = `${MARKET}:2026-12-02T08:00:00.000Z`;
    const spy = countingLedger();
    const daveAvailBefore = (await ledger.balance(userAvailable(DAVE, USDT))).amount;

    let tickErr: unknown;
    let result: Awaited<ReturnType<typeof runFundingTick>> | undefined;
    try {
      result = await runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: sqlFundingPositionLoader(sql),
          periods: sqlFundingPeriodStore(sql),
          margins: sqlFundingMarginApplier(sql),
          ledger: recipePosterOver(spy.ledger),
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      );
    } catch (err) {
      tickErr = err;
    }

    expect(tickErr).toBeUndefined();
    expect(result?.status).toBe('settled');
    // Zero ledger posts refused — B's planned leg was capped at its 2 USDT pot.
    expect(spy.refused).toHaveLength(0);

    expect(await potOf(ALICE, posA)).toBe(A('6'));
    expect(parseAmount((await readPosition(posA)).margin_current)).toBe(A('6'));
    expect(await potOf(BOB, posB)).toBe(0n);
    expect(parseAmount((await readPosition(posB)).margin_current)).toBe(0n);
    expect(await potOf(CAROL, posC)).toBe(A('7'));
    expect(parseAmount((await readPosition(posC)).margin_current)).toBe(A('7'));
    expect((await ledger.balance(userAvailable(DAVE, USDT))).amount - daveAvailBefore).toBe(A('9'));
    expect(parseAmount((await readPosition(posD)).funding_paid)).toBe(-A('9'));

    // Margin-capped shortfall (1 USDT = 3 owed - 2 capped) is durably recorded before settlement.
    const shortfalls = await sql<{ payer_position_id: string; payee_position_id: string; reason: string; shortfall_amount: string }[]>`
      SELECT payer_position_id, payee_position_id, reason, shortfall_amount::text AS shortfall_amount
        FROM trade.funding_shortfalls
       WHERE period_id = ${periodId}
    `;
    expect(shortfalls).toHaveLength(1);
    expect(shortfalls[0]).toMatchObject({
      payer_position_id: posB,
      payee_position_id: posD,
      reason: 'margin_capped',
    });
    expect(parseAmount(shortfalls[0]!.shortfall_amount)).toBe(A('1'));
  });

  async function openAliceLongWithClosingReduceOrder() {
    const place = (userId: string, side: 'buy' | 'sell', qty: bigint, extra: Partial<PlaceMatchedOrderInput> = {}) =>
      buildMatched().place(principal(userId), {
        userId,
        symbol: SYMBOL,
        side,
        type: 'limit',
        qty,
        limitPrice: A('100'),
        leverage: A('10'),
        clientOrderId: `c-${randomUUID()}`,
        ...extra,
      });

    const aBuy = await place(ALICE, 'buy', A('1'));
    const bSell = await place(BOB, 'sell', A('1'));
    await buildMatched().settleFill({
      marketId: MARKET,
      makerOrderId: aBuy.orderId,
      takerOrderId: bSell.orderId,
      price: '100',
      qty: '1',
      sequence: ++sequence,
    });

    const aReduce = await place(ALICE, 'sell', A('1'), { reduceOnly: true });
    const cBuy = await place(CAROL, 'buy', A('1'));
    const [alicePos] = await sql<{ id: string }[]>`
      SELECT id FROM trade.positions WHERE user_id = ${ALICE} AND status = 'open'
    `;
    const [bobPos] = await sql<{ id: string }[]>`
      SELECT id FROM trade.positions WHERE user_id = ${BOB} AND status = 'open'
    `;
    const reduceFill = {
      marketId: MARKET,
      makerOrderId: aReduce.orderId,
      takerOrderId: cBuy.orderId,
      price: '100',
      qty: '1',
      sequence: ++sequence,
    };
    return { alicePosId: alicePos!.id, bobPosId: bobPos!.id, reduceFill };
  }

  it('done bar 2a: a closing reduce fill recorded after funding list and before freeze settles fully with no refused post', async () => {
    const { alicePosId, bobPosId, reduceFill } = await openAliceLongWithClosingReduceOrder();
    const spy = countingLedger();

    // Pause the reduce fill right after TX1 (recordReduceIntent) commits and BEFORE its release post runs,
    // so the pending fill is live in Postgres while funding freezes and posts.
    let intentCommitted!: () => void;
    const intentReady = new Promise<void>((r) => {
      intentCommitted = r;
    });
    let releaseReducePost!: () => void;
    const reduceGate = new Promise<void>((r) => {
      releaseReducePost = r;
    });

    const gatedLedger: MemoryLedgerBook = {
      ...spy.ledger,
      async post(req: PostRequest) {
        if (req.reason === 'futures.margin.release') {
          intentCommitted();
          await reduceGate;
        }
        return spy.ledger.post(req);
      },
      balance: (ref) => spy.ledger.balance(ref),
      getTxByKey: (key) => spy.ledger.getTxByKey(key),
      balances: (ownerType, ownerId) => spy.ledger.balances(ownerType, ownerId),
    };

    let reducePromise: Promise<void> | undefined;
    const baseLoader = sqlFundingPositionLoader(sql);
    const racingLoader = {
      async listOpenForMarket(marketId: string) {
        const rows = await baseLoader.listOpenForMarket(marketId);
        // Right after funding lists open positions (before freezeMembership/postLegs), record the closing reduce fill.
        reducePromise = buildMatched({}, gatedLedger).settleFill(reduceFill);
        await intentReady;
        return rows;
      },
    };

    const periodId = `${MARKET}:2026-12-02T16:00:00.000Z`;
    let tickErr: unknown;
    try {
      await runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: racingLoader,
          periods: sqlFundingPeriodStore(sql),
          margins: sqlFundingMarginApplier(sql),
          ledger: recipePosterOver(spy.ledger),
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      );
    } catch (err) {
      tickErr = err;
    }

    releaseReducePost();
    let reduceErr: unknown;
    try {
      await reducePromise;
    } catch (err) {
      reduceErr = err;
    }

    expect(tickErr).toBeUndefined();
    expect(reduceErr).toBeUndefined();
    expect(spy.refused).toHaveLength(0);
    expect((await readPosition(alicePosId)).status).toBe('closed');
    expect(await potOf(ALICE, alicePosId)).toBe(0n);
    expect(parseAmount((await readPosition(bobPosId)).margin_current)).toBe(await potOf(BOB, bobPosId));
  });

  it('done bar 2b: a closing reduce fill arriving after funding freeze and before postLegs waits until funding settles, with no refused post', async () => {
    const { alicePosId, bobPosId, reduceFill } = await openAliceLongWithClosingReduceOrder();
    const spy = countingLedger();
    const matched = buildMatched({}, spy.ledger);

    let fillOutcome: 'settled' | 'waiting' | undefined;
    let fillErr: unknown;
    const basePeriods = sqlFundingPeriodStore(sql);
    const periods = {
      ...basePeriods,
      async freezeMembership(pid: string, candidates: Parameters<typeof basePeriods.freezeMembership>[1]) {
        const frozen = await basePeriods.freezeMembership(pid, candidates);
        try {
          fillOutcome = await matched.settleFillOrWait(reduceFill);
        } catch (err) {
          fillErr = err;
        }
        return frozen;
      },
    };

    const periodId = `${MARKET}:2026-12-02T20:00:00.000Z`;
    let tickErr: unknown;
    try {
      await runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: sqlFundingPositionLoader(sql),
          periods,
          margins: sqlFundingMarginApplier(sql),
          ledger: recipePosterOver(spy.ledger),
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      );
    } catch (err) {
      tickErr = err;
    }

    expect(tickErr).toBeUndefined();
    expect(fillErr).toBeUndefined();
    expect(fillOutcome).toBe('waiting');
    expect(spy.refused).toHaveLength(0);

    // After funding settles, the waiting reduce fill settles cleanly from the post-funding margin.
    const retried = await matched.retryWaitingFills(10);
    expect(retried).toEqual({ settled: 1, waiting: 0, failed: [] });
    expect(spy.refused).toHaveLength(0);
    expect((await readPosition(alicePosId)).status).toBe('closed');
    expect(await potOf(ALICE, alicePosId)).toBe(0n);
    expect(parseAmount((await readPosition(bobPosId)).margin_current)).toBe(await potOf(BOB, bobPosId));
  });

  it('crash between applyFundingNets and markSettled with a later top-up reconciles the newly-posted leg without double-charging earlier ones', async () => {
    // One long (Alice, size 2, entry 100, rate 0.01 → 2 USDT total) pays two shorts (Bob size 1 → 1 USDT, Carol size 1 → 1 USDT).
    const posA = await seedOpenPosition({
      userId: ALICE,
      side: 'long',
      size: '2',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 3000),
    });
    const posB = await seedOpenPosition({
      userId: BOB,
      side: 'short',
      size: '1',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 2000),
    });
    const posC = await seedOpenPosition({
      userId: CAROL,
      side: 'short',
      size: '1',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 1000),
    });

    const periodId = `${MARKET}:2026-12-03T00:00:00.000Z`;
    const basePeriods = sqlFundingPeriodStore(sql);
    let drained = false;
    let failSettle = true;
    const periods = {
      ...basePeriods,
      async freezeMembership(pid: string, candidates: Parameters<typeof basePeriods.freezeMembership>[1]) {
        const frozen = await basePeriods.freezeMembership(pid, candidates);
        if (!drained) {
          drained = true;
          // Drain 8.5 USDT after freeze so pot = 1.5: first 1 USDT leg posts, second 1 USDT leg is refused.
          await ledger.post(
            recipes.futuresRealizeLoss({
              positionId: posA,
              userId: ALICE,
              assetId: USDT,
              fromMargin: A('8.5'),
              fromInsurance: 0n,
              lossId: 'crash-replay-drain-a',
            }),
          );
          await sql`UPDATE trade.positions SET margin_current = '1.5' WHERE id = ${posA}`;
        }
        return frozen;
      },
      async markSettled(pid: string, meta: { legCount: number; totalPosted: number }) {
        if (failSettle) {
          failSettle = false;
          throw new Error('crash before markSettled');
        }
        return basePeriods.markSettled(pid, meta);
      },
    };

    // Run 1: leg 1 (1 USDT) posts, leg 2 (1 USDT) refused, applyFundingNets writes 1 USDT, then crashes before markSettled.
    await expect(
      runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: sqlFundingPositionLoader(sql),
          periods,
          margins: sqlFundingMarginApplier(sql),
          ledger: recipePosterOver(ledger),
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      ),
    ).rejects.toThrow(/crash before markSettled/);

    expect(await potOf(ALICE, posA)).toBe(A('0.5'));
    expect(parseAmount((await readPosition(posA)).margin_current)).toBe(A('0.5'));

    // Before Run 2, Alice tops up 5 USDT so leg 2 can now post.
    await ledger.post(
      recipes.futuresMarginAdd({
        positionId: posA,
        userId: ALICE,
        assetId: USDT,
        amount: A('5'),
        sequence: 1,
      }),
    );
    await sql`UPDATE trade.positions SET margin_current = margin_current + 5 WHERE id = ${posA}`;

    const replay = await runFundingTick(
      {
        rates: fixedRate('0.01', periodId),
        positions: sqlFundingPositionLoader(sql),
        periods,
        margins: sqlFundingMarginApplier(sql),
        ledger: recipePosterOver(ledger),
        maxAbsRate: '1',
        now: () => NOW,
      },
      MARKET,
    );
    expect(replay.status).toBe('settled');

    // Leg 1 deduped, leg 2 posted (pot: 5.5 - 1 = 4.5), margin_current moved by ONLY the delta (1 USDT → 4.5).
    expect(await potOf(ALICE, posA)).toBe(A('4.5'));
    expect(parseAmount((await readPosition(posA)).margin_current)).toBe(A('4.5'));
    expect(parseAmount((await readPosition(posA)).funding_paid)).toBe(A('2'));
    expect(parseAmount((await readPosition(posB)).funding_paid)).toBe(-A('1'));
    expect(parseAmount((await readPosition(posC)).funding_paid)).toBe(-A('1'));
  });

  it('concurrent runFundingTick and closing settleFillOrWait serialise cleanly with zero refused ledger posts', async () => {
    const { alicePosId, bobPosId, reduceFill } = await openAliceLongWithClosingReduceOrder();
    const spy = countingLedger();
    const matched = buildMatched({}, spy.ledger);
    const periodId = `${MARKET}:2026-12-03T08:00:00.000Z`;

    const [tickRes, fillRes] = await Promise.all([
      runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: sqlFundingPositionLoader(sql),
          periods: sqlFundingPeriodStore(sql),
          margins: sqlFundingMarginApplier(sql),
          ledger: recipePosterOver(spy.ledger),
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      ),
      matched.settleFillOrWait(reduceFill),
    ]);

    expect(['settled', 'skipped']).toContain(tickRes.status);
    if (fillRes === 'waiting') {
      const retried = await matched.retryWaitingFills(10);
      expect(retried).toEqual({ settled: 1, waiting: 0, failed: [] });
    }
    expect(spy.refused).toHaveLength(0);
    expect((await readPosition(alicePosId)).status).toBe('closed');
    expect(await potOf(ALICE, alicePosId)).toBe(0n);
    expect(parseAmount((await readPosition(bobPosId)).margin_current)).toBe(await potOf(BOB, bobPosId));
  });

  it('voluntary close is held with 409 trade.funding_in_progress while funding is in flight, then closes cleanly', async () => {
    const posA = await seedOpenPosition({
      userId: ALICE,
      side: 'long',
      size: '4',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 2000),
    });
    await seedOpenPosition({
      userId: BOB,
      side: 'short',
      size: '4',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 1000),
    });

    const spy = countingLedger();
    const periodId = `${MARKET}:2026-12-03T16:00:00.000Z`;
    const basePeriods = sqlFundingPeriodStore(sql);
    let closeErr: unknown;
    const periods = {
      ...basePeriods,
      async freezeMembership(pid: string, candidates: Parameters<typeof basePeriods.freezeMembership>[1]) {
        const frozen = await basePeriods.freezeMembership(pid, candidates);
        try {
          await buildPositionService().close(ALICE, posA);
        } catch (err) {
          closeErr = err;
        }
        return frozen;
      },
    };

    const result = await runFundingTick(
      {
        rates: fixedRate('0.01', periodId),
        positions: sqlFundingPositionLoader(sql),
        periods,
        margins: sqlFundingMarginApplier(sql),
        ledger: recipePosterOver(spy.ledger),
        maxAbsRate: '1',
        now: () => NOW,
      },
      MARKET,
    );

    expect(result.status).toBe('settled');
    expect(closeErr).toMatchObject({ code: 'trade.funding_in_progress', status: 409 });
    expect(spy.refused).toHaveLength(0);
    expect(await potOf(ALICE, posA)).toBe(A('6'));
    expect(parseAmount((await readPosition(posA)).margin_current)).toBe(A('6'));

    const closed = await buildPositionService().close(ALICE, posA);
    expect(closed.status).toBe('closed');
    expect(await potOf(ALICE, posA)).toBe(0n);
  });

  it('freezeMembership sees a pending reduce fill committed while it waited on the position FOR UPDATE lock', async () => {
    const { alicePosId, bobPosId, reduceFill } = await openAliceLongWithClosingReduceOrder();
    const candidates = await sqlFundingPositionLoader(sql).listOpenForMarket(MARKET);
    expect(candidates.map((c) => c.positionId)).toContain(alicePosId);

    let signalLockHeld!: () => void;
    const lockHeld = new Promise<void>((r) => {
      signalLockHeld = r;
    });
    let releaseHolder!: () => void;
    const holderGate = new Promise<void>((r) => {
      releaseHolder = r;
    });

    // Hold FOR UPDATE on Alice's position, wait until freezeMembership is blocked on that lock,
    // then commit a pending reduce fill inside the holding transaction.
    const holder = sql.begin(async (tx) => {
      await tx`SELECT id FROM trade.positions WHERE id = ${alicePosId} FOR UPDATE`;
      signalLockHeld();
      await holderGate;
      await tx`
        INSERT INTO trade.futures_order_fills (
          fill_key, order_id, market_id, engine_sequence, position_id, qty, price, amount,
          new_filled, new_adverse, new_applied, state, kind,
          realized_pnl, loss_from_margin, loss_from_insurance, loss_unbooked, profit, margin_release,
          pot_out, initial_out, closes_position, fee, fee_waived, fee_role
        ) VALUES (
          ${`${MARKET}:${reduceFill.sequence}:${alicePosId}`}, ${reduceFill.makerOrderId}, ${MARKET},
          ${reduceFill.sequence}, ${alicePosId}, '1', '100', '0',
          '1', '0', '0', 'pending', 'reduce',
          '0', '0', '0', '0', '0', '10',
          '10', '10', true, '0', '0', 'maker'
        )
      `;
    });

    await lockHeld;
    const periodId = `${MARKET}:2026-12-04T00:00:00.000Z`;
    const freezePromise = sqlFundingPeriodStore(sql).freezeMembership(periodId, candidates);

    // Wait deterministically until Postgres reports the freeze query waiting on a lock.
    for (let i = 0; i < 200; i += 1) {
      const waiting = await sql<{ n: string }[]>`
        SELECT count(*)::text AS n FROM pg_locks WHERE NOT granted
      `;
      if (Number(waiting[0]?.n ?? '0') > 0) break;
    }

    releaseHolder();
    await holder;
    const frozen = await freezePromise;
    expect(frozen.map((m) => m.positionId)).not.toContain(alicePosId);
    expect(frozen.map((m) => m.positionId)).toContain(bobPosId);
  });

  it('recovers an unsettled frozen period even after the quote expires, releasing the funding hold on waiting fills', async () => {
    const { alicePosId, bobPosId, reduceFill } = await openAliceLongWithClosingReduceOrder();
    const matched = buildMatched();
    const periodId = `${MARKET}:2026-12-04T08:00:00.000Z`;

    // Run 1 crashes after freezing rate + membership, before ledger posts land.
    const failingLedger = recipePosterOver({
      async post() {
        throw new Error('ledger outage after freeze');
      },
    });
    await expect(
      runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: sqlFundingPositionLoader(sql),
          periods: sqlFundingPeriodStore(sql),
          margins: sqlFundingMarginApplier(sql),
          ledger: failingLedger,
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      ),
    ).rejects.toThrow(/ledger outage after freeze/);

    // While P1 is unsettled, Alice's closing reduce fill waits.
    expect(await matched.settleFillOrWait(reduceFill)).toBe('waiting');

    // Oracle quote has now expired (returns null), yet the next tick recovers and settles P1.
    const recovery = await runFundingTick(
      {
        rates: {
          async quote() {
            return null;
          },
        },
        positions: sqlFundingPositionLoader(sql),
        periods: sqlFundingPeriodStore(sql),
        margins: sqlFundingMarginApplier(sql),
        ledger: recipePosterOver(ledger),
        maxAbsRate: '1',
        now: () => new Date(NOW.getTime() + 60_000),
      },
      MARKET,
    );
    expect(recovery.status).toBe('skipped');
    expect(await sqlFundingPeriodStore(sql).isSettled(periodId)).toBe(true);
    expect(parseAmount((await readPosition(alicePosId)).margin_current)).toBe(await potOf(ALICE, alicePosId));
    expect(await potOf(ALICE, alicePosId)).toBe(A('9'));

    // With P1 settled, the waiting closing reduce fill settles cleanly.
    const retried = await matched.retryWaitingFills(10);
    expect(retried).toEqual({ settled: 1, waiting: 0, failed: [] });
    expect((await readPosition(alicePosId)).status).toBe('closed');
    expect(await potOf(ALICE, alicePosId)).toBe(0n);
    expect(parseAmount((await readPosition(bobPosId)).margin_current)).toBe(await potOf(BOB, bobPosId));
  });

  it('replay after a timed-out post waits POST_IN_FLIGHT_BOUND_SECONDS before skipping a short leg, then settles cleanly', async () => {
    const posA = await seedOpenPosition({
      userId: ALICE,
      side: 'long',
      size: '4',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 2000),
    });
    const posB = await seedOpenPosition({
      userId: BOB,
      side: 'long',
      size: '3',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 1000),
    });
    await seedOpenPosition({
      userId: DAVE,
      side: 'short',
      size: '7',
      entryPrice: '100',
      margin: '100',
      openedAt: new Date(NOW.getTime() - 3000),
    });

    const periodId = `${MARKET}:2026-12-04T16:00:00.000Z`;
    const periods = sqlFundingPeriodStore(sql);

    // Run 1 at t0: A's leg posts, B's leg times out (unknown outcome).
    let timedOutOnce = false;
    const timeoutLedger = recipePosterOver({
      async post(req: PostRequest) {
        if (!timedOutOnce && req.idempotencyKey.includes(posB)) {
          timedOutOnce = true;
          throw new Error('socket timeout');
        }
        return ledger.post(req);
      },
    });
    await expect(
      runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: sqlFundingPositionLoader(sql),
          periods,
          margins: sqlFundingMarginApplier(sql),
          ledger: timeoutLedger,
          maxAbsRate: '1',
          now: () => NOW,
        },
        MARKET,
      ),
    ).rejects.toThrow(/socket timeout/);

    // B's pot is now drained to 2 USDT (< 3 USDT leg).
    await ledger.post(
      recipes.futuresRealizeLoss({
        positionId: posB,
        userId: BOB,
        assetId: USDT,
        fromMargin: A('8'),
        fromInsurance: 0n,
        lossId: 'drain-after-timeout-b',
      }),
    );
    await sql`UPDATE trade.positions SET margin_current = '2' WHERE id = ${posB}`;

    // Run 2 at t0 + 60s (inside POST_IN_FLIGHT_BOUND_SECONDS): must NOT skip B or mark settled yet.
    await expect(
      runFundingTick(
        {
          rates: fixedRate('0.01', periodId),
          positions: sqlFundingPositionLoader(sql),
          periods,
          margins: sqlFundingMarginApplier(sql),
          ledger: recipePosterOver(ledger),
          maxAbsRate: '1',
          now: () => new Date(NOW.getTime() + 60_000),
        },
        MARKET,
      ),
    ).rejects.toThrow(/Insufficient USDT/);
    expect(await periods.isSettled(periodId)).toBe(false);

    // Run 3 past POST_IN_FLIGHT_BOUND_SECONDS: earlier timed-out attempt can no longer land, so B is skipped and period settles.
    const settled = await runFundingTick(
      {
        rates: fixedRate('0.01', periodId),
        positions: sqlFundingPositionLoader(sql),
        periods,
        margins: sqlFundingMarginApplier(sql),
        ledger: recipePosterOver(ledger),
        maxAbsRate: '1',
        now: () => new Date(NOW.getTime() + (POST_IN_FLIGHT_BOUND_SECONDS + 1) * 1000),
      },
      MARKET,
    );
    expect(settled.status).toBe('settled');
    expect(await periods.isSettled(periodId)).toBe(true);
    expect(parseAmount((await readPosition(posA)).margin_current)).toBe(await potOf(ALICE, posA));
    expect(await potOf(ALICE, posA)).toBe(A('6'));
    expect(parseAmount((await readPosition(posB)).margin_current)).toBe(await potOf(BOB, posB));
    expect(await potOf(BOB, posB)).toBe(A('2'));
  });

  it('addIsolatedMargin is allowed while funding is in flight, and margin_current equals pot after both finish', async () => {
    const posA = await seedOpenPosition({
      userId: ALICE,
      side: 'long',
      size: '4',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 2000),
    });
    await seedOpenPosition({
      userId: BOB,
      side: 'short',
      size: '4',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 1000),
    });

    const periodId = `${MARKET}:2026-12-05T00:00:00.000Z`;
    const basePeriods = sqlFundingPeriodStore(sql);
    let addErr: unknown;
    const periods = {
      ...basePeriods,
      async freezeMembership(pid: string, candidates: Parameters<typeof basePeriods.freezeMembership>[1]) {
        const frozen = await basePeriods.freezeMembership(pid, candidates);
        try {
          await buildPositionService().addIsolatedMargin({
            userId: ALICE,
            symbol: SYMBOL,
            positionId: posA,
            amount: A('5'),
            clientAdjustmentId: 'add-during-funding',
          });
        } catch (err) {
          addErr = err;
        }
        return frozen;
      },
    };

    const result = await runFundingTick(
      {
        rates: fixedRate('0.01', periodId),
        positions: sqlFundingPositionLoader(sql),
        periods,
        margins: sqlFundingMarginApplier(sql),
        ledger: recipePosterOver(ledger),
        maxAbsRate: '1',
        now: () => NOW,
      },
      MARKET,
    );

    expect(result.status).toBe('settled');
    expect(addErr).toBeUndefined();
    // 10 + 5 added - 4 funding = 11 USDT in both pot and margin_current.
    expect(await potOf(ALICE, posA)).toBe(A('11'));
    expect(parseAmount((await readPosition(posA)).margin_current)).toBe(A('11'));
  });

  it('a pre-0020 ids-only membership row in listUnsettledForMarket is settled by recovery instead of wedging the market', async () => {
    const posA = await seedOpenPosition({
      userId: ALICE,
      side: 'long',
      size: '1',
      entryPrice: '100',
      margin: '10',
      openedAt: new Date(NOW.getTime() - 2000),
    });
    const legacyPeriod = `${MARKET}:2026-01-01T00:00:00.000Z`;
    await sql`
      INSERT INTO trade.funding_period_membership (period_id, market_id, member_position_ids, member_snapshots)
      VALUES (${legacyPeriod}, ${MARKET}, ${[posA]}::text[], NULL)
    `;

    const result = await runFundingTick(
      {
        rates: {
          async quote() {
            return null;
          },
        },
        positions: sqlFundingPositionLoader(sql),
        periods: sqlFundingPeriodStore(sql),
        margins: sqlFundingMarginApplier(sql),
        ledger: recipePosterOver(ledger),
        maxAbsRate: '1',
        now: () => NOW,
      },
      MARKET,
    );

    expect(result.status).toBe('skipped');
    expect(result.unrecoverablePeriods).toEqual([
      {
        periodId: legacyPeriod,
        marketId: MARKET,
        reason: 'missing_member_snapshots',
        memberPositionIds: [posA],
      },
    ]);
    expect(await sqlFundingPeriodStore(sql).isSettled(legacyPeriod)).toBe(true);
    // Position is no longer held by the legacy unsettled row and closes cleanly.
    const closed = await buildPositionService().close(ALICE, posA);
    expect(closed.status).toBe('closed');
  });

  it('a liquidation-rung reduce fill is not blocked by an unsettled funding period', async () => {
    const { alicePosId, reduceFill } = await openAliceLongWithClosingReduceOrder();
    const rungId = randomUUID();
    await sql`
      INSERT INTO trade.liquidation_rungs (
        rung_id, position_id, liquidation_id, kind, from_size, from_margin, plan, state
      ) VALUES (
        ${rungId}, ${alicePosId}, ${`liq:${alicePosId}`}, 'matched', '1', '10',
        ${sql.json({ kind: 'matched', sizeClosed: '1', orderId: reduceFill.makerOrderId })}, 'planned'
      )
    `;
    await sql`UPDATE trade.futures_orders SET liquidation_rung_id = ${rungId} WHERE id = ${reduceFill.makerOrderId}`;

    // Freeze an unsettled funding period holding Alice's position.
    const periodId = `${MARKET}:2026-12-05T08:00:00.000Z`;
    await sql`
      INSERT INTO trade.funding_period_membership (period_id, market_id, member_position_ids, member_snapshots)
      VALUES (${periodId}, ${MARKET}, ${[alicePosId]}::text[], ${sql.json([])})
    `;

    // Liquidation-rung fill (ownRungId set) settles immediately instead of waiting on funding_in_progress.
    expect(await buildMatched().settleFillOrWait(reduceFill)).toBe('settled');
    expect((await readPosition(alicePosId)).status).toBe('liquidated');
    expect(await potOf(ALICE, alicePosId)).toBe(0n);
  });
});
