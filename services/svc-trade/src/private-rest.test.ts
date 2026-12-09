import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client';
import { fakeFill, fakeOrder, registerPrivateRest, type PrivateRestDeps } from './private-rest.js';
import { parseFeeScheduleJson } from './spot/fee-schedule.js';
import type { PlaceOrderInput } from './spot/trade-service.js';
import { fakeMarket } from './public-rest.js';

/**
 * Mount boundary for private CCXT REST.
 *
 * Principal arrives the way index.ts builds it — through createEdgeContext
 * over real headers — not as a Context literal. Unsigned self-asserted
 * principals must stay anonymous and never reach placeOrder / openOrders.
 */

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
    // A key that may only read is refused a write for its scope, before any door.
    const reader = signedHeaders(principal({ tier: 'full', scopes: ['trade:read'] }));
    const write = await app.inject({ method: 'POST', url: '/api/v1/recurring/rule-1/stop', headers: reader });
    expect([write.statusCode, write.json().intafacedCode]).toEqual([403, 'scope.denied']);
    await app.close();
  });

  // ── GET /orders/open (existing) ───────────────────────────────────────────

  const PUBLISHED = parseFeeScheduleJson(
    JSON.stringify({ published: true, version: 'desk', makerBps: '8', takerBps: '10', perpetual: { makerBps: '2', takerBps: '5' } }),
  );

  // ── POST /orders (create — money path) ────────────────────────────────────

  // ── POST /orders/batch (bounded sequential money path) ────────────────────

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

  // ── DELETE /orders/:id ────────────────────────────────────────────────────

  // ── POST /orders/batch-amend (bounded sequential native amend) ───────────

  // ── GET /orders/:id ───────────────────────────────────────────────────────

  // ── GET /orders/closed ────────────────────────────────────────────────────

  // ── GET /account/trades ───────────────────────────────────────────────────

  // ── DELETE /orders (cancel all — money path) ──────────────────────────────

  // ── POST /markets/:marketId/orders/mass-cancel ────────────────────────────

  // ── GET /account/fees ─────────────────────────────────────────────────────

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

  // ── GET /fees/published ───────────────────────────────────────────────────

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

  // ── GET /account/balance ──────────────────────────────────────────────────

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

    // Without the sub-account door a sub-account key is refused, never answered with the person's own balance.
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

  // ── GET /positions (open rows; [] when none — F3) ───────────────────────────

  // ── A caller may not name a price (D-S-01) ──────────────────────────────────

  // ── Isolated margin only (DIRECTION §1, ADR done bar 8) ─────────────────────

  // ── setLeverage / setMarginMode ───────────────────────────────────────────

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
    it(`POST ${path}: anonymous → 401 (capabilities are not enumerable unauthenticated)`, async () => {
      const app = await build();
      const res = await app.inject({
        method: 'POST',
        url: path,
        headers: { 'content-type': 'application/json' },
        payload: { symbol: 'BTC/USDT' },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe('AuthenticationError');
      await app.close();
    });

    it(`POST ${path}: scope miss → 403 before the capability answer`, async () => {
      const app = await build();
      const res = await app.inject({
        method: 'POST',
        url: path,
        headers: { ...signedHeaders(principal({ scopes: ['trade:read'] })), 'content-type': 'application/json' },
        payload: { symbol: 'BTC/USDT' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('PermissionDenied');
      await app.close();
    });
  }
});
