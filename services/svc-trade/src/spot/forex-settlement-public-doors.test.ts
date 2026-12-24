import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createTradeRouter } from '../router.js';
import { FOREX_SETTLEMENT_SOCKET, assertProductionUnsettledAssetClassListing } from './forex-settlement.js';
import type { TradeService } from './trade-service.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const EDGE_SECRET = 'a-trade-t7-forex-public-door-edge-secret-32b';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '33333333-3333-4333-8333-333333333333';
const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-trade' });

type WireBody = {
  result?: { data?: unknown };
  error?: { message?: string; data?: { code?: string; httpStatus?: number } };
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

function signedHeaders(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

function stubTrade(overrides: Partial<TradeService> = {}): TradeService {
  return {
    markets: async () => [],
    marketBySymbol: async () => null,
    ...overrides,
  } as TradeService;
}

async function mountTrpc(trade: TradeService = stubTrade()): Promise<ReturnType<typeof Fastify>> {
  const router = createTradeRouter(trade);
  const app = Fastify({ logger: false });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });
  await app.ready();
  return app;
}

async function getTrpc(
  app: ReturnType<typeof Fastify>,
  path: string,
  input: Record<string, unknown> = {},
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const qs = `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.inject({ method: 'GET', url: `/trpc/${path}${qs}`, headers });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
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

describe('D26-P1-T7 public doors — complete refuse-closed forex product', () => {
  it('GET forex.settlementStatus is refuse-closed and names socket + P0-05 blockers', async () => {
    const app = await mountTrpc();
    const { statusCode, body } = await getTrpc(app, 'forex.settlementStatus');
    expect(statusCode).toBe(200);
    const payload = (body.result?.data ?? body.result) as {
      published?: boolean;
      socket?: string;
      blockers?: string[];
      residual?: string;
      allowed?: { productionActiveListing?: boolean; productionPlace?: boolean; paperListing?: boolean };
    };
    expect(payload.published).toBe(false);
    expect(payload.socket).toBe(FOREX_SETTLEMENT_SOCKET);
    expect(payload.blockers).toEqual(['settlement_asset_law', 'fiat_settle_rails']);
    expect(payload.residual).toMatch(/settlement asset/i);
    expect(payload.allowed?.productionActiveListing).toBe(false);
    expect(payload.allowed?.productionPlace).toBe(false);
    expect(payload.allowed?.paperListing).toBe(true);
    await app.close();
  });

  it('POST forex.assertProductionListing refuses production FX on the wire (names socket)', async () => {
    const app = await mountTrpc();
    const { statusCode, body } = await postTrpc(app, 'forex.assertProductionListing', {
      assetClass: 'forex',
      status: 'active',
      paper: false,
    });
    expect(statusCode).toBe(400);
    expect(body.error!.message).toMatch(/settlement asset/);
    await app.close();
  });

  it('POST forex.assertProductionListing allows paper + crypto (honest residual)', async () => {
    const app = await mountTrpc();
    const paper = await postTrpc(app, 'forex.assertProductionListing', {
      assetClass: 'forex',
      status: 'active',
      paper: true,
    });
    expect(paper.statusCode).toBe(200);
    const crypto = await postTrpc(app, 'forex.assertProductionListing', {
      assetClass: 'crypto',
      status: 'active',
      paper: false,
    });
    expect(crypto.statusCode).toBe(200);
    expect(() => assertProductionUnsettledAssetClassListing({ assetClass: 'forex', status: 'pending', paper: false })).not.toThrow();
    await app.close();
  });
});
