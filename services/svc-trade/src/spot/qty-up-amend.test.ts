import { TradeService, layeredTradeService } from '../controls/test-admission.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { formatAmount, MemoryLedger, parseAmount as amt, recipes, userAvailable, orderHoldAccount } from '@intafaced/ledger-client';

import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor, PUBLISHED_TEST_FEE_SCHEDULE } from './testing.js';
import type { Market } from './types.js';
import { withNativeQtyUpAmend } from './qty-up-amend.js';
import { tradeLedgerOver } from '../trade-ledger.js';

// The layers this file used to get installed on import, applied here in the same order (garden/no-runtime-swap).
const LayeredTradeService = layeredTradeService(withNativeQtyUpAmend);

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
      `H8a: svc-trade qty-up-amend is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}
const ALICE = '11111111-1111-4111-8111-111111111111';

describe('H8a money suite is not skip-green', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('svc-trade qty-up-amend (H8a PG-hard)', () => {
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

  describe('native amend qty-up', () => {
    let ledger: MemoryLedger;
    let matching: StubMatching;
    let trade: TradeService;
    let btcusdt: Market;

    async function fund(userId: string, assetId: string, amount: string) {
      await ledger.post(
        recipes.deposit({
          userId,
          assetId,
          amount: amt(amount),
          rail: 'test',
          railRef: `${userId}:${assetId}:${amount}:${Math.random()}`,
        }),
      );
    }
    const avail = async (userId: string, assetId: string) => formatAmount((await ledger.balance(userAvailable(userId, assetId))).amount);
    const heldFor = async (userId: string, assetId: string, orderId: string) =>
      formatAmount((await ledger.balance(orderHoldAccount(userId, assetId, orderId))).amount);
    const postsWithReason = (reason: string) => ledger.journal().filter((tx) => tx.reason === reason);
    async function rest(qty: string, price: string, clientOrderId: string) {
      return trade.placeOrder(principalFor(ALICE), {
        marketId: btcusdt.id,
        side: 'buy',
        type: 'limit',
        qty: amt(qty),
        price: amt(price),
        clientOrderId,
      });
    }

    beforeEach(async () => {
      await sql`TRUNCATE trade.order_replace_requests, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
      ledger = new MemoryLedger();
      matching = new StubMatching();
      trade = new LayeredTradeService(sql, tradeLedgerOver(ledger), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        marketSlippageCapBps: 200,
      });
      btcusdt = await trade.listMarket({
        symbol: 'BTC/USDT',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        tickSize: amt('0.01'),
        lotSize: amt('0.0001'),
        minQty: amt('0.0001'),
        maxQty: amt('1000'),
        minNotional: amt('1'),
        makerBps: 10,
        takerBps: 20,
      });
    });

    it('refuses a larger remaining with trade.amend_qty_up and posts no extra hold', async () => {
      await fund(ALICE, 'USDT', '1000');
      const original = await rest('2', '100', 'native-qty-up');
      const outcome = await trade.amendOrder(principalFor(ALICE), original.id, { qty: amt('3') });
      expect(outcome).toMatchObject({
        accepted: false,
        code: 'NOT_AMENDABLE',
        reasonCode: 'trade.amend_qty_up',
        path: 'NATIVE_AMEND',
      });
      expect(outcome.order.qty).toBe(amt('2'));
      expect(matching.amended).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', original.id)).toBe('200');
      expect(await avail(ALICE, 'USDT')).toBe('800');
      expect(postsWithReason('order.hold.amend')).toHaveLength(0);
    });

    it('refuses a qty-up even when the extra hold could be taken', async () => {
      await fund(ALICE, 'USDT', '200');
      const original = await rest('2', '100', 'native-qty-up-broke');
      const outcome = await trade.amendOrder(principalFor(ALICE), original.id, { qty: amt('3') });
      expect(outcome).toMatchObject({
        accepted: false,
        code: 'NOT_AMENDABLE',
        reasonCode: 'trade.amend_qty_up',
        path: 'NATIVE_AMEND',
      });
      expect(matching.amended).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', original.id)).toBe('200');
      expect(postsWithReason('order.hold.amend')).toHaveLength(0);
    });

    it('a decrease still amends and a later raise is trade.amend_qty_up', async () => {
      await fund(ALICE, 'USDT', '1000');
      const original = await rest('2', '100', 'native-qty-down');
      const down = await trade.amendOrder(principalFor(ALICE), original.id, { qty: amt('1') });
      expect(down).toMatchObject({ accepted: true, code: 'AMENDED' });
      expect(await heldFor(ALICE, 'USDT', original.id)).toBe('100');
      const up = await trade.amendOrder(principalFor(ALICE), original.id, { qty: amt('2') });
      expect(up).toMatchObject({ accepted: false, code: 'NOT_AMENDABLE', reasonCode: 'trade.amend_qty_up' });
      expect(await heldFor(ALICE, 'USDT', original.id)).toBe('100');
      expect(await avail(ALICE, 'USDT')).toBe('900');
    });

    it('refuses trade.amend_stale when expectedRemaining or expectedVersion disagrees', async () => {
      await fund(ALICE, 'USDT', '1000');
      const original = await rest('2', '100', 'native-stale');
      const staleQty = await trade.amendOrder(principalFor(ALICE), original.id, {
        qty: amt('1'),
        expectedRemaining: amt('1.5'),
      });
      expect(staleQty).toMatchObject({ accepted: false, code: 'NOT_AMENDABLE', reasonCode: 'trade.amend_stale' });
      expect(matching.amended).toHaveLength(0);
      const staleVersion = await trade.amendOrder(principalFor(ALICE), original.id, {
        qty: amt('1'),
        expectedVersion: 99,
      });
      expect(staleVersion).toMatchObject({ accepted: false, code: 'NOT_AMENDABLE', reasonCode: 'trade.amend_stale' });
      const ok = await trade.amendOrder(principalFor(ALICE), original.id, {
        qty: amt('1'),
        expectedRemaining: amt('2'),
        expectedVersion: 1,
      });
      expect(ok).toMatchObject({ accepted: true, code: 'AMENDED' });
      expect(await heldFor(ALICE, 'USDT', original.id)).toBe('100');
    });

    it('refuses qty-down and same-remainder amend ahead of an unsettled engine fill without releasing the fill hold', async () => {
      const BOB = '22222222-2222-4222-8222-222222222222';
      await fund(ALICE, 'USDT', '1000');
      await fund(BOB, 'BTC', '10');
      const buy = await rest('10', '100', 'qty-up-layer-ahead-buy');
      const sell = await trade.placeOrder(principalFor(BOB), {
        marketId: btcusdt.id,
        side: 'sell',
        type: 'limit',
        qty: amt('10'),
        price: amt('100'),
        clientOrderId: 'qty-up-layer-ahead-sell',
      });

      // Engine matched 4 against Alice's resting buy; fill not yet in trade.fills.
      matching.liveRemaining.set(buy.id, '6');

      const down = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('3') });
      expect(down).toMatchObject({ accepted: false, code: 'NOT_AMENDABLE', reasonCode: 'trade.amend_ahead_of_fill' });
      expect(matching.amended).toHaveLength(0);
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('1000');

      const sameRem = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('6') });
      expect(sameRem).toMatchObject({ accepted: false, code: 'NOT_AMENDABLE', reasonCode: 'trade.amend_ahead_of_fill' });
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('1000');

      await trade.settleFillEvent({
        marketId: btcusdt.id,
        makerOrderId: buy.id,
        takerOrderId: sell.id,
        price: '100',
        qty: '4',
        sequence: 99,
        makerAccountId: ALICE,
        takerAccountId: BOB,
      });
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('600');

      const afterFill = await trade.amendOrder(principalFor(ALICE), buy.id, { qty: amt('3') });
      expect(afterFill).toMatchObject({ accepted: true, code: 'AMENDED' });
      expect(formatAmount(afterFill.order.qty)).toBe('7');
      expect(await heldFor(ALICE, 'USDT', buy.id)).toBe('300');
      expect(await avail(ALICE, 'USDT')).toBe('300');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });
});
