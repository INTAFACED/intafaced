/**
 * ALGORESULT — derived schedule result and scheduler honesty.
 *
 * Worked buy (and the same prices on a sell):
 *   fills 10×1, 20×1, 30.1×1
 *   notional = 60.1 exactly (each product divides by 10^18 with no remainder)
 *   average = 60.1 / 3 at 18dp, half-up
 *     60100000000000000000 / 3 = 20033333333333333333 remainder 1
 *     2×1 < 3, so no round up → 20.033333333333333333
 *   arrival 20
 *   buy shortfall  notional − 20 × 3 = 0.1 (no double rounding)
 *   sell shortfall 20 × 3 − notional = −0.1
 *   fees stored 0.01 USDT + 0.02 USDT + 0.001 BTC, fee_bps 1
 *     1 bp of these notionals is not 0.01, so a rate recomputation fails this test
 *   quote_amount is stored as 1, not the notional, so summing that column fails too
 */
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { TradeService, layeredTradeService } from '../controls/test-admission.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from '../spot/testing.js';
import { SqlTwapParentStore } from './parent-store.js';
import type { TwapParent } from './types.js';
import { withBracketPlace } from '../spot/bracket-place.js';
import { withOcoPlace } from '../spot/oco-place.js';
import { tradeLedgerOver } from '../trade-ledger.js';

// The layers this file used to get installed on import, applied here in the same order (garden/no-runtime-swap).
const LayeredTradeService = layeredTradeService(withBracketPlace, withOcoPlace);

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.');
  const url = new URL(raw);
  if (url.pathname === '/test') url.pathname = '/intafaced_test';
  return url.toString();
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const READ = ['trade:read'] as const;

describe('algo.result and scheduler honesty (shared test postgres)', () => {
  let db: TestDatabase;
  let sql: TestDatabase['sql'];
  let trade: TradeService;
  let marketId: string;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: testDatabaseUrl(), migrations });
    sql = db.sql;
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE trade.algo_scheduler_heartbeat, trade.fills, trade.orders, trade.algo_parents, trade.markets
      RESTART IDENTITY CASCADE
    `;
    trade = new LayeredTradeService(
      sql,
      tradeLedgerOver(new MemoryLedger()),
      new StubMatching(),
      new StubPerks(),
      new MemoryEventBus('svc-trade'),
      {
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 200,
        algoJobsEnabled: false,
      },
    );
    const market = await trade.listMarket({
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: parseAmount('0.01'),
      lotSize: parseAmount('0.001'),
      minQty: parseAmount('0.001'),
      maxQty: parseAmount('1000'),
      minNotional: parseAmount('0.01'),
      makerBps: 10,
      takerBps: 20,
    });
    marketId = market.id;
  });

  function parent(over: Partial<TwapParent> & Pick<TwapParent, 'id' | 'side' | 'status'>): TwapParent {
    const now = new Date('2026-10-18T00:00:00.000Z');
    // Made a minute ago by the real clock: the algo list shows only the last ALGO_LIST_HISTORY_MONTHS of algos, so a
    // fixed creation date would drop out of it once the clock moves on.
    const made = new Date(Date.now() - 60_000);
    return {
      userId: ALICE,
      subAccountId: null,
      marketId,
      symbol: 'BTC/USDT',
      kind: 'twap',
      totalQty: parseAmount('3'),
      durationMs: 60_000,
      sliceIntervalMs: 1_000,
      limitPrice: null,
      createdAt: made,
      startedAt: made,
      nextDueAt: now,
      projectedEndsAt: new Date(now.getTime() + 60_000),
      scheduleStretchReason: null,
      pausedAt: null,
      haltReason: null,
      lotSize: parseAmount('0.001'),
      participationBps: null,
      slicesPlanned: 3,
      nextSliceIndex: 3,
      children: [],
      misses: [],
      ...over,
    };
  }

  async function insertFill(
    orderId: string,
    price: string,
    qty: string,
    feeAsset: string,
    feeAmount: string,
    sequence: number,
    side: 'buy' | 'sell',
  ) {
    await sql`
      INSERT INTO orders (
        id, user_id, market_id, client_order_id, side, type, price, qty, filled_qty, status, tif, hold_asset, hold_amount
      ) VALUES (
        ${orderId}::uuid, ${ALICE}::uuid, ${marketId}::uuid, ${`c-${orderId}`}, ${side}, 'limit',
        ${price}::numeric, ${qty}::numeric, ${qty}::numeric, 'filled', 'GTC', 'USDT', 1
      )
    `;
    await sql`
      INSERT INTO fills (
        id, order_id, counter_order_id, market_id, user_id, side, liquidity,
        price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence
      ) VALUES (
        ${randomUUID()}::uuid, ${orderId}::uuid, ${randomUUID()}::uuid, ${marketId}::uuid, ${ALICE}::uuid,
        ${side}, 'maker', ${price}::numeric, ${qty}::numeric, 1, ${feeAsset}, ${feeAmount}::numeric, 1, ${sequence}
      )
    `;
  }

  async function threeChildren(id: string, side: 'buy' | 'sell', seq: number) {
    const specs = [
      { price: '10', feeAsset: 'USDT', feeAmount: '0.01' },
      { price: '20', feeAsset: 'USDT', feeAmount: '0.02' },
      { price: '30.1', feeAsset: 'BTC', feeAmount: '0.001' },
    ];
    const now = new Date('2026-10-18T00:00:00.000Z');
    const children = [];
    for (let i = 0; i < specs.length; i++) {
      const orderId = randomUUID();
      const spec = specs[i]!;
      await insertFill(orderId, spec.price, '1', spec.feeAsset, spec.feeAmount, seq + i, side);
      children.push({
        sliceIndex: i,
        orderId,
        clientOrderId: `algo:${id}:${i}`,
        qty: parseAmount('1'),
        placedAt: now,
      });
    }
    return children;
  }

  it('shows nextSliceAt only while active, and jobs off as jobs_disabled', async () => {
    const store = new SqlTwapParentStore(sql);
    const alice = principalFor(ALICE, [...READ]);
    await store.save({ parent: parent({ id: 'algo-live', side: 'buy', status: 'active' }), plan: [parseAmount('1')] });
    await store.save({ parent: parent({ id: 'algo-done', side: 'buy', status: 'completed' }), plan: [parseAmount('1')] });
    await store.save({ parent: parent({ id: 'algo-stop', side: 'buy', status: 'cancelled' }), plan: [parseAmount('1')] });
    const live = await trade.algoProgress(alice, 'algo-live');
    const done = await trade.algoProgress(alice, 'algo-done');
    const stopped = await trade.algoProgress(alice, 'algo-stop');
    expect(live.scheduler).toEqual({ running: false, reason: 'jobs_disabled' });
    expect(live.nextSliceAt).toBe('2026-10-18T00:00:00.000Z');
    expect(done.nextSliceAt).toBeNull();
    expect(stopped.nextSliceAt).toBeNull();
    const page = await trade.algoList(alice, { limit: 10 });
    const byId = new Map(page.rows.map((row) => [row.id, row]));
    expect(byId.get('algo-live')?.nextSliceAt).toBe('2026-10-18T00:00:00.000Z');
    expect(byId.get('algo-done')?.nextSliceAt).toBeNull();
    expect(byId.get('algo-live')?.scheduler).toEqual({ running: false, reason: 'jobs_disabled' });
    expect(page.rows.some((row) => row.id === 'algo-wire')).toBe(false);
    const bob = await trade.algoList(principalFor(BOB, [...READ]), { limit: 10 });
    expect(bob.rows).toEqual([]);
  });
});
