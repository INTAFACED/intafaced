/**
 * The token buyback's IOC buy on Postgres (J-dex-protocol-17): the rewards engine's swept quote is held for one order,
 * a customer ask fills it, the remainder goes back, and a house market-maker ask is refused before and at settlement.
 * Every amount here is TEST.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import {
  LedgerError,
  MemoryLedger,
  POST_IN_FLIGHT_BOUND_SECONDS,
  buybackOrderHoldAccount,
  parseAmount as amt,
  recipes,
  rewardsEngine,
  stampPostAttempts,
  type AccountRef,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import { principalFor, StubMatching } from './testing.js';
import { MM_MATCHING_ACCOUNT_ID } from '../mm/fill-account.js';
import { BUYBACK_MATCHING_ACCOUNT_ID, HOUSE_BUYBACK_USER_UUID } from './buyback-order.js';
import { TradeError } from './types.js';
import {
  ALICE,
  BOB,
  MARKET_ID,
  fund,
  openTradeDatabase,
  publishTestCreditLimits,
  resetAndListMarket,
  tradeOver,
} from './__tests__/saga-trade-fixture.js';

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
let restoreLimits: () => void = () => undefined;
let ledger = new MemoryLedger();
let matching = new StubMatching();

beforeAll(async () => {
  restoreLimits = publishTestCreditLimits();
  const opened = await openTradeDatabase();
  db = opened.db;
  stop = opened.stop;
}, 120_000);

afterAll(async () => {
  restoreLimits();
  await db?.drop();
  await stop();
}, 30_000);

const database = () => {
  if (!db) throw new Error('database not ready');
  return db;
};

const bal = async (ref: AccountRef) => (await ledger.balance(ref)).amount;

/** A TEST fee taken from ALICE, then swept into the rewards engine the way svc-token's buyback run does. */
async function sweepIntoRewards(amount: string): Promise<void> {
  await fund(ledger, ALICE, 'USDT', amount);
  await ledger.post(
    recipes.feeCharge({ mode: 'asset', module: 'trade', chargeId: 'buyback-test', userId: ALICE, assetId: 'USDT', amount: amt(amount) }),
  );
  await ledger.post(recipes.sweepFeesToRewards({ windowId: 'buyback-test', sourceModule: 'trade', assetId: 'USDT', amount: amt(amount) }));
}

async function bobAsk(qty: string, price: string) {
  return tradeOver(database(), ledger, matching).placeOrder(principalFor(BOB), {
    marketId: MARKET_ID,
    side: 'sell',
    type: 'limit',
    qty: amt(qty),
    price: amt(price),
    clientOrderId: `ask-${qty}-${price}`,
  });
}

async function refusal(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (err) {
    return err instanceof TradeError ? err.code : String(err);
  }
}

/** A ledger whose buyback hold post times out with no answer, after (`booked`) or before it commits. */
function timingOutHold(base: MemoryLedger, booked: boolean): MemoryLedgerBook {
  return new Proxy(base, {
    get(target, key) {
      if (key === 'post') {
        return async (req: PostRequest) => {
          if (!req.idempotencyKey.startsWith('order.hold.buyback:')) return target.post(req);
          if (booked) await target.post(req);
          throw new Error('ledger request timed out');
        };
      }
      const value = Reflect.get(target, key) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as MemoryLedgerBook;
}

function doorRefusedHold(base: MemoryLedger, readKeys: string[]): MemoryLedgerBook {
  return new Proxy(base, {
    get(target, key) {
      if (key === 'post') {
        return async (req: PostRequest) => {
          if (!req.idempotencyKey.startsWith('order.hold.buyback:')) return target.post(req);
          const err = new LedgerError('not granted', 'ledger.caller_forbidden');
          stampPostAttempts(err, 1);
          throw err;
        };
      }
      if (key === 'getTxByKey') {
        return async (idempotencyKey: string) => {
          readKeys.push(idempotencyKey);
          return target.getTxByKey(idempotencyKey);
        };
      }
      const value = Reflect.get(target, key) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as MemoryLedgerBook;
}

beforeEach(async () => {
  ledger = new MemoryLedger();
  matching = new StubMatching();
  await resetAndListMarket(database(), ledger, matching);
  await fund(ledger, BOB, 'BTC', '5');
  await sweepIntoRewards('200');
});

describe('the buyback IOC buy', () => {
  it('lets one of many concurrent calls under one run id place the order; the rest wait or get it, never a raw key clash', async () => {
    // Every call carries the same id and the same (user, market, run id), so the intent insert races on both unique
    // keys at once. A loser must refuse as in flight or return the winner's order, never raise 23505.
    for (let round = 0; round < 25; round += 1) {
      const clientOrderId = `race-${round}`;
      matching.scriptFills([], { cancelRemainder: '0.1' });
      const before = matching.submitted.length;
      const outcomes = await Promise.all(
        Array.from({ length: 8 }, () =>
          tradeOver(database(), ledger, matching)
            .placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('0.1'), price: amt('100'), clientOrderId })
            .then((r) => `placed:${r.orderId}`)
            .catch((err: unknown) => (err instanceof TradeError ? err.code : String(err))),
        ),
      );
      const odd = outcomes.filter((o) => !o.startsWith('placed:') && o !== 'trade.buyback_in_flight');
      expect(odd, `round ${round}`).toEqual([]);
      expect(new Set(outcomes.filter((o) => o.startsWith('placed:'))).size, `round ${round}`).toBe(1);
      expect(matching.submitted.length - before, `round ${round}`).toBe(1);
    }
    const rows = await database().sql`SELECT id FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID}`;
    expect(rows).toHaveLength(25);
    // Every run was cancelled whole, so the rewards engine holds all it was swept and nothing is left in a hold.
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('200'));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('keeps the row in hold_unknown when the hold post times out unbooked, and holds nothing', async () => {
    const trade = tradeOver(database(), timingOutHold(ledger, false), matching);
    const code = await refusal(() =>
      trade.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-7' }),
    );
    expect(code).toBe('trade.hold_unknown');
    const rows = await database().sql<
      Array<{ status: string }>
    >`SELECT status FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID}`;
    expect(rows.map((r) => r.status)).toEqual(['hold_unknown']);
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('200'));
    expect(matching.submitted).toHaveLength(0);
    // A retry under the same run id waits; it never posts a second hold or resubmits.
    expect(
      await refusal(() => trade.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-7' })),
    ).toBe('trade.buyback_in_flight');
  });

  it('resolves a door-refused buyback hold via sweepHoldUnknown: absent past bound frees the run (#12463)', async () => {
    const readKeys: string[] = [];
    const failing = tradeOver(database(), doorRefusedHold(ledger, readKeys), matching);
    expect(
      await refusal(() => failing.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-11' })),
    ).toBe('trade.hold_unknown');

    const [stuck] = await database().sql<Array<{ id: string; status: string }>>`
      SELECT id, status::text FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id = 'run-11'
    `;
    expect(stuck).toBeDefined();
    const orderId = stuck ? stuck.id : '';
    expect(stuck?.status).toBe('hold_unknown');

    expect(
      await refusal(() => failing.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-11' })),
    ).toBe('trade.buyback_in_flight');

    readKeys.length = 0;
    const kept = await failing.sweepHoldUnknown();
    expect(kept.stillUnknown).toEqual([orderId]);
    expect(kept.absent).toEqual([]);
    expect(readKeys).toEqual([`order.hold.buyback:${orderId}`]);

    await database().sql`
      UPDATE trade.orders
         SET updated_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 5})
       WHERE id = ${orderId}
    `;

    readKeys.length = 0;
    const swept = await failing.sweepHoldUnknown();
    expect(swept.absent).toEqual([orderId]);
    expect(swept.booked).toEqual([]);
    expect(readKeys).toEqual([`order.hold.buyback:${orderId}`]);
    expect(await database().sql`SELECT id FROM trade.orders WHERE id = ${orderId}`).toHaveLength(0);
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('200'));
    expect(ledger.journal().some((tx) => tx.reason === 'order.hold.buyback.released')).toBe(false);

    matching.scriptFills([], { cancelRemainder: '1' });
    const healthy = tradeOver(database(), ledger, matching);
    const placed = await healthy.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-11' });
    expect(placed.orderId).toBe(orderId);
    expect(placed.status).toBe('cancelled');
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('200'));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('resolves a door-refused buyback hold via sweepHoldUnknown: present past bound releases the booked hold (#12463)', async () => {
    const readKeys: string[] = [];
    const failing = tradeOver(database(), doorRefusedHold(ledger, readKeys), matching);
    expect(
      await refusal(() => failing.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-12' })),
    ).toBe('trade.hold_unknown');

    const [stuck] = await database().sql<Array<{ id: string }>>`
      SELECT id FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id = 'run-12'
    `;
    const orderId = stuck ? stuck.id : '';
    expect(orderId).not.toBe('');

    await ledger.post(recipes.buybackOrderHold({ orderId, quoteAsset: 'USDT', amount: amt('100') }));
    expect(await bal(buybackOrderHoldAccount('USDT', orderId))).toBe(amt('100'));
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('100'));

    await database().sql`
      UPDATE trade.orders
         SET created_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 5}),
             updated_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 5})
       WHERE id = ${orderId}
    `;

    readKeys.length = 0;
    const healthy = tradeOver(database(), doorRefusedHold(ledger, readKeys), matching);
    const swept = await healthy.sweepHoldUnknown();
    expect(swept.booked).toEqual([orderId]);
    expect(swept.absent).toEqual([]);
    expect(readKeys).toContain(`order.hold.buyback:${orderId}`);
    expect(readKeys).not.toContain(`order.hold:${orderId}`);
    expect(matching.submitted).toHaveLength(0);
    expect(await bal(buybackOrderHoldAccount('USDT', orderId))).toBe(0n);
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('200'));
    expect(ledger.journal().some((tx) => tx.reason === 'order.hold.buyback.released')).toBe(true);
    expect(ledger.totalsByAsset()).toEqual({ USDT: '0', BTC: '0' });
    expect(ledger.reconcile()).toEqual({ ok: true });

    const retry = await tradeOver(database(), ledger, matching).placeBuybackIocBuy({
      symbol: 'BTC/USDT',
      qty: amt('1'),
      price: amt('100'),
      clientOrderId: 'run-12',
    });
    expect(retry).toEqual({ orderId, status: 'rejected', filledQty: 0n, held: amt('100'), spent: 0n });
  });

  it('resolves a door-refused buyback hold via sweepHoldUnknown: present inside taker cap submits with house:buyback (#12463)', async () => {
    const ask = await bobAsk('0.5', '100');
    const readKeys: string[] = [];
    const failing = tradeOver(database(), doorRefusedHold(ledger, readKeys), matching);
    expect(
      await refusal(() => failing.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-13' })),
    ).toBe('trade.hold_unknown');

    const [stuck] = await database().sql<Array<{ id: string }>>`
      SELECT id FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id = 'run-13'
    `;
    const orderId = stuck ? stuck.id : '';
    expect(orderId).not.toBe('');

    await ledger.post(recipes.buybackOrderHold({ orderId, quoteAsset: 'USDT', amount: amt('100') }));
    matching.scriptFills([{ makerOrderId: ask.id, makerAccountId: BOB, price: '100', qty: '0.5' }], { cancelRemainder: '0.5' });

    const swept = await tradeOver(database(), ledger, matching).sweepHoldUnknown();
    expect(swept.booked).toEqual([orderId]);
    expect(matching.submitted.at(-1)?.request).toMatchObject({
      orderId,
      accountId: BUYBACK_MATCHING_ACCOUNT_ID,
      side: 'buy',
      tif: 'IOC',
      qty: '1',
      price: '100',
    });
    expect(await bal(buybackOrderHoldAccount('USDT', orderId))).toBe(0n);
    expect(await bal(rewardsEngine('BTC'))).toBe(amt('0.5'));
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('150'));
    expect(ledger.totalsByAsset()).toEqual({ USDT: '0', BTC: '0' });
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('refuses and releases a booked buyback hold in sweepHoldUnknown when a house market-maker ask appeared (#12463)', async () => {
    const readKeys: string[] = [];
    const failing = tradeOver(database(), doorRefusedHold(ledger, readKeys), matching);
    expect(
      await refusal(() => failing.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-14' })),
    ).toBe('trade.hold_unknown');

    const [stuck] = await database().sql<Array<{ id: string }>>`
      SELECT id FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id = 'run-14'
    `;
    const orderId = stuck ? stuck.id : '';
    expect(orderId).not.toBe('');

    await ledger.post(recipes.buybackOrderHold({ orderId, quoteAsset: 'USDT', amount: amt('100') }));
    matching.listOrders = async (marketId: string) => ({
      marketId,
      orders: [
        {
          marketId,
          orderId: 'mm-ask-late',
          accountId: MM_MATCHING_ACCOUNT_ID,
          kind: 'book',
          side: 'sell',
          price: '99',
          remaining: '1',
          sequence: 1,
          version: 1,
        },
      ],
    });

    const swept = await tradeOver(database(), ledger, matching).sweepHoldUnknown();
    expect(swept.booked).toEqual([orderId]);
    expect(matching.submitted).toHaveLength(0);
    expect(await bal(buybackOrderHoldAccount('USDT', orderId))).toBe(0n);
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('200'));
    expect(ledger.totalsByAsset()).toEqual({ USDT: '0', BTC: '0' });
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('recovers pre-fix pending buyback rows past the in-flight bound, both absent and booked (#12463)', async () => {
    const readKeys: string[] = [];
    const failing = tradeOver(database(), doorRefusedHold(ledger, readKeys), matching);
    for (const cid of ['run-15-absent', 'run-15-booked'] as const) {
      expect(
        await refusal(() => failing.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: cid })),
      ).toBe('trade.hold_unknown');
    }
    const rows = await database().sql<Array<{ id: string; client_order_id: string }>>`
      SELECT id, client_order_id FROM trade.orders
       WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id IN ('run-15-absent', 'run-15-booked')
    `;
    const absentId = rows.find((r) => r.client_order_id === 'run-15-absent')?.id ?? '';
    const bookedId = rows.find((r) => r.client_order_id === 'run-15-booked')?.id ?? '';
    expect(absentId).not.toBe('');
    expect(bookedId).not.toBe('');

    await database().sql`
      UPDATE trade.orders
         SET status = 'pending',
             engine_request = NULL,
             created_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 5}),
             updated_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 5})
       WHERE id IN (${absentId}, ${bookedId})
    `;
    await ledger.post(recipes.buybackOrderHold({ orderId: bookedId, quoteAsset: 'USDT', amount: amt('100') }));

    const trade = tradeOver(database(), ledger, matching);
    const swept = await trade.sweepHoldUnknown();
    expect(swept.absent).toEqual([absentId]);
    expect(swept.booked).toEqual([bookedId]);
    expect(await database().sql`SELECT id FROM trade.orders WHERE id = ${absentId}`).toHaveLength(0);
    expect(await bal(buybackOrderHoldAccount('USDT', bookedId))).toBe(0n);
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('200'));
    expect(ledger.totalsByAsset()).toEqual({ USDT: '0', BTC: '0' });
    expect(ledger.reconcile()).toEqual({ ok: true });

    matching.scriptFills([], { cancelRemainder: '1' });
    const placed = await trade.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-15-absent' });
    expect(placed.orderId).toBe(absentId);
    expect(placed.status).toBe('cancelled');
  });

  it('does not delete a buyback row from an absent read started before the in-flight bound elapsed (#12463)', async () => {
    const readKeys: string[] = [];
    const failing = tradeOver(database(), doorRefusedHold(ledger, readKeys), matching);
    expect(
      await refusal(() => failing.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-16' })),
    ).toBe('trade.hold_unknown');

    const [stuck] = await database().sql<Array<{ id: string }>>`
      SELECT id FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id = 'run-16'
    `;
    const orderId = stuck ? stuck.id : '';
    expect(orderId).not.toBe('');

    await database().sql`
      UPDATE trade.orders
         SET updated_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS - 1})
       WHERE id = ${orderId}
    `;

    const stallingReadLedger = new Proxy(ledger, {
      get(target, key) {
        if (key === 'getTxByKey') {
          return async (idempotencyKey: string) => {
            const first = await target.getTxByKey(idempotencyKey);
            const deadline = Date.now() + 10_000;
            while (Date.now() < deadline) {
              const [row] = await database().sql<Array<{ past: boolean }>>`
                SELECT (updated_at <= now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})) AS past
                  FROM trade.orders WHERE id = ${orderId}
              `;
              if (row?.past === true) break;
              await database().sql`SELECT pg_sleep(0.05)`;
            }
            await target.post(recipes.buybackOrderHold({ orderId, quoteAsset: 'USDT', amount: amt('100') }));
            return first;
          };
        }
        const value = Reflect.get(target, key) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as MemoryLedgerBook;

    const firstSweep = await tradeOver(database(), stallingReadLedger, matching).sweepHoldUnknown();
    expect(firstSweep.absent).toEqual([]);
    expect(firstSweep.stillUnknown).toEqual([orderId]);
    expect(await database().sql`SELECT id FROM trade.orders WHERE id = ${orderId}`).toHaveLength(1);
    expect(await bal(buybackOrderHoldAccount('USDT', orderId))).toBe(amt('100'));

    await database().sql`
      UPDATE trade.orders
         SET created_at = now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS + 5})
       WHERE id = ${orderId}
    `;
    const secondSweep = await tradeOver(database(), ledger, matching).sweepHoldUnknown();
    expect(secondSweep.booked).toEqual([orderId]);
    expect(await bal(buybackOrderHoldAccount('USDT', orderId))).toBe(0n);
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('200'));
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('refuses and releases a booked buyback hold in sweepHoldUnknown when the engine sequence regressed (#12463)', async () => {
    const ask = await bobAsk('0.5', '100');
    matching.scriptFills([{ makerOrderId: ask.id, makerAccountId: BOB, price: '100', qty: '0.5' }], { cancelRemainder: '0' });
    await tradeOver(database(), ledger, matching).placeBuybackIocBuy({
      symbol: 'BTC/USDT',
      qty: amt('0.5'),
      price: amt('100'),
      clientOrderId: 'run-17-prior',
    });

    const readKeys: string[] = [];
    const failing = tradeOver(database(), doorRefusedHold(ledger, readKeys), matching);
    expect(
      await refusal(() => failing.placeBuybackIocBuy({ symbol: 'BTC/USDT', qty: amt('1'), price: amt('100'), clientOrderId: 'run-17' })),
    ).toBe('trade.hold_unknown');

    const [stuck] = await database().sql<Array<{ id: string }>>`
      SELECT id FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id = 'run-17'
    `;
    const orderId = stuck ? stuck.id : '';
    expect(orderId).not.toBe('');

    await ledger.post(recipes.buybackOrderHold({ orderId, quoteAsset: 'USDT', amount: amt('100') }));
    matching.depth = async () => ({ bids: [], asks: [], sequence: 0 });

    const beforeSubmits = matching.submitted.length;
    const swept = await tradeOver(database(), ledger, matching).sweepHoldUnknown();
    expect(swept.booked).toEqual([orderId]);
    expect(matching.submitted).toHaveLength(beforeSubmits);
    expect(await bal(buybackOrderHoldAccount('USDT', orderId))).toBe(0n);
    expect(await bal(rewardsEngine('USDT'))).toBe(amt('150'));
    expect(ledger.totalsByAsset()).toEqual({ USDT: '0', BTC: '0' });
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('returns buyback_in_flight without overwriting a live row when another worker claims and draws the hold before balance check (#12463)', async () => {
    const racingLedger = new Proxy(ledger, {
      get(target, key) {
        if (key === 'post') {
          return async (req: PostRequest) => {
            if (!req.idempotencyKey.startsWith('order.hold.buyback:')) return target.post(req);
            await target.post(req);
            const err = new LedgerError('not granted', 'ledger.caller_forbidden');
            stampPostAttempts(err, 1);
            throw err;
          };
        }
        if (key === 'balance') {
          return async (ref: AccountRef) => {
            if (ref.kind === 'hold' && ref.ownerType === 'house') {
              await database().sql`
                UPDATE trade.orders SET status = 'open'
                 WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id = 'run-18'
              `;
              return { assetId: ref.assetId, amount: amt('50') };
            }
            return target.balance(ref);
          };
        }
        const value = Reflect.get(target, key) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as MemoryLedgerBook;

    const code = await refusal(() =>
      tradeOver(database(), racingLedger, matching).placeBuybackIocBuy({
        symbol: 'BTC/USDT',
        qty: amt('1'),
        price: amt('100'),
        clientOrderId: 'run-18',
      }),
    );
    expect(code).toBe('trade.buyback_in_flight');
    const [row] = await database().sql<Array<{ status: string }>>`
      SELECT status::text FROM trade.orders WHERE user_id = ${HOUSE_BUYBACK_USER_UUID} AND client_order_id = 'run-18'
    `;
    expect(row?.status).toBe('open');
  });
});
