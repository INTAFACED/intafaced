import { PositionService } from '../controls/test-admission.js';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryLedger, formatAmount, parseAmount as amt, positionCollateralAccount, recipes, userAvailable, futuresLossSink, InsufficientFundsError, stampPostAttempts, type MemoryLedgerBook } from '@intafaced/ledger-client';
import { MemoryEventBus } from '@intafaced/events';
import { memoryMarkBook } from './mark-source.js';
import { markSourceFromDepth } from './mark-from-depth.js';
import { runLiquidationTick, memoryLiquidationAttemptStore } from './liquidation-tick.js';
import { sqlLiquidationPositionLoader } from './position-loaders.js';
import { sqlPositionCloser, sqlPositionReducer } from './tick-stores.js';
import { sqlAcceptedMarkStore } from './accepted-mark.js';
import type { EngineDepth } from '../spot/matching-client.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import { CLEARING_POT_SHORT, listPayoutsForUser, payOrOweProfit, pendingPayoutTotals, runPayoutTick } from './futures-payouts.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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
      `H8a: svc-trade position-service is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

const POT_LOSER = '99999999-9999-4999-8999-999999999999';

async function fundClearingPot(
  ledger: Pick<MemoryLedgerBook, 'post'>,
  input: { loserUserId: string; assetId: string; amount: bigint; seedId: string },
): Promise<void> {
  const positionId = `loser-${input.seedId}`;
  const { loserUserId: userId, assetId, amount } = input;
  await ledger.post(recipes.deposit({ userId, assetId, amount, rail: 'test', railRef: `clearing-pot-${input.seedId}` }));
  await ledger.post(recipes.futuresMarginLock({ positionId, userId, assetId, amount }));
  await ledger.post(
    recipes.futuresRealizeLoss({
      positionId,
      userId,
      assetId,
      fromMargin: amount,
      fromInsurance: 0n,
      lossId: `clearing-pot-${input.seedId}`,
    }),
  );
}

describe('svc-trade position-service (H8a PG-hard)', () => {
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
  let positions: PositionService;
  let marks: ReturnType<typeof memoryMarkBook>;

  const NOW = new Date('2026-08-06T12:00:00.000Z');
  const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  function feed(price: string, quality: 'index' | 'mid' | 'last' = 'mid', at: Date = NOW) {
    marks.set({ marketId: MARKET, price, quality, asOfMs: at.getTime() });
  }

  const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));

  function build() {
    return new PositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
  }

  async function fundProfitSource(amount: string) {
    const seedId = `pot-seed-${randomUUID()}`;
    await fundClearingPot(ledger, { loserUserId: POT_LOSER, assetId: 'USDT', amount: amt(amount), seedId: seedId });
  }

  const profitPot = () => futuresLossSink('USDT');

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets, trade.futures_payouts RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-trade');
    marks = memoryMarkBook();
    positions = build();
    await sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        'BTC/USDT-PERP',
        'BTC',
        'USDT',
        'futures',
        '0.01',
        '0.0001',
        '0.0001',
        '1',
        10,
        20,
        'active',
        'BTC perpetual',
        now()
      )
    `;
    await ledger.post(
      recipes.deposit({
        userId: ALICE,
        assetId: 'USDT',
        amount: amt('100000'),
        rail: 'test',
        railRef: `fund-${Math.random()}`,
      }),
    );
  });

  it('open prices from the feed, locks margin, and listOpen returns the row', async () => {
    feed('50000');
    const pos = await positions.open({
      clientOpenId: 't-open-position-service.test-1',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    expect(pos.side).toBe('long');
    expect(pos.contracts).toBe('1');
    expect(pos.entryPrice).toBe('50000');
    expect(pos.initialMargin).toBe('5000');
    expect(formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount)).toBe('95000');
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('5000');

    const listed = await positions.listOpen(ALICE);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.id).toBe(pos.id);

    const got = await positions.get(ALICE, pos.id!);
    expect(got.id).toBe(pos.id);
    expect(got.entryPrice).toBe('50000');
    expect(got.markPrice).toBe('50000');
  });




  it('listClosed returns settled rows and stays empty for another user', async () => {
    feed('40000');
    const pos = await positions.open({
      clientOpenId: 't-list-closed-position',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'short',
      size: amt('0.5'),
      leverage: amt('5'),
    });
    expect(await positions.listClosed(ALICE, { limit: 100 })).toEqual([]);
    await positions.close(ALICE, pos.id!);
    expect(await positions.listOpen(ALICE)).toEqual([]);
    const closed = await positions.listClosed(ALICE, { limit: 100 });
    expect(closed).toHaveLength(1);
    expect(closed[0]!.id).toBe(pos.id);
    expect(closed[0]!.status).toBe('closed');
    expect(closed[0]!.markPrice).toBe('40000');
    expect(await positions.listClosed(BOB, { limit: 100 })).toEqual([]);
  });



  it('publishes positionUpdated on open and close (F4 private WS feed)', async () => {
    feed('50000');
    const seen: Array<{ status: string; side: string }> = [];
    const payloads: Array<Record<string, unknown>> = [];
    await bus.subscribe(
      'positionUpdated',
      async (payload) => {
        seen.push({ status: payload.status, side: payload.side });
        payloads.push({ ...payload });
      },
      { durable: 'test-position-updated' },
    );
    const pos = await positions.open({
      clientOpenId: 't-open-position-service.test-3',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    await positions.close(ALICE, pos.id!);
    expect(seen).toEqual([
      { status: 'open', side: 'long' },
      { status: 'closed', side: 'long' },
    ]);
    for (const payload of payloads) {
      expect(payload.unrealizedPnl).toBeNull();
      expect(payload).not.toHaveProperty('nextFundingTimestamp');
    }
    expect(bus.emitted('positionUpdated')).toHaveLength(2);
  });















  it('pays an owed profit exactly once when the clearing pot fills, under the close key', async () => {
    feed('50000');
    const pos = await positions.open({
      clientOpenId: 't-open-position-service.test-14b',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    feed('51000');
    await positions.close(ALICE, pos.id!);
    const afterClose = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;

    await fundProfitSource('999');
    expect(await runPayoutTick({ sql, ledger: tradeLedgerOver(ledger) })).toMatchObject({ paid: [], errored: [] });
    expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(afterClose);

    await fundProfitSource('1');
    const [row] = await listPayoutsForUser(sql, ALICE);
    const posts = vi.spyOn(ledger, 'post');
    expect(await runPayoutTick({ sql, ledger: tradeLedgerOver(ledger) })).toEqual({ paid: [row!.profitId], stillPending: [], errored: [] });
    expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount - afterClose).toBe(amt('1000'));
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('0');

    expect(await runPayoutTick({ sql, ledger: tradeLedgerOver(ledger) })).toEqual({ paid: [], stillPending: [], errored: [] });
    const profitPosts = posts.mock.calls.map(([req]) => req).filter((req) => req.reason === 'futures.profit.realized');
    expect(profitPosts).toHaveLength(1);
    expect(profitPosts[0]!.idempotencyKey).toBe(`futures.profit:${row!.profitId}`);
    expect((await listPayoutsForUser(sql, ALICE))[0]).toMatchObject({ state: 'paid', refusalCode: null });
    expect(await pendingPayoutTotals(sql)).toEqual([]);
  });

  it('a concurrent runPayoutTick skips a payout whose payOrOweProfit post is already in flight', async () => {
    feed('50000');
    const pos = await positions.open({
      clientOpenId: 't-open-payout-race',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    await fundProfitSource('500');
    let profitPosts = 0;
    let tickResult: Awaited<ReturnType<typeof runPayoutTick>> | null = null;
    const racingClient: MemoryLedgerBook = {
      ...ledger,
      balance: (ref) => ledger.balance(ref),
      balances: (t, id) => ledger.balances(t, id),
      getTx: (id) => ledger.getTx(id),
      getTxByKey: (k) => ledger.getTxByKey(k),
      post: async (req) => {
        if (req.reason === 'futures.profit.realized') {
          profitPosts += 1;
          if (profitPosts === 1) {
            tickResult = await runPayoutTick({ sql, ledger: racingLedger });
          }
        }
        return ledger.post(req);
      },
    };
    const racingLedger = tradeLedgerOver(racingClient);

    const state = await payOrOweProfit({
      tx: sql,
      ledger: racingLedger,
      profitId: `race:${pos.id!}`,
      positionId: pos.id!,
      userId: ALICE,
      assetId: 'USDT',
      amount: amt('500'),
    });
    expect(state).toBe('paid');
    expect(tickResult).toEqual({ paid: [], stillPending: [], errored: [] });
    expect(profitPosts).toBe(1);
    expect(await pendingPayoutTotals(sql)).toEqual([]);
    expect((await listPayoutsForUser(sql, ALICE))[0]).toMatchObject({ state: 'paid', amount: '500' });
  });


  it('turns a ledger insufficient-funds answer on the profit leg into an owed profit', async () => {
    feed('50000');
    await fundProfitSource('1000');
    const racing = new Proxy(ledger, {
      get(target, prop, receiver) {
        if (prop === 'post') {
          return async (req: Parameters<MemoryLedgerBook['post']>[0]) => {
            if (req.reason === 'futures.profit.realized') {
              const err = new InsufficientFundsError(formatAccountRef(profitPot()), 'USDT', '1000', '0');
              stampPostAttempts(err, 1);
              throw err;
            }
            return target.post(req);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const service = new PositionService(sql, tradeLedgerOver(racing), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
    const pos = await service.open({
      clientOpenId: 't-open-position-service.test-14c',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    feed('51000');
    expect((await service.close(ALICE, pos.id!)).status).toBe('closed');
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('1000');
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('0');
    expect((await listPayoutsForUser(sql, ALICE))[0]).toMatchObject({ state: 'pending', refusalCode: CLEARING_POT_SHORT });

    expect((await runPayoutTick({ sql, ledger: tradeLedgerOver(ledger) })).paid).toHaveLength(1);
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('0');
  });

  it('a retried profit refused after its earlier attempt booked: never owed, and a later try finds it paid', async () => {
    feed('50000');
    const pos = await positions.open({
      clientOpenId: 't-open-payout-retried',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    await fundProfitSource('500');
    let lostReply = true;
    const retrying = new Proxy(ledger, {
      get(target, prop, receiver) {
        if (prop === 'post') {
          return async (req: Parameters<MemoryLedgerBook['post']>[0]) => {
            const tx = await target.post(req);
            if (!(lostReply && req.reason === 'futures.profit.realized')) return tx;
            lostReply = false;
            const err = new InsufficientFundsError(formatAccountRef(profitPot()), 'USDT', '500', '0');
            stampPostAttempts(err, 2);
            throw err;
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const owe = (l: MemoryLedgerBook) =>
      payOrOweProfit({
        tx: sql,
        ledger: tradeLedgerOver(l),
        profitId: `retried:${pos.id!}`,
        positionId: pos.id!,
        userId: ALICE,
        assetId: 'USDT',
        amount: amt('500'),
      });
    await expect(owe(retrying)).rejects.toMatchObject({ code: 'ledger.insufficient_funds' });
    expect(await listPayoutsForUser(sql, ALICE)).toMatchObject([{ state: 'pending' }]);

    lostReply = true;
    const tick = await runPayoutTick({ sql, ledger: tradeLedgerOver(retrying) });
    expect(tick.stillPending).toEqual([]);
    expect(tick.errored).toHaveLength(1);
    expect(await runPayoutTick({ sql, ledger: tradeLedgerOver(ledger) })).toMatchObject({ paid: [`retried:${pos.id!}`] });
    expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('0');
    expect(ledger.journal().filter((tx) => tx.reason === 'futures.profit.realized')).toHaveLength(1);
    expect(await pendingPayoutTotals(sql)).toEqual([]);
  });









  function withoutProfitSource() {
    return new PositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: null,
      bus,
      now: () => NOW,
    });
  }


  function withoutMaxLeverage() {
    return new PositionService(sql, tradeLedgerOver(ledger), {
      marks: marks.source(),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      bus,
      now: () => NOW,
    });
  }









  function onDepth(readDepth: () => Promise<EngineDepth | null>) {
    return new PositionService(sql, tradeLedgerOver(ledger), {
      marks: markSourceFromDepth(async () => {
        const book = await readDepth();
        if (!book) return null;
        return { ...book, observedAt: NOW };
      }),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
  }




  function tick() {
    return runLiquidationTick({
      marks: marks.source(),
      positions: sqlLiquidationPositionLoader(sql),
      closer: sqlPositionCloser(sql, null),
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: sqlAcceptedMarkStore(sql),
      ledger: tradeLedgerOver(ledger),
      now: () => NOW,
      ladder: {
        depth: {
          async depthNotional() {
            return amt('1000000');
          },
        },
        reducer: sqlPositionReducer(sql),
        policy: {
          tiers: [{ uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 600 }],
          marginCallBps: 12_000,
          targetBps: 15_000,
          maxTrancheBps: 10_000,
        },
      },
    });
  }

  async function marginal() {
    feed('100');
    return positions.open({
      clientOpenId: 't-open-position-service.test-32',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('10'),
      leverage: amt('10'),
    });
  }

  it('the tick liquidates on a mark inside the breaker (the control)', async () => {
    const pos = await marginal();
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('100');

    feed('95');
    const result = await tick();
    expect(result.liquidated).toBe(0);
    expect(result.partial).toBe(1);
    expect(result.items[0]!.outcome).toBe('partially_liquidated');
    expect(result.items[0]!.reason).toBe('ladder_partial');
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('79.239766081871345025');
    expect(formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount)).toBe('99900');
    const open = await positions.listOpen(ALICE);
    expect(open).toHaveLength(1);
    expect(open[0]!.contracts).toBe('5.847953216374269005');
  });







  it('re-leverage moves the isolated margin through futures.margin.add and futures.margin.release', async () => {
    feed('50000');
    const pos = await positions.open({
      clientOpenId: 't-set-leverage-add-release',
      userId: ALICE,
      symbol: 'BTC/USDT-PERP',
      side: 'long',
      size: amt('1'),
      leverage: amt('10'),
    });
    const moves = () => ledger.journal().filter((tx) => tx.reason === 'futures.margin.add' || tx.reason === 'futures.margin.release');
    await positions.setLeverage({ userId: ALICE, symbol: 'BTC/USDT-PERP', positionId: pos.id!, leverage: amt('5') });
    expect(moves().map((tx) => tx.reason)).toEqual(['futures.margin.add']);
    const back = await positions.setLeverage({ userId: ALICE, symbol: 'BTC/USDT-PERP', positionId: pos.id!, leverage: amt('10') });
    expect(back.collateral).toBe('5000');
    expect(moves().map((tx) => tx.reason)).toEqual(['futures.margin.add', 'futures.margin.release']);
    expect(formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount)).toBe('95000');
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('5000');
  });




















});
