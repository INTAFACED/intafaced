import { afterAll, beforeAll, expect } from 'vitest';
import { TradeError } from './types.js';
import type { TestDatabase } from '@intafaced/db';
import { verifyServiceHeaders } from '@intafaced/contracts';
import { MemoryLedger, orderHoldAccount, parseAmount as amt } from '@intafaced/ledger-client';
import { describeMoneyDoor, type MoneyDoorScenario } from '@intafaced/ledger-client/testing/saga';
import { createLedgerClient } from '../ledger-client.js';
import { principalFor, StubMatching } from './testing.js';
import { orderIdFor } from './ids.js';
import {
  ALICE,
  MARKET_ID,
  SECRET,
  fund,
  openTradeDatabase,
  publishTestCreditLimits,
  resetAndListMarket,
  tradeOverLayered,
} from './__tests__/saga-trade-fixture.js';
import { withPreTradeCreditPlace } from '../futures/pretrade-credit.js';
import { withPositionModePlace } from '../futures/position-mode.js';

const tradeOver = tradeOverLayered(withPreTradeCreditPlace, withPositionModePlace);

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

const ORDER_ID = orderIdFor(ALICE, MARKET_ID, 'saga-place-1');
let matching = new StubMatching();

const placeOrder: MoneyDoorScenario = {
  name: 'svc-trade spot order place (orderHold, then engine submit)',
  secret: SECRET,
  verify: verifyServiceHeaders,
  async setup(ledger) {
    matching = new StubMatching();
    await resetAndListMarket(database(), ledger, matching);
    await fund(ledger, ALICE, 'USDT', '1000');
  },
  async run(fetchImpl) {
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try {
      const trade = tradeOver(database(), createLedgerClient('http://ledger.test', SECRET, undefined), matching);
      try {
        await trade.placeOrder(principalFor(ALICE), {
          marketId: MARKET_ID,
          side: 'buy',
          type: 'limit',
          qty: amt('2'),
          price: amt('100'),
          clientOrderId: 'saga-place-1',
        });
      } finally {
        await trade.sweepHoldUnknown();
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  },
  async invariant(ledger) {
    expect((await ledger.balance(orderHoldAccount(ALICE, 'USDT', ORDER_ID))).amount).toBe(amt('200'));
    const rows = await database().sql<Array<{ status: string }>>`SELECT status FROM trade.orders`;
    expect(rows.map((r) => r.status)).toEqual(['open']);
    expect(matching.submitted.map((s) => s.request.orderId)).toEqual([ORDER_ID]);
  },
};

describeMoneyDoor(placeOrder, () => new MemoryLedger());

let firstAttemptDone = false;

function deafLedger(inner: typeof fetch): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (path !== '/trpc/postRecipe') throw new TypeError('fetch failed');
    await inner(input, init);
    throw new TypeError('fetch failed');
  }) as typeof fetch;
}

const placeOrderUnheard: MoneyDoorScenario = {
  ...placeOrder,
  name: 'svc-trade spot order place, first answer never heard (hold_unknown, then sweep)',
  async setup(ledger) {
    firstAttemptDone = false;
    await placeOrder.setup(ledger);
  },
  async run(fetchImpl) {
    if (firstAttemptDone) return placeOrder.run(fetchImpl);
    firstAttemptDone = true;
    const realFetch = globalThis.fetch;
    globalThis.fetch = deafLedger(fetchImpl);
    try {
      const trade = tradeOver(database(), createLedgerClient('http://ledger.test', SECRET, undefined), matching);
      await trade
        .placeOrder(principalFor(ALICE), {
          marketId: MARKET_ID,
          side: 'buy',
          type: 'limit',
          qty: amt('2'),
          price: amt('100'),
          clientOrderId: 'saga-place-1',
        })
        .then(
          () => {
            throw new Error('the order must not be reported placed while the hold outcome is unknown');
          },
          (err: unknown) => {
            if (!(err instanceof TradeError) || err.code !== 'trade.hold_unknown') throw err;
          },
        );
    } finally {
      globalThis.fetch = realFetch;
    }
    globalThis.fetch = fetchImpl;
    try {
      await tradeOver(database(), createLedgerClient('http://ledger.test', SECRET, undefined), matching).sweepHoldUnknown();
    } finally {
      globalThis.fetch = realFetch;
    }
  },
};

describeMoneyDoor(placeOrderUnheard, () => new MemoryLedger());
