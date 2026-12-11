import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes, orderHoldAccount } from '@intafaced/ledger-client';
import type { IdentityOperationDecision, IdentityOperationDecisionPort } from '@intafaced/contracts';
import { TradeService } from '../spot/trade-service.js';
import { truncateTradeExceptOrderEvents } from '../orders/order-events.js';
import { PositionService } from '../futures/position-service.js';
import { memoryMarkBook } from '../futures/mark-source.js';
import { profitSourceFromConfig, recipeProfitFundingAccount, formatAccountRef } from '../futures/profit-source.js';
import {
  PUBLISHED_TEST_FEE_SCHEDULE,
  READY_MARKET_LIFECYCLE,
  StubEmailProof,
  StubMatching,
  StubPerks,
  principalFor,
} from '../spot/testing.js';
import { TradingControls } from './trading-controls.js';
import { withNativeQtyUpAmend } from '../spot/qty-up-amend.js';
import { layered } from '../layered.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const LayeredTradeService = layered(TradeService, withNativeQtyUpAmend);


const user = 'a1111111-1111-4111-8111-111111111111';
const operator = 'b1111111-1111-4111-8111-111111111111';
const context = () => ({ principal: { ...principalFor(operator), mfa: true }, service: null, region: 'XX', requestId: randomUUID() });
const command = () => ({
  requestId: randomUUID(),
  target: { area: 'trading' as const, userId: user },
  action: 'restrict' as const,
  reason: 'Investigate account activity',
  expectedVersion: '0',
});

describe('Real exposure paths use owner admission (isolated PostgreSQL)', () => {
  let db: TestDatabase;
  let ledger: MemoryLedger;
  let matching: StubMatching;
  let controls: TradingControls;
  let trade: TradeService;
  let onGrant: (() => Promise<void>) | undefined;
  let spot: Awaited<ReturnType<TradeService['listMarket']>>;
  let identityRows: Map<string, IdentityOperationDecision>;
  const identity: IdentityOperationDecisionPort = {
    async decide({ mode, intent }) {
      const key = intent.operation.userId + ':' + intent.businessId;
      const old = identityRows.get(key);
      if (old) return old;
      const result: IdentityOperationDecision =
        mode === 'grant'
          ? { status: 'granted', intent, grantId: randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() }
          : { status: 'cancelled', intent, code: 'admission.cancelled', decidedAt: new Date().toISOString() };
      identityRows.set(key, result);
      if (mode === 'grant') await onGrant?.();
      return result;
    },
  };
  function build(admission = controls) {
    return new LayeredTradeService(db.sql, tradeLedgerOver(ledger), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
      emailProof: new StubEmailProof(),
      allowUnpublishedPairRules: true,
      accountAdmission: admission,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      botVerification: { mode: 'off' },
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      convertEnabled: true,
      convertSpreadBps: 25,
      convertQuoteTtlMs: 60000,
      marketSlippageCapBps: 100,
    });
  }
  const order = (clientOrderId: string = randomUUID()) => ({
    marketId: spot.id,
    side: 'buy' as const,
    type: 'limit',
    qty: amt('1'),
    price: amt('100'),
    clientOrderId,
  });
  const previousJobs = process.env.TRADE_ALGO_JOBS_ENABLED;
  beforeAll(async () => {
    process.env.TRADE_ALGO_JOBS_ENABLED = 'true';
    const directory = new URL('../../drizzle/', import.meta.url);
    const migrations = readdirSync(directory)
      .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
      .sort()
      .map((name) => readFileSync(new URL(name, directory), 'utf8'));
    db = await createTestDatabase({ service: 'trade', migrations });
  }, 30_000);
  afterAll(async () => {
    if (previousJobs === undefined) delete process.env.TRADE_ALGO_JOBS_ENABLED;
    else process.env.TRADE_ALGO_JOBS_ENABLED = previousJobs;
    await db?.drop();
  }, 30_000);
  beforeEach(async () => {
    await truncateTradeExceptOrderEvents(db.sql);
    ledger = new MemoryLedger();
    matching = new StubMatching();
    onGrant = undefined;
    identityRows = new Map();
    matching.bids = [['99', '100']];
    matching.asks = [['100', '100']];
    controls = new TradingControls(db.sql, { check: async () => 'enabled' }, identity);
    trade = build();
    spot = await trade.listMarket({
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.01'),
      minQty: amt('0.01'),
      maxQty: amt('100'),
      minNotional: amt('1'),
      makerBps: 10,
      takerBps: 20,
    });
    await ledger.post(recipes.deposit({ userId: user, assetId: 'USDT', amount: amt('10000'), rail: 'test', railRef: randomUUID() }));
    await ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: amt('10'), seedId: randomUUID() }));
  });
  it('direct order and installed native qty-up refuse after restriction; original retry/cancel release still work', async () => {
    const input = order();
    const placed = await trade.placeOrder(principalFor(user), input);
    await controls.change(context(), command());
    await expect(trade.placeOrder(principalFor(user), order())).rejects.toMatchObject({ code: 'trade.desk_restricted' });
    const raised = await trade.amendOrder(principalFor(user), placed.id, { qty: amt('2') });
    expect(raised).toMatchObject({ accepted: false, code: 'NOT_AMENDABLE', reasonCode: 'trade.amend_qty_up' });
    expect(matching.amended).toHaveLength(0);
    expect((await trade.placeOrder(principalFor(user), input)).id).toBe(placed.id);
    expect((await trade.cancelOrder(principalFor(user), placed.id)).status).toBe('cancelled');
    expect((await ledger.balance(orderHoldAccount(user, 'USDT', placed.id))).amount).toBe(0n);
  });
  it('a larger amend is trade.amend_qty_up and does not admit an increase', async () => {
    const placed = await trade.placeOrder(principalFor(user), order());
    const outcome = await trade.amendOrder(principalFor(user), placed.id, { qty: amt('2') });
    expect(outcome).toMatchObject({ accepted: false, code: 'NOT_AMENDABLE', reasonCode: 'trade.amend_qty_up' });
    const rows = await db.sql`SELECT intent FROM trade.operation_intents WHERE intent->'operation'->>'kind' = 'order.increase'`;
    expect(rows).toHaveLength(0);
    expect((await ledger.balance(orderHoldAccount(user, 'USDT', placed.id))).amount).toBe(amt('100'));
  });
  it('a refused qty-up does not call matching and leaves the original hold', async () => {
    const placed = await trade.placeOrder(principalFor(user), order());
    matching.amend = async () => {
      throw new Error('Synthetic lost amendment response before engine execution');
    };
    const outcome = await trade.amendOrder(principalFor(user), placed.id, { qty: amt('2') });
    expect(outcome).toMatchObject({ accepted: false, code: 'NOT_AMENDABLE', reasonCode: 'trade.amend_qty_up' });
    expect((await ledger.balance(orderHoldAccount(user, 'USDT', placed.id))).amount).toBe(amt('100'));
    expect((await trade.cancelOrder(principalFor(user), placed.id)).status).toBe('cancelled');
  });
  it('direct futures open cannot bypass restriction; an original opened position may still close', async () => {
    const marketId = randomUUID();
    const symbol = 'BTC/USDT:PERP';
    const now = new Date();
    await db.sql`INSERT INTO trade.markets(id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty,
      min_notional, maker_bps, taker_bps, status, display_name, listed_at) VALUES (${marketId}, ${symbol}, 'BTC', 'USDT', 'futures', '0.01', '0.01', '0.01', '1', 10, 20, 'active', 'BTC perpetual', ${now})`;
    const marks = memoryMarkBook();
    marks.set({ marketId, symbol, price: '100', quality: 'mid', asOfMs: now.getTime() });
    const positions = new PositionService(db.sql, tradeLedgerOver(ledger), {
      emailProof: new StubEmailProof(),
      accountAdmission: controls,
      marks: marks.source(),
      profitSource: profitSourceFromConfig(formatAccountRef(recipeProfitFundingAccount('USDT'))),
      maxLeverage: amt('10'),
      now: () => now,
    });
    const input = { userId: user, symbol, side: 'long' as const, size: amt('1'), leverage: amt('2'), clientOpenId: 'first' };
    const placed = await positions.open(input, principalFor(user));
    await controls.change(context(), command());
    const before = ledger.journal().length;
    await expect(positions.open({ ...input, clientOpenId: 'second' }, principalFor(user))).rejects.toMatchObject({
      code: 'trade.desk_restricted',
    });
    await expect(
      positions.setLeverage(
        { userId: user, symbol, positionId: placed.id!, leverage: amt('3'), clientAdjustmentId: 'increase' },
        principalFor(user),
      ),
    ).rejects.toMatchObject({ code: 'trade.desk_restricted' });
    expect(ledger.journal()).toHaveLength(before);
    expect((await positions.close(user, placed.id!)).status).toBe('closed');
  });
});
