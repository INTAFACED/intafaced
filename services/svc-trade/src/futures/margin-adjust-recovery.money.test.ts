/**
 * Isolated margin adjustment recovery on retry and sweep.
 *
 * 1. An add/reduce whose ledger post committed and reply threw finishes on retry from `getTxByKey`
 *    even when post-move balances (available < amount) or a moved mark would now fail pre-post checks.
 * 2. A `setLeverage` whose first post committed, followed by a funding charge, finishes on retry with
 *    the booked amount applied to `margin_current` — no second key, no 409 idempotency conflict.
 * 3. A pending adjustment left after an unanswered or unproved-refused post is finished or released
 *    within `POST_IN_FLIGHT_BOUND_SECONDS` by `reconcilePendingMarginAdjustments` without the trader,
 *    so matched liquidation rungs and ADL are not held indefinitely.
 * 4. A retry decides from `getTxByKey` before any pre-post check can abandon the claim.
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
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  LedgerError,
  MemoryLedger,
  POST_IN_FLIGHT_BOUND_SECONDS,
  formatAmount,
  parseAmount as amt,
  positionCollateralAccount,
  recipes,
  stampPostAttempts,
  userAvailable,
} from '@intafaced/ledger-client';
import { PositionService } from '../controls/test-admission.js';
import { tradeLedgerOver, type TradeLedger } from '../trade-ledger.js';
import { memoryMarkBook } from './mark-source.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { memoryFundingPeriodStore, runFundingTick } from './funding-tick.js';
import { memoryFundingRateBook } from './funding-rate-source.js';
import { sqlFundingPositionLoader } from './position-loaders.js';
import { sqlFundingMarginApplier } from './tick-stores.js';
import { TEST_ADL_RANKING, sqlAdlCandidates } from './adl-pairing.js';
import type { MatchingClient } from '../spot/matching-client.js';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SYMBOL = 'BTC/USDT-PERP';
const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));

describe('margin adjustment recovery on retry and sweep (#12404, Postgres)', () => {
  let stop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let marks: ReturnType<typeof memoryMarkBook>;
  let clock: Date;

  let postRecipeCalls = 0;
  let onNextPostRecipe: ((call: Parameters<TradeLedger['postRecipe']>[0], base: TradeLedger) => Promise<void>) | null = null;
  let getTxByKeyError: Error | null = null;

  const feed = (price: string) => marks.set({ marketId: MARKET, price, quality: 'mid', asOfMs: clock.getTime() });
  const available = async (userId = ALICE) => formatAmount((await ledger.balance(userAvailable(userId, 'USDT'))).amount);
  const pot = async (id: string, userId = ALICE) =>
    formatAmount((await ledger.balance(positionCollateralAccount(userId, 'USDT', id))).amount);

  const deposit = (userId: string, amount: string) =>
    ledger.post(recipes.deposit({ userId, assetId: 'USDT', amount: amt(amount), rail: 'test', railRef: `fund-${randomUUID()}` }));

  const makeLedger = (): TradeLedger => {
    const base = tradeLedgerOver(ledger);
    return Object.assign(Object.create(base) as TradeLedger, {
      getTxByKey: async (key: string) => {
        if (getTxByKeyError) throw getTxByKeyError;
        return base.getTxByKey(key);
      },
      postRecipe: async (call: Parameters<TradeLedger['postRecipe']>[0]) => {
        postRecipeCalls += 1;
        if (onNextPostRecipe) {
          const hook = onNextPostRecipe;
          onNextPostRecipe = null;
          await hook(call, base);
          return undefined as never;
        }
        return base.postRecipe(call);
      },
    });
  };

  const makeMatching = (): MatchingClient =>
    partial<MatchingClient>({
      submit: async (_marketId, req) => ({
        accepted: true,
        sequence: 1,
        fills: [],
        resting: null,
        rejected: null,
        cancellations: [
          {
            orderId: req.orderId,
            accountId: req.accountId,
            remainingQty: req.qty,
            sequence: 1,
            reason: 'ioc_unfilled',
          },
        ],
        triggered: [],
      }),
      cancel: async (_marketId, orderId) => ({ cancelled: true, orderId, sequence: 1, cancellation: null }),
      depth: async () => ({ bids: [], asks: [], sequence: 0 }),
    });

  const makeService = (matchedEnabled = false) =>
    new PositionService(sql, makeLedger(), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus: null,
      now: () => clock,
      matchedOrders: {
        matching: makeMatching(),
        enabled: matchedEnabled,
        priceBand: amt('0.05'),
        lifecycleProof: async () => partial<LifecycleAdmissionProof>({}),
      },
    });

  const positionState = async (id: string) => {
    const [row] = await sql<
      {
        leverage: string | null;
        margin_initial: string;
        margin_current: string;
        margin_adjust_seq: number;
        margin_adjust_request: string | null;
        funding_paid: string;
      }[]
    >`
      SELECT leverage, margin_initial, margin_current, margin_adjust_seq, margin_adjust_request, funding_paid
      FROM trade.positions WHERE id = ${id}
    `;
    return row!;
  };

  beforeAll(async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) {
      const c = await testPostgres('postgres:16-alpine')
        .withDatabase('intafaced_h8a_test')
        .withUsername('intafaced')
        .withPassword('intafaced')
        .start();
      url = c.getConnectionUri();
      stop = async () => {
        await c.stop();
      };
    }
    db = await createTestDatabase({ service: 'trade', url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 30_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets,
               trade.funding_periods, trade.funding_period_membership, trade.funding_period_rates,
               trade.position_funding_applied
      RESTART IDENTITY CASCADE
    `;
    ledger = new MemoryLedger();
    marks = memoryMarkBook();
    clock = new Date('2026-08-08T12:00:00.000Z');
    postRecipeCalls = 0;
    onNextPostRecipe = null;
    getTxByKeyError = null;
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        ${MARKET}, ${SYMBOL}, 'BTC', 'USDT', 'futures',
        '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC perpetual', now()
      )
    `;
  });

  it('addIsolatedMargin whose post committed and reply threw finishes on retry when available is now 0', async () => {
    await deposit(ALICE, '5100');
    feed('50000');
    const service = makeService();
    const pos = await service.open({
      clientOpenId: 'add-tight-balance',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    expect(await available()).toBe('100');

    // First attempt: ledger commits the 100 add, then the reply times out.
    onNextPostRecipe = async (call, base) => {
      await base.postRecipe(call);
      throw new Error('ledger reply timeout');
    };
    const input = {
      userId: ALICE,
      symbol: SYMBOL,
      positionId: pos.id!,
      amount: amt('100'),
      clientAdjustmentId: 'add-100-timeout',
    };
    await expect(service.addIsolatedMargin(input)).rejects.toThrow('ledger reply timeout');
    expect(await available()).toBe('0');
    expect(await pot(pos.id!)).toBe('5100');

    // Retry while available is 0: must finish from getTxByKey instead of throwing insufficient_margin & abandoning.
    const callsBeforeRetry = postRecipeCalls;
    const finished = await service.addIsolatedMargin(input);
    expect(finished.collateral).toBe('5100');
    expect(postRecipeCalls).toBe(callsBeforeRetry); // no second postRecipe call

    const row = await positionState(pos.id!);
    expect(amt(row.margin_current)).toBe(amt('5100'));
    expect(row.margin_adjust_seq).toBe(2);
    expect(row.margin_adjust_request).toBeNull();
    expect(await pot(pos.id!)).toBe('5100');
    expect(await available()).toBe('0');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('reduceIsolatedMargin whose post committed and reply threw finishes on retry even after mark moves into liquidation', async () => {
    await deposit(ALICE, '10000');
    feed('50000');
    const service = makeService();
    const pos = await service.open({
      clientOpenId: 'reduce-moved-mark',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    await service.addIsolatedMargin({
      userId: ALICE,
      symbol: SYMBOL,
      positionId: pos.id!,
      amount: amt('2500'),
      clientAdjustmentId: 'seed-extra-margin',
    });
    expect(await pot(pos.id!)).toBe('7500');

    // Reduce 2500: ledger commits the release (pot -> 5000), then the reply throws.
    onNextPostRecipe = async (call, base) => {
      await base.postRecipe(call);
      throw new Error('ledger reply timeout');
    };
    const input = {
      userId: ALICE,
      symbol: SYMBOL,
      positionId: pos.id!,
      amount: amt('2500'),
      clientAdjustmentId: 'reduce-2500-timeout',
    };
    await expect(service.reduceIsolatedMargin(input)).rejects.toThrow('ledger reply timeout');
    expect(await pot(pos.id!)).toBe('5000');

    // Mark plunges so remaining 5000 margin has negative equity (-1000) and fails wouldBeLiquidatable.
    feed('44000');

    const callsBeforeRetry = postRecipeCalls;
    const finished = await service.reduceIsolatedMargin(input);
    expect(finished.collateral).toBe('5000');
    expect(postRecipeCalls).toBe(callsBeforeRetry);

    const row = await positionState(pos.id!);
    expect(amt(row.margin_current)).toBe(amt('5000'));
    expect(row.margin_adjust_seq).toBe(3);
    expect(row.margin_adjust_request).toBeNull();
    expect(await pot(pos.id!)).toBe('5000');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('setLeverage (add) whose first post committed, followed by a funding charge, finishes on retry with booked delta and no 409', async () => {
    await deposit(ALICE, '20000');
    await deposit(BOB, '20000');
    feed('50000');
    const service = makeService();
    const alice = await service.open({
      clientOpenId: 'lev-funding-alice',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    await service.open({
      clientOpenId: 'lev-funding-bob',
      userId: BOB,
      symbol: SYMBOL,
      side: 'short',
      size: amt('1'),
      leverage: amt('10'),
    });
    expect(await pot(alice.id!)).toBe('5000');

    // Lower leverage 10x -> 5x (target 10000, delta +5000): ledger books +5000 under seq 2, reply times out.
    onNextPostRecipe = async (call, base) => {
      await base.postRecipe(call);
      throw new Error('ledger reply timeout');
    };
    const input = {
      userId: ALICE,
      symbol: SYMBOL,
      positionId: alice.id!,
      leverage: amt('5'),
      clientAdjustmentId: 'lev-to-5x',
    };
    await expect(service.setLeverage(input)).rejects.toThrow('ledger reply timeout');
    expect(await pot(alice.id!)).toBe('10000');

    // Funding charges 0.001 * 50000 = 50 USDT from Alice's pot (10000 -> 9950) and row (5000 -> 4950).
    const rates = memoryFundingRateBook({ now: () => clock.getTime(), policy: { maxAgeMs: 0 } });
    rates.set({
      marketId: MARKET,
      rate: '0.001',
      periodId: `${MARKET}:2026-08-08T12:00:00Z`,
      asOfMs: clock.getTime(),
    });
    const funding = await runFundingTick(
      {
        rates: rates.source(),
        positions: sqlFundingPositionLoader(sql),
        periods: memoryFundingPeriodStore(),
        ledger: tradeLedgerOver(ledger),
        margins: sqlFundingMarginApplier(sql),
        maxAbsRate: '0.05',
        now: () => clock,
      },
      MARKET,
    );
    expect(funding.status).toBe('settled');
    expect(await pot(alice.id!)).toBe('9950');
    expect(amt((await positionState(alice.id!)).margin_current)).toBe(amt('4950'));

    // Retry must finish from the booked +5000 tx: margin_current = 4950 + 5000 = 9950 (matching pot), no 409, no second key.
    const addTxsBefore = ledger.journal().filter((tx) => tx.reason === 'futures.margin.add').length;
    const finished = await service.setLeverage(input);
    expect(finished.leverage).toBe('5');
    expect(finished.initialMargin).toBe('10000');
    expect(finished.collateral).toBe('9950');

    const row = await positionState(alice.id!);
    expect(amt(row.margin_current)).toBe(amt('9950'));
    expect(amt(row.margin_initial)).toBe(amt('10000'));
    expect(row.margin_adjust_seq).toBe(2);
    expect(row.margin_adjust_request).toBeNull();
    expect(await pot(alice.id!)).toBe('9950');
    expect(ledger.journal().filter((tx) => tx.reason === 'futures.margin.add')).toHaveLength(addTxsBefore);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('setLeverage (release) whose first post committed, followed by a funding charge, finishes on retry with booked delta and no 409', async () => {
    await deposit(ALICE, '20000');
    await deposit(BOB, '20000');
    feed('50000');
    const service = makeService();
    const alice = await service.open({
      clientOpenId: 'lev-rel-funding-alice',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('5'),
    });
    await service.open({
      clientOpenId: 'lev-rel-funding-bob',
      userId: BOB,
      symbol: SYMBOL,
      side: 'short',
      size: amt('1'),
      leverage: amt('5'),
    });
    expect(await pot(alice.id!)).toBe('10000');

    // Raise leverage 5x -> 10x (target 5000, release 5000): ledger books release under seq 2, reply times out.
    onNextPostRecipe = async (call, base) => {
      await base.postRecipe(call);
      throw new Error('ledger reply timeout');
    };
    const input = {
      userId: ALICE,
      symbol: SYMBOL,
      positionId: alice.id!,
      leverage: amt('10'),
      clientAdjustmentId: 'lev-to-10x',
    };
    await expect(service.setLeverage(input)).rejects.toThrow('ledger reply timeout');
    expect(await pot(alice.id!)).toBe('5000');

    // Funding charges 50 USDT from Alice's pot (5000 -> 4950) and row (10000 -> 9950).
    const rates = memoryFundingRateBook({ now: () => clock.getTime(), policy: { maxAgeMs: 0 } });
    rates.set({
      marketId: MARKET,
      rate: '0.001',
      periodId: `${MARKET}:2026-08-08T12:00:00Z`,
      asOfMs: clock.getTime(),
    });
    await runFundingTick(
      {
        rates: rates.source(),
        positions: sqlFundingPositionLoader(sql),
        periods: memoryFundingPeriodStore(),
        ledger: tradeLedgerOver(ledger),
        margins: sqlFundingMarginApplier(sql),
        maxAbsRate: '0.05',
        now: () => clock,
      },
      MARKET,
    );
    expect(await pot(alice.id!)).toBe('4950');

    const releaseTxsBefore = ledger.journal().filter((tx) => tx.reason === 'futures.margin.release').length;
    const finished = await service.setLeverage(input);
    expect(finished.leverage).toBe('10');
    expect(finished.initialMargin).toBe('5000');
    expect(finished.collateral).toBe('4950');

    const row = await positionState(alice.id!);
    expect(amt(row.margin_current)).toBe(amt('4950'));
    expect(row.margin_adjust_seq).toBe(2);
    expect(row.margin_adjust_request).toBeNull();
    expect(await pot(alice.id!)).toBe('4950');
    expect(ledger.journal().filter((tx) => tx.reason === 'futures.margin.release')).toHaveLength(releaseTxsBefore);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('reconcilePendingMarginAdjustments finishes a committed pending adjustment without the trader, unblocking liquidation and ADL', async () => {
    await deposit(ALICE, '10000');
    await deposit(BOB, '10000');
    feed('50000');
    const service = makeService();
    const alice = await service.open({
      clientOpenId: 'sweep-booked-alice',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    const bob = await service.open({
      clientOpenId: 'sweep-booked-bob',
      userId: BOB,
      symbol: SYMBOL,
      side: 'short',
      size: amt('1'),
      leverage: amt('10'),
    });

    // Both Alice and Bob have unanswered adds whose ledger posts committed. Neither trader ever retries.
    onNextPostRecipe = async (call, base) => {
      await base.postRecipe(call);
      throw new Error('ledger reply timeout');
    };
    await expect(
      service.addIsolatedMargin({
        userId: ALICE,
        symbol: SYMBOL,
        positionId: alice.id!,
        amount: amt('100'),
        clientAdjustmentId: 'alice-add-lost',
      }),
    ).rejects.toThrow('ledger reply timeout');

    onNextPostRecipe = async (call, base) => {
      await base.postRecipe(call);
      throw new Error('ledger reply timeout');
    };
    await expect(
      service.addIsolatedMargin({
        userId: BOB,
        symbol: SYMBOL,
        positionId: bob.id!,
        amount: amt('100'),
        clientAdjustmentId: 'bob-add-lost',
      }),
    ).rejects.toThrow('ledger reply timeout');

    // While pending: matched liquidation rung on Alice waits on margin_adjustment_in_progress, and ADL skips Bob.
    const rungId = randomUUID();
    const waiting = await service.matchedLiquidation.driveBook({
      rungId,
      liquidationId: `liq:${alice.id!}`,
      positionId: alice.id!,
      sizeClosed: amt('1'),
      closesPosition: true,
      mark: amt('44000'),
    });
    expect(waiting).toMatchObject({ status: 'waiting', code: 'trade.margin_adjustment_in_progress' });

    const candidatesBefore = await sqlAdlCandidates(
      sql,
      TEST_ADL_RANKING,
    )({
      positionId: alice.id!,
      userId: ALICE,
      marketId: MARKET,
      side: 'long',
      uncoveredShortfall: amt('100'),
      size: amt('1'),
    });
    expect(candidatesBefore).toEqual([]);

    // Sweep runs without either trader retrying: finishes both committed adjustments at once.
    const sweep = await service.reconcilePendingMarginAdjustments();
    expect(sweep.errored).toEqual([]);
    expect(sweep.completed).toHaveLength(2);
    expect(sweep.released).toEqual([]);

    expect(await positionState(alice.id!)).toMatchObject({ margin_adjust_seq: 2, margin_adjust_request: null });
    expect(amt((await positionState(alice.id!)).margin_current)).toBe(amt('5100'));
    expect(await positionState(bob.id!)).toMatchObject({ margin_adjust_seq: 2, margin_adjust_request: null });
    expect(amt((await positionState(bob.id!)).margin_current)).toBe(amt('5100'));

    // ADL now sees Bob, and the matched liquidation rung is no longer blocked by margin_adjustment_in_progress.
    const candidatesAfter = await sqlAdlCandidates(
      sql,
      TEST_ADL_RANKING,
    )({
      positionId: alice.id!,
      userId: ALICE,
      marketId: MARKET,
      side: 'long',
      uncoveredShortfall: amt('100'),
      size: amt('1'),
    });
    expect(candidatesAfter.map((c) => c.positionId)).toEqual([bob.id!]);

    const driven = await service.matchedLiquidation.driveBook({
      rungId,
      liquidationId: `liq:${alice.id!}`,
      positionId: alice.id!,
      sizeClosed: amt('1'),
      closesPosition: true,
      mark: amt('44000'),
    });
    expect(driven.status).toBe('done');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('reconcilePendingMarginAdjustments releases an unbooked pending adjustment once POST_IN_FLIGHT_BOUND_SECONDS passes, unblocking liquidation and ADL', async () => {
    await deposit(ALICE, '10000');
    await deposit(BOB, '10000');
    feed('50000');
    const service = makeService();
    const alice = await service.open({
      clientOpenId: 'sweep-unbooked-alice',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    const bob = await service.open({
      clientOpenId: 'sweep-unbooked-bob',
      userId: BOB,
      symbol: SYMBOL,
      side: 'short',
      size: amt('1'),
      leverage: amt('10'),
    });

    // Alice: unanswered transport error (nothing booked).
    onNextPostRecipe = async () => {
      throw new Error('socket hang up');
    };
    await expect(
      service.addIsolatedMargin({
        userId: ALICE,
        symbol: SYMBOL,
        positionId: alice.id!,
        amount: amt('100'),
        clientAdjustmentId: 'alice-unbooked-timeout',
      }),
    ).rejects.toThrow('socket hang up');

    // Bob: retried ledger refusal (attempts=2 does not prove attempt 1 never booked).
    onNextPostRecipe = async () => {
      const err = new LedgerError('frozen', 'ledger.frozen');
      stampPostAttempts(err, 2);
      throw err;
    };
    await expect(
      service.addIsolatedMargin({
        userId: BOB,
        symbol: SYMBOL,
        positionId: bob.id!,
        amount: amt('100'),
        clientAdjustmentId: 'bob-retried-refusal',
      }),
    ).rejects.toThrow('frozen');

    // Within POST_IN_FLIGHT_BOUND_SECONDS: sweep keeps both pending (never releases while in flight).
    clock = new Date(clock.getTime() + (POST_IN_FLIGHT_BOUND_SECONDS - 30) * 1000);
    const early = await service.reconcilePendingMarginAdjustments();
    expect(early.released).toEqual([]);
    expect(early.completed).toEqual([]);
    expect(early.stillPending).toHaveLength(2);
    expect((await positionState(alice.id!)).margin_adjust_request).toBe('alice-unbooked-timeout');
    expect((await positionState(bob.id!)).margin_adjust_request).toBe('bob-retried-refusal');

    // Past POST_IN_FLIGHT_BOUND_SECONDS: sweep releases both without the traders retrying.
    clock = new Date(clock.getTime() + 60 * 1000);
    const pastBound = await service.reconcilePendingMarginAdjustments();
    expect(pastBound.errored).toEqual([]);
    expect(pastBound.released).toHaveLength(2);
    expect(pastBound.stillPending).toEqual([]);

    expect(await positionState(alice.id!)).toMatchObject({ margin_adjust_seq: 1, margin_adjust_request: null });
    expect(amt((await positionState(alice.id!)).margin_current)).toBe(amt('5000'));
    expect(await positionState(bob.id!)).toMatchObject({ margin_adjust_seq: 1, margin_adjust_request: null });
    expect(amt((await positionState(bob.id!)).margin_current)).toBe(amt('5000'));

    // ADL and matched liquidation rung are unblocked.
    const candidates = await sqlAdlCandidates(
      sql,
      TEST_ADL_RANKING,
    )({
      positionId: alice.id!,
      userId: ALICE,
      marketId: MARKET,
      side: 'long',
      uncoveredShortfall: amt('100'),
      size: amt('1'),
    });
    expect(candidates.map((c) => c.positionId)).toEqual([bob.id!]);

    const driven = await service.matchedLiquidation.driveBook({
      rungId: randomUUID(),
      liquidationId: `liq:${alice.id!}`,
      positionId: alice.id!,
      sizeClosed: amt('1'),
      closesPosition: true,
      mark: amt('44000'),
    });
    expect(driven.status).toBe('done');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('a single-attempt definite ledger refusal releases the pending adjustment immediately', async () => {
    await deposit(ALICE, '10000');
    feed('50000');
    const service = makeService();
    const alice = await service.open({
      clientOpenId: 'single-attempt-refusal',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });

    onNextPostRecipe = async () => {
      const err = new LedgerError('posting frozen', 'ledger.frozen');
      stampPostAttempts(err, 1);
      throw err;
    };
    await expect(
      service.addIsolatedMargin({
        userId: ALICE,
        symbol: SYMBOL,
        positionId: alice.id!,
        amount: amt('100'),
        clientAdjustmentId: 'add-frozen-once',
      }),
    ).rejects.toThrow('posting frozen');

    expect(await positionState(alice.id!)).toMatchObject({ margin_adjust_seq: 1, margin_adjust_request: null });
    const pendingRows = await sql`SELECT 1 FROM trade.position_margin_adjustments WHERE position_id = ${alice.id!}`;
    expect(pendingRows).toHaveLength(0);
  });

  it('a retry when getTxByKey fails keeps the pending adjustment instead of abandoning it', async () => {
    await deposit(ALICE, '5100');
    feed('50000');
    const service = makeService();
    const alice = await service.open({
      clientOpenId: 'lookup-error-keeps-claim',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });

    onNextPostRecipe = async (call, base) => {
      await base.postRecipe(call);
      throw new Error('ledger reply timeout');
    };
    const input = {
      userId: ALICE,
      symbol: SYMBOL,
      positionId: alice.id!,
      amount: amt('100'),
      clientAdjustmentId: 'add-lookup-outage',
    };
    await expect(service.addIsolatedMargin(input)).rejects.toThrow('ledger reply timeout');

    // Retry while ledger read is down: must throw and keep margin_adjust_request set (never abandon).
    getTxByKeyError = new Error('ledger getTxByKey unavailable');
    await expect(service.addIsolatedMargin(input)).rejects.toThrow('ledger getTxByKey unavailable');
    expect((await positionState(alice.id!)).margin_adjust_request).toBe('add-lookup-outage');

    // Once ledger read recovers, retry finishes cleanly.
    getTxByKeyError = null;
    const finished = await service.addIsolatedMargin(input);
    expect(finished.collateral).toBe('5100');
    expect(await positionState(alice.id!)).toMatchObject({ margin_adjust_seq: 2, margin_adjust_request: null });
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('setLeverage whose first post timed out unbooked, followed by funding, re-posts the same planned delta on retry', async () => {
    await deposit(ALICE, '20000');
    await deposit(BOB, '20000');
    feed('50000');
    const service = makeService();
    const alice = await service.open({
      clientOpenId: 'lev-unbooked-funding-alice',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    await service.open({
      clientOpenId: 'lev-unbooked-funding-bob',
      userId: BOB,
      symbol: SYMBOL,
      side: 'short',
      size: amt('1'),
      leverage: amt('10'),
    });

    // First attempt times out before reaching the ledger (nothing booked yet, planned_delta = +5000).
    onNextPostRecipe = async () => {
      throw new Error('network timeout before commit');
    };
    const input = {
      userId: ALICE,
      symbol: SYMBOL,
      positionId: alice.id!,
      leverage: amt('5'),
      clientAdjustmentId: 'lev-unbooked-5x',
    };
    await expect(service.setLeverage(input)).rejects.toThrow('network timeout before commit');

    // Funding charges 50 USDT (pot 5000 -> 4950, row margin_current 5000 -> 4950).
    const rates = memoryFundingRateBook({ now: () => clock.getTime(), policy: { maxAgeMs: 0 } });
    rates.set({
      marketId: MARKET,
      rate: '0.001',
      periodId: `${MARKET}:2026-08-08T12:00:00Z`,
      asOfMs: clock.getTime(),
    });
    await runFundingTick(
      {
        rates: rates.source(),
        positions: sqlFundingPositionLoader(sql),
        periods: memoryFundingPeriodStore(),
        ledger: tradeLedgerOver(ledger),
        margins: sqlFundingMarginApplier(sql),
        maxAbsRate: '0.05',
        now: () => clock,
      },
      MARKET,
    );

    // Retry posts the original planned delta (+5000, not 5050), so even if attempt 1 was in flight both match.
    const finished = await service.setLeverage(input);
    expect(finished.leverage).toBe('5');
    expect(finished.initialMargin).toBe('10000');
    expect(finished.collateral).toBe('9950');

    const [addTx] = ledger.journal().filter((tx) => tx.reason === 'futures.margin.add');
    expect(addTx?.idempotencyKey).toBe(`futures.margin.add:${alice.id!}:2`);
    expect(addTx?.entries.find((e) => e.direction === 'debit')?.amount).toBe(amt('5000'));
    expect(await pot(alice.id!)).toBe('9950');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('a retry of an unbooked pending adjustment whose pre-post check fails inside the in-flight bound does not abandon it', async () => {
    await deposit(ALICE, '5100');
    feed('50000');
    const service = makeService();
    const alice = await service.open({
      clientOpenId: 'unbooked-retry-keeps-claim',
      userId: ALICE,
      symbol: SYMBOL,
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });

    onNextPostRecipe = async () => {
      throw new Error('socket hang up');
    };
    const input = {
      userId: ALICE,
      symbol: SYMBOL,
      positionId: alice.id!,
      amount: amt('100'),
      clientAdjustmentId: 'add-inflight-hold',
    };
    await expect(service.addIsolatedMargin(input)).rejects.toThrow('socket hang up');

    // Available drops to 0 before retry while attempt 1 may still be in flight.
    await ledger.post(
      recipes.futuresMarginLock({
        positionId: `other-${randomUUID()}`,
        userId: ALICE,
        assetId: 'USDT',
        amount: amt('100'),
      }),
    );

    // Retry fails insufficient margin, but MUST NOT abandon within POST_IN_FLIGHT_BOUND_SECONDS.
    await expect(service.addIsolatedMargin(input)).rejects.toMatchObject({ code: 'trade.insufficient_margin' });
    expect((await positionState(alice.id!)).margin_adjust_request).toBe('add-inflight-hold');

    // Once POST_IN_FLIGHT_BOUND_SECONDS has passed, retry (or sweep) may safely abandon when absent.
    clock = new Date(clock.getTime() + (POST_IN_FLIGHT_BOUND_SECONDS + 10) * 1000);
    await expect(service.addIsolatedMargin(input)).rejects.toMatchObject({ code: 'trade.insufficient_margin' });
    expect((await positionState(alice.id!)).margin_adjust_request).toBeNull();
  });
});
