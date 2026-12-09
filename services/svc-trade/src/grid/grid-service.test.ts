/**
 * Spot grid bot service (CB-bots-02, CB-bots-10; J-copy-bots-otc-14 #2 to #5) against a memory store and a stub
 * order path. Every number here is TEST.
 */
import { describe, expect, it, vi } from 'vitest';
import { formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import { createStepUpCheck, type ActionApproval, type ActionApprovalConsumeInput, type StepUpApprovalConsumer } from '@intafaced/contracts';
import { orderIdFor } from '../spot/ids.js';
import { principalFor } from '../spot/testing.js';
import type { PlaceOrderInput } from '../spot/trade-service.js';
import type { FillRecord, Market, OrderRecord } from '../spot/types.js';
import type { BotVerificationPolicy } from '../algo/bots-verification.js';
import { GridError } from './errors.js';
import { GridService, type GridCreateInput } from './grid-service.js';
import { loadGridPolicy, type GridPolicy } from './policy.js';
import { MemoryGridStore } from './store.js';

const A = (v: string): Amount => parseAmount(v);
const ALICE = '11111111-1111-4111-8111-111111111111';
/** The trade service's own id for a level order: what a lost row is found by. */
const oid = (clientOrderId: string | undefined): string => {
  // Every grid level order carries its business key; one without it is a bug the test must see.
  if (!clientOrderId) throw new Error('grid order placed without a clientOrderId');
  return orderIdFor(ALICE, 'BTC-USDT', clientOrderId);
};

const MARKET = {
  id: 'BTC-USDT',
  symbol: 'BTC/USDT',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  kind: 'spot',
  tickSize: A('0.01'),
  lotSize: A('0.00001'),
  minQty: A('0.00001'),
  maxQty: null,
  minNotional: A('1'),
  status: 'active',
  paper: false,
} as Market;

/** Identity's consume, as it answers an approval it minted for this person and scope (contracts step-up-check). */
function identity(fail?: unknown, user = ALICE) {
  const consumed: ActionApprovalConsumeInput[] = [];
  const approvals: StepUpApprovalConsumer = {
    async consume(input) {
      if (fail) throw fail;
      consumed.push(input);
      return {
        approvalId: input.approvalId,
        actionType: 'trade.step_up.bots.grid.withdrawProfit',
        targetService: input.targetService,
        targetId: input.targetId,
        expectedVersion: input.expectedVersion,
        payloadHash: input.payloadHash,
        requesterId: user,
        approverId: user,
        policyVersion: 'step-up-v1',
        createdAt: '2026-10-30T00:00:00.000Z',
        expiresAt: '2026-10-30T00:05:00.000Z',
        status: 'CONSUMED',
        operationId: input.operationId,
        kind: 'same_person',
        consumedAt: '2026-10-30T00:01:00.000Z',
      } as ActionApproval;
    },
  };
  return { approvals, consumed };
}

function verified(tier: Principal['tier'] = 'full'): Principal {
  return { ...principalFor(ALICE), tier };
}

class StubTrade {
  readonly orders = new Map<string, OrderRecord>();
  readonly fills = new Map<string, FillRecord[]>();
  readonly placed: PlaceOrderInput[] = [];
  readonly cancelled: string[] = [];
  admitted: string[] = [];
  failAt: number | null = null;
  /** The place at this index reaches the engine, then the call fails, so no row is saved. */
  lostAt: number | null = null;
  /** Cancels that fail before the order is cancelled. */
  cancelFailures = 0;
  /** Runs before each place reaches the engine: a concurrent tick or stop lands here. */
  beforePlace: ((index: number) => Promise<void>) | null = null;
  /** A second place of the same client order id is refused, as the trade service may while another pass placed it. */
  conflictOnReplay = false;
  bid = '64990';
  ask = '65010';

  place(input: PlaceOrderInput): OrderRecord {
    if (this.failAt !== null && this.placed.length === this.failAt) {
      throw Object.assign(new Error('insufficient'), { code: 'trade.algo_insufficient_balance' });
    }
    this.placed.push(input);
    const id = oid(input.clientOrderId);
    const existing = this.orders.get(id);
    if (existing && this.conflictOnReplay) throw Object.assign(new Error('conflict'), { code: 'operation.conflict' });
    if (existing) return existing;
    const price = input.price!;
    const record = {
      id,
      userId: ALICE,
      marketId: input.marketId,
      clientOrderId: input.clientOrderId,
      side: input.side,
      price,
      qty: input.qty,
      filledQty: 0n,
      status: 'open',
      holdAsset: input.side === 'buy' ? 'USDT' : 'BTC',
      holdAmount: input.side === 'buy' ? mul(price, input.qty, 'ceil') : input.qty,
    } as OrderRecord;
    this.orders.set(id, record);
    if (this.lostAt !== null && this.placed.length - 1 === this.lostAt) {
      throw Object.assign(new Error('timeout'), { code: 'trade.place_timeout' });
    }
    return record;
  }

  fill(orderId: string, feeAsset: string, feeAmount: Amount): void {
    const o = this.orders.get(orderId)!;
    this.orders.set(orderId, { ...o, status: 'filled', filledQty: o.qty });
    this.fills.set(orderId, [
      { orderId, price: o.price!, qty: o.qty, quoteAmount: mul(o.price!, o.qty, 'floor'), feeAsset, feeAmount } as FillRecord,
    ]);
  }
}

function setup(
  opts: {
    policy?: GridPolicy;
    verification?: BotVerificationPolicy;
    free?: () => string;
    copyUnused?: string;
    now?: () => Date;
    approvals?: StepUpApprovalConsumer | null;
    store?: MemoryGridStore;
  } = {},
) {
  const store = opts.store ?? new MemoryGridStore();
  const trade = new StubTrade();
  // Each call is another process on the same store and trade service.
  const process = () =>
    new GridService({
      store,
      policy:
        opts.policy ??
        loadGridPolicy({ TRADE_GRID_COUNT_MIN: '2', TRADE_GRID_COUNT_MAX: '100', TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS: '1000' }),
      verification: () => opts.verification ?? { mode: 'required', level: 'full' },
      marketBySymbol: async (s) => (s === MARKET.symbol ? MARKET : null),
      depth: async () => ({ bids: [[trade.bid, '1']], asks: [[trade.ask, '1']] }),
      freeBalance: async () => A(opts.free?.() ?? '1000'),
      copyUnusedReserves: async () => A(opts.copyUnused ?? '0'),
      admitStart: async (_p, id) => {
        trade.admitted.push(id);
      },
      placeLevel: async (_p, input) => {
        await trade.beforePlace?.(trade.placed.length);
        return trade.place(input);
      },
      findOrder: async (id) => trade.orders.get(id) ?? null,
      cancelOrder: async (_p, id) => {
        if (trade.cancelFailures > 0) {
          trade.cancelFailures -= 1;
          throw new Error('trade service unavailable');
        }
        trade.cancelled.push(id);
        const o = trade.orders.get(id)!;
        trade.orders.set(id, { ...o, status: 'cancelled' });
      },
      fillsForOrder: async (_p, id) => trade.fills.get(id) ?? [],
      stepUp: createStepUpCheck({ service: 'svc-trade', approvals: opts.approvals === undefined ? identity().approvals : opts.approvals }),
      now: opts.now,
    });
  return { store, trade, service: process(), process };
}

const BODY: GridCreateInput = {
  clientRequestId: 'grid-test-0001',
  symbol: 'BTC/USDT',
  lowerPrice: '60000',
  upperPrice: '70000',
  gridCount: 20,
  investment: '200',
};

async function refusal(run: Promise<unknown>): Promise<{ code: string; message: string; data?: Record<string, string> }> {
  try {
    await run;
  } catch (error) {
    return { code: (error as GridError).code, message: (error as Error).message, data: (error as GridError).data };
  }
  throw new Error('expected a refusal');
}

describe('grid create · fields (CB-bots-02, #4)', () => {
  it.each([
    [{ lowerPrice: '' }, 'trade.bots_grid_bounds_not_set', /Lower price/],
    [{ lowerPrice: undefined }, 'trade.bots_grid_bounds_not_set', /Lower price/],
    [{ upperPrice: ' ' }, 'trade.bots_grid_bounds_not_set', /Upper price/],
    [{ investment: '' }, 'trade.grid_investment_required', /Investment/],
    [{ gridCount: null }, 'trade.grid_count_required', /Grids/],
    [{ gridCount: 1 }, 'trade.bots_grid_count_out_of_range', /Grids must be from 2 to 100/],
    [{ gridCount: 101 }, 'trade.bots_grid_count_out_of_range', /Grids/],
    [{ lowerPrice: '70000', upperPrice: '60000' }, 'trade.grid_bounds_inverted', /below/],
  ])('%o refuses with its code, naming the field, and writes nothing', async (patch, code, message) => {
    const { store, trade, service } = setup();
    const r = await refusal(service.create(verified(), { ...BODY, ...patch }));
    expect(r.code).toBe(code);
    expect(r.message).toMatch(message);
    expect(await store.listBots(ALICE)).toEqual([]);
    expect(trade.admitted).toEqual([]);
  });

  it.each([
    // The mark is 65000 and the owner's distance 10%: bounds from 58500 to 71500.
    [{ lowerPrice: '58499.99' }, 'Lower price', '58500', '71500'],
    [{ upperPrice: '71500.01' }, 'Upper price', '58500', '71500'],
  ])('%o beyond the owner distance from the market price refuses naming the field', async (patch, field, min, max) => {
    const { store, trade, service } = setup();
    const r = await refusal(service.create(verified(), { ...BODY, ...patch }));
    expect(r.code).toBe('trade.bots_grid_bounds_out_of_band');
    expect(r.message).toBe(`${field} must be within 10% of the market price`);
    expect(r.data).toEqual({ field, maxDistancePercent: '10', mark: '65000', min, max });
    expect(await store.listBots(ALICE)).toEqual([]);
    expect(trade.admitted).toEqual([]);
  });
});

describe('grid top-up (CB-bots-04; J-copy-bots-otc-15 #1)', () => {
  const TOP = { requestId: 'topup-test-0001', asset: 'USDT', amount: '50' };

  it('raises the investment and the reserve by exactly the amount, re-plans once, and re-sizes every open buy', async () => {
    const { service, trade } = setup();
    const bot = await service.create(verified(), BODY);
    const buysBefore = trade.placed.filter((p) => p.side === 'buy').length;
    const openBefore = bot.orders.filter((o) => o.status === 'open' && o.side === 'buy');
    expect(openBefore.length).toBeGreaterThan(0);

    const done = await service.topUp(verified(), { botId: bot.botId, ...TOP });
    expect(done.topUpId).toBe(`bots.grid.topup:${bot.botId}:${TOP.requestId}`);
    expect(A(done.investmentAfter) - A(done.investmentBefore)).toBe(A('50'));
    expect(A(done.bot.investment) - A(bot.investment)).toBe(A('50'));
    expect(A(done.bot.reserve!.amount) - A(bot.reserve!.amount)).toBe(A('50'));
    expect(done.bot.reinitCount).toBe(1);
    // Each old buy was cancelled and its level bought again at the new, larger size under the next cycle.
    expect(trade.cancelled.sort()).toEqual(openBefore.map((o) => o.orderId).sort());
    const open = done.bot.orders.filter((o) => o.status === 'open' && o.side === 'buy');
    expect(open).toHaveLength(openBefore.length);
    for (const o of open) {
      expect(o.cycle).toBe(1);
      expect(o.qty).toBe(done.bot.levels[o.levelIndex]!.qty);
      expect(A(o.qty)).toBeGreaterThan(A(openBefore.find((b) => b.levelIndex === o.levelIndex)!.qty));
    }
    expect(trade.placed.filter((p) => p.side === 'buy').length).toBe(buysBefore + openBefore.length);
  });

  it('a retry with the same key answers the same top-up: no second rise, no second re-plan', async () => {
    const { service, trade } = setup();
    const bot = await service.create(verified(), BODY);
    const first = await service.topUp(verified(), { botId: bot.botId, ...TOP });
    const placed = trade.placed.length;
    const again = await service.topUp(verified(), { botId: bot.botId, ...TOP });
    expect(again.topUpId).toBe(first.topUpId);
    expect(again.bot.investment).toBe(first.bot.investment);
    expect(again.bot.reinitCount).toBe(1);
    expect(trade.placed.length).toBe(placed);
    expect((await refusal(service.topUp(verified(), { botId: bot.botId, ...TOP, amount: '51' }))).code).toBe(
      'trade.bots_grid_topup_conflict',
    );
  });

  it('one above the free quote is refused naming the free figure, and nothing changes', async () => {
    // TEST free 1000 less what the bot still sets aside beyond its open buys (the stub's balance keeps no order holds).
    const { service, trade } = setup();
    const bot = await service.create(verified(), BODY);
    const placed = trade.placed.length;
    const open = bot.orders.filter((o) => o.status === 'open' && o.side === 'buy').reduce((a, o) => a + A(o.holdAmount), 0n);
    const free = formatAmount(A('1000') - (A(bot.reserve!.amount) - open));
    const over = formatAmount(A(free) + A('0.000001'));
    const r = await refusal(service.topUp(verified(), { botId: bot.botId, ...TOP, amount: over }));
    expect(r.code).toBe('trade.bots_grid_topup_exceeds_free');
    expect(r.data).toMatchObject({ field: 'Amount', asset: 'USDT', free });
    expect(r.message).toBe(`Top-up ${over} USDT is more than the ${free} USDT free`);
    // The sheet's read names the same figure.
    expect(await service.topUpFree(verified(), bot.botId)).toEqual({ asset: 'USDT', free });
    const after = await service.get(verified(), bot.botId);
    expect(after.investment).toBe(bot.investment);
    expect(after.reserve!.amount).toBe(bot.reserve!.amount);
    expect(after.reinitCount).toBe(0);
    expect(trade.placed.length).toBe(placed);
    // Exactly the free figure fits.
    const fits = await service.topUp(verified(), { botId: bot.botId, ...TOP, amount: free });
    expect(A(fits.bot.investment)).toBe(A('200') + A(free));
    expect(fits.freeBefore).toBe(free);
  });

  it('a base top-up is refused as quote only, and a blank amount names the field', async () => {
    const { service } = setup();
    const bot = await service.create(verified(), BODY);
    const base = await refusal(service.topUp(verified(), { botId: bot.botId, ...TOP, asset: 'BTC' }));
    expect(base).toMatchObject({ code: 'trade.bots_grid_topup_quote_only', message: 'A grid is topped up in USDT only' });
    expect((await refusal(service.topUp(verified(), { botId: bot.botId, ...TOP, amount: '' }))).code).toBe(
      'trade.bots_grid_topup_amount_invalid',
    );
    expect((await service.get(verified(), bot.botId)).investment).toBe(bot.investment);
  });

  it('a stopped bot, another owner and a crash before the re-size each leave the right state', async () => {
    const { service, trade, process } = setup();
    const bot = await service.create(verified(), BODY);
    const other: Principal = { ...principalFor('22222222-2222-4222-8222-222222222222'), tier: 'full' };
    expect((await refusal(service.topUp(other, { botId: bot.botId, ...TOP }))).code).toBe('trade.grid_not_found');
    // The re-size fails mid-way (the trade service is down for cancels): the top-up still stands, and the next tick
    // finishes the re-initialisation with the same plan.
    trade.cancelFailures = 100;
    const done = await service.topUp(verified(), { botId: bot.botId, ...TOP });
    expect(done.bot.reinitCount).toBe(1);
    trade.cancelFailures = 0;
    await process().tickAll();
    const after = await service.get(verified(), bot.botId);
    for (const o of after.orders.filter((x) => x.status === 'open' && x.side === 'buy'))
      expect(o.qty).toBe(after.levels[o.levelIndex]!.qty);
    expect(after.reinitCount).toBe(1);
    await service.stop(verified(), bot.botId);
    expect((await refusal(service.topUp(verified(), { botId: bot.botId, ...TOP, requestId: 'topup-test-0002' }))).code).toBe(
      'trade.grid_not_running',
    );
  });
});

describe('grid modify (CB-bots-04; J-copy-bots-otc-15 #2)', () => {
  it('trailing on with the shift limit blank is refused naming it; a minimum above the grid count is refused', async () => {
    const { service } = setup();
    const bot = await service.create(verified(), BODY);
    const blank = await refusal(service.modify(verified(), { botId: bot.botId, trailing: true, shiftLimitPercent: '' }));
    expect(blank).toMatchObject({ code: 'trade.bots_grid_trailing_shift_limit_required', data: { field: 'Shift limit' } });
    const above = await refusal(service.modify(verified(), { botId: bot.botId, trailing: true, shiftLimitPercent: '5', minGridCount: 21 }));
    expect(above).toMatchObject({ code: 'trade.bots_grid_min_count_above_count', data: { gridCount: '20' } });
    expect(above.message).toContain('(20)');
    expect((await refusal(service.modify(verified(), { botId: bot.botId, trailing: true, shiftLimitPercent: '0' }))).code).toBe(
      'trade.bots_grid_trailing_shift_limit_invalid',
    );
  });

  it('a request that passes every check is refused as not built, and nothing changes', async () => {
    const { service } = setup();
    const bot = await service.create(verified(), BODY);
    const r = await refusal(service.modify(verified(), { botId: bot.botId, trailing: true, shiftLimitPercent: '5', minGridCount: 20 }));
    expect(r.code).toBe('trade.bots_grid_trailing_not_built');
    const after = await service.get(verified(), bot.botId);
    expect(after).toMatchObject({ lowerPrice: bot.lowerPrice, upperPrice: bot.upperPrice, gridCount: 20, reinitCount: 0 });
  });
});

describe('grid exits (CB-bots-03; J-copy-bots-otc-15 #3)', () => {
  it('a price exit the bid reaches stops the bot once with the reason price_exit, and the stop cancels every level', async () => {
    const { service, trade, store, process } = setup();
    const bot = await service.create(verified(), BODY);
    const saved = await service.setExits(verified(), { botId: bot.botId, stopBelow: '64000', stopAbove: '' });
    expect(saved).toEqual({ stopBelow: '64000', stopAbove: null, rsi: { source: null } });
    // The bid above the exit: the bot keeps running.
    await process().tickAll();
    expect((await service.get(verified(), bot.botId)).status).toBe('running');
    // The bid falls to the exit: one stop, reason price_exit, and the wind-down cancels what rested.
    trade.bid = '64000';
    trade.ask = '64020';
    const setStatus = vi.spyOn(store, 'setStatus');
    await process().tickAll();
    const stopped = await service.get(verified(), bot.botId);
    expect(stopped).toMatchObject({ status: 'stopped', statusReason: 'price_exit' });
    expect(stopped.orders.filter((o) => o.status === 'open')).toEqual([]);
    expect(stopped.reserve?.releasedAt).not.toBeNull();
    // Once: a later tick, still at the exit, writes no second stop.
    await process().tickAll();
    const stops = setStatus.mock.calls.filter((c) => c[1] === 'stopped');
    expect(stops).toHaveLength(1);
    expect((await service.get(verified(), bot.botId)).statusReason).toBe('price_exit');
  });

  it('a rises-to exit stops on the ask; an owner stop first leaves its own reason', async () => {
    const { service, trade, process } = setup();
    const bot = await service.create(verified(), BODY);
    await service.setExits(verified(), { botId: bot.botId, stopAbove: '65500' });
    trade.ask = '65500';
    trade.bid = '65480';
    await process().tickAll();
    expect((await service.get(verified(), bot.botId)).statusReason).toBe('price_exit');

    const other = await service.create(verified(), { ...BODY, clientRequestId: 'grid-test-0002' });
    await service.setExits(verified(), { botId: other.botId, stopAbove: '65500' });
    await service.stop(verified(), other.botId);
    await process().tickAll();
    expect((await service.get(verified(), other.botId)).statusReason).toBe('owner_stop');
  });

  it('an RSI exit is refused with no RSI source and nothing is saved; bad prices are refused by field', async () => {
    const { service } = setup();
    const bot = await service.create(verified(), BODY);
    const rsi = await refusal(service.setExits(verified(), { botId: bot.botId, stopBelow: '64000', rsiBelow: '30' }));
    expect(rsi).toMatchObject({ code: 'trade.bots_grid_rsi_source_not_set', data: { field: 'RSI exit' } });
    expect((await service.get(verified(), bot.botId)).exits).toEqual({ stopBelow: null, stopAbove: null, rsi: { source: null } });
    expect((await refusal(service.setExits(verified(), { botId: bot.botId, stopBelow: '0' }))).code).toBe(
      'trade.bots_grid_exit_price_invalid',
    );
    expect((await refusal(service.setExits(verified(), { botId: bot.botId, stopBelow: 'x' }))).code).toBe(
      'trade.bots_grid_exit_price_invalid',
    );
    expect((await refusal(service.setExits(verified(), { botId: bot.botId, stopBelow: '66000', stopAbove: '65000' }))).code).toBe(
      'trade.bots_grid_exit_price_invalid',
    );
    const other: Principal = { ...principalFor('22222222-2222-4222-8222-222222222222'), tier: 'full' };
    expect((await refusal(service.setExits(other, { botId: bot.botId, stopBelow: '64000' }))).code).toBe('trade.grid_not_found');
    await service.stop(verified(), bot.botId);
    expect((await refusal(service.setExits(verified(), { botId: bot.botId, stopBelow: '64000' }))).code).toBe('trade.grid_not_running');
  });
});

describe('grid idle-fund yield (CB-bots-06; J-copy-bots-otc-15 #5)', () => {
  it('turning it on is refused naming the bank earn door, and nothing changes; off answers off', async () => {
    const { service } = setup();
    const bot = await service.create(verified(), BODY);
    const on = await refusal(service.setIdleYield(verified(), { botId: bot.botId, on: true }));
    expect(on).toMatchObject({ code: 'trade.bots_grid_idle_yield_unwired', data: { door: 'bank.earn' } });
    expect(await service.setIdleYield(verified(), { botId: bot.botId, on: false })).toEqual({ on: false });
    const after = await service.get(verified(), bot.botId);
    expect(after).toMatchObject({ status: 'running', investment: bot.investment });
    const other: Principal = { ...principalFor('22222222-2222-4222-8222-222222222222'), tier: 'full' };
    expect((await refusal(service.setIdleYield(other, { botId: bot.botId, on: true }))).code).toBe('trade.grid_not_found');
  });
});
