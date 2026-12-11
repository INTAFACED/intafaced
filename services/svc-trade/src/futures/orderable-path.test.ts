import { TradeService, PositionService } from '../controls/test-admission.js';
/**
 * THE FUTURES ORDER PATH — REFUSED WHEN OFF, REAL WHEN ON, AND STILL NOT A
 * SELF-DEALING MACHINE.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS AT ALL
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `assertTradable` refused every non-spot market on the order path, so a futures
 * book could not be filled by anyone and was always empty.
 * `futures/mark-from-depth.ts` named that in its own header and was blunt about
 * what it was: **"a different file's accident, not a control"**, and it named the
 * change that would cash the accident in — "the change that makes futures markets
 * orderable turns this into self-dealing with two dust orders, no capital at risk,
 * and no further code needed."
 *
 * This is that change. So the burden is not "does a futures order work" — it is
 * proving that the thing the old refusal was accidentally protecting is now
 * protected on purpose. That is the third describe block below, and it is the
 * reason this file is not three assertions in `trade-service.test.ts`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AND THEN BLOCK 3 TURNED OUT TO BE MEASURING THE WRONG VARIABLE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Block 3 proves a book of FEMTO-CENTS mints no payout, and its control proved
 * that a book of 22,000 USDT does. Both were true. Neither asked the question
 * that mattered, which is not "is this book worth something" but **"is it worth
 * something NEXT TO THE POSITION IT IS PRICING"** — and between those two
 * numbers sat a working extraction: 240 USDT of resting quotes and 10 USDT of
 * margin, out with **190,000 USDT** of the profit pot.
 *
 * The control was the worse half of the pair. Titled "THE CONTROL, and it is not
 * optional", it rested two makers, let a third party take 2,000 USDT out of the
 * pot, and asserted that as CORRECT — with nothing in it establishing why that
 * book was good enough, nothing asking whether the three parties were the same
 * person, and no variable it varied. It would have passed identically had the
 * gate been checking nothing at all, which is precisely what a control must not
 * do. It is rewritten below to state the ratio that makes it legitimate, and
 * blocks 4 and 5 are the two properties nothing in this file was measuring:
 *
 *   · **4** — a mark must be backed by depth PROPORTIONAL to the position it
 *     pays out on. Same prices, same parties, same move; the resting size is the
 *     only thing that varies, once below the requirement and once above.
 *   · **5** — leverage has a ceiling. There was none: `grep -rn "MAX_LEVERAGE"`
 *     returned nothing and `numeric(8, 2)` was the only limit at 999,999.99x.
 *
 * Neither half is sufficient alone, and the two revert proofs in those blocks
 * are separate for that reason.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE BOOK IS DERIVED FROM `trade.orders` AND NOT SET BY HAND
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `StubMatching.depth()` returns whatever a test assigns to `.bids` / `.asks`,
 * and every existing mark test uses that or an inline `async () => book`. Those
 * are the right tool for testing the mark ARITHMETIC, and they were the tool used
 * when the size-blind mid was found and fixed.
 *
 * They are the wrong tool here, because a hand-set book proves nothing about
 * reachability: it would pass identically on `main`, where no order can reach a
 * futures book at all. `bookFromOrders` reads `trade.orders` — the rows the real
 * `placeOrder` wrote after the real `assertTradable`, `assertQty`, `assertPrice`,
 * `assertNotional` and the real ledger hold — and turns them into depth. So the
 * dust in the third block got there the way an attacker would have to put it
 * there, and a market floor that refused it would show up as a red test rather
 * than as a quietly passing one.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run `createTestDatabase`, not shared table mutations).
 * Local without that env starts Testcontainers `postgres:16-alpine`. Docker/PG
 * down is a failed suite, not a green skip.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import {
  MemoryLedger,
  formatAmount,
  houseFees,
  parseAmount as amt,
  positionCollateralAccount,
  recipes,
  userAvailable,
  futuresLossSink,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { type ListMarketInput } from '../spot/trade-service.js';
import { parseFeeScheduleJson } from '../spot/fee-schedule.js';
import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from '../spot/testing.js';

const ZERO_FEE_SCHEDULE = parseFeeScheduleJson(
  JSON.stringify({
    published: true,
    version: 'test-zero',
    makerBps: '0',
    takerBps: '0',
    perpetual: { makerBps: '0', takerBps: '0' },
  }),
);
import { TradeError, type Market } from '../spot/types.js';

import {
  DEFAULT_MIN_BEST_LEVEL_NOTIONAL,
  bestFromDepth,
  depthRequirement,
  markSourceFromDepth,
  requiredBestLevelSize,
} from './mark-from-depth.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE, TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
import type { EngineDepth } from '../spot/matching-client.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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
      `H8a: svc-trade orderable-path is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CAROL = '33333333-3333-4333-8333-333333333333';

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

describe('futures orderable path', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let matching: StubMatching;
  let perks: StubPerks;
  let tradeOff: TradeService;
  let tradeOn: TradeService;
  let perp: Market;
  let spot: Market;

  const NOW = new Date('2026-08-06T12:00:00.000Z');

  const DUST_QTY = '0.0000000000000001';

  function listing(over: Partial<ListMarketInput> = {}): ListMarketInput {
    return {
      symbol: 'BTC/USDT-PERP',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      kind: 'futures',
      tickSize: amt('0.01'),
      lotSize: amt(DUST_QTY),
      minQty: amt(DUST_QTY),
      maxQty: null,
      minNotional: amt(DUST_QTY),
      makerBps: 0,
      takerBps: 0,
      ...over,
    };
  }

  async function fund(userId: string, assetId: string, amount: string) {
    await ledger.post(
      recipes.deposit({ userId, assetId, amount: amt(amount), rail: 'test', railRef: `${userId}:${assetId}:${amount}:${randomUUID()}` }),
    );
  }

  const avail = async (userId: string, assetId: string) => formatAmount((await ledger.balance(userAvailable(userId, assetId))).amount);
  const fees = async (assetId: string) => formatAmount((await ledger.balance(houseFees('trade', assetId))).amount);

  async function bookFromOrders(marketId: string): Promise<EngineDepth> {
    const rows = await sql<Array<{ side: string; price: string; remaining: string }>>`
      SELECT side, price::text AS price, (qty - filled_qty)::text AS remaining
        FROM trade.orders
       WHERE market_id = ${marketId}
         AND status IN ('open', 'pending')
         AND price IS NOT NULL
         AND qty > filled_qty
    `;

    const level = (want: string, dir: 1 | -1) => {
      const byPrice = new Map<string, bigint>();
      for (const r of rows.filter((r2) => r2.side === want)) {
        byPrice.set(r.price, (byPrice.get(r.price) ?? 0n) + amt(r.remaining));
      }
      return [...byPrice.entries()]
        .sort(([a], [b]) => (amt(a) < amt(b) ? -dir : amt(a) > amt(b) ? dir : 0))
        .map(([price, qty]) => [formatAmount(amt(price)), formatAmount(qty)] as readonly [string, string]);
    };

    return { bids: level('buy', 1), asks: level('sell', -1), sequence: rows.length };
  }

  async function rest(service: TradeService, userId: string, market: Market, side: 'buy' | 'sell', qty: string, price: string) {
    return service.placeOrder(principalFor(userId), {
      marketId: market.id,
      side,
      type: 'limit',
      qty: amt(qty),
      price: amt(price),
      clientOrderId: randomUUID(),
    });
  }

  const PROFIT_SOURCE = formatAccountRef(recipeProfitFundingAccount('USDT'));
  const profitPot = () => futuresLossSink('USDT');

  async function fundProfitSource(amount: string) {
    const seedId = `pot-seed-${randomUUID()}`;
    await fundClearingPot(ledger, { loserUserId: POT_LOSER, assetId: 'USDT', amount: amt(amount), seedId: seedId });
  }

  function positionsOnOrderBook(marketId: string) {
    return new PositionService(sql, tradeLedgerOver(ledger), {
      marks: markSourceFromDepth(async (id) => {
        if (id !== marketId) return null;
        const book = await bookFromOrders(marketId);
        return { ...book, observedAt: NOW };
      }),
      profitSource: profitSourceFromConfig(PROFIT_SOURCE),
      maxLeverage: TEST_MAX_LEVERAGE_AMOUNT,
      bus,
      now: () => NOW,
    });
  }

  async function fundInsurance(amount: string) {
    const seed = amt(amount);
    const topupId = `ins-seed-${randomUUID()}`;
    await ledger.post(recipes.deposit({ userId: CAROL, assetId: 'USDT', amount: seed, rail: 'test', railRef: `ins-${topupId}` }));
    await ledger.post(
      recipes.feeCharge({
        chargeId: topupId,
        userId: CAROL,
        module: 'trade',
        mode: 'asset',
        assetId: 'USDT',
        amount: seed,
      }),
    );
    await ledger.post(recipes.futuresInsuranceTopup({ topupId, assetId: 'USDT', amount: seed }));
  }

  beforeEach(async () => {
    await sql`TRUNCATE trade.positions, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-trade');
    matching = new StubMatching();
    perks = new StubPerks();

    tradeOff = new TradeService(sql, tradeLedgerOver(ledger), matching, perks, bus, {
      feeSchedule: ZERO_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      futuresEnabled: false,
    });
    tradeOn = new TradeService(sql, tradeLedgerOver(ledger), matching, perks, bus, {
      feeSchedule: ZERO_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      futuresEnabled: true,
      convertEnabled: true,
      convertSpreadBps: 25,
      convertQuoteTtlMs: 60_000,
      botVerification: { mode: 'off' },
    });

    await fundInsurance('1');
    perp = await tradeOff.listMarket(listing());
    spot = await tradeOff.listMarket(
      listing({ symbol: 'BTC/USDT', kind: 'spot', lotSize: amt('0.0001'), minQty: amt('0.0001'), minNotional: amt('1') }),
    );
    expect(perp.kind).toBe('futures');
    expect(spot.kind).toBe('spot');
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('flag off — the default every deployment ships with', () => {
    it('refuses a futures order with trade.futures_disabled, and moves no money', async () => {
      await fund(ALICE, 'USDT', '1000');
      const before = await avail(ALICE, 'USDT');

      let code: string | null = null;
      try {
        await rest(tradeOff, ALICE, perp, 'buy', '0.001', '2000');
      } catch (err) {
        code = (err as TradeError).code;
      }

      expect(code).toBe('trade.futures_disabled');
      expect(code).not.toBe('trade.market_kind_unsupported');

      expect(await avail(ALICE, 'USDT')).toBe(before);
      const orders = await sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.orders`;
      expect(orders[0]!.n).toBe('0');
      expect(matching.submitted).toEqual([]);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses futures on a service constructed without the option at all', async () => {
      const unconfigured = new TradeService(sql, tradeLedgerOver(ledger), matching, perks, bus, {
        feeSchedule: ZERO_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
      });
      await fund(ALICE, 'USDT', '1000');

      await expect(rest(unconfigured, ALICE, perp, 'buy', '0.001', '2000')).rejects.toMatchObject({
        code: 'trade.futures_disabled',
      });
      expect((await rest(unconfigured, ALICE, spot, 'buy', '0.001', '2000')).status).toBe('open');
    });

    it('is a decision and not an outage — spot still trades, and the futures market is still readable', async () => {
      await fund(ALICE, 'USDT', '1000');

      const order = await rest(tradeOff, ALICE, spot, 'buy', '0.001', '2000');
      expect(order.status).toBe('open');

      const listed = await tradeOff.markets(50);
      expect(listed.map((m) => m.symbol).sort()).toEqual(['BTC/USDT', 'BTC/USDT-PERP']);
      expect(listed.find((m) => m.symbol === 'BTC/USDT-PERP')).toMatchObject({ kind: 'futures', status: 'active' });

      expect(await bookFromOrders(perp.id)).toEqual({ bids: [], asks: [], sequence: 0 });
    });

    it('still cancels a resting futures order after the flag goes off, and releases the hold in full', async () => {
      await fund(ALICE, 'USDT', '1000');
      const order = await rest(tradeOn, ALICE, perp, 'buy', '0.001', '2000');
      expect(order.status).toBe('open');
      expect(await avail(ALICE, 'USDT')).toBe('998');

      const cancelled = await tradeOff.cancelOrder(principalFor(ALICE), order.id);
      expect(cancelled.status).toBe('cancelled');
      expect(await avail(ALICE, 'USDT')).toBe('1000');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('settles a futures fill that arrives on the bus after the flag went off', async () => {
      await fund(BOB, 'BTC', '5');
      await fund(ALICE, 'USDT', '10000');

      const maker = await rest(tradeOn, BOB, perp, 'sell', '2', '2000');
      const taker = await rest(tradeOn, ALICE, perp, 'buy', '2', '2000');
      expect([maker.status, taker.status]).toEqual(['open', 'open']);

      await tradeOff.settleFillEvent({
        marketId: perp.id,
        makerOrderId: maker.id,
        takerOrderId: taker.id,
        price: '2000',
        qty: '2',
        sequence: 99,
        makerAccountId: BOB,
        takerAccountId: ALICE,
      });

      expect(await avail(ALICE, 'BTC')).toBe('2');
      expect(await avail(BOB, 'USDT')).toBe('4000');
      expect(ledger.totalsByAsset()).toEqual({ BTC: '0', USDT: '0' });
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('takes a futures order while SPOT is killed — one plane per switch', async () => {
      const spotDead = new TradeService(sql, tradeLedgerOver(ledger), matching, perks, bus, {
        feeSchedule: ZERO_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: false,
        futuresEnabled: true,
      });
      await fund(ALICE, 'USDT', '1000');

      const order = await rest(spotDead, ALICE, perp, 'buy', '0.001', '2000');
      expect(order.status).toBe('open');

      await expect(rest(spotDead, ALICE, spot, 'buy', '0.001', '2000')).rejects.toMatchObject({ code: 'trade.spot_disabled' });
    });

    it('refuses futures for convert and TWAP even with the flag on — neither surface was built for it', async () => {
      await fund(ALICE, 'USDT', '1000');

      await expect(
        tradeOn.convertQuote(principalFor(ALICE, ['trade:read']), { marketId: perp.id, side: 'buy', qty: amt('0.001') }),
      ).rejects.toMatchObject({ code: 'trade.market_kind_unsupported' });

      await expect(
        tradeOn.createTwap(principalFor(ALICE), {
          marketId: perp.id,
          side: 'buy',
          totalQty: amt('0.001'),
          durationMs: 60_000,
          sliceIntervalMs: 20_000,
        }),
      ).rejects.toMatchObject({ code: 'trade.market_kind_unsupported' });
    });
  });

  describe('flag on — order → match → fill on a futures market', () => {
    /**
     * ASSERTED IN BALANCES, NOT IN STATUS CODES. This repo has been bitten
     * repeatedly by counting 200s, and D-S-06 is explicit that a fill is final
     * when the LEDGER has posted it — the engine's own record is a proposal. So
     * every line that matters below reads an account.
     *
     * Fees are 0 bps on this listing on purpose: a fee split is
     * `trade-service.test.ts`'s subject and would only make these numbers harder
     * to check by eye.
     */
    it('settles a futures fill through the ledger and closes the books', async () => {
      await fund(BOB, 'BTC', '5');
      await fund(ALICE, 'USDT', '10000');

      const maker = await rest(tradeOn, BOB, perp, 'sell', '2', '2000');
      expect(maker.status).toBe('open');
      expect(await avail(BOB, 'BTC')).toBe('3');

      matching.scriptFills([{ makerOrderId: maker.id, makerAccountId: BOB, price: '2000', qty: '2' }]);
      const taker = await rest(tradeOn, ALICE, perp, 'buy', '2', '2000');

      expect(taker.status).toBe('filled');
      expect(formatAmount(taker.filledQty)).toBe('2');

      expect(await avail(ALICE, 'USDT')).toBe('6000');
      expect(await avail(ALICE, 'BTC')).toBe('2');
      expect(await avail(BOB, 'BTC')).toBe('3');
      expect(await avail(BOB, 'USDT')).toBe('4000');
      expect(await fees('USDT')).toBe('0');

      const legs = await sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.fills`;
      expect(legs[0]!.n).toBe('2');
      expect(ledger.totalsByAsset()).toEqual({ BTC: '0', USDT: '0' });
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('submits futures orders to the same matching client, under the futures market id', async () => {
      await fund(ALICE, 'USDT', '10000');

      await rest(tradeOn, ALICE, spot, 'buy', '0.001', '2000');
      await rest(tradeOn, ALICE, perp, 'buy', '0.001', '2000');

      expect(matching.submitted).toHaveLength(2);
      expect(matching.submitted.map((s) => s.marketId)).toEqual([spot.id, perp.id]);
      expect(new Set(matching.submitted.map((s) => s.marketId)).size).toBe(2);
    });

    it('produces a readable book from futures orders that rested', async () => {
      await fund(ALICE, 'USDT', '10000');
      await fund(BOB, 'BTC', '5');

      await rest(tradeOn, ALICE, perp, 'buy', '1', '1999');
      await rest(tradeOn, BOB, perp, 'sell', '1', '2001');

      const book = await bookFromOrders(perp.id);
      expect(book.bids[0]).toEqual(['1999', '1']);
      expect(book.asks[0]).toEqual(['2001', '1']);
    });
  });

  describe('the self-dealing exploit the old refusal was accidentally covering', () => {
    async function positionThenDust(dustBid: string, dustAsk: string, dustQty: string) {
      await fundProfitSource('10000');
      await fund(ALICE, 'USDT', '100000');
      await fund(BOB, 'USDT', '100000');
      await fund(CAROL, 'BTC', '100');

      const positions = positionsOnOrderBook(perp.id);

      const fatBid = await rest(tradeOn, BOB, perp, 'buy', '10', '1999');
      const fatAsk = await rest(tradeOn, CAROL, perp, 'sell', '10', '2001');
      expect(bestFromDepth(await bookFromOrders(perp.id), depthRequirement(amt('10')))).toEqual({ bestBid: '1999', bestAsk: '2001' });

      const pos = await positions.open({
        clientOpenId: 't-open-orderable-path.test-1',
        userId: ALICE,
        symbol: perp.symbol,
        side: 'long',
        size: amt('10'),
        leverage: amt('1'),
      });
      expect(pos.entryPrice).toBe('2000');

      await tradeOn.cancelOrder(principalFor(BOB), fatBid.id);
      await tradeOn.cancelOrder(principalFor(CAROL), fatAsk.id);
      expect(await bookFromOrders(perp.id)).toMatchObject({ bids: [], asks: [] });

      const restedBid = await rest(tradeOn, BOB, perp, 'buy', dustQty, dustBid);
      const restedAsk = await rest(tradeOn, CAROL, perp, 'sell', dustQty, dustAsk);
      expect(restedBid.status).toBe('open');
      expect(restedAsk.status).toBe('open');

      return { positions, pos };
    }

    it('two dust orders placed through the real order path do not mint a payout', async () => {
      const { positions, pos } = await positionThenDust('2199', '2201', DUST_QTY);
      const aliceAfterOpen = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;

      const closed = await positions.close(ALICE, pos.id!);

      expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('10000');
      expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(aliceAfterOpen);
      expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('20000');
      expect(ledger.reconcile()).toEqual({ ok: true });

      expect(closed).toMatchObject({ status: 'closing', closingReason: 'trade.mark_missing' });
      expect(bestFromDepth(await bookFromOrders(perp.id), depthRequirement(amt('10')))).toEqual({ bestBid: null, bestAsk: null });
    });

    it('an ordinary position on a book that is deep for it DOES pay out', async () => {
      const { positions, pos } = await positionThenDust('2199', '2201', '10');

      const need = requiredBestLevelSize(depthRequirement(amt('10')))!;
      expect(formatAmount(need)).toBe('0.1');
      const book = await bookFromOrders(perp.id);
      expect(amt(book.bids[0]![1])).toBeGreaterThanOrEqual(need);
      expect(amt(book.asks[0]![1])).toBeGreaterThanOrEqual(need);

      await positions.close(ALICE, pos.id!);

      expect(await avail(ALICE, 'USDT')).toBe('102000');
      expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('8000');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('will not OPEN a position against a dust book the order path accepted, and locks nothing', async () => {
      await fund(ALICE, 'USDT', '100000');
      await fund(BOB, 'USDT', '100000');
      await fund(CAROL, 'BTC', '100');
      const positions = positionsOnOrderBook(perp.id);

      const bid = await rest(tradeOn, BOB, perp, 'buy', DUST_QTY, '1999');
      const ask = await rest(tradeOn, CAROL, perp, 'sell', DUST_QTY, '2001');
      expect([bid.status, ask.status]).toEqual(['open', 'open']);

      const before = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;
      await expect(
        positions.open({
          clientOpenId: 't-open-orderable-path.test-2',
          userId: ALICE,
          symbol: perp.symbol,
          side: 'long',
          size: amt('10'),
          leverage: amt('1'),
        }),
      ).rejects.toMatchObject({ code: 'trade.mark_missing' });

      expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(before);
      expect(await positions.listOpen(ALICE)).toEqual([]);
    });
  });

  describe('a mark must be backed by depth proportional to the position it pays out on', () => {
    const SIZE = '500';

    async function largePositionThenRequote(closeQty: string) {
      await fundProfitSource('1000000');
      await fund(ALICE, 'USDT', '100000');
      await fund(BOB, 'USDT', '200000');
      await fund(CAROL, 'BTC', '100');

      const positions = positionsOnOrderBook(perp.id);

      const openBid = await rest(tradeOn, BOB, perp, 'buy', '10', '1999');
      const openAsk = await rest(tradeOn, CAROL, perp, 'sell', '10', '2001');

      const pos = await positions.open({
        clientOpenId: 't-open-orderable-path.test-3',
        userId: ALICE,
        symbol: perp.symbol,
        side: 'long',
        size: amt(SIZE),
        leverage: amt('10'),
      });
      expect(pos.entryPrice).toBe('2000');
      expect(pos.notional).toBe('1000000');
      expect(pos.initialMargin).toBe('100000');

      await tradeOn.cancelOrder(principalFor(BOB), openBid.id);
      await tradeOn.cancelOrder(principalFor(CAROL), openAsk.id);

      const bid = await rest(tradeOn, BOB, perp, 'buy', closeQty, '2199');
      const ask = await rest(tradeOn, CAROL, perp, 'sell', closeQty, '2201');
      expect([bid.status, ask.status]).toEqual(['open', 'open']);

      return { positions, pos };
    }

    it('real money resting — 2,199 USDT a side — does not mint a payout on a 1,000,000 position', async () => {
      const { positions, pos } = await largePositionThenRequote('1');
      const aliceAfterOpen = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;

      const closed = await positions.close(ALICE, pos.id!);

      expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('1000000');
      expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(aliceAfterOpen);
      expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('100000');
      expect(ledger.reconcile()).toEqual({ ok: true });

      expect(closed).toMatchObject({ status: 'closing', closingReason: 'trade.mark_missing' });
      const book = await bookFromOrders(perp.id);
      expect(book.bids[0]).toEqual(['2199', '1']);
      expect(book.asks[0]).toEqual(['2201', '1']);
      const level = (amt('2199') * amt('1')) / 10n ** 18n;
      expect(level).toBeGreaterThan(amt(DEFAULT_MIN_BEST_LEVEL_NOTIONAL));
      expect(amt('1')).toBeLessThan(requiredBestLevelSize(depthRequirement(amt(SIZE)))!);
      expect(bestFromDepth(book, depthRequirement(amt('50')))).toEqual({ bestBid: '2199', bestAsk: '2201' });
      expect(bestFromDepth(book, depthRequirement(amt(SIZE)))).toEqual({ bestBid: null, bestAsk: null });
    });

    it('the same prices with size proportional to the position DO pay out in full', async () => {
      const { positions, pos } = await largePositionThenRequote('10');

      const need = requiredBestLevelSize(depthRequirement(amt(SIZE)))!;
      const book = await bookFromOrders(perp.id);
      expect(amt(book.bids[0]![1])).toBeGreaterThanOrEqual(need);
      expect(amt(book.asks[0]![1])).toBeGreaterThanOrEqual(need);

      expect(new Set([ALICE, BOB, CAROL]).size).toBe(3);
      expect(await avail(BOB, 'USDT')).toBe('178010');
      expect(await avail(CAROL, 'BTC')).toBe('90');

      await positions.close(ALICE, pos.id!);

      expect(await avail(ALICE, 'USDT')).toBe('200000');
      expect(formatAmount((await ledger.balance(profitPot())).amount)).toBe('900000');
      expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', pos.id!))).amount)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });

      await tradeOn.cancelAllOrders(principalFor(BOB), perp.id);
      await tradeOn.cancelAllOrders(principalFor(CAROL), perp.id);
      expect(await avail(BOB, 'USDT')).toBe('200000');
      expect(await avail(CAROL, 'BTC')).toBe('100');
    });

    it('will not OPEN 500 contracts against a book that is real money but thin for them', async () => {
      await fundProfitSource('1000000');
      await fund(ALICE, 'USDT', '100000');
      await fund(BOB, 'USDT', '200000');
      await fund(CAROL, 'BTC', '100');
      const positions = positionsOnOrderBook(perp.id);

      const bid = await rest(tradeOn, BOB, perp, 'buy', '1', '1999');
      const ask = await rest(tradeOn, CAROL, perp, 'sell', '1', '2001');
      expect([bid.status, ask.status]).toEqual(['open', 'open']);

      const before = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;
      await expect(
        positions.open({
          clientOpenId: 't-open-orderable-path.test-4',
          userId: ALICE,
          symbol: perp.symbol,
          side: 'long',
          size: amt(SIZE),
          leverage: amt('10'),
        }),
      ).rejects.toMatchObject({ code: 'trade.mark_missing' });

      const small = await positions.open({
        clientOpenId: 't-open-orderable-path.test-5',
        userId: ALICE,
        symbol: perp.symbol,
        side: 'long',
        size: amt('50'),
        leverage: amt('10'),
      });
      expect(small.entryPrice).toBe('2000');

      expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(before - amt('10000'));
      expect(await positions.listOpen(ALICE)).toHaveLength(1);
    });
  });

  describe('leverage is capped, and the refusal costs nothing', () => {
    async function bookedPositions() {
      await fundProfitSource('1000000');
      await fund(ALICE, 'USDT', '100000');
      await fund(BOB, 'USDT', '200000');
      await fund(CAROL, 'BTC', '100');
      const positions = positionsOnOrderBook(perp.id);
      await rest(tradeOn, BOB, perp, 'buy', '10', '1999');
      await rest(tradeOn, CAROL, perp, 'sell', '10', '2001');
      return positions;
    }

    it('refuses 100,000x on the real path, and locks nothing', async () => {
      const positions = await bookedPositions();
      const before = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;

      await expect(
        positions.open({
          clientOpenId: 't-open-orderable-path.test-6',
          userId: ALICE,
          symbol: perp.symbol,
          side: 'long',
          size: amt('5'),
          leverage: amt('100000'),
        }),
      ).rejects.toMatchObject({ code: 'trade.leverage_too_high' });

      expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(before);
      expect(await positions.listOpen(ALICE)).toEqual([]);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses the value that used to overflow the column, before any ledger post', async () => {
      const positions = await bookedPositions();
      const before = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;

      await expect(
        positions.open({
          clientOpenId: 't-open-orderable-path.test-7',
          userId: ALICE,
          symbol: perp.symbol,
          side: 'long',
          size: amt('5'),
          leverage: amt('1000000'),
        }),
      ).rejects.toMatchObject({ code: 'trade.leverage_too_high', status: 400 });

      expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(before);
      expect(await positions.listOpen(ALICE)).toEqual([]);
      const rows = await sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.positions`;
      expect(rows[0]!.n).toBe('0');
    });

    it('opens at exactly the cap and refuses one step past it', async () => {
      const positions = await bookedPositions();
      expect(TEST_MAX_LEVERAGE).toBe('10');

      const atCap = await positions.open({
        clientOpenId: 't-open-orderable-path.test-8',
        userId: ALICE,
        symbol: perp.symbol,
        side: 'long',
        size: amt('5'),
        leverage: amt('10'),
      });
      expect(atCap.leverage).toBe('10');
      expect(atCap.initialMargin).toBe('1000');

      await expect(
        positions.open({
          clientOpenId: 't-open-orderable-path.test-9',
          userId: ALICE,
          symbol: perp.symbol,
          side: 'long',
          size: amt('5'),
          leverage: amt('10.01'),
        }),
      ).rejects.toMatchObject({ code: 'trade.leverage_too_high' });
    });

    it('refuses a non-positive size by name rather than throwing out of the arithmetic', async () => {
      const positions = await bookedPositions();
      const before = (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;

      await expect(
        positions.open({
          clientOpenId: 't-open-orderable-path.test-10',
          userId: ALICE,
          symbol: perp.symbol,
          side: 'long',
          size: 0n,
          leverage: amt('10'),
        }),
      ).rejects.toMatchObject({ code: 'trade.size_invalid', status: 400 });

      expect((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(before);
      expect(await positions.listOpen(ALICE)).toEqual([]);
    });
  });
});
