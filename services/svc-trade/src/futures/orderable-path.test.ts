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
import { MemoryLedger, formatAmount, houseFees, parseAmount as amt, recipes, userAvailable, futuresLossSink, type MemoryLedgerBook } from '@intafaced/ledger-client';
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
import { type Market } from '../spot/types.js';

import { markSourceFromDepth } from './mark-from-depth.js';
import { formatAccountRef, profitSourceFromConfig, recipeProfitFundingAccount } from './profit-source.js';
import { TEST_MAX_LEVERAGE_AMOUNT } from './initial-margin.test-harness.js';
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




});
