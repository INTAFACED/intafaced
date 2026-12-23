import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createTradeRouter } from '../router.js';
import { FOREX_SETTLEMENT_SOCKET } from './forex-settlement.js';
import type { TradeService } from './trade-service.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const EDGE_SECRET = 'a-trade-r-fx-separate-public-door-edge-secret-32';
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

async function getTrpc(
  app: ReturnType<typeof Fastify>,
  path: string,
  input: Record<string, unknown> = {},
): Promise<{ statusCode: number; body: WireBody }> {
  const qs = Object.keys(input).length === 0 ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.inject({ method: 'GET', url: `/trpc/${path}${qs}`, headers: signedHeaders() });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

describe('R-fx public doors — FX separate, holiday/rail named', () => {
  it('GET forex.productStatus names convert refuse + holiday/rail degrade', async () => {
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

    const { statusCode, body } = await getTrpc(app, 'forex.productStatus');
    expect(statusCode).toBe(200);
    const payload = (body.result?.data ?? body.result) as {
      product?: string;
      convert?: string;
      matching?: string;
      holidayCalendar?: { published?: boolean };
      rail?: { socket?: string; published?: boolean };
    };
    expect(payload.product).toBe('fx');
    expect(payload.convert).toBe('refused');
    expect(payload.matching).toBe('not_spot_book');
    expect(payload.holidayCalendar?.published).toBe(false);
    expect(payload.rail?.published).toBe(false);
    expect(payload.rail?.socket).toBe(FOREX_SETTLEMENT_SOCKET);
    await app.close();
  });
});
