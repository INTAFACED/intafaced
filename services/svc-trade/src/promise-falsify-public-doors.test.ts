import type { TradeService } from './spot/trade-service.js';
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryLedger } from '@intafaced/ledger-client';
import { createTradeRouter } from './router.js';
import { TradeError } from './spot/types.js';
import { registerPublicRest, fakeMarket } from './public-rest.js';
import { registerPrivateRest, type PrivateRestDeps } from './private-rest.js';
import { partial } from '@intafaced/service-kit/testing';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const EDGE_SECRET = 'trade-promise-falsify-public-doors-edge-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
const LEADER = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';

const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-trade' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: SESSION,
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
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, region),
    'x-intafaced-region': region,
  };
}

type WireBody = {
  result?: { data?: unknown };
  error?: {
    message?: string;
    data?: { code?: string; httpStatus?: number; cause?: { code?: string }; blockers?: { code: string }[] };
  };
};

async function mountTrpc(): Promise<{ app: ReturnType<typeof Fastify> }> {
  const router = createTradeRouter({} as TradeService);
  const app = Fastify({ logger: false });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });
  await app.ready();
  return { app };
}

async function postTrpc(
  app: ReturnType<typeof Fastify>,
  path: string,
  input: Record<string, unknown>,
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const res = await app.inject({
    method: 'POST',
    url: `/trpc/${path}`,
    headers: { 'content-type': 'application/json', ...headers },
    payload: input,
  });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

async function getTrpc(
  app: ReturnType<typeof Fastify>,
  path: string,
  input: Record<string, unknown> = {},
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const qs = `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.inject({
    method: 'GET',
    url: `/trpc/${path}${qs}`,
    headers,
  });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

describe('D26-P2-01a public doors — futures refuse invent rates / access', () => {
  it('GET /api/v1/funding-rate refuses spot with typed code — no fabricated rate', async () => {
    const spot = fakeMarket({ symbol: 'BTC/USDT', kind: 'spot' });
    const app = Fastify({ logger: false });
    registerPublicRest(app, {
      markets: async () => [spot],
      marketBySymbol: async (s) => (s === spot.symbol ? spot : null),
      publicTape: async () => [],
      candles: async () => [],
    });
    await app.ready();

    const res = await app.inject({ method: 'GET', url: '/api/v1/funding-rate/BTC%2FUSDT' });
    expect(res.statusCode).toBe(501);
    expect(res.json().intafacedCode).toBe('trade.funding_rate_spot_market');
    expect(JSON.stringify(res.json())).not.toMatch(/"fundingRate"/);
    await app.close();
  });
});

describe('D26-P2-01a spine reprove — malformed / unset over mounted doors', () => {
  it('POST /api/v1/orders without principal never reaches placeOrder', async () => {
    const placeOrder = vi.fn();
    const app = Fastify({ logger: false });
    registerPrivateRest(
      app,
      partial<PrivateRestDeps>({
        edgeSecret: EDGE_SECRET,
        serviceName: 'svc-trade',
        placeOrder,
        marketBySymbol: async (s) => (s === 'BTC/USDT' ? fakeMarket({ symbol: 'BTC/USDT', kind: 'spot' }) : null),
      }),
    );
    await app.ready();

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { 'content-type': 'application/json' },
      payload: {
        symbol: 'BTC/USDT',
        type: 'limit',
        side: 'buy',
        amount: '0.01',
        price: '50000',
        clientOrderId: 'pf-unauth-order-1',
      },
    });

    expect(res.statusCode).toBe(401);
    expect(placeOrder).not.toHaveBeenCalled();
    await app.close();
  });

  it('POST /api/v1/orders maps futures_disabled to NotSupported (no invent access)', async () => {
    const placeOrder = vi.fn(async () => {
      throw new TradeError('BTC/USDT-PERP: futures orders are disabled (TRADE_FUTURES_ENABLED=false)', 'trade.futures_disabled');
    });
    const app = Fastify({ logger: false });
    registerPrivateRest(
      app,
      partial<PrivateRestDeps>({
        edgeSecret: EDGE_SECRET,
        serviceName: 'svc-trade',
        placeOrder,
        marketBySymbol: async (s) => (s === 'BTC/USDT-PERP' ? fakeMarket({ symbol: 'BTC/USDT-PERP', kind: 'futures' }) : null),
      }),
    );
    await app.ready();

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { 'content-type': 'application/json', ...signedHeaders() },
      payload: {
        symbol: 'BTC/USDT-PERP',
        type: 'limit',
        side: 'buy',
        amount: '0.01',
        price: '50000',
        clientOrderId: 'pf-futures-disabled-1',
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('NotSupported');
    expect(res.json().intafacedCode).toBe('trade.futures_disabled');
    expect(placeOrder).toHaveBeenCalled();
    await app.close();
  });

  it('the quote desk says it is not open', async () => {
    const { app } = await mountTrpc();
    const desk = await getTrpc(app, 'otc.deskStatus');
    expect([desk.statusCode, desk.body.result?.data]).toEqual([
      200,
      expect.objectContaining({ published: false, assets: null, minTier: null }),
    ]);
    await app.close();
  });
});
