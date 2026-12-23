import { CopyService } from './controls/test-admission.js';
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

import { MemoryCopyFollowStore } from './copy/follow-store.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './copy/fee-share-law.js';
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

const publishedFee: CopyFeeShareLaw = {
  published: true,
  leaderShareBps: 5_000,
  earningsCapPerFollower: '100',
  decayRoundTrips: 100,
  decayShareBps: 1_000,
};

const publishedJur: CopyJurisdictionLaw = {
  published: true,
  allowedRegions: ['DE'],
};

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

async function mountTrpc(opts?: { copy?: CopyService | null }): Promise<{ app: ReturnType<typeof Fastify>; copy: CopyService | null }> {
  const copy =
    opts?.copy === null
      ? null
      : (opts?.copy ??
        new CopyService(new MemoryLedger(), {
          feeShareLaw: { published: false },
          jurisdictionLaw: { published: false },
        }));

  const router = createTradeRouter({} as TradeService, copy ?? undefined);
  const app = Fastify({ logger: false });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });
  await app.ready();
  return { app, copy };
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

describe('D26-P2-01a public doors — copy refuse invent §8 rates / jurisdiction', () => {
  it('copy.deskStatus is refuse-closed when §8 laws are blank', async () => {
    const { app } = await mountTrpc();

    const { statusCode, body } = await getTrpc(app, 'copy.deskStatus');
    expect(statusCode).toBe(200);
    const payload = (body.result?.data ?? body.result) as {
      feeSharePublished?: boolean;
      jurisdictionPublished?: boolean;
      residual?: string;
    };
    expect(payload.feeSharePublished).toBe(false);
    expect(payload.jurisdictionPublished).toBe(false);
    expect(payload).not.toHaveProperty('residual');
    expect((payload as { blockers?: { code: string }[] }).blockers?.map((b) => b.code)).toEqual([
      'trade.copy_fee_share_blank',
      'trade.copy_jurisdiction_blank',
      'trade.copy_place_disabled',
    ]);
    expect(JSON.stringify(payload)).not.toMatch(/DIRECTION|D26-|§|leader_share_bps/);
    await app.close();
  });

  it('copy.follow refuses blank jurisdiction — never invents allowlist', async () => {
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: { published: false },
    });
    const { app } = await mountTrpc({ copy });

    const { statusCode, body } = await postTrpc(app, 'copy.follow', {
      leaderId: LEADER,
      region: 'DE',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
      clientRequestId: 'test-request-blank-region',
    });

    expect(statusCode).toBe(412);
    expect(body.error!.message).toMatch(/served regions/i);
    expect(body.error!.message).not.toMatch(/DIRECTION|D26-|§|leader_share_bps/);
    expect(body.error!.data?.cause?.code).toBe('trade.copy_jurisdiction_blank');
    expect(body.error!.data?.blockers).toEqual([{ code: 'trade.copy_jurisdiction_blank' }, { code: 'trade.copy_place_disabled' }]);
    await app.close();
  });

  it('copy.closeFollowsInClosedRegions detaches follows in every closed region over HTTP', async () => {
    const store = new MemoryCopyFollowStore();
    const open = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      store,
    });
    await open.follow(principal(), {
      leaderId: LEADER,
      region: 'DE',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
    });
    const closed = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: { published: true, allowedRegions: [] },
      store,
    });
    const { app } = await mountTrpc({ copy: closed });

    const { statusCode, body } = await postTrpc(app, 'copy.closeFollowsInClosedRegions', {});
    expect(statusCode).toBe(200);
    const payload = (body.result?.data ?? body.result) as {
      scanned?: number;
      closed?: number;
      stillOpen?: number;
      flattenInvented?: boolean;
    };
    expect(payload).toMatchObject({ scanned: 1, closed: 1, stillOpen: 0, flattenInvented: false });
    expect((await closed.listMyFollows(principal(), 50))[0]?.relationshipState).toBe('DETACHED');
    await app.close();
  });

  it('copy.settleFeeShare refuses blank §8 fee rates — never invents leader_share_bps', async () => {
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: { published: false },
      jurisdictionLaw: publishedJur,
    });
    const follow = await copy.follow(principal(), {
      leaderId: LEADER,
      region: 'DE',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
    });
    const { app } = await mountTrpc({ copy });

    const { statusCode, body } = await postTrpc(app, 'copy.settleFeeShare', {
      followId: follow.followId,
      fillId: 'fill-blank-rate',
      assetId: 'USDT',
      followerFillNotional: '1000',
      protocolFeeBps: 10,
    });

    expect(statusCode).toBe(412);
    expect(body.error!.message).toMatch(/leader fee share/i);
    await app.close();
  });
});

describe('D30 public doors — copy.placeMirror refuse-closed on mounted tRPC', () => {
  it('copy.placeMirror refuses trade.copy_place_disabled when copy service is unwired', async () => {
    const { app } = await mountTrpc({ copy: null });

    const { statusCode, body } = await postTrpc(app, 'copy.placeMirror', {
      followId: 'aaaa1111-1111-4111-8111-111111111111',
      fillId: 'leader-fill-door-1',
      leaderPaper: false,
    });

    expect(statusCode).toBe(412);
    expect(body.error!.message).toMatch(/trade\.copy_place_disabled|TRADE_COPY_PLACE_MIRROR/i);
    await app.close();
  });

  it('copy.placeMirror refuses when TRADE_COPY_PLACE_MIRROR is off even if the port is wired', async () => {
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
      placeMirrorEnabled: false,
      placeFollowerOrder: async () => ({ orderId: 'should-not-run' }),
    });
    const { app } = await mountTrpc({ copy });

    const { statusCode, body } = await postTrpc(app, 'copy.placeMirror', {
      followId: 'bbbb2222-2222-4222-8222-222222222222',
      fillId: 'leader-fill-door-2',
      leaderPaper: false,
    });

    expect(statusCode).toBe(412);
    expect(body.error!.message).toMatch(/trade\.copy_place_disabled|TRADE_COPY_PLACE_MIRROR/i);
    await app.close();
  });
});

describe('D26-P2-01a spine reprove — malformed / unset over mounted doors', () => {
  it('copy.follow rejects empty permittedMarkets over the wire — never invents a desk', async () => {
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: publishedFee,
      jurisdictionLaw: publishedJur,
    });
    const { app } = await mountTrpc({ copy });

    const { statusCode, body } = await postTrpc(app, 'copy.follow', {
      leaderId: LEADER,
      region: 'DE',
      permittedMarkets: [],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
    });

    expect(statusCode).toBe(400);
    expect(body.error!.message).toMatch(/permittedMarkets|at least one/i);
    await app.close();
  });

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

  it('the Convert and order-tool doors of our own book refuse every signed-in caller by code, and the quote desk says it is not open', async () => {
    const { app } = await mountTrpc();
    for (const [path, code] of [
      ['convert.pairs', 'trade.convert_disabled'],
      ['algo.policy', 'trade.spot_disabled'],
    ] as const) {
      const { statusCode, body } = await getTrpc(app, path);
      expect([path, statusCode, body.error?.data?.cause?.code]).toEqual([path, 503, code]);
    }
    const desk = await getTrpc(app, 'otc.deskStatus');
    expect([desk.statusCode, desk.body.result?.data]).toEqual([
      200,
      expect.objectContaining({ published: false, assets: null, minTier: null }),
    ]);
    await app.close();
  });
});
