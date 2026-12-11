import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { balancesSchema, orderSchema, tradeSchema, tradingFeeSchema } from '@intafaced/exchange-contract';
import { parseAmount } from '@intafaced/ledger-client';
import { fakeFill, fakeOrder, mapCreateOrderBody, parseAmendOrderBody, presentCcxtOrder, presentCcxtOrderCost, presentAdminFees, registerPrivateRest, toCcxtOrderStatus, type PrivateRestDeps } from './private-rest.js';
import { parseFeeScheduleJson } from './spot/fee-schedule.js';
import type { PlaceOrderInput } from './spot/trade-service.js';
import { fakeMarket } from './public-rest.js';
import { FuturesError } from './futures/position-service.js';
import { DEFAULT_FUTURES_MARK_POLICY, acceptableForEntry } from './futures/mark-policy.js';
import { markSourceFromBook } from './futures/mark-source.js';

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
    expiresAt: new Date(Date.now() + 60_000),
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









});

describe('mapCreateOrderBody', () => {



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
      cancelAllOrders: async () => [{ ...open, status: 'cancelled' }],
      massCancelOrders: async () => [{ ...open, status: 'cancelled' }],
      myFills: async () => [fill],
      marketBySymbol: async (symbol) => (symbol === 'BTC/USDT' ? market : null),
      marketById: async (id) => (id === market.id ? market : null),
      markets: async () => [market],
      userBalances: async () => [],
      listPositions: async () => [],
      listClosedPositions: async () => [],
      getPosition: async () => {
        throw new Error('getPosition not stubbed');
      },
      openPosition: async () => {
        throw new Error('openPosition not stubbed');
      },
      closePosition: async () => {
        throw new Error('closePosition not stubbed');
      },
      setLeverage: async () => {
        throw new Error('setLeverage not stubbed');
      },
      addIsolatedMargin: async () => {
        throw new Error('addIsolatedMargin not stubbed');
      },
      reduceIsolatedMargin: async () => {
        throw new Error('reduceIsolatedMargin not stubbed');
      },
      getOpenMarginCall: async () => null,
      getAdlDisclosure: async () => ({
        version: 'DIRECTION-2026-07-31:34',
        copy: 'stub',
        acknowledged: false,
        acknowledgedAt: null,
      }),
      ackAdlDisclosure: async () => ({
        version: 'DIRECTION-2026-07-31:34',
        copy: 'stub',
        acknowledged: true,
        acknowledgedAt: new Date(0).toISOString(),
      }),
      listAdlDisclosureEvents: async () => [],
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









  function batchOrder(input: PlaceOrderInput, overrides: Parameters<typeof fakeOrder>[0] = {}) {
    return fakeOrder({
      marketId: market.id,
      clientOrderId: input.clientOrderId,
      side: input.side,
      type: input.type as 'market' | 'limit',
      qty: input.qty,
      price: input.price ?? null,
      ...overrides,
    });
  }

  it('POST /orders/batch: all-success preserves order and decimal-string wire output', async () => {
    const seen: PlaceOrderInput[] = [];
    const app = await build(
      deps({
        placeOrder: async (_p, input) => {
          seen.push(input);
          return batchOrder(input);
        },
      }),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders/batch',
      headers: { ...signedHeaders(), 'content-type': 'application/json' },
      payload: {
        orders: [
          { symbol: 'BTC/USDT', type: 'limit', side: 'buy', amount: '1.5', price: '100.25', clientOrderId: 'batch-a' },
          { symbol: 'BTC/USDT', type: 'market', side: 'sell', amount: '0.25', clientOrderId: 'batch-b' },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { results: Array<{ status: string; order?: { clientOrderId: string; amount: string } }> };
    expect(body.results.map((r) => r.status)).toEqual(['success', 'success']);
    expect(body.results.map((r) => r.order?.clientOrderId)).toEqual(['batch-a', 'batch-b']);
    expect(body.results[0]!.order?.amount).toBe('1.5');
    expect(seen.map((input) => input.clientOrderId)).toEqual(['batch-a', 'batch-b']);
    expect(typeof (seen[0] as { qty: unknown }).qty).toBe('bigint');
    await app.close();
  });









  it('POST /orders/:id/replace returns an explicit two-step saga outcome', async () => {
    let seen: { orderId: string; clientOrderId?: string; qty?: bigint } | null = null;
    const replacement = fakeOrder({
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      clientOrderId: 'replace:amend-1',
      qty: parseAmount('1.5'),
      price: parseAmount('101'),
      status: 'open',
    });
    const app = await build(
      deps({
        replaceOrder: async (_p, orderId, input) => {
          seen = { orderId, clientOrderId: input.clientOrderId, qty: input.qty };
          return {
            accepted: true,
            idempotent: false,
            code: 'REPLACED',
            reasonCode: null,
            reconciliationRequired: false,
            original: { ...open, status: 'cancelled' },
            replacement,
          };
        },
      }),
    );
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${ORDER_ID}/replace`,
      headers: signedHeaders(),
      payload: {
        symbol: 'BTC/USDT',
        type: 'limit',
        side: 'buy',
        amount: '1.5',
        price: '101',
        clientOrderId: 'amend-1',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toMatchObject({ orderId: ORDER_ID, clientOrderId: 'amend-1' });
    expect((seen as unknown as { qty?: bigint }).qty).toBe(parseAmount('1.5'));
    expect(res.json()).toMatchObject({
      accepted: true,
      code: 'REPLACED',
      path: 'CANCEL_REPLACE',
      reconciliationRequired: false,
      originalOrderId: ORDER_ID,
      originalState: 'cancelled',
      replacementOrderId: replacement.id,
      replacementState: 'open',
    });
    await app.close();
  });







  it('parseAmendOrderBody accepts expectedRemaining as money and expectedVersion as an integer', () => {
    const ok = parseAmendOrderBody({ qty: '1', expectedRemaining: '1.5', expectedVersion: 4 });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.input.expectedRemaining).toBe(parseAmount('1.5'));
      expect(ok.input.expectedVersion).toBe(4);
    }
    expect(parseAmendOrderBody({ qty: '1', expectedRemaining: 1.5 }).ok).toBe(false);
    expect(parseAmendOrderBody({ qty: '1', expectedVersion: '4' }).ok).toBe(false);
    expect(parseAmendOrderBody({ qty: '1', expectedVersion: -1 }).ok).toBe(false);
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








  it('GET /fees/published: with our own book off, the schedule says so: every order pays the venue', async () => {
    const app = await build(
      deps({
        ownBookEnabled: false,
        markets: async () => [fakeMarket({ id: market.id, symbol: 'BTC/USDT', makerBps: 10, takerBps: 20 })],
        feeSchedule: parseFeeScheduleJson(JSON.stringify({ published: true, version: 'desk', makerBps: '8', takerBps: '10' })),
      }),
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/fees/published' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ version: 'desk', ownBook: false });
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













  describe('caller-supplied prices are refused, not ignored', () => {
    for (const field of ['entryPrice', 'price', 'markPrice'] as const) {
    }




    it('POST /positions refuses when the mark port only has last-trade (DIRECTION MVP-1)', async () => {
      let moneyPath = false;
      const marks = markSourceFromBook({
        async readBook() {
          return { bestBid: null, bestAsk: null, last: '50000', observedAt: new Date() };
        },
      });
      const app = await build(
        deps({
          openPosition: async (_p, input) => {
            const at = new Date();
            const quoted = await marks.quote!({ marketId: 'door-m1', symbol: input.symbol, at });
            if (!quoted) {
              throw new FuturesError('no mark', 'trade.mark_missing', 503);
            }
            const check = acceptableForEntry(quoted, at, DEFAULT_FUTURES_MARK_POLICY);
            if (!check.ok) {
              throw new FuturesError(`Refusing to value this position — ${check.reason}`, check.code ?? 'trade.mark_unusable', 503);
            }
            moneyPath = true;
            return { id: 'should-not-open', symbol: input.symbol } as never;
          },
        }),
      );
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/positions',
        headers: signedHeaders(),
        payload: {
          clientOpenId: 'door-last-trade',
          symbol: 'BTC/USDT-PERP',
          side: 'long',
          size: '1',
          leverage: '10',
        },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe('trade.mark_unusable');
      expect(res.json().committed).toBe(false);
      expect(res.json().message).toContain('last-trade');
      expect(moneyPath).toBe(false);
      await app.close();
    });

    it('a plain open does not answer position_mode_unset when the account mode is unset', async () => {
      let forwarded: string | undefined = 'missing';
      const app = await build(
        deps({
          readAccountMode: async () => ({ mode: null, source: 'unset', code: 'trade.position_mode_unset' }),
          openPosition: async (_principal, input) => {
            forwarded = input.positionMode;
            return { id: 'opened', symbol: input.symbol } as never;
          },
        }),
      );
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/positions',
        headers: signedHeaders(),
        payload: { clientOpenId: 'plain-open', symbol: 'BTC/USDT-PERP', side: 'long', size: '1', leverage: '10' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().error).toBeUndefined();
      expect(forwarded).toBeUndefined();
      await app.close();
    });

    it('an open on a one-way account forwards one_way when the body omits positionMode', async () => {
      let forwarded: string | undefined;
      const app = await build(
        deps({
          readAccountMode: async () => ({ mode: 'one_way', source: 'stored' }),
          openPosition: async (_principal, input) => {
            forwarded = input.positionMode;
            return { id: 'opened', symbol: input.symbol } as never;
          },
        }),
      );
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/positions',
        headers: signedHeaders(),
        payload: { clientOpenId: 'one-way-open', symbol: 'BTC/USDT-PERP', side: 'long', size: '1', leverage: '10' },
      });
      expect(res.statusCode).toBe(200);
      expect(forwarded).toBe('one_way');
      await app.close();
    });

    it('a genuine internal failure on open stays 5xx without committed', async () => {
      const app = await build(
        deps({
          openPosition: async () => {
            throw new FuturesError('boom', 'trade.internal', 500);
          },
        }),
      );
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/positions',
        headers: signedHeaders(),
        payload: { clientOpenId: 'internal', symbol: 'BTC/USDT-PERP', side: 'long', size: '1', leverage: '10' },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json().error).toBe('trade.internal');
      expect(res.json().committed).toBeUndefined();
      await app.close();
    });

    it('a profitable close on an unusable mark answers 409 committed false', async () => {
      const app = await build(
        deps({
          closePositionQuantity: async () => {
            throw new FuturesError('Refusing to pay realised profit on this mark — last-trade', 'trade.mark_unusable', 503);
          },
        }),
      );
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/positions/${ORDER_ID}/close`,
        headers: signedHeaders(),
        payload: { quantity: '1', clientCloseId: 'close-mark-unusable' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ error: 'trade.mark_unusable', committed: false });
      await app.close();
    });

    it('DELETE with no price is cancel-not-close and does not call closePosition', async () => {
      const seen: string[] = [];
      const app = await build(
        deps({
          closePosition: async (_p, id) => {
            seen.push(id);
            return { id, symbol: 'BTC/USDT-PERP' } as never;
          },
        }),
      );
      const res = await app.inject({
        method: 'DELETE',
        url: `/api/v1/positions/${ORDER_ID}`,
        headers: signedHeaders(),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('trade.cancel_not_close');
      expect(seen).toEqual([]);
      await app.close();
    });

    it('POST /positions/:id/close unnamed pot on winning close is NotSupported, not a 5xx retry', async () => {
      const app = await build(
        deps({
          closePositionQuantity: async () => {
            throw new FuturesError('cannot pay', 'trade.profit_source_unconfigured', 403);
          },
        }),
      );
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/positions/${ORDER_ID}/close`,
        headers: signedHeaders(),
        payload: { quantity: '1', clientCloseId: 'close-1' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({
        error: 'trade.profit_source_unconfigured',
        ccxtCode: 'NotSupported',
        retry: false,
      });
      await app.close();
    });







  });




  const fakeLeveredPosition = {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    symbol: 'BTC/USDT-PERP',
    timestamp: Date.parse('2026-08-06T12:00:00.000Z'),
    datetime: '2026-08-06T12:00:00.000Z',
    side: 'long' as const,
    status: 'open' as const,
    closingReason: null,
    contracts: '1',
    contractSize: null,
    entryPrice: '50000',
    markPrice: null,
    notional: '50000',
    leverage: '5',
    collateral: '10000',
    initialMargin: '10000',
    maintenanceMargin: null,
    unrealizedPnl: null,
    realizedPnl: null,
    liquidationPrice: null,
    marginMode: 'isolated' as const,
    percentage: null,
  };














  for (const path of [
    '/api/v1/positions/leverage',
    '/api/v1/positions/margin',
    '/api/v1/positions/margin/reduce',
    '/api/v1/positions/margin-mode',
  ] as const) {

  }
});
