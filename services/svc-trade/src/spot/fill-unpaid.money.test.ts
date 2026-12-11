/**
 * A spot fill is written to `trade.fills` before the ledger posts `tradeFill`. When the ledger refuses that post for
 * longer than the bus redelivers the fill event, the event is abandoned and the fill rows stand unpaid. A close of either
 * order then must not release `hold − Σfills`: that leaves the unpaid slice in the hold for good, with nothing to report it.
 *
 * A close refuses while any of the order's fills is unpaid, the fill-booking control pays it through the same settle path
 * the bus runs and closes what the engine already took off the book, and a control names any closed order whose hold is
 * not zero.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { MemoryLedger, houseFees, orderHoldAccount, parseAmount as amt, userAvailable, type PostRequest } from '@intafaced/ledger-client';
import { principalFor, StubMatching } from './testing.js';
import { fillIdFor, orderIdFor } from './ids.js';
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

/** What `DEFAULT_MAX_DELIVER` gives one fill event before the bus abandons it (packages/events jetstream-bus.ts). */
const REDELIVERY_BUDGET = 5;

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
let restoreLimits: () => void = () => undefined;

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

const MAKER_ID = orderIdFor(BOB, MARKET_ID, 'unpaid-fill-maker');
const TAKER_ID = orderIdFor(ALICE, MARKET_ID, 'unpaid-fill-taker');

/** The in-memory ledger, refusing every `tradeFill` post while `down` (a ledger restart longer than the budget). */
function ledgerThatRefusesFills(ledger: MemoryLedger): {
  ledger: MemoryLedger;
  setDown(down: boolean): void;
  refuse(keys: (key: string) => boolean): void;
} {
  let refused: (key: string) => boolean = () => false;
  const gated = new Proxy(ledger, {
    get(target, prop) {
      if (prop === 'post') {
        return async (request: PostRequest) => {
          if (refused(request.idempotencyKey)) throw new Error('ledger unavailable (TEST restart)');
          return target.post(request);
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  return {
    ledger: gated,
    setDown: (d) => void (refused = d ? (key) => key.startsWith('trade.fill:') : () => false),
    refuse: (keys) => void (refused = keys),
  };
}

async function setup() {
  const memory = new MemoryLedger();
  const matching = new StubMatching();
  await resetAndListMarket(database(), memory, matching);
  await fund(memory, BOB, 'BTC', '5');
  await fund(memory, ALICE, 'USDT', '100000');
  const gate = ledgerThatRefusesFills(memory);
  const trade = tradeOver(database(), gate.ledger, matching);
  // A maker rests a sell of 2 BTC at 50,000 USDT; a taker buys 1 BTC against it.
  await trade.placeOrder(principalFor(BOB), {
    marketId: MARKET_ID,
    side: 'sell',
    type: 'limit',
    qty: amt('2'),
    price: amt('50000'),
    clientOrderId: 'unpaid-fill-maker',
  });
  await trade.placeOrder(principalFor(ALICE), {
    marketId: MARKET_ID,
    side: 'buy',
    type: 'limit',
    qty: amt('1'),
    price: amt('50000'),
    clientOrderId: 'unpaid-fill-taker',
  });
  const status = async (id: string) =>
    (await database().sql<Array<{ status: string }>>`SELECT status FROM trade.orders WHERE id = ${id}`)[0]?.status;
  const makerHold = async () => (await memory.balance(orderHoldAccount(BOB, 'BTC', MAKER_ID))).amount;
  const takerHold = async () => (await memory.balance(orderHoldAccount(ALICE, 'USDT', TAKER_ID))).amount;
  return { memory, matching, gate, trade, status, makerHold, takerHold };
}

/** The fill event, delivered once: the ledger is down, so it throws after writing both fill rows. */
const fillEvent = {
  marketId: MARKET_ID,
  makerOrderId: MAKER_ID,
  takerOrderId: TAKER_ID,
  price: '50000',
  qty: '1',
  sequence: 1,
  makerAccountId: BOB,
  takerAccountId: ALICE,
};

describe('a fill written but not paid by the ledger (#12374)', () => {
  it('refuses tradeFill past the redelivery budget: neither order closes, both holds stay whole, and the control pays the fill later', async () => {
    const { memory, gate, trade, status, makerHold, takerHold } = await setup();
    const takerHeldAtPlace = await takerHold();
    expect(await makerHold()).toBe(amt('2'));

    gate.setDown(true);
    for (let attempt = 0; attempt < REDELIVERY_BUDGET; attempt += 1) {
      await expect(trade.settleFillEvent(fillEvent)).rejects.toThrow();
    }
    // The bus gives up here. Both fill rows are written; the ledger is back.
    expect(await database().sql`SELECT id FROM trade.fills`).toHaveLength(2);
    gate.setDown(false);
    expect(await memory.getTxByKey(`trade.fill:${fillIdFor(MARKET_ID, 1)}`)).toBeNull();

    // The maker cancels the rest: the engine took 1 BTC off the book. The close waits for the unpaid fill.
    await expect(trade.releaseOnCancelEvent(MAKER_ID, '1', 'requested')).rejects.toMatchObject({ code: 'trade.fill_unpaid' });
    // The taker filled in full: its close waits too.
    await expect(trade.releaseOnCancelEvent(TAKER_ID, '0', 'requested')).rejects.toMatchObject({ code: 'trade.fill_unpaid' });
    expect(await status(MAKER_ID)).toBe('open');
    expect(await status(TAKER_ID)).toBe('open');
    expect(await makerHold()).toBe(amt('2'));
    expect(await takerHold()).toBe(takerHeldAtPlace);

    // The fill-booking control pays the fill through the settle path the bus runs, then closes both orders.
    const swept = await trade.sweepUnbookedFills({ minAgeSeconds: 0 });
    expect(swept).toMatchObject({ paid: 1, unpaid: [] });
    expect(await memory.getTxByKey(`trade.fill:${fillIdFor(MARKET_ID, 1)}`)).not.toBeNull();
    expect(await status(TAKER_ID)).toBe('filled');
    expect(await status(MAKER_ID)).toBe('cancelled');

    // Money invariants: no hold is stranded, each side received the fill less its own fee as written on its fill row.
    expect(await makerHold()).toBe(0n);
    expect(await takerHold()).toBe(0n);
    const fees = await database().sql<Array<{ liquidity: string; fee_amount: string }>>`
      SELECT liquidity, fee_amount::text FROM trade.fills ORDER BY liquidity
    `;
    const makerFee = amt(fees.find((f) => f.liquidity === 'maker')!.fee_amount);
    const takerFee = amt(fees.find((f) => f.liquidity === 'taker')!.fee_amount);
    expect((await memory.balance(userAvailable(BOB, 'USDT'))).amount).toBe(amt('50000') - makerFee);
    expect((await memory.balance(userAvailable(BOB, 'BTC'))).amount).toBe(amt('4'));
    expect((await memory.balance(userAvailable(ALICE, 'BTC'))).amount).toBe(amt('1') - takerFee);
    expect((await memory.balance(userAvailable(ALICE, 'USDT'))).amount).toBe(amt('50000'));
    expect((await memory.balance(houseFees('trade', 'USDT'))).amount).toBe(makerFee);
    expect((await memory.balance(houseFees('trade', 'BTC'))).amount).toBe(takerFee);
    expect(memory.totalsByAsset()).toEqual({ BTC: '0', USDT: '0' });

    // Once paid and closed, both controls are quiet.
    expect(await trade.sweepUnbookedFills({ minAgeSeconds: 0 })).toMatchObject({ paid: 0, unpaid: [] });
    expect(await trade.checkClosedOrderHolds({ minAgeSeconds: 0 })).toMatchObject({ stranded: [] });
  });

  it('a fill the ledger still refuses is named by the control, loudly, and its orders stay open with their holds', async () => {
    const { gate, trade, status, makerHold } = await setup();
    gate.setDown(true);
    for (let attempt = 0; attempt < REDELIVERY_BUDGET; attempt += 1) {
      await expect(trade.settleFillEvent(fillEvent)).rejects.toThrow();
    }
    const swept = await trade.sweepUnbookedFills({ minAgeSeconds: 0 });
    expect(swept.paid).toBe(0);
    expect(swept.unpaid).toEqual([
      expect.objectContaining({ marketId: MARKET_ID, sequence: 1, fillId: fillIdFor(MARKET_ID, 1), error: expect.any(String) }),
    ]);
    await expect(trade.releaseOnCancelEvent(MAKER_ID, '1', 'requested')).rejects.toMatchObject({ code: 'trade.fill_unpaid' });
    expect(await status(MAKER_ID)).toBe('open');
    expect(await makerHold()).toBe(amt('2'));
  });

  it('a closed order whose hold is not zero is named by the control on every run until it is', async () => {
    const { trade, makerHold } = await setup();
    // A row closed with its hold still there, written directly.
    await database().sql`UPDATE trade.orders SET status = 'cancelled' WHERE id = ${MAKER_ID}`;
    expect(await makerHold()).toBe(amt('2'));
    const first = await trade.checkClosedOrderHolds({ minAgeSeconds: 0 });
    expect(first.stranded).toEqual([{ orderId: MAKER_ID, userId: BOB, assetId: 'BTC', amount: '2', status: 'cancelled' }]);
    const again = await trade.checkClosedOrderHolds({ minAgeSeconds: 0 });
    expect(again.stranded).toEqual(first.stranded);
  });

  it('a close that fails after the control paid the fill is retried on the next run, and ends as the engine said (expired)', async () => {
    const { gate, trade, status, makerHold } = await setup();
    gate.setDown(true);
    for (let attempt = 0; attempt < REDELIVERY_BUDGET; attempt += 1) {
      await expect(trade.settleFillEvent(fillEvent)).rejects.toThrow();
    }
    await expect(trade.releaseOnCancelEvent(MAKER_ID, '1', 'expired')).rejects.toMatchObject({ code: 'trade.fill_unpaid' });
    // The ledger is back for the fill, but the maker's release is refused once (a restart between paying and closing).
    gate.refuse((key) => key === `order.release:${MAKER_ID}:0`);
    const first = await trade.sweepUnbookedFills({ minAgeSeconds: 0 });
    expect(first).toMatchObject({ paid: 1, unpaid: [], unclosed: [{ orderId: MAKER_ID, error: 'ledger unavailable (TEST restart)' }] });
    expect(await status(MAKER_ID)).toBe('open');
    expect(await makerHold()).toBe(amt('1'));

    gate.refuse(() => false);
    const second = await trade.sweepUnbookedFills({ minAgeSeconds: 0 });
    expect(second).toMatchObject({ paid: 0, unpaid: [], unclosed: [] });
    expect(await status(MAKER_ID)).toBe('expired');
    expect(await makerHold()).toBe(0n);
  });

  it('a match the ledger keeps refusing goes to the back of the queue, so the next one is still paid', async () => {
    const { memory, gate, trade } = await setup();
    await trade.placeOrder(principalFor(ALICE), {
      marketId: MARKET_ID,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('50000'),
      clientOrderId: 'unpaid-fill-taker-2',
    });
    const secondTaker = orderIdFor(ALICE, MARKET_ID, 'unpaid-fill-taker-2');
    gate.setDown(true);
    await expect(trade.settleFillEvent(fillEvent)).rejects.toThrow();
    await database().sql`UPDATE trade.fills SET created_at = now() - interval '1 minute' WHERE sequence = 1`;
    await expect(trade.settleFillEvent({ ...fillEvent, takerOrderId: secondTaker, sequence: 2 })).rejects.toThrow();
    gate.refuse((key) => key === `trade.fill:${fillIdFor(MARKET_ID, 1)}`);

    const first = await trade.sweepUnbookedFills({ minAgeSeconds: 0, limit: 1 });
    expect(first).toMatchObject({ examined: 1, paid: 0, unpaid: [expect.objectContaining({ sequence: 1 })] });
    const second = await trade.sweepUnbookedFills({ minAgeSeconds: 0, limit: 1 });
    expect(second).toMatchObject({ examined: 1, paid: 1, unpaid: [] });
    expect(await memory.getTxByKey(`trade.fill:${fillIdFor(MARKET_ID, 2)}`)).not.toBeNull();
    const third = await trade.sweepUnbookedFills({ minAgeSeconds: 0, limit: 1 });
    expect(third).toMatchObject({ examined: 1, paid: 0, unpaid: [expect.objectContaining({ sequence: 1 })] });
  });

  it('an amend down while a fill is unpaid releases only what the book no longer needs: the unpaid slice stays in the hold (#13650)', async () => {
    const { memory, matching, gate, trade, status, makerHold } = await setup();
    gate.setDown(true);
    for (let attempt = 0; attempt < REDELIVERY_BUDGET; attempt += 1) {
      await expect(trade.settleFillEvent(fillEvent)).rejects.toThrow();
    }
    gate.setDown(false);
    // The engine executed 1 of the maker's 2 BTC; 1 rests. The maker lowers it to 0.4.
    matching.scriptLive(MAKER_ID, MARKET_ID, '1', 1, BOB);
    const amended = await trade.amendOrder(principalFor(BOB), MAKER_ID, { qty: amt('0.4') });
    expect(amended).toMatchObject({ accepted: true, code: 'AMENDED' });
    expect(amended.order.qty).toBe(amt('1.4'));

    // The release is 0.6, the part the book gave up. The hold keeps the unpaid 1 BTC and the 0.4 still resting.
    expect(await memory.getTxByKey(`trade.fill:${fillIdFor(MARKET_ID, 1)}`)).toBeNull();
    expect(await makerHold()).toBe(amt('1.4'));
    expect((await memory.balance(userAvailable(BOB, 'BTC'))).amount).toBe(amt('3.6'));

    // The unpaid fill is still paid from that hold, and what rests is still covered.
    const swept = await trade.sweepUnbookedFills({ minAgeSeconds: 0 });
    expect(swept).toMatchObject({ paid: 1, unpaid: [] });
    expect(await makerHold()).toBe(amt('0.4'));
    expect(await status(MAKER_ID)).toBe('open');
    expect(memory.totalsByAsset()).toEqual({ BTC: '0', USDT: '0' });
  });

  it('a stranded closed order is named on every run without taking the place of an order not read yet', async () => {
    const { trade } = await setup();
    await database().sql`UPDATE trade.orders SET status = 'cancelled', updated_at = now() - interval '2 minutes' WHERE id = ${MAKER_ID}`;
    await database().sql`UPDATE trade.orders SET status = 'cancelled', updated_at = now() - interval '1 minute' WHERE id = ${TAKER_ID}`;
    const first = await trade.checkClosedOrderHolds({ minAgeSeconds: 0, limit: 1 });
    expect(first.stranded.map((s) => s.orderId)).toEqual([MAKER_ID]);
    const second = await trade.checkClosedOrderHolds({ minAgeSeconds: 0, limit: 1 });
    expect(second.stranded.map((s) => s.orderId).sort()).toEqual([MAKER_ID, TAKER_ID].sort());
  });
});
