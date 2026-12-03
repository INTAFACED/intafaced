import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { exchangeErrorSchema } from '@intafaced/exchange-contract';
import { partial } from '@intafaced/service-kit/testing';
import { bootTrade } from './__tests__/entry.js';
import { toCcxtError } from './ccxt-errors.js';
import { installTradeErrorHandler, INTERNAL_ERROR_BODY } from './error-handler.js';
import type { LifecycleAdmissionProof } from './lifecycle-proof.js';
import { fakeOrder, registerPrivateRest, type PrivateRestDeps } from './private-rest.js';
import { fakeMarket, registerPublicRest, type PublicRestDeps } from './public-rest.js';
import { createMatchingClient, MatchingUnavailableError, TRADE_QUEUE_UNAVAILABLE } from './spot/matching-client.js';
import { getNetPosition, postClosePosition } from './spot/matching-close.js';
import { readQueuePosition } from './spot/queue-position.js';

const SECRET = 'error-leak-test-secret-at-least-32-chars-012345';
const ALICE = '11111111-1111-4111-8111-111111111111';
const MARKET_ID = '00000000-0000-4000-8000-000000000001';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const UPSTREAM_SENTINEL = 'UPSTREAM_MATCHING_SECRET_BODY_pg_host_10_0_0_5';
const TRANSPORT_SENTINEL = 'connect ECONNREFUSED 10.0.0.5:4005 secret_transport';

const market = fakeMarket({ id: MARKET_ID, symbol: 'BTC/USDT' });

function signedHeaders(scopes = ['trade:read', 'trade:write']): Record<string, string> {
  const principal: Principal = {
    sub: ALICE,
    userId: ALICE,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes,
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
    'content-type': 'application/json',
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('matching upstream error bodies never reach clients', () => {
  it('submit/call and depth keep upstream body out of client 502 responses and in logs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(UPSTREAM_SENTINEL, { status: 500 })),
    );
    const client = createMatchingClient('http://matching:4005', SECRET);

    let submitErr: unknown;
    try {
      await client.submit(MARKET_ID, {
        orderId: ORDER_ID,
        accountId: ALICE,
        type: 'limit',
        side: 'buy',
        qty: '1',
        price: '100',
        stopPrice: null,
        tif: 'GTC',
      });
    } catch (err) {
      submitErr = err;
    }
    expect(submitErr).toBeInstanceOf(MatchingUnavailableError);
    if (!(submitErr instanceof MatchingUnavailableError)) throw new Error('expected MatchingUnavailableError');
    expect(submitErr.message).not.toContain(UPSTREAM_SENTINEL);
    expect(submitErr.upstreamDetail).toContain(UPSTREAM_SENTINEL);

    const mappedSubmit = toCcxtError(submitErr);
    expect(mappedSubmit).toEqual({
      status: 502,
      body: {
        code: 'ExchangeNotAvailable',
        message: 'Matching engine is temporarily unavailable',
        intafacedCode: 'trade.matching_unavailable',
      },
    });
    expect(exchangeErrorSchema.safeParse(mappedSubmit!.body).success).toBe(true);

    let depthErr: unknown;
    try {
      await client.depth(MARKET_ID, 50);
    } catch (err) {
      depthErr = err;
    }
    expect(depthErr).toBeInstanceOf(MatchingUnavailableError);
    if (!(depthErr instanceof MatchingUnavailableError)) throw new Error('expected MatchingUnavailableError');
    expect(depthErr.message).not.toContain(UPSTREAM_SENTINEL);
    expect(depthErr.upstreamDetail).toContain(UPSTREAM_SENTINEL);

    const privateApp = Fastify({ logger: false });
    const privateErrors: unknown[][] = [];
    privateApp.addHook('onRequest', async (req) => {
      vi.spyOn(req.log, 'error').mockImplementation((...args: unknown[]) => {
        privateErrors.push(args);
      });
    });
    registerPrivateRest(
      privateApp,
      partial<PrivateRestDeps>({
        edgeSecret: SECRET,
        serviceName: 'svc-trade',
        marketBySymbol: async () => market,
        marketById: async () => market,
        findClientOrder: async () => null,
        placeOrder: async () => {
          throw submitErr;
        },
      }),
    );
    await privateApp.ready();
    const orderRes = await privateApp.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: signedHeaders(),
      payload: {
        symbol: 'BTC/USDT',
        type: 'limit',
        side: 'buy',
        amount: '1',
        price: '100',
        clientOrderId: 'err-leak-order-1',
      },
    });
    expect(orderRes.statusCode).toBe(502);
    expect(orderRes.body).not.toContain(UPSTREAM_SENTINEL);
    expect(orderRes.body).not.toContain('svc-matching');
    expect(orderRes.json()).toEqual({
      code: 'ExchangeNotAvailable',
      message: 'Matching engine is temporarily unavailable',
      intafacedCode: 'trade.matching_unavailable',
    });
    expect(JSON.stringify(privateErrors)).toContain(UPSTREAM_SENTINEL);
    await privateApp.close();

    const publicApp = Fastify({ logger: false });
    const publicErrors: unknown[][] = [];
    publicApp.addHook('onRequest', async (req) => {
      vi.spyOn(req.log, 'error').mockImplementation((...args: unknown[]) => {
        publicErrors.push(args);
      });
    });
    registerPublicRest(
      publicApp,
      partial<PublicRestDeps>({
        markets: async () => [market],
        marketBySymbol: async (s: string) => (s === 'BTC/USDT' ? market : null),
        depth: async () => {
          throw depthErr;
        },
        publicTape: async () => [],
        candles: async () => [],
      }),
    );
    await publicApp.ready();
    const bookRes = await publicApp.inject({
      method: 'GET',
      url: '/api/v1/orderbook/BTC%2FUSDT?limit=50',
    });
    expect(bookRes.statusCode).toBe(502);
    expect(bookRes.body).not.toContain(UPSTREAM_SENTINEL);
    expect(bookRes.body).not.toContain('svc-matching');
    expect(bookRes.json()).toEqual({
      code: 'ExchangeNotAvailable',
      message: 'Matching engine is temporarily unavailable',
      intafacedCode: 'trade.matching_unavailable',
    });
    expect(JSON.stringify(publicErrors)).toContain(UPSTREAM_SENTINEL);
    await publicApp.close();
  });

  it('transport failures and l3Queue upstream bodies never leak to client responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError(TRANSPORT_SENTINEL);
      }),
    );
    const client = createMatchingClient('http://matching:4005', SECRET);

    let err: unknown;
    try {
      await client.depth(MARKET_ID, 10);
    } catch (caught) {
      err = caught;
    }
    expect(err).toBeInstanceOf(MatchingUnavailableError);
    if (!(err instanceof MatchingUnavailableError)) throw new Error('expected MatchingUnavailableError');
    expect(err.message).not.toContain(TRANSPORT_SENTINEL);
    expect(err.upstreamDetail).toContain(TRANSPORT_SENTINEL);
    const mapped = toCcxtError(err);
    expect(JSON.stringify(mapped)).not.toContain(TRANSPORT_SENTINEL);
    expect(mapped!.body.message).toBe('Matching engine is temporarily unavailable');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(UPSTREAM_SENTINEL, { status: 500 })),
    );
    const app = Fastify({ logger: false });
    const queueErrors: unknown[][] = [];
    app.addHook('onRequest', async (req) => {
      vi.spyOn(req.log, 'error').mockImplementation((...args: unknown[]) => {
        queueErrors.push(args);
      });
    });
    registerPrivateRest(
      app,
      partial<PrivateRestDeps>({
        edgeSecret: SECRET,
        serviceName: 'svc-trade',
        orderQueue: (principal: Principal, orderId: string) =>
          readQueuePosition(
            {
              getOrder: async () => fakeOrder({ id: ORDER_ID, userId: ALICE, marketId: MARKET_ID, status: 'open', price: 100n }),
              marketById: async () => market,
              l3Queue: (id, limit) => client.l3Queue!(id, limit),
              queueFillWindowSeconds: async () => null,
              tradedThrough: async () => 0n,
              now: () => new Date(),
            },
            principal,
            orderId,
          ),
      }),
    );
    await app.ready();
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${ORDER_ID}/queue`,
      headers: signedHeaders(['trade:read']),
    });
    expect(res.statusCode).toBe(503);
    expect(res.body).not.toContain(UPSTREAM_SENTINEL);
    expect(res.body).not.toContain('svc-matching');
    expect(res.json().intafacedCode).toBe('trade.queue_unavailable');
    expect(JSON.stringify(queueErrors)).toContain(UPSTREAM_SENTINEL);
    await app.close();

    const mappedQueue = toCcxtError(
      new MatchingUnavailableError('svc-matching /depth/l3 failed (500)', TRADE_QUEUE_UNAVAILABLE, UPSTREAM_SENTINEL),
    );
    expect(mappedQueue).toEqual({
      status: 502,
      body: {
        code: 'ExchangeNotAvailable',
        message: 'Order book queue is temporarily unavailable',
        intafacedCode: 'trade.queue_unavailable',
      },
    });

    await expect(getNetPosition('http://matching:4005', SECRET, MARKET_ID, ALICE)).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof MatchingUnavailableError &&
        !e.message.includes(UPSTREAM_SENTINEL) &&
        e.upstreamDetail?.includes(UPSTREAM_SENTINEL) === true,
    );
    await expect(
      postClosePosition('http://matching:4005', SECRET, MARKET_ID, {
        orderId: ORDER_ID,
        accountId: ALICE,
        lifecycleProof: partial<LifecycleAdmissionProof>({}),
      }),
    ).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof MatchingUnavailableError &&
        !e.message.includes(UPSTREAM_SENTINEL) &&
        e.upstreamDetail?.includes(UPSTREAM_SENTINEL) === true,
    );
  });
});

describe('service error handler keeps database error text out of 500 responses', () => {
  it('installTradeErrorHandler logs safe error fields, returns fixed 500 body, and preserves Fastify 4xx', async () => {
    const app = Fastify({ logger: false });
    const logged: Array<{ obj: { err?: { message?: string; code?: string } }; msg: string }> = [];
    app.addHook('onRequest', async (req) => {
      vi.spyOn(req.log, 'error').mockImplementation((...args: unknown[]) => {
        const obj = args[0];
        const msg = args[1];
        if (typeof obj === 'object' && obj !== null && typeof msg === 'string') {
          logged.push({ obj: obj as { err?: { message?: string; code?: string } }, msg });
        }
      });
    });
    installTradeErrorHandler(app);
    app.get('/boom-db', async () => {
      throw Object.assign(new Error('PG_UNIT_SENTINEL: password authentication failed'), {
        code: '28P01',
        detail: 'PG_UNIT_SECRET_DETAIL',
        query: 'SELECT secret FROM pg_shadow',
      });
    });
    app.post('/echo', async (req) => req.body);
    await app.ready();

    const dbRes = await app.inject({ method: 'GET', url: '/boom-db' });
    expect(dbRes.statusCode).toBe(500);
    expect(dbRes.json()).toEqual(INTERNAL_ERROR_BODY);
    expect(exchangeErrorSchema.safeParse(dbRes.json()).success).toBe(true);
    expect(dbRes.body).not.toContain('PG_UNIT_SENTINEL');
    expect(dbRes.body).not.toContain('PG_UNIT_SECRET_DETAIL');
    expect(dbRes.body).not.toContain('28P01');
    expect(logged).toHaveLength(1);
    const entry = logged[0]!;
    expect(entry.msg).toBe('unhandled request error');
    expect(entry.obj.err?.message).toContain('PG_UNIT_SENTINEL');
    expect(entry.obj.err?.code).toBe('28P01');
    expect(JSON.stringify(entry.obj)).not.toContain('PG_UNIT_SECRET_DETAIL');
    expect(JSON.stringify(entry.obj)).not.toContain('pg_shadow');

    const badJson = await app.inject({
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{not-valid-json',
    });
    expect(badJson.statusCode).toBe(400);
    expect(badJson.json()).toEqual({
      code: 'BadRequest',
      message: 'Invalid request',
      intafacedCode: 'trade.invalid_request',
    });
    expect(exchangeErrorSchema.safeParse(badJson.json()).success).toBe(true);
    await app.close();
  });

  it('returns fixed 500 text when trade.markets() or the MAX query throws during /ready on the booted service', async () => {
    const DB_MARKETS_SENTINEL = 'PG_ERR_MARKETS: permission denied for table trade.markets';
    const DB_FILLS_SENTINEL = 'PG_ERR_FILLS: relation "trade.fills" does not exist';
    let mode: 'boot' | 'fail-markets' | 'fail-fills' = 'boot';
    const fakeMarketRow = {
      id: MARKET_ID,
      symbol: 'BTC/USDT',
      base_asset: 'BTC',
      quote_asset: 'USDT',
      kind: 'spot',
      asset_class: 'crypto',
      schedule: '24/7',
      status: 'active',
      tick_size: '0.01',
      lot_size: '0.0001',
      min_qty: '0.0001',
      max_qty: null,
      min_notional: '1',
      maker_fee_bps: 10,
      taker_fee_bps: 20,
      price_decimals: 2,
      qty_decimals: 4,
      created_at: new Date(),
      updated_at: new Date(),
    };

    const booted = await bootTrade(
      { APP_ENV: 'test', LEDGER_CUSTODY_LAYER: 'on', TRADE_SPOT_ENABLED: 'true' },
      {
        onQuery: (text) => {
          if (mode === 'fail-markets' && text.includes('trade.markets')) {
            throw Object.assign(new Error(DB_MARKETS_SENTINEL), {
              code: '42501',
              detail: 'PG_SECRET_ROW_DETAIL',
              query: 'SELECT * FROM trade.markets',
            });
          }
          if (mode === 'fail-fills') {
            if (text.includes('trade.markets')) return [fakeMarketRow];
            if (text.includes('trade.fills')) {
              throw Object.assign(new Error(DB_FILLS_SENTINEL), {
                code: '42P01',
                detail: 'PG_SECRET_FILLS_DETAIL',
                query: 'SELECT market_id, MAX(sequence) FROM trade.fills',
              });
            }
          }
          return undefined;
        },
      },
    );

    try {
      mode = 'fail-markets';
      const marketsRes = await booted.request('/ready');
      const marketsText = await marketsRes.text();
      expect(marketsRes.status).toBe(500);
      expect(marketsText).not.toContain(DB_MARKETS_SENTINEL);
      expect(marketsText).not.toContain('PG_SECRET_ROW_DETAIL');
      expect(marketsText).not.toContain('trade.markets');
      expect(JSON.parse(marketsText)).toEqual(INTERNAL_ERROR_BODY);

      mode = 'fail-fills';
      const fillsRes = await booted.request('/ready');
      const fillsText = await fillsRes.text();
      expect(fillsRes.status).toBe(500);
      expect(fillsText).not.toContain(DB_FILLS_SENTINEL);
      expect(fillsText).not.toContain('PG_SECRET_FILLS_DETAIL');
      expect(fillsText).not.toContain('trade.fills');
      expect(JSON.parse(fillsText)).toEqual(INTERNAL_ERROR_BODY);
    } finally {
      await booted.close();
    }
  }, 60_000);
});
