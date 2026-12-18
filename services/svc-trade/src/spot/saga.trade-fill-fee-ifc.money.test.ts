import { afterAll, beforeAll, expect } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { verifyServiceHeaders } from '@intafaced/contracts';
import { MemoryLedger, houseFees, orderHoldAccount, parseAmount as amt, userAvailable } from '@intafaced/ledger-client';
import { describeMoneyDoor, type MoneyDoorScenario } from '@intafaced/ledger-client/testing/saga';
import { createLedgerClient } from '../ledger-client.js';
import type { AffiliateFeeLeg } from './affiliate-accrue.js';
import { parseFeeScheduleJson } from './fee-schedule.js';
import type { IfcDiscountSource } from './fee-ifc.js';
import { principalFor, StubMatching } from './testing.js';
import { orderIdFor } from './ids.js';
import {
  ALICE,
  BOB,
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

const IFC_SCHEDULE = parseFeeScheduleJson(
  JSON.stringify({
    published: true,
    version: 'test-ifc',
    defaultPairGroup: 'test-ifc',
    rows: [{ pairGroup: 'test-ifc', tierId: 'regular', zeroFee: false, makerBps: '5', takerBps: '10', minFee: null }],
    ifcFee: { tokenAsset: 'IFC', perUnit: { BTC: '50000', USDT: '2' } },
  }),
);

const IFC_HUGE_SCHEDULE = parseFeeScheduleJson(
  JSON.stringify({
    published: true,
    version: 'test-ifc-huge',
    defaultPairGroup: 'test-ifc',
    rows: [{ pairGroup: 'test-ifc', tierId: 'regular', zeroFee: false, makerBps: '5', takerBps: '10', minFee: null }],
    ifcFee: { tokenAsset: 'IFC', perUnit: { BTC: '50000', USDT: '50000000000000000000' } },
  }),
);

const ifcDiscount: IfcDiscountSource = { discountBps: async (userId) => (userId === ALICE ? 2000 : 0) };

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

const MAKER_ID = orderIdFor(BOB, MARKET_ID, 'saga-ifc-maker');
const TAKER_ID = orderIdFor(ALICE, MARKET_ID, 'saga-ifc-taker');
const BID_ID = orderIdFor(BOB, MARKET_ID, 'saga-ifc-huge-maker');
const ASK_ID = orderIdFor(ALICE, MARKET_ID, 'saga-ifc-huge-taker');
let matching = new StubMatching();
let affiliateLegs: AffiliateFeeLeg[] = [];
const affiliateAccrue = { accrueTradeFee: async (leg: AffiliateFeeLeg) => void affiliateLegs.push(leg) };

function scenario(name: string, aliceIfc: string, invariant: MoneyDoorScenario['invariant']): MoneyDoorScenario {
  return {
    name,
    secret: SECRET,
    verify: verifyServiceHeaders,
    async setup(ledger) {
      matching = new StubMatching();
      affiliateLegs = [];
      await resetAndListMarket(database(), ledger, matching);
      await fund(ledger, BOB, 'BTC', '5');
      await fund(ledger, ALICE, 'USDT', '1000');
      await fund(ledger, ALICE, 'IFC', aliceIfc);
      const direct = tradeOver(database(), ledger, matching, IFC_SCHEDULE, { ifcDiscount });
      await direct.placeOrder(principalFor(BOB), {
        marketId: MARKET_ID,
        side: 'sell',
        type: 'limit',
        qty: amt('2'),
        price: amt('100'),
        clientOrderId: 'saga-ifc-maker',
      });
      const taker = await direct.placeOrder(principalFor(ALICE), {
        marketId: MARKET_ID,
        side: 'buy',
        type: 'limit',
        qty: amt('2'),
        price: amt('100'),
        clientOrderId: 'saga-ifc-taker',
        feeCurrency: 'ifc',
      });
      expect([taker.feeCurrency, taker.feeIfcDiscountBps]).toEqual(['IFC', 2000]);
    },
    async run(fetchImpl) {
      const realFetch = globalThis.fetch;
      globalThis.fetch = fetchImpl;
      try {
        const trade = tradeOver(database(), createLedgerClient('http://ledger.test', SECRET, undefined), matching, IFC_SCHEDULE, {
          affiliateAccrue,
        });
        await trade.settleFillEvent({
          marketId: MARKET_ID,
          makerOrderId: MAKER_ID,
          takerOrderId: TAKER_ID,
          price: '100',
          qty: '2',
          sequence: 1,
          makerAccountId: BOB,
          takerAccountId: ALICE,
        });
      } finally {
        globalThis.fetch = realFetch;
      }
    },
    invariant,
  };
}

function hugeGrossScenario(name: string, invariant: MoneyDoorScenario['invariant']): MoneyDoorScenario {
  return {
    name,
    secret: SECRET,
    verify: verifyServiceHeaders,
    async setup(ledger) {
      matching = new StubMatching();
      affiliateLegs = [];
      await resetAndListMarket(database(), ledger, matching);
      await fund(ledger, BOB, 'USDT', '3000');
      await fund(ledger, ALICE, 'BTC', '5');
      const direct = tradeOver(database(), ledger, matching, IFC_HUGE_SCHEDULE, { ifcDiscount });
      await direct.placeOrder(principalFor(BOB), {
        marketId: MARKET_ID,
        side: 'buy',
        type: 'limit',
        qty: amt('2'),
        price: amt('1000'),
        clientOrderId: 'saga-ifc-huge-maker',
      });
      const taker = await direct.placeOrder(principalFor(ALICE), {
        marketId: MARKET_ID,
        side: 'sell',
        type: 'limit',
        qty: amt('2'),
        price: amt('1000'),
        clientOrderId: 'saga-ifc-huge-taker',
        feeCurrency: 'IFC',
      });
      expect([taker.feeCurrency, taker.feeIfcDiscountBps]).toEqual(['IFC', 2000]);
    },
    async run(fetchImpl) {
      const realFetch = globalThis.fetch;
      globalThis.fetch = fetchImpl;
      try {
        const trade = tradeOver(database(), createLedgerClient('http://ledger.test', SECRET, undefined), matching, IFC_HUGE_SCHEDULE, {
          affiliateAccrue,
        });
        await trade.settleFillEvent({
          marketId: MARKET_ID,
          makerOrderId: BID_ID,
          takerOrderId: ASK_ID,
          price: '1000',
          qty: '2',
          sequence: 1,
          makerAccountId: BOB,
          takerAccountId: ALICE,
        });
      } finally {
        globalThis.fetch = realFetch;
      }
    },
    invariant,
  };
}

async function legs() {
  const rows = await database().sql<
    Array<{ liquidity: string; fee_asset: string; fee_amount: string; fee_bps: number; fee_fallback: string | null }>
  >`
    SELECT liquidity, fee_asset, fee_amount, fee_bps, fee_fallback FROM trade.fills ORDER BY liquidity
  `;
  return rows.map((l) => [l.liquidity, l.fee_asset, amt(l.fee_amount), Number(l.fee_bps), l.fee_fallback]);
}

describeMoneyDoor(
  scenario('svc-trade fill whose taker pays its fee in IFC (feeCharge token mode, then tradeFill)', '1000', async (ledger) => {
    const bal = async (ref: Parameters<MemoryLedger['balance']>[0]) => (await ledger.balance(ref)).amount;
    expect(await bal(userAvailable(ALICE, 'BTC'))).toBe(amt('2'));
    expect(await bal(userAvailable(ALICE, 'IFC'))).toBe(amt('920'));
    expect(await bal(houseFees('trade', 'IFC'))).toBe(amt('80'));
    expect(await bal(houseFees('trade', 'BTC'))).toBe(0n);
    expect(await bal(userAvailable(BOB, 'USDT'))).toBe(amt('199.9'));
    expect(await bal(houseFees('trade', 'USDT'))).toBe(amt('0.1'));
    expect(await bal(orderHoldAccount(BOB, 'BTC', MAKER_ID))).toBe(0n);
    expect(await bal(orderHoldAccount(ALICE, 'USDT', TAKER_ID))).toBe(0n);
    expect(await legs()).toEqual([
      ['maker', 'USDT', amt('0.1'), 5, null],
      ['taker', 'IFC', amt('80'), 10, null],
    ]);
    expect(ledger.totalsByAsset()).toEqual({ BTC: '0', IFC: '0', USDT: '0' });
    const taker = affiliateLegs.filter((leg) => leg.userId === ALICE);
    expect(taker.length).toBeGreaterThan(0);
    for (const leg of taker) expect(leg).toMatchObject({ feeAmount: amt('80'), feeAsset: 'IFC' });
  }),
  () => new MemoryLedger(),
);

describeMoneyDoor(
  scenario('svc-trade fill whose taker chose IFC and holds too little (fee in BTC, leg says why)', '10', async (ledger) => {
    const bal = async (ref: Parameters<MemoryLedger['balance']>[0]) => (await ledger.balance(ref)).amount;
    expect(await bal(userAvailable(ALICE, 'BTC'))).toBe(amt('1.998'));
    expect(await bal(userAvailable(ALICE, 'IFC'))).toBe(amt('10'));
    expect(await bal(houseFees('trade', 'IFC'))).toBe(0n);
    expect(await bal(houseFees('trade', 'BTC'))).toBe(amt('0.002'));
    expect(await legs()).toEqual([
      ['maker', 'USDT', amt('0.1'), 5, null],
      ['taker', 'BTC', amt('0.002'), 10, 'trade.fee_ifc_insufficient'],
    ]);
    expect(ledger.totalsByAsset()).toEqual({ BTC: '0', IFC: '0', USDT: '0' });
  }),
  () => new MemoryLedger(),
);

describeMoneyDoor(
  hugeGrossScenario(
    'svc-trade fill whose taker chose IFC at a gross past the book but a net inside it, holding none (fee in USDT, holds released)',
    async (ledger) => {
      const bal = async (ref: Parameters<MemoryLedger['balance']>[0]) => (await ledger.balance(ref)).amount;
      expect(await bal(userAvailable(ALICE, 'USDT'))).toBe(amt('1998'));
      expect(await bal(userAvailable(ALICE, 'BTC'))).toBe(amt('3'));
      expect(await bal(userAvailable(ALICE, 'IFC'))).toBe(0n);
      expect(await bal(houseFees('trade', 'IFC'))).toBe(0n);
      expect(await bal(houseFees('trade', 'USDT'))).toBe(amt('2'));
      expect(await bal(userAvailable(BOB, 'BTC'))).toBe(amt('1.999'));
      expect(await bal(houseFees('trade', 'BTC'))).toBe(amt('0.001'));
      expect(await bal(orderHoldAccount(BOB, 'USDT', BID_ID))).toBe(0n);
      expect(await bal(orderHoldAccount(ALICE, 'BTC', ASK_ID))).toBe(0n);
      expect(await legs()).toEqual([
        ['maker', 'BTC', amt('0.001'), 5, null],
        ['taker', 'USDT', amt('2'), 10, 'trade.fee_ifc_insufficient'],
      ]);
      expect(ledger.totalsByAsset()).toEqual({ BTC: '0', USDT: '0' });
    },
  ),
  () => new MemoryLedger(),
);
