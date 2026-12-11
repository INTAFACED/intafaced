import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { GridError } from './errors.js';
import { SqlGridStore } from './store.js';
import { gridClientOrderId, gridReserveKey, gridTopUpKey, type GridBot, type GridOrder, type GridReserve } from './types.js';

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

const A = (v: string) => parseAmount(v);
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOT = '5a5a5a5a-0000-5000-8000-000000000001';
const AT = new Date('2026-10-29T12:00:00Z');

function bot(botId = BOT): GridBot {
  return {
    botId,
    userId: ALICE,
    clientRequestId: `req-${botId}`,
    requestHash: 'h',
    marketId: 'BTC-USDT',
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    lowerPrice: A('60000'),
    upperPrice: A('70000'),
    gridCount: 2,
    investment: A('200'),
    levels: [
      { index: 0, price: A('60000'), qty: A('0.00166'), hold: A('99.6') },
      { index: 1, price: A('70000'), qty: A('0.00142'), hold: A('99.4') },
    ],
    reinitCount: 0,
    exitBelow: null,
    exitAbove: null,
    status: 'running',
    statusReason: null,
    placeGrant: { scopes: ['trade:write'], sid: 'sid-test', tier: 'full', mfa: false },
    createdAt: AT,
    updatedAt: AT,
  };
}

const reserve = (botId = BOT, amount = '200'): GridReserve => ({
  reserveKey: gridReserveKey(botId),
  botId,
  userId: ALICE,
  asset: 'USDT',
  amount: A(amount),
  heldAt: AT,
  releasedAt: null,
});

const buy = (botId = BOT, hold = '99.6'): GridOrder => ({
  clientOrderId: gridClientOrderId(botId, 0, 'buy', 0),
  botId,
  levelIndex: 0,
  side: 'buy',
  cycle: 0,
  orderId: `o-${botId}`,
  price: A('60000'),
  qty: A('0.00166'),
  holdAmount: A(hold),
  status: 'open',
  pairProfit: null,
  placedAt: AT,
  closedAt: null,
});

describe('SqlGridStore (shared test postgres)', () => {
  let db: TestDatabase;
  let store: SqlGridStore;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: testDatabaseUrl(), migrations });
    store = new SqlGridStore(db.sql);
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  beforeEach(async () => {
    await db.sql`TRUNCATE trade.grid_bot_top_ups, trade.grid_bot_withdrawals, trade.grid_bot_orders, trade.grid_bot_reserves, trade.grid_bots`;
  });






  it('the same order saved twice at once stores one row and answers both, never a 23505 on grid_bot_orders_pair_uq', async () => {
    await store.createWithReserve(bot(), reserve(), async () => {});
    for (let cycle = 0; cycle < 40; cycle += 1) {
      const order: GridOrder = { ...buy(), cycle, clientOrderId: gridClientOrderId(BOT, 0, 'buy', cycle) };
      const outs = await Promise.allSettled(Array.from({ length: 8 }, () => store.saveOrder(order)));
      const failed = outs.filter((o) => o.status === 'rejected').map((o) => String((o as PromiseRejectedResult).reason));
      expect(failed).toEqual([]);
      for (const out of outs) expect((out as PromiseFulfilledResult<GridOrder>).value).toEqual(order);
    }
    expect(await store.listOrders(BOT)).toHaveLength(40);
  }, 60_000);







  describe('top-up (CB-bots-04; J-copy-bots-otc-15 #1)', () => {
    const KEY = gridTopUpKey(BOT, 'topup-test-0001');
    const at = { topUpId: KEY, botId: BOT, userId: ALICE, asset: 'USDT' };
    const levels = [
      { index: 0, price: A('60000'), qty: A('0.00207'), hold: A('124.2') },
      { index: 1, price: A('70000'), qty: A('0.00178'), hold: A('124.6') },
    ];
    const decide =
      (amount = '50') =>
      async (state: { bot: GridBot }) => ({
        topUp: {
          topUpId: KEY,
          botId: BOT,
          userId: ALICE,
          requestId: 'topup-test-0001',
          requestHash: 'h',
          asset: 'USDT',
          amount: A(amount),
          investmentBefore: state.bot.investment,
          investmentAfter: state.bot.investment + A(amount),
          freeBefore: A('800'),
          appliedAt: AT,
        },
        levels,
      });

    it('raises the investment, the reserve and the reinit count together, once per key', async () => {
      await store.createWithReserve(bot(), reserve(), async () => {});
      const first = await store.topUp(at, decide());
      expect(first.created).toBe(true);
      const again = await store.topUp(at, async () => {
        throw new Error('decide must not run for a key already stored');
      });
      expect(again).toMatchObject({ created: false, topUp: { topUpId: KEY, amount: A('50') } });
      const read = (await store.findBot(BOT))!;
      expect(read.investment).toBe(A('250'));
      expect(read.reinitCount).toBe(1);
      expect(read.levels).toEqual(levels);
      expect((await store.getReserve(BOT))!.amount).toBe(A('250'));
      expect(await store.findTopUp(KEY)).toEqual(first.topUp);
    });

    it('a refused decide writes nothing, and a released reserve rolls the whole top-up back', async () => {
      await store.createWithReserve(bot(), reserve(), async () => {});
      await expect(
        store.topUp(at, async () => {
          throw new GridError('no', 'trade.bots_grid_topup_exceeds_free');
        }),
      ).rejects.toMatchObject({ code: 'trade.bots_grid_topup_exceeds_free' });
      await store.releaseReserve(BOT, AT);
      await expect(store.topUp(at, decide())).rejects.toThrow(/reserve is released/);
      expect(await store.findTopUp(KEY)).toBeNull();
      expect((await store.findBot(BOT))!).toMatchObject({ investment: A('200'), reinitCount: 0 });
    });

    it('the row refuses a top-up above the free figure it was checked against', async () => {
      await store.createWithReserve(bot(), reserve(), async () => {});
      await expect(
        store.topUp(at, async (state) => {
          const d = await decide('900')(state);
          return { ...d, topUp: { ...d.topUp, freeBefore: A('800') } };
        }),
      ).rejects.toThrow(/grid_bot_top_ups_free_ck/);
      expect((await store.findBot(BOT))!.investment).toBe(A('200'));
    });
  });
  describe('price exits (CB-bots-03; J-copy-bots-otc-15 #3)', () => {
    it('saves and clears both exits while live, and writes nothing once stopped', async () => {
      await store.createWithReserve(bot(), reserve(), async () => {});
      expect(await store.findBot(BOT)).toMatchObject({ exitBelow: null, exitAbove: null });
      expect(
        await store.setExits({ botId: BOT, exits: { exitBelow: A('61000.5'), exitAbove: A('69000') }, at: AT, from: ['running'] }),
      ).toBe(true);
      expect(await store.findBot(BOT)).toMatchObject({ exitBelow: A('61000.5'), exitAbove: A('69000') });
      expect(await store.setExits({ botId: BOT, exits: { exitBelow: null, exitAbove: A('69000') }, at: AT, from: ['running'] })).toBe(true);
      expect((await store.findBot(BOT))!.exitBelow).toBeNull();
      await store.setStatus(BOT, 'stopped', 'price_exit', AT, ['running']);
      expect(await store.setExits({ botId: BOT, exits: { exitBelow: A('1'), exitAbove: null }, at: AT, from: ['running'] })).toBe(false);
      expect(await store.findBot(BOT)).toMatchObject({ exitBelow: null, exitAbove: A('69000'), statusReason: 'price_exit' });
    });

    it('the row refuses a falls-to price at or above the rises-to price', async () => {
      await store.createWithReserve(bot(), reserve(), async () => {});
      await expect(
        store.setExits({ botId: BOT, exits: { exitBelow: A('70000'), exitAbove: A('69000') }, at: AT, from: ['running'] }),
      ).rejects.toThrow(/grid_bots_exits_ck/);
    });
  });
});
