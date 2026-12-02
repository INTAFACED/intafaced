/**
 * CARD F3 money proof — dated futures settlement job (PTX-M10-R03).
 *
 * Hitch: runDatedFuturesSettlementJob wraps runDatedFuturesExpiryTick + planClose.
 * Owner decimal fixing posts existing ledger-client recipes (futuresRealizeProfit /
 * futuresRealizeLoss / futuresMarginRelease). Blank fixing refuses
 * trade.dated_futures_settlement_price_unset with zero posts. Never last trade / mark.
 * Listing still refuses blank TRADE_FUTURES_SETTLEMENT_FIXING. router.ts not recut.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run `createTestDatabase`, not shared table mutations).
 * Local without that env starts Testcontainers `postgres:16-alpine`. Docker/PG
 * down is a failed suite, not a green skip.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import {
  MemoryLedger,
  formatAmount,
  futuresLossSink,
  parseAmount as amt,
  positionCollateralAccount,
  recipes,
  userAvailable,
  houseFees,
} from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { tradeLedgerOver } from '../trade-ledger.js';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { TradeError } from '../spot/types.js';
import { DATED_FUTURES_FIXING_UNCONFIGURED, resolveDatedFuturesListing } from './dated-futures.js';
import {
  DATED_FUTURES_SETTLEMENT_PRICE_UNSET,
  datedSettlementIdFor,
  runDatedFuturesSettlementJob,
  runDatedFuturesSettlementScan,
} from './dated-futures-settlement.js';
import { planClose } from './close-planner.js';
import { tradeRouterPaths } from './testing/doors.js';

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
      `H8a: svc-trade dated-futures-settlement is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const POS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MARKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const EXPIRY = new Date('2026-12-26T08:00:00.000Z');
const AFTER = new Date('2026-12-26T08:00:01.000Z');

function longPosition() {
  return {
    positionId: POS,
    userId: ALICE,
    side: 'long' as const,
    size: amt('1'),
    entryPrice: amt('100'),
    margin: amt('20'),
    marginAsset: 'USDT',
  };
}

/**
 * Alice locks 20 of a 1000 deposit. Bob is the loser on the other side: his
 * 50 deposit, margin lock and realised loss fill the clearing pot
 * (`futuresLossSink`), the account losers pay into and `futuresRealizeProfit`
 * pays winners from.
 */
async function seedMarginAndProfitPot(ledger: MemoryLedger) {
  await ledger.post(recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('1000'), rail: 'test', railRef: 'alice-usdt' }));
  await ledger.post(recipes.futuresMarginLock({ positionId: POS, userId: ALICE, assetId: 'USDT', amount: amt('20') }));
  await ledger.post(recipes.deposit({ userId: BOB, assetId: 'USDT', amount: amt('50'), rail: 'test', railRef: 'bob-loser-seed' }));
  await ledger.post(recipes.futuresMarginLock({ positionId: 'loser-pot-seed', userId: BOB, assetId: 'USDT', amount: amt('50') }));
  await ledger.post(
    recipes.futuresRealizeLoss({
      positionId: 'loser-pot-seed',
      userId: BOB,
      assetId: 'USDT',
      fromMargin: amt('50'),
      fromInsurance: 0n,
      lossId: 'pot-seed',
    }),
  );
}

/** A door that records each call and books nothing: what the mill names, in order. */
const recordingLedger = (posted: PostRecipeCall[]): RecipePoster => ({
  async postRecipe(call) {
    posted.push(call);
    const key = postRecipeRequest(call).request.idempotencyKey;
    return { id: key, idempotencyKey: key } as never;
  },
});

describe('dated futures settlement hitch (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });

  it('router.ts not recut; mill never last-trade exitPrice; listing refuse kept', async () => {
    expect(tradeRouterPaths().filter((path) => /dated.?settle|datedFuturesSettlement|settlementJob/i.test(path))).toEqual([]);
    // The mill posts exactly planClose's recipes at the owner fixing, keyed dated-settle:<position>,
    // whatever last trade and mark say.
    const expected = planClose({ closeId: datedSettlementIdFor(POS), position: longPosition(), exitPrice: '110' });
    expect(expected.close).toBe(true);
    for (const [lastTradePrice, markPrice] of [
      ['1', '2'],
      ['500', '600'],
      [null, null],
    ] as const) {
      const posted: PostRecipeCall[] = [];
      const result = await runDatedFuturesSettlementJob({
        style: 'dated',
        expiryAt: EXPIRY,
        now: AFTER,
        ownerSettlementPrice: '110',
        lastTradePrice,
        markPrice,
        positions: [longPosition()],
        ledger: recordingLedger(posted),
      });
      expect(result).toMatchObject({
        status: 'settled',
        settlementPrice: '110',
        source: 'owner_fixing',
        settlementIds: [`dated-settle:${POS}`],
      });
      expect(posted).toEqual(expected.close ? expected.calls : []);
    }
    // No owner fixing: last trade and mark never stand in, nothing is posted.
    for (const ownerSettlementPrice of [null, undefined, '']) {
      expect(
        await runDatedFuturesSettlementJob({
          style: 'dated',
          expiryAt: EXPIRY,
          now: AFTER,
          ownerSettlementPrice,
          lastTradePrice: '1',
          markPrice: '2',
          positions: [longPosition()],
          ledger: {
            postRecipe: async () => {
              throw new Error('must not post');
            },
          },
        }),
      ).toEqual({ status: 'refused', reason: 'settlement_price_unset', code: DATED_FUTURES_SETTLEMENT_PRICE_UNSET, calls: [] });
    }
    // The listing refuses a dated contract with no fixing named, naming TRADE_FUTURES_SETTLEMENT_FIXING.
    try {
      resolveDatedFuturesListing({
        kind: 'futures',
        futuresContractStyle: 'dated',
        expiryAt: EXPIRY,
        settlementFixingConfigured: '',
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(TradeError);
      expect((err as TradeError).code).toBe(DATED_FUTURES_FIXING_UNCONFIGURED);
      expect((err as Error).message).toContain('TRADE_FUTURES_SETTLEMENT_FIXING');
    }
  });
});

describe('dated futures settlement mill (hermetic)', () => {
  it('owner decimal fixing settles; posts balanced planClose recipes; never last trade 1 or mark 2', async () => {
    const ledger = tradeLedgerOver(new MemoryLedger());
    await seedMarginAndProfitPot(ledger);
    const before = ledger.journal().length;
    const result = await runDatedFuturesSettlementJob({
      style: 'dated',
      expiryAt: EXPIRY,
      now: AFTER,
      ownerSettlementPrice: '110',
      lastTradePrice: '1',
      markPrice: '2',
      positions: [longPosition()],
      ledger,
    });
    expect(result).toMatchObject({
      status: 'settled',
      settlementPrice: '110',
      source: 'owner_fixing',
      settlementIds: [datedSettlementIdFor(POS)],
    });
    const booked = result.calls.map((c) => postRecipeRequest(c).request);
    expect(booked.map((p) => p.reason)).toEqual(['futures.profit.realized', 'futures.margin.release']);
    expect(booked[0]!.idempotencyKey).toBe(`futures.profit:${datedSettlementIdFor(POS)}:profit`);
    expect(ledger.journal().length).toBe(before + 2);
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', POS))).amount)).toBe('0');
    // 1000 - 20 lock + 10 profit + 20 release = 1010. Clearing pot 50 - 10 = 40.
    expect(formatAmount((await ledger.balance(userAvailable(ALICE, 'USDT'))).amount)).toBe('1010');
    expect(formatAmount((await ledger.balance(futuresLossSink('USDT'))).amount)).toBe('40');
    // House trade fees never pay a winner.
    expect(formatAmount((await ledger.balance(houseFees('trade', 'USDT'))).amount)).toBe('0');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('blank ownerSettlementPrice refuses dated_futures_settlement_price_unset; posts empty', async () => {
    const ledger = tradeLedgerOver(new MemoryLedger());
    await seedMarginAndProfitPot(ledger);
    const before = ledger.journal().length;
    const result = await runDatedFuturesSettlementJob({
      style: 'dated',
      expiryAt: EXPIRY,
      now: AFTER,
      ownerSettlementPrice: '',
      lastTradePrice: '1',
      markPrice: '2',
      positions: [longPosition()],
      ledger,
    });
    expect(result).toEqual({
      status: 'refused',
      reason: 'settlement_price_unset',
      code: DATED_FUTURES_SETTLEMENT_PRICE_UNSET,
      calls: [],
    });
    expect(ledger.journal()).toHaveLength(before);
    expect(formatAmount((await ledger.balance(positionCollateralAccount(ALICE, 'USDT', POS))).amount)).toBe('20');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });
});

describe('svc-trade dated futures settlement F3 money', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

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

  it('schema CHECK still refuses dated listing with blank futures_settlement_fixing', async () => {
    await expect(
      sql`
        INSERT INTO trade.markets (
          id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
          maker_bps, taker_bps, status, display_name, listed_at,
          futures_contract_style, futures_expiry_at, futures_settlement_fixing
        ) VALUES (
          ${MARKET}, 'BTC/USDT:USDT-251226', 'BTC', 'USDT', 'futures', '0.01', '0.0001', '0.0001', '1',
          10, 20, 'active', 'BTC dated', now(),
          'dated', ${EXPIRY}, ''
        )
      `,
    ).rejects.toThrow();
  });
});

describe('every export of the dated settlement mill settles only at the owner price', () => {
  const shortPosition = () => ({ ...longPosition(), positionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', side: 'short' as const });
  const expiredMarket = { listExpiredDated: async () => [{ marketId: MARKET, style: 'dated' as const, expiryAt: EXPIRY }] };

  it('runDatedFuturesSettlementScan posts planClose at the owner decimal for each position, whatever last trade and mark say', async () => {
    const positions = [longPosition(), shortPosition()];
    const expected = positions.flatMap((position) => {
      const plan = planClose({ closeId: datedSettlementIdFor(position.positionId), position, exitPrice: '90' });
      return plan.close ? plan.calls : [];
    });
    expect(expected.length).toBeGreaterThan(0);
    for (const [lastTradePrice, markPrice] of [
      ['1', '2'],
      ['5000', '6000'],
      [null, null],
      [undefined, undefined],
    ] as const) {
      const posted: PostRecipeCall[] = [];
      const results = await runDatedFuturesSettlementScan({
        now: AFTER,
        settlementFixingConfigured: 'owner-stamp',
        ownerSettlementPriceFor: (marketId) => (marketId === MARKET ? ' 90 ' : null),
        lastTradePrice,
        markPrice,
        markets: expiredMarket,
        positions: { listOpenForMarket: async (marketId) => (marketId === MARKET ? positions : []) },
        ledger: recordingLedger(posted),
      });
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ status: 'settled', settlementPrice: '90', source: 'owner_fixing' });
      expect(posted).toEqual(expected);
    }
  });

  it('refuses and posts nothing when the stamp or the owner decimal is missing, even with last trade and mark present', async () => {
    const cases: Array<[string | null, ((marketId: string) => string | null) | undefined]> = [
      ['', () => '90'],
      ['  ', () => '90'],
      [null, () => '90'],
      ['owner-stamp', undefined],
      ['owner-stamp', () => null],
      ['owner-stamp', () => '  '],
    ];
    for (const [settlementFixingConfigured, ownerSettlementPriceFor] of cases) {
      const results = await runDatedFuturesSettlementScan({
        now: AFTER,
        settlementFixingConfigured,
        ...(ownerSettlementPriceFor ? { ownerSettlementPriceFor } : {}),
        lastTradePrice: '1',
        markPrice: '2',
        markets: expiredMarket,
        positions: { listOpenForMarket: async () => [longPosition(), shortPosition()] },
        ledger: {
          postRecipe: async () => {
            throw new Error('must not post');
          },
        },
      });
      expect(results).toEqual([
        { status: 'refused', reason: 'settlement_price_unset', code: DATED_FUTURES_SETTLEMENT_PRICE_UNSET, calls: [] },
      ]);
    }
  });

  it('runDatedFuturesSettlementJob answers the same for a long and a short whatever last trade and mark say', async () => {
    for (const position of [longPosition(), shortPosition()]) {
      const answers: Array<{ result: unknown; posted: PostRecipeCall[] }> = [];
      for (const [lastTradePrice, markPrice] of [
        ['1', '2'],
        ['5000', '6000'],
        [null, null],
      ] as const) {
        const posted: PostRecipeCall[] = [];
        const result = await runDatedFuturesSettlementJob({
          style: 'dated',
          expiryAt: EXPIRY,
          now: AFTER,
          ownerSettlementPrice: '90',
          lastTradePrice,
          markPrice,
          positions: [position],
          ledger: recordingLedger(posted),
        });
        answers.push({ result, posted });
      }
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]).toEqual(answers[0]);
      const plan = planClose({ closeId: datedSettlementIdFor(position.positionId), position, exitPrice: '90' });
      expect(answers[0]!.posted).toEqual(plan.close ? plan.calls : []);
    }
  });
});
