import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { marketMaker, marketMakerOrderHoldAccount, MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { orderIdFor } from '../spot/ids.js';
import type { EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import { principalFor, READY_MARKET_LIFECYCLE, READY_MARKET_NOW, readyMarket, StubMatching } from '../spot/testing.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import {
  ALICE,
  fund,
  MARKET_ID,
  openTradeDatabase,
  publishTestCreditLimits,
  resetAndListMarket,
  tradeOver,
} from '../spot/__tests__/saga-trade-fixture.js';
import { cancelSeedMarket, MM_MATCHING_ACCOUNT_ID, seedMarket } from './seed-market.js';
import { seedOrdersOver } from './seed-orders.js';

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
let restoreLimits: () => void = () => undefined;

beforeAll(async () => {
  restoreLimits = publishTestCreditLimits();
  ({ db, stop } = await openTradeDatabase());
}, 120_000);

afterAll(async () => {
  restoreLimits();
  await db?.drop();
  await stop();
}, 30_000);

const RUN = { marketId: MARKET_ID, baseAsset: 'BTC', quoteAsset: 'USDT', levels: 1, runId: 'run-unsettled' };
const TAKER = orderIdFor(ALICE, MARKET_ID, 'seed-taker');

function answering(fillsOnSubmit: boolean): Pick<MatchingClient, 'submit' | 'cancel'> {
  const submit = async (_market: string, r: EngineSubmitRequest): Promise<EngineSubmitResult> => ({
    accepted: true,
    sequence: 1,
    fills:
      fillsOnSubmit && r.side === 'sell'
        ? [
            {
              sequence: 7,
              makerOrderId: TAKER,
              makerAccountId: ALICE,
              takerOrderId: r.orderId,
              takerAccountId: MM_MATCHING_ACCOUNT_ID,
              takerSide: 'sell',
              price: '101',
              qty: '1',
            },
          ]
        : [],
    resting: {
      kind: 'book',
      orderId: r.orderId,
      accountId: r.accountId,
      side: r.side,
      price: r.price ?? '0',
      remaining: r.qty,
      sequence: 1,
    },
    rejected: null,
    cancellations: [],
    triggered: [],
  });
  return {
    submit,
    cancel: async (_market, orderId) => ({
      cancelled: true,
      orderId,
      sequence: 9,
      cancellation: { orderId, accountId: MM_MATCHING_ACCOUNT_ID, remainingQty: '0.6', sequence: 9, reason: 'requested' },
    }),
  };
}

const soldToAlice = (makerOrderId: string, qty: string) => ({
  marketId: MARKET_ID,
  makerOrderId,
  takerOrderId: TAKER,
  price: '101',
  qty,
  sequence: 7,
});

async function seeded(fillsOnSubmit = false) {
  if (!db) throw new Error('database not ready');
  const memory = new MemoryLedger();
  const book = new StubMatching();
  await resetAndListMarket(db, memory, book);
  await fund(memory, ALICE, 'USDT', '1000');
  await memory.post(recipes.marketMakerSeedFund({ assetId: 'USDT', amount: amt('1000'), seedId: 'usdt' }));
  await memory.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: amt('10'), seedId: 'btc' }));
  const trade = tradeOver(db, memory, book);
  await trade.placeOrder(principalFor(ALICE), {
    marketId: MARKET_ID,
    side: 'buy',
    type: 'limit',
    qty: amt('1'),
    price: amt('101'),
    clientOrderId: 'seed-taker',
  });
  const ledger = tradeLedgerOver(memory);
  const matching = answering(fillsOnSubmit);
  const orders = seedOrdersOver(db.sql, trade);
  const seed = () =>
    seedMarket(
      { ...RUN, midPrice: '100', halfSpreadBps: 100, stepBps: 0, qtyPerLevel: '1' },
      {
        ledger,
        matching,
        orders,
        market: readyMarket(MARKET_ID),
        lifecycleMarket: readyMarket(MARKET_ID),
        marketLifecycle: READY_MARKET_LIFECYCLE,
        now: READY_MARKET_NOW,
      },
    );
  const result = await seed();
  const sell = result.placements.find((p) => p.intent.side === 'sell');
  if (!sell) throw new Error('no sell level was seeded');
  const held = async () => (await memory.balance(marketMakerOrderHoldAccount('BTC', sell.orderId))).amount;
  const free = async () => (await memory.balance(marketMaker('BTC'))).amount;
  return { trade, sell, held, free, seed, cancel: () => cancelSeedMarket(RUN, { ledger, matching, orders }) };
}

describe('a house seed order closes like any other order', () => {
  // Catches: cancelling a seed run released the whole hold while a matched fill was still settling, so the fill could not be paid.
  it('a cancel that arrives before the fill keeps the hold; the fill is paid from it and the rest goes back once', async () => {
    const { trade, sell, held, free, cancel } = await seeded();
    expect(await held()).toBe(amt('1'));

    const cancelled = await cancel();
    expect(cancelled.placements.find((p) => p.orderId === sell.orderId)?.status).toBe('close_waits_for_fill');
    expect(await held()).toBe(amt('1'));

    await trade.settleFillEvent(soldToAlice(sell.orderId, '0.4'));
    expect(await held()).toBe(amt('0.6'));
    await trade.releaseOnCancelEvent(sell.orderId, '0.6', 'requested');
    expect(await held()).toBe(0n);
    expect(await free()).toBe(amt('9.6'));
  });

  // Catches: a seed submit that came back with fills was treated as refused, and its whole hold was released before those fills were paid.
  it('a seed that fills as it is placed keeps its hold', async () => {
    const { sell, held, free } = await seeded(true);
    expect(sell.status).toBe('manufactured_cross');
    expect(await held()).toBe(amt('1'));
    expect(await free()).toBe(amt('9'));
  });

  // Catches: run names started again at 1 after a restart, so a level reused an old order's id, drew no new hold and rested on the book unfunded.
  it('a level whose order id was used before is not placed again', async () => {
    const { trade, sell, seed } = await seeded();
    await trade.releaseOnCancelEvent(sell.orderId, '1', 'requested');
    const again = await seed();
    expect(again.placements.map((p) => p.status)).toEqual(['record_failed', 'record_failed']);
  });

  // Catches: a reconcile looked for a seed order's hold in a customer account, found none, and closed the order with the house's money still held.
  it('a reconcile sees the house hold and keeps the order open when the engine does not list it', async () => {
    const { trade, sell, held } = await seeded();
    const verdict = await trade.reconcileOrder(sell.orderId);
    expect(verdict).toMatchObject({ case: 'open_hold_no_engine_unknown', holdBefore: '1' });
    expect(await held()).toBe(amt('1'));
  });
});
