import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { AuthError } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { balancesSchema, orderSchema, tradeSchema, tradingFeeSchema } from '@intafaced/exchange-contract';
import { parseAmount, type Balance } from '@intafaced/ledger-client';
import {
  fakeFill,
  fakeOrder,
  mapCreateOrderBody,
  presentCcxtBalances,
  presentCcxtMyTrade,
  presentCcxtOrder,
  presentCcxtOrderCost,
  presentCcxtTradingFee,
  presentAdminFees,
  registerPrivateRest,
  toCcxtOrderStatus,
  type PrivateRestDeps,
} from './private-rest.js';
import { parseFeeScheduleJson } from './spot/fee-schedule.js';
import { TradeError } from './spot/types.js';
import type { PlaceOrderInput } from './spot/paper-option-orders.js';
import { fakeMarket } from './public-rest.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-trade-private-rest-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

function signedHeaders(p: Principal = principal(), region = 'DE'): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
    'x-intafaced-region': region,
  };
}

describe('toCcxtOrderStatus / presentCcxtOrder / presentCcxtMyTrade / fees', () => {
  it('maps internal statuses onto the CCXT order schema vocabulary', () => {
    expect(toCcxtOrderStatus('pending')).toBe('open');
    expect(toCcxtOrderStatus('open')).toBe('open');
    expect(toCcxtOrderStatus('filled')).toBe('closed');
    expect(toCcxtOrderStatus('cancelled')).toBe('canceled');
    expect(toCcxtOrderStatus('rejected')).toBe('rejected');
    expect(toCcxtOrderStatus('expired')).toBe('expired');
    expect(toCcxtOrderStatus('recovery_required')).toBe('open');
    expect(toCcxtOrderStatus('hold_unknown')).toBe('open');
  });

  it('projects unresolved execution separately from ordinary open/rejected', () => {
    const wire = presentCcxtOrder(
      fakeOrder({
        status: 'recovery_required',
        recoveryReason: 'SUBMIT_UNKNOWN',
        reconciliationKey: 'trade.order.reconcile:order:SUBMIT_UNKNOWN',
      }),
      'BTC/USDT',
    );
    expect(wire.status).toBe('open');
    expect(wire.recoveryRequired).toBe(true);
    expect(wire.holdUnknown).toBe(false);
    expect(wire.lifecycleState).toBe('RECOVERY_REQUIRED');
    expect(wire.executionOutcome).toMatchObject({ outcome: 'OUTCOME_UNKNOWN', state: 'SUBMIT_UNKNOWN' });
    expect(wire.executionOutcome?.reconciliationKey).toContain('trade.order.reconcile:');
  });

  it('maps hold_unknown to recoveryRequired so the customer does not send twice', () => {
    const wire = presentCcxtOrder(fakeOrder({ status: 'hold_unknown' }), 'BTC/USDT');
    expect(wire.status).toBe('open');
    expect(wire.recoveryRequired).toBe(true);
    expect(wire.holdUnknown).toBe(true);
  });

  it('presents an order that validates against orderSchema with decimal strings', () => {
    const order = fakeOrder({
      qty: parseAmount('1.5'),
      filledQty: parseAmount('0.5'),
      price: parseAmount('100'),
      tif: 'PO',
    });
    const wire = presentCcxtOrder(order, 'BTC/USDT');
    expect(orderSchema.safeParse(wire).success).toBe(true);
    expect(wire.symbol).toBe('BTC/USDT');
    expect(wire.amount).toBe('1.5');
    expect(wire.filled).toBe('0.5');
    expect(wire.remaining).toBe('1');
    expect(wire.cost).toBe('50');
    expect(wire.postOnly).toBe(true);
    expect(wire.status).toBe('open');
    expect(wire.rejectCode).toBeNull();
    expect(typeof wire.price).toBe('string');
    expect(typeof wire.amount).toBe('string');
  });

  it('filled market order cost uses protectionPrice when limit price is null (R6)', () => {
    const order = fakeOrder({
      type: 'market',
      price: null,
      protectionPrice: parseAmount('100'),
      qty: parseAmount('2'),
      filledQty: parseAmount('2'),
      status: 'filled',
    });
    const wire = presentCcxtOrder(order, 'BTC/USDT');
    expect(orderSchema.safeParse(wire).success).toBe(true);
    expect(wire.price).toBeNull();
    expect(wire.cost).toBe('200');
    expect(wire.cost).not.toBe('0');
  });

  it('filled market sell cost ignores the protection floor and is null without fills', () => {
    const order = fakeOrder({
      side: 'sell',
      type: 'market',
      price: null,
      protectionPrice: parseAmount('98'),
      filledQty: parseAmount('1'),
    });
    expect(presentCcxtOrderCost(order)).toBeNull();
    expect(presentCcxtOrderCost(order, [{ quoteAmount: parseAmount('99') }])).toBe('99');
  });

  it('filled market sell without fills: cost is null, never confident "0" (PEACE residual)', () => {
    const order = fakeOrder({
      type: 'market',
      side: 'sell',
      price: null,
      protectionPrice: null,
      qty: parseAmount('1.5'),
      filledQty: parseAmount('1.5'),
      status: 'filled',
    });
    const wire = presentCcxtOrder(order, 'BTC/USDT');
    expect(orderSchema.safeParse(wire).success).toBe(true);
    expect(wire.price).toBeNull();
    expect(wire.cost).toBeNull();
    expect(wire.cost).not.toBe('0');
  });

  it('unfilled market sell still reports cost "0" (nothing moved)', () => {
    const order = fakeOrder({
      type: 'market',
      side: 'sell',
      price: null,
      protectionPrice: null,
      qty: parseAmount('1'),
      filledQty: parseAmount('0'),
      status: 'open',
    });
    const wire = presentCcxtOrder(order, 'BTC/USDT');
    expect(orderSchema.safeParse(wire).success).toBe(true);
    expect(wire.cost).toBe('0');
  });

  it('filled market sell with fills loaded: cost is Σ fill quoteAmount', () => {
    const order = fakeOrder({
      type: 'market',
      side: 'sell',
      price: null,
      protectionPrice: null,
      qty: parseAmount('2'),
      filledQty: parseAmount('2'),
      status: 'filled',
    });
    const fills = [
      fakeFill({ quoteAmount: parseAmount('100.5'), qty: parseAmount('1') }),
      fakeFill({ quoteAmount: parseAmount('99.5'), qty: parseAmount('1') }),
    ];
    const wire = presentCcxtOrder(order, 'BTC/USDT', { fills });
    expect(orderSchema.safeParse(wire).success).toBe(true);
    expect(wire.cost).toBe('200');
    expect(wire.cost).not.toBe('0');
  });

  it('presents a fill that validates against tradeSchema with decimal strings', () => {
    const fill = fakeFill({
      price: parseAmount('100.5'),
      qty: parseAmount('1.2'),
      quoteAmount: parseAmount('120.6'),
      feeAmount: parseAmount('0.12'),
      feeBps: 10,
    });
    const wire = presentCcxtMyTrade(fill, 'BTC/USDT');
    expect(tradeSchema.safeParse(wire).success).toBe(true);
    expect(wire.price).toBe('100.5');
    expect(wire.amount).toBe('1.2');
    expect(wire.fee?.rate).toBe('0.001');
    expect(typeof wire.cost).toBe('string');
  });

  it('presents a maker rebate as its own rebate field, never as a negative fee, and none when the leg earned none', () => {
    const fill = {
      ...fakeFill({ liquidity: 'maker', feeAmount: 0n, feeBps: 0 }),
      rebate: { bps: 5, amount: parseAmount('0.001'), asset: 'BTC' },
    };
    const wire = presentCcxtMyTrade(fill, 'BTC/USDT');
    expect(tradeSchema.safeParse(wire).success).toBe(true);
    expect(wire.fee).toEqual({ cost: '0', currency: fill.feeAsset, rate: '0' });
    expect(wire).toMatchObject({ rebate: { cost: '0.001', currency: 'BTC', rate: '0.0005' } });
    expect(presentCcxtMyTrade({ ...fakeFill({}), rebate: null }, 'BTC/USDT')).not.toHaveProperty('rebate');
  });

  it('presents a fee paid in the platform token in that token, and why a fill that chose it paid in what it received', () => {
    const paid = presentCcxtMyTrade({ ...fakeFill({ feeAsset: 'IFC', feeAmount: parseAmount('80'), feeBps: 10 }) }, 'BTC/USDT');
    expect(tradeSchema.safeParse(paid).success).toBe(true);
    expect(paid.fee).toMatchObject({ cost: '80', currency: 'IFC' });
    expect(paid).not.toHaveProperty('feeFallback');
    const fellBack = presentCcxtMyTrade({ ...fakeFill({}), feeFallback: 'trade.fee_ifc_insufficient' }, 'BTC/USDT');
    expect(tradeSchema.safeParse(fellBack).success).toBe(true);
    expect(fellBack).toMatchObject({ feeFallback: 'trade.fee_ifc_insufficient' });
  });

  it('presents TradingFee from market maker/taker bps (decimal rates, percentage true)', () => {
    const m = fakeMarket({ symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 });
    const wire = presentCcxtTradingFee(m);
    expect(tradingFeeSchema.safeParse(wire).success).toBe(true);
    expect(wire.maker).toBe('0.001');
    expect(wire.taker).toBe('0.002');
    expect(wire.percentage).toBe(true);
    expect(typeof wire.maker).toBe('string');
  });

  it('presentCcxtBalances maps available→free and hold/escrow/stake/collateral→used', () => {
    const now = new Date('2023-11-14T22:13:20.000Z');
    const rows: Balance[] = [
      {
        account: { ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'available' },
        accountId: 'a1',
        amount: parseAmount('1000'),
      },
      {
        account: { ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'hold', purpose: 'order:o1' },
        accountId: 'a2',
        amount: parseAmount('100'),
      },
      {
        account: { ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'hold', purpose: 'order:o2' },
        accountId: 'a3',
        amount: parseAmount('150'),
      },
      {
        account: { ownerType: 'user', ownerId: USER, assetId: 'IFC', kind: 'stake', purpose: 'token:stake:s1' },
        accountId: 'a4',
        amount: parseAmount('4000'),
      },
      {
        account: { ownerType: 'user', ownerId: USER, assetId: 'BTC', kind: 'escrow', purpose: 'trade:t1' },
        accountId: 'a5',
        amount: parseAmount('0.5'),
      },
      {
        account: { ownerType: 'user', ownerId: USER, assetId: 'ETH', kind: 'collateral' },
        accountId: 'a6',
        amount: parseAmount('2'),
      },
    ];
    const wire = presentCcxtBalances(rows, now);
    expect(balancesSchema.safeParse(wire).success).toBe(true);
    expect(wire.timestamp).toBe(now.getTime());
    expect(wire.datetime).toBe(now.toISOString());
    expect(wire.balances.USDT).toEqual({ free: '1000', used: '250', total: '1250' });
    expect(wire.balances.IFC).toEqual({ free: '0', used: '4000', total: '4000' });
    expect(wire.balances.BTC).toEqual({ free: '0', used: '0.5', total: '0.5' });
    expect(wire.balances.ETH).toEqual({ free: '0', used: '2', total: '2' });
    for (const entry of Object.values(wire.balances)) {
      expect(typeof entry.free).toBe('string');
      expect(typeof entry.used).toBe('string');
      expect(typeof entry.total).toBe('string');
    }
  });

  it('presentCcxtBalances returns honest empty balances for no ledger rows', () => {
    const wire = presentCcxtBalances([], new Date('2023-11-14T22:13:20.000Z'));
    expect(balancesSchema.safeParse(wire).success).toBe(true);
    expect(wire.balances).toEqual({});
  });
});

describe('mapCreateOrderBody', () => {
  it('maps CCXT create body to PlaceOrderInput with Amount qty/price', () => {
    const input = mapCreateOrderBody({
      symbol: 'BTC/USDT',
      type: 'limit',
      side: 'buy',
      amount: '1.5',
      price: '100',
      timeInForce: 'GTC',
      clientOrderId: 'bot-1',
    });
    expect(input.symbol).toBe('BTC/USDT');
    expect(input.side).toBe('buy');
    expect(input.type).toBe('limit');
    expect(input.qty).toBe(parseAmount('1.5'));
    expect(input.price).toBe(parseAmount('100'));
    expect(input.tif).toBe('GTC');
    expect(input.clientOrderId).toBe('bot-1');
  });

  it('maps postOnly to tif PO', () => {
    const input = mapCreateOrderBody({
      symbol: 'BTC/USDT',
      type: 'limit',
      side: 'sell',
      amount: '1',
      price: '100',
      postOnly: true,
      clientOrderId: 'bot-po',
    });
    expect(input.tif).toBe('PO');
  });

  it('rejects stop types at the REST boundary', () => {
    expect(() =>
      mapCreateOrderBody({
        symbol: 'BTC/USDT',
        type: 'stop',
        side: 'buy',
        amount: '1',
        stopPrice: '90',
        clientOrderId: 'bot-stop',
      }),
    ).toThrow(TradeError);
  });

  it('refuses maker-or-cancel with trade.invalid_tif', () => {
    expect(() =>
      mapCreateOrderBody({
        symbol: 'BTC/USDT',
        type: 'limit',
        side: 'buy',
        amount: '1',
        price: '100',
        timeInForce: 'MOC',
        clientOrderId: 'bot-moc',
      }),
    ).toThrow(expect.objectContaining({ name: 'TradeError', code: 'trade.invalid_tif' }));
  });
});

describe('private REST — mount boundary + order write path', () => {
  const market = fakeMarket({ id: 'm-btc', symbol: 'BTC/USDT' });
  const open = fakeOrder({
    id: ORDER_ID,
    marketId: market.id,
    qty: parseAmount('2'),
    filledQty: parseAmount('0'),
    price: parseAmount('100'),
  });
  const closed = fakeOrder({
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    marketId: market.id,
    status: 'filled',
    qty: parseAmount('1'),
    filledQty: parseAmount('1'),
    price: parseAmount('100'),
  });
  const fill = fakeFill({
    orderId: ORDER_ID,
    marketId: market.id,
    qty: parseAmount('1'),
    price: parseAmount('100'),
    quoteAmount: parseAmount('100'),
  });

  function deps(overrides: Partial<PrivateRestDeps> = {}): PrivateRestDeps {
    return {
      edgeSecret: SECRET,
      serviceName: 'svc-trade',
      openOrders: async () => [open],
      adminOpenOrders: async () => [open],
      orderHistory: async () => [closed],
      getOrder: async () => open,
      placeOrder: async () => open,
      cancelOrder: async () => ({ ...open, status: 'cancelled' }),
      myFills: async () => [fill],
      marketBySymbol: async (symbol) => (symbol === 'BTC/USDT' ? market : null),
      marketById: async (id) => (id === market.id ? market : null),
      markets: async () => [market],
      userBalances: async () => [],
      hasOpenOwnPositions: async () => false,
      ...overrides,
    };
  }

  async function build(d: PrivateRestDeps = deps()) {
    const app = Fastify();
    registerPrivateRest(app, d);
    await app.ready();
    return app;
  }

  it('serves the recurring buy API (J-copy-bots-otc-19 #6): with no venue connected each door answers 503 by its code, never 404', async () => {
    const app = await build();
    const full = signedHeaders(principal({ tier: 'full' }));
    const doors = [
      ['GET', '/api/v1/recurring'],
      ['GET', '/api/v1/recurring/rule-1/runs'],
      ['POST', '/api/v1/recurring/rule-1/top-up', { clientId: 'topup-key-0001', amount: '5' }],
    ] as const;
    for (const [method, url, payload] of doors) {
      const res = await app.inject({ method, url, headers: full, ...(payload ? { payload } : {}) });
      expect([url, res.statusCode, res.json().intafacedCode]).toEqual([url, 503, 'trade.recurring_unavailable']);
    }
    const reader = signedHeaders(principal({ tier: 'full', scopes: ['trade:read'] }));
    const write = await app.inject({ method: 'POST', url: '/api/v1/recurring/rule-1/stop', headers: reader });
    expect([write.statusCode, write.json().intafacedCode]).toEqual([403, 'scope.denied']);
    await app.close();
  });

  // Catches: an order door or a bot door that a person in a region without trading gets through.
  it.each([
    ['POST', '/api/v1/orders', { symbol: 'BTC/USDT', type: 'limit', side: 'buy', amount: '1', price: '100', clientOrderId: 'never-place' }],
    ['DELETE', '/api/v1/orders/11111111-1111-4111-8111-1111111110c1', undefined],
    ['DELETE', '/api/v1/orders/by-client-id/never-cancel?symbol=BTC/USDT', undefined],
    ['GET', '/api/v1/recurring', undefined],
    ['POST', '/api/v1/recurring/rule-1/stop', undefined],
  ] as const)('%s %s is refused from a region without trading, before anything is placed or cancelled', async (method, url, payload) => {
    let reached = 0;
    const reach = async (): Promise<never> => {
      reached += 1;
      throw new Error('must not be reached');
    };
    const app = await build(deps({ placeOrder: reach, cancelOrder: reach, findClientOrder: reach }));
    const res = await app.inject({
      method,
      url,
      headers: signedHeaders(principal({ tier: 'full' }), 'US'),
      ...(payload ? { payload } : {}),
    });
    expect([res.statusCode, res.json().code, res.json().intafacedCode]).toEqual([403, 'PermissionDenied', 'denied.region_blocked']);
    expect(reached).toBe(0);
    await app.close();
  });

  it('refuses an anonymous caller and does not read open orders', async () => {
    let read = false;
    const app = await build(
      deps({
        openOrders: async () => {
          read = true;
          return [];
        },
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/orders/open' });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('AuthenticationError');
    expect(read).toBe(false);
    await app.close();
  });

  it('refuses a self-asserted principal, however privileged it claims to be', async () => {
    let read = false;
    let placed = false;
    const app = await build(
      deps({
        openOrders: async () => {
          read = true;
          return [];
        },
        placeOrder: async () => {
          placed = true;
          return open;
        },
      }),
    );
    const forged = encodePrincipal(principal({ scopes: ['trade:read', 'trade:write', 'admin:treasury'], tier: 'full', mfa: true }));
    const headers = {
      'x-intafaced-principal': forged,
      'x-intafaced-region': 'DE',
    };
    const openRes = await app.inject({ method: 'GET', url: '/api/v1/orders/open', headers });
    expect(openRes.statusCode).toBe(401);
    expect(read).toBe(false);

    const placeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: { symbol: 'BTC/USDT', type: 'limit', side: 'buy', amount: '1', price: '100', clientOrderId: 'auth-check' },
    });
    expect(placeRes.statusCode).toBe(401);
    expect(placed).toBe(false);
    await app.close();
  });

  it('accepts an edge-signed principal and returns CCXT-shaped open orders', async () => {
    let seenUser: string | null = null;
    const app = await build(
      deps({
        openOrders: async (p) => {
          seenUser = p.userId;
          return [open];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/orders/open?limit=100',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(seenUser).toBe(USER);
    const body = res.json() as unknown[];
    expect(body).toHaveLength(1);
    expect(orderSchema.safeParse(body[0]).success).toBe(true);
    expect((body[0] as { symbol: string; status: string }).symbol).toBe('BTC/USDT');
    expect((body[0] as { status: string }).status).toBe('open');
    expect(typeof (body[0] as { amount: string }).amount).toBe('string');
    await app.close();
  });

  it('admin open orders requires admin:read and exposes canonical rows as decimal strings', async () => {
    const app = await build();
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/orders/open',
      headers: signedHeaders(),
    });
    expect(denied.statusCode).toBe(403);

    const allowed = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/orders/open?limit=100',
      headers: signedHeaders(principal({ scopes: ['admin:read'] })),
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toMatchObject([
      {
        id: ORDER_ID,
        userId: USER,
        symbol: 'BTC/USDT',
        amount: '2',
        filled: '0',
        price: '100',
        status: 'open',
        seeded: false,
      },
    ]);
    await app.close();
  });

  const PUBLISHED = parseFeeScheduleJson(
    JSON.stringify({ published: true, version: 'desk', makerBps: '8', takerBps: '10', perpetual: { makerBps: '2', takerBps: '5' } }),
  );

  it('admin fees requires admin:read and returns the charged schedule, not the listing-row bps', async () => {
    const rich = fakeMarket({ id: market.id, symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 });
    const app = await build(deps({ markets: async () => [rich], feeSchedule: PUBLISHED }));
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/fees',
      headers: signedHeaders(),
    });
    expect(denied.statusCode).toBe(403);

    const allowed = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/fees',
      headers: signedHeaders(principal({ scopes: ['admin:read'] })),
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toEqual({
      source: 'TRADE_FEE_SCHEDULE',
      version: 'desk',
      markets: [
        {
          symbol: 'BTC/USDT',
          kind: 'spot',
          product: 'spot',
          charged: { makerBps: '8', takerBps: '10', makerRate: '0.0008', takerRate: '0.001' },
          refusal: null,
        },
      ],
    });
    await app.close();
  });

  it('admin fees refuses with trade.fee_schedule_blank when the schedule is unpublished', async () => {
    const rich = fakeMarket({ id: market.id, symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 });
    const app = await build(deps({ markets: async () => [rich], feeSchedule: parseFeeScheduleJson('') }));
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/fees',
      headers: signedHeaders(principal({ scopes: ['admin:read'] })),
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.fee_schedule_blank' });
    expect(JSON.stringify(res.json())).not.toMatch(/"10"|"20"/);
    await app.close();
  });

  it('presentAdminFees reads the perpetual block for futures and refuses options and a missing perpetual block', () => {
    const futures = fakeMarket({ symbol: 'BTC-PERP', kind: 'futures', makerBps: 10, takerBps: 20 });
    const options = fakeMarket({ symbol: 'BTC-OPT', kind: 'options', makerBps: 10, takerBps: 20 });
    const published = PUBLISHED as Extract<typeof PUBLISHED, { published: true }>;
    const rows = presentAdminFees([futures, options], published).markets;
    expect(rows[0]).toMatchObject({
      product: 'perpetual',
      charged: { makerBps: '2', takerBps: '5', makerRate: '0.0002', takerRate: '0.0005' },
    });
    expect(rows[1]).toMatchObject({ product: null, charged: null, refusal: 'trade.fee_product_unpublished' });
    const noPerp = parseFeeScheduleJson(JSON.stringify({ published: true, version: 'v', makerBps: '8', takerBps: '10' }));
    const none = presentAdminFees([futures], noPerp as Extract<typeof noPerp, { published: true }>).markets;
    expect(none[0]).toMatchObject({ charged: null, refusal: 'trade.fee_product_unpublished' });
  });

  it('filters open orders by symbol when provided', async () => {
    let seenMarket: string | undefined = 'unset';
    const app = await build(
      deps({
        openOrders: async (_p, marketId) => {
          seenMarket = marketId;
          return [];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/orders/open?symbol=BTC%2FUSDT&limit=100',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(seenMarket).toBe(market.id);
    await app.close();
  });

  it('404s when symbol filter names an unknown market', async () => {
    const app = await build();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/orders/open?symbol=NOPE%2FUSDT',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('BadSymbol');
    await app.close();
  });

  it('maps AuthError from openOrders to 403 (scope miss)', async () => {
    const app = await build(
      deps({
        openOrders: async () => {
          throw new AuthError('Scope "trade:read" is required', 'scope.denied');
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/orders/open?limit=100',
      headers: signedHeaders(principal({ scopes: [] })),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('PermissionDenied');
    await app.close();
  });

  it('POST /orders: forged principal never reaches placeOrder', async () => {
    let placed = false;
    const app = await build(
      deps({
        placeOrder: async () => {
          placed = true;
          return open;
        },
      }),
    );
    const forged = encodePrincipal(principal({ scopes: ['trade:write'], tier: 'full', mfa: true }));
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: {
        'x-intafaced-principal': forged,
        'x-intafaced-region': 'DE',
        'content-type': 'application/json',
      },
      payload: { symbol: 'BTC/USDT', type: 'limit', side: 'buy', amount: '1', price: '100', clientOrderId: 'forged-check' },
    });
    expect(res.statusCode).toBe(401);
    expect(placed).toBe(false);
    await app.close();
  });

  it('POST /orders: signed principal places via placeOrder with Amounts (not numbers)', async () => {
    let seen: PlaceOrderInput | null = null;
    let seenUser: string | null = null;
    const app = await build(
      deps({
        placeOrder: async (p, input) => {
          seenUser = p.userId;
          seen = input;
          return open;
        },
      }),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { ...signedHeaders(), 'content-type': 'application/json' },
      payload: {
        symbol: 'BTC/USDT',
        type: 'limit',
        side: 'buy',
        amount: '1.5',
        price: '100.25',
        clientOrderId: 'bot-42',
      },
    });
    expect(res.statusCode).toBe(201);
    expect(seenUser).toBe(USER);
    expect(seen).not.toBeNull();
    expect(seen!.qty).toBe(parseAmount('1.5'));
    expect(seen!.price).toBe(parseAmount('100.25'));
    expect(typeof seen!.qty).toBe('bigint');
    expect(typeof seen!.price).toBe('bigint');
    expect(seen!.clientOrderId).toBe('bot-42');
    const body = res.json() as { symbol: string; amount: string; status: string };
    expect(orderSchema.safeParse(body).success).toBe(true);
    expect(body.symbol).toBe('BTC/USDT');
    expect(typeof body.amount).toBe('string');
    await app.close();
  });

  it('POST /orders: 400 when limit has no price', async () => {
    let placed = false;
    const app = await build(
      deps({
        placeOrder: async () => {
          placed = true;
          return open;
        },
      }),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { ...signedHeaders(), 'content-type': 'application/json' },
      payload: { symbol: 'BTC/USDT', type: 'limit', side: 'buy', amount: '1', clientOrderId: 'no-price' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('InvalidOrder');
    expect(placed).toBe(false);
    await app.close();
  });

  it('POST /orders: 400 when clientOrderId is missing — retry would double-hold', async () => {
    let placed = false;
    const app = await build(
      deps({
        placeOrder: async () => {
          placed = true;
          return open;
        },
      }),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { ...signedHeaders(), 'content-type': 'application/json' },
      payload: { symbol: 'BTC/USDT', type: 'limit', side: 'buy', amount: '1', price: '100' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('InvalidOrder');
    expect(placed).toBe(false);
    await app.close();
  });

  it('POST /orders: maps TradeError from placeOrder (insufficient path uses domain codes)', async () => {
    const app = await build(
      deps({
        placeOrder: async () => {
          throw new TradeError('spot trading is disabled by the operator kill-switch', 'trade.spot_disabled');
        },
      }),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { ...signedHeaders(), 'content-type': 'application/json' },
      payload: {
        symbol: 'BTC/USDT',
        type: 'market',
        side: 'buy',
        amount: '1',
        clientOrderId: 'map-trade-error',
      },
    });
    // External: CCXT maps a temporary venue-wide condition to OnMaintenance + 503, a retryable state; a 403 makes bots give up.
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('OnMaintenance');
    expect(res.json().intafacedCode).toBe('trade.spot_disabled');
    await app.close();
  });

  it('DELETE /orders/:id: forged → 401, never cancelOrder', async () => {
    let cancelled = false;
    const app = await build(
      deps({
        cancelOrder: async () => {
          cancelled = true;
          return open;
        },
      }),
    );
    const forged = encodePrincipal(principal({ scopes: ['trade:write'] }));
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/v1/orders/${ORDER_ID}`,
      headers: { 'x-intafaced-principal': forged, 'x-intafaced-region': 'DE' },
    });
    expect(res.statusCode).toBe(401);
    expect(cancelled).toBe(false);
    await app.close();
  });

  it('DELETE /orders/:id: signed cancel returns CCXT canceled order', async () => {
    let seenId: string | null = null;
    const app = await build(
      deps({
        cancelOrder: async (_p, id) => {
          seenId = id;
          return { ...open, status: 'cancelled' };
        },
      }),
    );
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/v1/orders/${ORDER_ID}`,
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(seenId).toBe(ORDER_ID);
    const body = res.json() as { status: string };
    expect(orderSchema.safeParse(body).success).toBe(true);
    expect(body.status).toBe('canceled');
    await app.close();
  });

  it('GET /orders/:id: forged → 401', async () => {
    let fetched = false;
    const app = await build(
      deps({
        getOrder: async () => {
          fetched = true;
          return open;
        },
      }),
    );
    const forged = encodePrincipal(principal());
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${ORDER_ID}`,
      headers: { 'x-intafaced-principal': forged, 'x-intafaced-region': 'DE' },
    });
    expect(res.statusCode).toBe(401);
    expect(fetched).toBe(false);
    await app.close();
  });

  it('GET /orders/:id: signed returns order; not found → 404', async () => {
    const appOk = await build();
    const ok = await appOk.inject({
      method: 'GET',
      url: `/api/v1/orders/${ORDER_ID}`,
      headers: signedHeaders(),
    });
    expect(ok.statusCode).toBe(200);
    expect(orderSchema.safeParse(ok.json()).success).toBe(true);
    await appOk.close();

    const appMiss = await build(
      deps({
        getOrder: async () => {
          throw new TradeError('order missing', 'trade.order_not_found');
        },
      }),
    );
    const miss = await appMiss.inject({
      method: 'GET',
      url: `/api/v1/orders/${ORDER_ID}`,
      headers: signedHeaders(),
    });
    expect(miss.statusCode).toBe(404);
    expect(miss.json().code).toBe('OrderNotFound');
    expect(miss.json().intafacedCode).toBe('trade.order_not_found');
    await appMiss.close();
  });

  it('GET /orders/closed: forged → 401; signed returns closed list', async () => {
    let hist = false;
    const app = await build(
      deps({
        orderHistory: async () => {
          hist = true;
          return [closed];
        },
      }),
    );
    const forged = encodePrincipal(principal());
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/orders/closed',
      headers: { 'x-intafaced-principal': forged, 'x-intafaced-region': 'DE' },
    });
    expect(denied.statusCode).toBe(401);
    expect(hist).toBe(false);

    const ok = await app.inject({
      method: 'GET',
      url: '/api/v1/orders/closed?limit=100',
      headers: signedHeaders(),
    });
    expect(ok.statusCode).toBe(200);
    expect(hist).toBe(true);
    const body = ok.json() as unknown[];
    expect(body).toHaveLength(1);
    expect(orderSchema.safeParse(body[0]).success).toBe(true);
    expect((body[0] as { status: string }).status).toBe('closed');
    await app.close();
  });

  it('GET /account/trades: forged → 401; signed returns my fills as tradeSchema', async () => {
    let listed = false;
    const app = await build(
      deps({
        myFills: async () => {
          listed = true;
          return [fill];
        },
      }),
    );
    const forged = encodePrincipal(principal());
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/account/trades',
      headers: { 'x-intafaced-principal': forged, 'x-intafaced-region': 'DE' },
    });
    expect(denied.statusCode).toBe(401);
    expect(listed).toBe(false);

    const ok = await app.inject({
      method: 'GET',
      url: '/api/v1/account/trades?limit=100',
      headers: signedHeaders(),
    });
    expect(ok.statusCode).toBe(200);
    expect(listed).toBe(true);
    const body = ok.json() as unknown[];
    expect(body).toHaveLength(1);
    expect(tradeSchema.safeParse(body[0]).success).toBe(true);
    expect(typeof (body[0] as { price: string }).price).toBe('string');
    await app.close();
  });

  it('GET /account/trades?symbol=: passes marketId into myFills (SQL filter)', async () => {
    let seenMarket: string | undefined = 'unset';
    let seenLimit: number | undefined;
    const app = await build(
      deps({
        myFills: async (_p, limit, marketId) => {
          seenLimit = limit;
          seenMarket = marketId;
          return [fill];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/trades?symbol=BTC%2FUSDT&limit=100',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(seenMarket).toBe(market.id);
    expect(seenLimit).toBe(100);
    const body = res.json() as unknown[];
    expect(body).toHaveLength(1);
    expect(tradeSchema.safeParse(body[0]).success).toBe(true);
    expect((body[0] as { symbol: string }).symbol).toBe('BTC/USDT');
    await app.close();
  });

  it('GET /account/trades?symbol=: unknown market → 404 without myFills', async () => {
    let listed = false;
    const app = await build(
      deps({
        myFills: async () => {
          listed = true;
          return [fill];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/trades?symbol=NOPE%2FUSDT&limit=100',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('BadSymbol');
    expect(listed).toBe(false);
    await app.close();
  });

  it('GET /account/trades without symbol: myFills gets no marketId (unfiltered)', async () => {
    let seenMarket: string | undefined = 'sentinel';
    const app = await build(
      deps({
        myFills: async (_p, _limit, marketId) => {
          seenMarket = marketId;
          return [fill];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/trades?limit=100',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(seenMarket).toBeUndefined();
    expect(res.json()).toHaveLength(1);
    await app.close();
  });

  it('GET /account/trades?since=: passes sinceMs into myFills (SQL filter)', async () => {
    let seenSince: number | undefined = -1;
    let seenMarket: string | undefined = 'sentinel';
    const app = await build(
      deps({
        myFills: async (_p, _limit, marketId, sinceMs) => {
          seenMarket = marketId;
          seenSince = sinceMs;
          return [fill];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/trades?since=1700000000000&symbol=BTC%2FUSDT&limit=100',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(seenSince).toBe(1_700_000_000_000);
    expect(seenMarket).toBe(market.id);
    expect(res.json()).toHaveLength(1);
    await app.close();
  });

  it('GET /account/trades?since=: invalid (NaN / negative) → 400 without myFills', async () => {
    let listed = false;
    const app = await build(
      deps({
        myFills: async () => {
          listed = true;
          return [fill];
        },
      }),
    );
    for (const since of ['not-a-number', '-1', 'NaN']) {
      listed = false;
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/account/trades?since=${encodeURIComponent(since)}&limit=100`,
        headers: signedHeaders(),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('BadRequest');
      expect(listed).toBe(false);
    }
    await app.close();
  });

  it('GET /orders/closed?since=: passes sinceMs into orderHistory', async () => {
    let seen: { marketId?: string; limit?: number; sinceMs?: number } | null = null;
    const app = await build(
      deps({
        orderHistory: async (_p, input) => {
          seen = input;
          return [closed];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/orders/closed?since=1700000000000&symbol=BTC%2FUSDT&limit=100',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual({ marketId: market.id, limit: 100, sinceMs: 1_700_000_000_000 });
    expect(res.json()).toHaveLength(1);
    await app.close();
  });

  it('GET /orders/closed?since=: invalid (NaN / negative) → 400 without orderHistory', async () => {
    let listed = false;
    const app = await build(
      deps({
        orderHistory: async () => {
          listed = true;
          return [closed];
        },
      }),
    );
    for (const since of ['abc', '-5']) {
      listed = false;
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/orders/closed?since=${encodeURIComponent(since)}&limit=100`,
        headers: signedHeaders(),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('BadRequest');
      expect(listed).toBe(false);
    }
    await app.close();
  });

  it('GET /account/fees: forged → 401; never lists markets', async () => {
    let listed = false;
    const app = await build(
      deps({
        markets: async () => {
          listed = true;
          return [market];
        },
      }),
    );
    const forged = encodePrincipal(principal({ scopes: ['trade:read'] }));
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/fees',
      headers: { 'x-intafaced-principal': forged, 'x-intafaced-region': 'DE' },
    });
    expect(res.statusCode).toBe(401);
    expect(listed).toBe(false);
    await app.close();
  });

  it('GET /account/fees: signed returns the owner schedule, not listing-row bps', async () => {
    const rich = fakeMarket({ id: market.id, symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 });
    const app = await build(
      deps({
        markets: async () => [rich],
        feeSchedule: parseFeeScheduleJson(JSON.stringify({ published: true, version: 'desk', makerBps: '8', takerBps: '10' })),
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/fees',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, { maker: string; taker: string; makerBps: number; takerBps: number; version: string }>;
    expect(tradingFeeSchema.safeParse(body['BTC/USDT']).success).toBe(true);
    expect(body['BTC/USDT']?.maker).toBe('0.0008');
    expect(body['BTC/USDT']?.taker).toBe('0.001');
    expect(body['BTC/USDT']?.makerBps).toBe(8);
    expect(body['BTC/USDT']?.takerBps).toBe(10);
    expect(body['BTC/USDT']?.version).toBe('desk');
    await app.close();
  });

  it('private reads carry serverTime and rejected orders carry rejectCode', async () => {
    const clock = new Date('2026-10-17T04:05:00.000Z');
    const rejected = fakeOrder({ status: 'rejected', rejectCode: 'post_only_would_cross' });
    const app = await build(
      deps({
        now: () => clock,
        openOrders: async () => [rejected],
        myFills: async () => [fill],
        userBalances: async () => [],
      }),
    );
    const headers = signedHeaders();
    const orders = await app.inject({ method: 'GET', url: '/api/v1/orders/open?limit=10', headers });
    expect(orders.statusCode, orders.body).toBe(200);
    expect(orders.headers['x-server-time']).toBe(String(clock.getTime()));
    const orderWire = orders.json()[0];
    expect(orderWire.serverTime).toBe(clock.getTime());
    expect(orderWire.rejectCode).toBe('post_only_would_cross');
    expect(orderSchema.safeParse(orderWire).success).toBe(true);
    const bare = orderSchema.safeParse({ ...orderWire, rejectCode: undefined, serverTime: undefined });
    expect(bare.success).toBe(true);

    const fills = await app.inject({ method: 'GET', url: '/api/v1/account/trades?limit=10', headers });
    expect(fills.headers['x-server-time']).toBe(String(clock.getTime()));
    expect(fills.json()[0].serverTime).toBe(clock.getTime());
    expect(tradeSchema.safeParse(fills.json()[0]).success).toBe(true);

    const balances = await app.inject({ method: 'GET', url: '/api/v1/account/balance', headers });
    expect(balances.headers['x-server-time']).toBe(String(clock.getTime()));
    expect(balances.json().serverTime).toBe(clock.getTime());
    expect(balancesSchema.safeParse(balances.json()).success).toBe(true);
    await app.close();
  });

  const TIER_ROWS = parseFeeScheduleJson(
    JSON.stringify({
      published: true,
      version: 'tiers',
      defaultPairGroup: 'all-others',
      pairGroups: {},
      rows: [
        { pairGroup: 'all-others', tierId: 'regular', zeroFee: false, makerBps: '8', takerBps: '10', minFee: null },
        { pairGroup: 'all-others', tierId: 'vip-1', zeroFee: false, makerBps: '6', takerBps: '9', minFee: null },
      ],
      perpetual: { makerBps: '2', takerBps: '5' },
    }),
  );
  const tierMarkets = [
    fakeMarket({ id: '00000000-0000-4000-8000-000000000011', symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 }),
    fakeMarket({ id: '00000000-0000-4000-8000-000000000012', symbol: 'PAPER/USDT', paper: true, makerBps: 10, takerBps: 20 }),
    fakeMarket({ id: '00000000-0000-4000-8000-000000000013', symbol: 'BTC/USDT:USDT', kind: 'futures', makerBps: 10, takerBps: 20 }),
    fakeMarket({ id: '00000000-0000-4000-8000-000000000014', symbol: 'BTC-OPT', kind: 'options', makerBps: 10, takerBps: 20 }),
  ];

  it("GET /account/fees: the caller's own rates, at its tier and less its rank discount, as the order check reads them", async () => {
    const asked: string[] = [];
    const app = await build(
      deps({
        markets: async () => tierMarkets,
        feeSchedule: TIER_ROWS,
        feeTier: async (userId, schedule) => {
          asked.push(`${userId}@${schedule.published ? schedule.version : 'blank'}`);
          return 'vip-1';
        },
        feeDiscountBps: async () => 5000,
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/account/fees', headers: signedHeaders() });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(asked).toEqual([`${USER}@tiers`]);
    expect(body['BTC/USDT']).toEqual({
      symbol: 'BTC/USDT',
      maker: '0.0003',
      taker: '0.0005',
      percentage: true,
      makerBps: 3,
      takerBps: 5,
      version: 'tiers',
      tier: 'vip-1',
      discountBps: 5000,
    });
    expect(tradingFeeSchema.safeParse(body['BTC/USDT']).success).toBe(true);
    expect(body['PAPER/USDT']).toMatchObject({ makerBps: 4, takerBps: 5, tier: 'regular' });
    expect(body['BTC/USDT:USDT']).toMatchObject({ makerBps: 1, takerBps: 3, tier: 'regular' });
    expect(body['BTC-OPT']).toBeUndefined();
    await app.close();
  });

  it("GET /account/fees: another caller is answered at its own tier, never the first caller's", async () => {
    const OTHER = '33333333-3333-4333-8333-333333333333';
    const app = await build(
      deps({
        markets: async () => tierMarkets.slice(0, 1),
        feeSchedule: TIER_ROWS,
        feeTier: async (userId) => (userId === USER ? 'vip-1' : 'regular'),
        feeDiscountBps: async () => 0,
      }),
    );
    const mine = await app.inject({ method: 'GET', url: '/api/v1/account/fees', headers: signedHeaders() });
    const theirs = await app.inject({
      method: 'GET',
      url: '/api/v1/account/fees',
      headers: signedHeaders(principal({ sub: OTHER, userId: OTHER })),
    });
    expect(mine.json()['BTC/USDT']).toMatchObject({ makerBps: 6, takerBps: 9, tier: 'vip-1' });
    expect(theirs.json()['BTC/USDT']).toMatchObject({ makerBps: 8, takerBps: 10, tier: 'regular' });
    await app.close();
  });

  it('GET /account/fees: a tier or rank read that fails refuses by name, never answers the regular rate', async () => {
    for (const [failing, code] of [
      ['feeTier', 'trade.fee_tier_unavailable'],
      ['feeDiscountBps', 'trade.perks_unavailable'],
    ] as const) {
      const app = await build(
        deps({
          markets: async () => tierMarkets.slice(0, 1),
          feeSchedule: TIER_ROWS,
          feeTier: async () => {
            if (failing === 'feeTier') throw new Error('snapshot read failed');
            return 'regular';
          },
          feeDiscountBps: async () => {
            if (failing === 'feeDiscountBps') throw new Error('perks read failed');
            return 0;
          },
        }),
      );
      const res = await app.inject({ method: 'GET', url: '/api/v1/account/fees', headers: signedHeaders() });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: 'ExchangeNotAvailable', intafacedCode: code });
      await app.close();
    }
  });

  it('GET /account/fees: a rank discount the fill path would not take refuses, never an empty map', async () => {
    for (const bad of [10_000, -1, 2.5]) {
      const app = await build(
        deps({
          markets: async () => tierMarkets.slice(0, 1),
          feeSchedule: TIER_ROWS,
          feeTier: async () => 'regular',
          feeDiscountBps: async () => bad,
        }),
      );
      const res = await app.inject({ method: 'GET', url: '/api/v1/account/fees', headers: signedHeaders() });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ intafacedCode: 'trade.perks_unavailable' });
      await app.close();
    }
  });

  it('GET /account/fees: with no live spot market listed the tier is not read, so its failure refuses nothing', async () => {
    let read = false;
    const app = await build(
      deps({
        markets: async () => tierMarkets.slice(1),
        feeSchedule: TIER_ROWS,
        feeTier: async () => {
          read = true;
          throw new Error('snapshot read failed');
        },
        feeDiscountBps: async () => 0,
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/account/fees', headers: signedHeaders() });
    expect(res.statusCode, res.body).toBe(200);
    expect(read).toBe(false);
    expect(Object.keys(res.json()).sort()).toEqual(['BTC/USDT:USDT', 'PAPER/USDT']);
    await app.close();
  });

  it('GET /fees/published: futures at the perpetual block, options left out, regular before any discount', async () => {
    const app = await build(
      deps({
        markets: async () => tierMarkets,
        feeSchedule: TIER_ROWS,
        feeTier: async () => 'vip-1',
        feeDiscountBps: async () => 5000,
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/fees/published' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().fees).toEqual({
      'BTC/USDT': { makerBps: 8, takerBps: 10 },
      'PAPER/USDT': { makerBps: 8, takerBps: 10 },
      'BTC/USDT:USDT': { makerBps: 2, takerBps: 5 },
    });
    await app.close();
  });

  it('GET /fees/published: no principal needed; the owner schedule with its version, not listing-row bps', async () => {
    const rich = fakeMarket({ id: market.id, symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 });
    const app = await build(
      deps({
        markets: async () => [rich],
        feeSchedule: parseFeeScheduleJson(JSON.stringify({ published: true, version: 'desk', makerBps: '8', takerBps: '10' })),
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/fees/published' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      version: 'desk',
      fees: { 'BTC/USDT': { makerBps: 8, takerBps: 10 } },
      groups: [
        {
          pairGroup: 'all',
          isDefault: true,
          symbols: ['BTC/USDT'],
          rows: [{ tierId: 'regular', zeroFee: false, makerBps: 8, takerBps: 10, makerRebateBps: null }],
        },
      ],
      tiers: ['regular'],
      feeToken: null,
      ownBook: false,
    });
    await app.close();
  });

  it('GET /fees/published: with our own book off, the schedule says so: every order pays the venue', async () => {
    const app = await build(
      deps({
        markets: async () => [fakeMarket({ id: market.id, symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 })],
        feeSchedule: parseFeeScheduleJson(JSON.stringify({ published: true, version: 'desk', makerBps: '8', takerBps: '10' })),
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/fees/published' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ version: 'desk', ownBook: false });
    await app.close();
  });

  it('GET /fees/published: a rows schedule by pair group and tier; a named group with no rows is listed with none', async () => {
    const markets = ['BTC/USDT', 'ETH/USDC', 'IFC/USDT'].map((symbol, i) =>
      fakeMarket({ id: `00000000-0000-4000-8000-00000000000${i}`, symbol, makerBps: 10, takerBps: 20 }),
    );
    const app = await build(
      deps({
        markets: async () => markets,
        feeSchedule: parseFeeScheduleJson(
          JSON.stringify({
            published: true,
            version: 'rows',
            defaultPairGroup: 'all-others',
            pairGroups: { 'ETH/USDC': 'zero', 'IFC/USDT': 'unpriced' },
            rows: [
              { pairGroup: 'all-others', tierId: 'regular', zeroFee: false, makerBps: '8', takerBps: '10', minFee: null },
              { pairGroup: 'all-others', tierId: 'vip-1', zeroFee: false, makerBps: '6', takerBps: '9', minFee: null },
              { pairGroup: 'zero', tierId: 'regular', zeroFee: true, minFee: null },
              { pairGroup: 'zero', tierId: 'vip-1', zeroFee: false, makerBps: '1', takerBps: '2', minFee: '0.5' },
            ],
          }),
        ),
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/fees/published' });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.fees).toEqual({ 'BTC/USDT': { makerBps: 8, takerBps: 10 }, 'ETH/USDC': { makerBps: 0, takerBps: 0 } });
    expect(body.tiers).toEqual(['regular', 'vip-1']);
    expect(body.groups).toEqual([
      {
        pairGroup: 'all-others',
        isDefault: true,
        symbols: ['BTC/USDT'],
        rows: [
          { tierId: 'regular', zeroFee: false, makerBps: 8, takerBps: 10, makerRebateBps: null, minFee: null },
          { tierId: 'vip-1', zeroFee: false, makerBps: 6, takerBps: 9, makerRebateBps: null, minFee: null },
        ],
      },
      {
        pairGroup: 'zero',
        isDefault: false,
        symbols: ['ETH/USDC'],
        rows: [
          { tierId: 'regular', zeroFee: true, makerBps: 0, takerBps: 0, makerRebateBps: null, minFee: null },
          {
            tierId: 'vip-1',
            zeroFee: false,
            makerBps: 1,
            takerBps: 2,
            makerRebateBps: null,
            minFee: '0.5',
            refusal: 'trade.min_fee_recipe_unavailable',
          },
        ],
      },
      { pairGroup: 'unpriced', isDefault: false, symbols: ['IFC/USDT'], rows: [] },
    ]);
    await app.close();
  });

  it('GET /fees/published: an unpublished schedule refuses by name and never lists markets', async () => {
    let listed = false;
    const app = await build(
      deps({
        markets: async () => {
          listed = true;
          return [market];
        },
        feeSchedule: parseFeeScheduleJson(''),
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/fees/published' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.fee_schedule_blank' });
    expect(listed).toBe(false);
    await app.close();
  });

  it('GET /fees/published: the owner terms for paying a spot fee in the platform token, as published', async () => {
    const app = await build(
      deps({
        markets: async () => [fakeMarket({ id: market.id, symbol: 'BTC/USDT' })],
        feeSchedule: parseFeeScheduleJson(
          JSON.stringify({
            published: true,
            version: 'desk',
            makerBps: '8',
            takerBps: '10',
            ifcFee: { tokenAsset: 'IFC', perUnit: { BTC: '50000', USDT: '2' } },
          }),
        ),
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/fees/published' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().feeToken).toEqual({ asset: 'IFC', perUnit: { BTC: '50000', USDT: '2' } });
    await app.close();
  });

  it('GET /account/balance: forged → 401; never reads ledger', async () => {
    let read = false;
    const app = await build(
      deps({
        userBalances: async () => {
          read = true;
          return [];
        },
      }),
    );
    const forged = encodePrincipal(principal({ scopes: ['trade:read'] }));
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/balance',
      headers: { 'x-intafaced-principal': forged, 'x-intafaced-region': 'DE' },
    });
    expect(res.statusCode).toBe(401);
    expect(read).toBe(false);
    await app.close();
  });

  it('GET /account/balance: a sub-account key reads its sub-account; a signed-in tab on a sub-account reads its own (J-developer-15 #1)', async () => {
    const SUB = '33333333-3333-4333-8333-333333333333';
    const reads: string[] = [];
    const app = await build(
      deps({
        userBalances: async (userId) => {
          reads.push(`user:${userId}`);
          return [];
        },
        subAccountBalances: async (id) => {
          reads.push(`sub:${id}`);
          return [];
        },
      }),
    );
    const keyed = await app.inject({
      method: 'GET',
      url: '/api/v1/account/balance',
      headers: signedHeaders(principal({ kid: '44444444-4444-4444-8444-444444444444', sub_account: SUB })),
    });
    expect(keyed.statusCode, keyed.body).toBe(200);
    const session = await app.inject({
      method: 'GET',
      url: '/api/v1/account/balance',
      headers: signedHeaders(principal({ sub_account: SUB })),
    });
    expect(session.statusCode, session.body).toBe(200);
    expect(reads).toEqual([`sub:${SUB}`, `user:${USER}`]);
    await app.close();

    let read = false;
    const bare = await build(
      deps({
        userBalances: async () => {
          read = true;
          return [];
        },
      }),
    );
    const refused = await bare.inject({
      method: 'GET',
      url: '/api/v1/account/balance',
      headers: signedHeaders(principal({ kid: '44444444-4444-4444-8444-444444444444', sub_account: SUB })),
    });
    expect(refused.statusCode).toBe(403);
    expect(read).toBe(false);
    await bare.close();
  });

  it('GET /account/balance: scope miss → 403; never reads ledger', async () => {
    let read = false;
    const app = await build(
      deps({
        userBalances: async () => {
          read = true;
          return [];
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/balance',
      headers: signedHeaders(principal({ scopes: [] })),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('PermissionDenied');
    expect(read).toBe(false);
    await app.close();
  });

  it('GET /account/balance: signed → self-only userId and balancesSchema wire', async () => {
    let seenUserId: string | undefined;
    const rows: Balance[] = [
      {
        account: { ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'available' },
        accountId: 'a1',
        amount: parseAmount('1000'),
      },
      {
        account: { ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'hold', purpose: 'order:o1' },
        accountId: 'a2',
        amount: parseAmount('250'),
      },
    ];
    const app = await build(
      deps({
        userBalances: async (userId) => {
          seenUserId = userId;
          return rows;
        },
      }),
    );
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/account/balance',
      headers: signedHeaders(),
    });
    expect(res.statusCode).toBe(200);
    expect(seenUserId).toBe(USER);
    const body = res.json() as ReturnType<typeof presentCcxtBalances>;
    expect(balancesSchema.safeParse(body).success).toBe(true);
    expect(body.balances.USDT).toEqual({ free: '1000', used: '250', total: '1250' });
    expect(typeof body.balances.USDT!.free).toBe('string');
    await app.close();
  });

  it('GET /positions: anonymous → 401', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/positions' });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('AuthenticationError');
    await app.close();
  });

  it('GET /positions: self-asserted principal → 401 (fail closed)', async () => {
    const app = await build();
    const forged = encodePrincipal(principal({ scopes: ['trade:read', 'trade:write'], tier: 'full', mfa: true }));
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/positions',
      headers: { 'x-intafaced-principal': forged, 'x-intafaced-region': 'DE' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('AuthenticationError');
    await app.close();
  });

  it('GET /positions: scope miss → 403', async () => {
    const app = await build();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/positions',
      headers: signedHeaders(principal({ scopes: [] })),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('PermissionDenied');
    await app.close();
  });

  it('GET /positions: an account with nothing open on our old futures reads an empty list; one that still has a row is refused, never shown as empty', async () => {
    const none = await build();
    const empty = await none.inject({ method: 'GET', url: '/api/v1/positions', headers: signedHeaders() });
    expect([empty.statusCode, empty.json()]).toEqual([200, []]);
    await none.close();
    const some = await build(deps({ hasOpenOwnPositions: async () => true }));
    const refused = await some.inject({ method: 'GET', url: '/api/v1/positions', headers: signedHeaders() });
    expect([refused.statusCode, refused.json().intafacedCode]).toEqual([503, 'trade.futures_disabled']);
    await some.close();
  });

  for (const path of [
    '/api/v1/positions/leverage',
    '/api/v1/positions/margin',
    '/api/v1/positions/margin/reduce',
    '/api/v1/positions/margin-mode',
  ] as const) {
    it(`POST ${path}: the address left with our own futures, an anonymous caller finds nothing there`, async () => {
      const app = await build();
      const res = await app.inject({
        method: 'POST',
        url: path,
        headers: { 'content-type': 'application/json' },
        payload: { symbol: 'BTC/USDT' },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe('Not Found');
      await app.close();
    });

    it(`POST ${path}: a signed caller finds nothing there either`, async () => {
      const app = await build();
      const res = await app.inject({
        method: 'POST',
        url: path,
        headers: { ...signedHeaders(), 'content-type': 'application/json' },
        payload: { symbol: 'BTC/USDT' },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe('Not Found');
      await app.close();
    });
  }
});
