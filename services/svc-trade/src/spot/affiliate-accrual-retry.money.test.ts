import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { MemoryLedger, houseFees, parseAmount as amt, type PostRequest } from '@intafaced/ledger-client';
import type { AffiliateFeeLeg } from './affiliate-accrue.js';
import { principalFor, StubMatching } from './testing.js';
import { parseFeeScheduleJson, type OwnerFeeSchedule } from './fee-schedule.js';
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

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
let restoreLimits: () => void = () => undefined;

beforeAll(async () => {
  restoreLimits = publishTestCreditLimits();
  const opened = await openTradeDatabase();
  db = opened.db;
  stop = opened.stop;
});

afterAll(async () => {
  restoreLimits();
  await db?.drop();
  await stop();
});

const database = () => {
  if (!db) throw new Error('database not ready');
  return db;
};

const MAKER_ID = orderIdFor(BOB, MARKET_ID, 'owed-accrual-maker');
const TAKER_ID = orderIdFor(ALICE, MARKET_ID, 'owed-accrual-taker');
const FILL_ID = fillIdFor(MARKET_ID, 1);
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

type Sweep = (limit?: number) => Promise<{ handed: string[]; failures: Array<{ feeEventId: string; error: string }> }>;

// Catches: a commission lost when svc-identity misses the one accrue call after a fill; the owed row, the booking stamp and the retry only meet on the real table.
describe('a trade fee whose affiliate accrual fails is owed until it is delivered (#16094)', () => {
  let identityUp: boolean;
  let accrued: AffiliateFeeLeg[];
  let paid: string[];
  let memory: MemoryLedger;
  let afterPost: () => void;
  let trade: ReturnType<typeof tradeOver>;

  const sweep = async (limit?: number) => {
    const run = Reflect.get(trade, 'sweepAffiliateAccruals') as Sweep | undefined;
    return run ? run.call(trade, limit) : { handed: [], failures: [] };
  };

  beforeEach(() => arrange());

  async function arrange(feeSchedule?: OwnerFeeSchedule) {
    identityUp = true;
    accrued = [];
    paid = [];
    afterPost = () => undefined;
    memory = new MemoryLedger();
    const matching = new StubMatching();
    await resetAndListMarket(database(), memory, matching);
    await fund(memory, BOB, 'BTC', '5');
    await fund(memory, ALICE, 'USDT', '100000');
    const ledger = new Proxy(memory, {
      get(target, prop) {
        if (prop === 'post') {
          return async (request: PostRequest) => {
            const posted = await target.post(request);
            if (request.idempotencyKey.startsWith('trade.fill:')) afterPost();
            return posted;
          };
        }
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    trade = tradeOver(database(), ledger, matching, feeSchedule, {
      affiliateAccrue: {
        accrueTradeFee: async (leg) => {
          if (!identityUp) throw new Error('identity restarting (503)');
          accrued.push(leg);
        },
      },
      affiliatePayout: { payoutTradeFee: async (feeEventId) => void paid.push(feeEventId) },
    });
    for (const [who, side, qty, clientOrderId] of [
      [BOB, 'sell', '2', 'owed-accrual-maker'],
      [ALICE, 'buy', '1', 'owed-accrual-taker'],
    ] as const) {
      await trade.placeOrder(principalFor(who), {
        marketId: MARKET_ID,
        side,
        type: 'limit',
        qty: amt(qty),
        price: amt('50000'),
        clientOrderId,
      });
    }
  }

  async function expectBothLegsOnce() {
    const makerFee = (await memory.balance(houseFees('trade', 'USDT'))).amount;
    const takerFee = (await memory.balance(houseFees('trade', 'BTC'))).amount;
    expect(makerFee > 0n && takerFee > 0n).toBe(true);
    const byEvent = (a: AffiliateFeeLeg, b: AffiliateFeeLeg) => a.feeEventId.localeCompare(b.feeEventId);
    expect([...accrued].sort(byEvent)).toEqual([
      { userId: BOB, feeAmount: makerFee, feeAsset: 'USDT', feeEventId: `${FILL_ID}:maker` },
      { userId: ALICE, feeAmount: takerFee, feeAsset: 'BTC', feeEventId: `${FILL_ID}:taker` },
    ]);
    expect([...paid].sort()).toEqual([`${FILL_ID}:maker`, `${FILL_ID}:taker`]);
  }

  it('keeps the fill, stays owed through a failed retry, then is delivered exactly once', async () => {
    identityUp = false;
    await trade.settleFillEvent(fillEvent);
    expect(await memory.getTxByKey(`trade.fill:${FILL_ID}`)).not.toBeNull();
    const retry = await sweep();

    identityUp = true;
    await sweep();
    await expectBothLegsOnce();
    expect(retry.failures.map((f) => [f.feeEventId, f.error]).sort()).toEqual([
      [`${FILL_ID}:maker`, 'identity restarting (503)'],
      [`${FILL_ID}:taker`, 'identity restarting (503)'],
    ]);

    await sweep();
    await trade.settleFillEvent(fillEvent);
    await expectBothLegsOnce();
  });

  it('a crash after the ledger paid the fill and before svc-trade noted it still leaves the commission owed', async () => {
    afterPost = () => {
      throw new Error('process died (TEST)');
    };
    await expect(trade.settleFillEvent(fillEvent)).rejects.toThrow('process died (TEST)');
    expect(accrued).toEqual([]);

    afterPost = () => undefined;
    expect(await trade.sweepUnbookedFills({ minAgeSeconds: 0 })).toMatchObject({ alreadyBooked: 1, unpaid: [] });
    await sweep();
    await expectBothLegsOnce();
  });

  it('an accrual svc-identity keeps refusing goes to the back of the queue, so the next one is delivered', async () => {
    identityUp = false;
    await trade.settleFillEvent(fillEvent);
    const [first] = (await sweep(1)).failures;
    const [second] = (await sweep(1)).failures;
    expect([first?.feeEventId, second?.feeEventId].sort()).toEqual([`${FILL_ID}:maker`, `${FILL_ID}:taker`]);
  });

  it('owes the taker fee net of the maker rebate paid out of it, and nothing on the maker leg that paid no fee', async () => {
    const row = {
      pairGroup: 'test-rebate',
      tierId: 'regular',
      zeroFee: false,
      makerBps: '0',
      takerBps: '20',
      makerRebateBps: '5',
      minFee: null,
    };
    await arrange(
      parseFeeScheduleJson(JSON.stringify({ published: true, version: 'test-rebate', defaultPairGroup: 'test-rebate', rows: [row] })),
    );
    await trade.settleFillEvent(fillEvent);
    expect(await memory.getTxByKey(`trade.fill.rebate:${FILL_ID}`)).not.toBeNull();
    const kept = (await memory.balance(houseFees('trade', 'BTC'))).amount;
    expect(kept).toBe(amt('0.0015'));
    expect(accrued).toEqual([{ userId: ALICE, feeAmount: kept, feeAsset: 'BTC', feeEventId: `${FILL_ID}:taker` }]);
  });
});
