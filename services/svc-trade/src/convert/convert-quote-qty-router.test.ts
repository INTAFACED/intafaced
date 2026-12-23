import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createTradeRouter } from '../router.js';
import type { TradeService } from '../spot/trade-service.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const EDGE_SECRET = 'a-convert-quote-qty-router-edge-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '33333333-3333-4333-8333-333333333333';
const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-trade' });

function headers(): Record<string, string> {
  const principal = {
    sub: USER,
    userId: USER,
    sid: SESSION,
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

async function call(
  input: Record<string, unknown>,
  { path = 'convert.quote', signedIn = true }: { path?: 'convert.quote' | 'convert.accept'; signedIn?: boolean } = {},
) {
  const convertQuote = vi.fn(async () => undefined);
  const router = createTradeRouter({ convertQuote } as unknown as TradeService);
  const app = Fastify({ logger: false });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });
  await app.ready();
  const sender = signedIn ? headers() : { 'x-intafaced-region': 'DE' };
  const res =
    path === 'convert.accept'
      ? await app.inject({ method: 'POST', url: `/trpc/${path}`, headers: sender, payload: input })
      : await app.inject({ method: 'GET', url: `/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`, headers: sender });
  await app.close();
  return {
    convertQuote,
    statusCode: res.statusCode,
    body: res.json() as { error?: { data?: { cause?: { code?: string } } }; result?: unknown },
  };
}

describe('convert.quote wire: our own book prices nothing', () => {
  it('refuses a spend by code, with no quote in the answer', async () => {
    const { convertQuote, statusCode, body } = await call({ symbol: 'BTC/USDT', side: 'buy', quoteQty: '10' });
    expect(statusCode).toBe(503);
    expect(convertQuote).not.toHaveBeenCalled();
    expect([body.error?.data?.cause?.code, body.result]).toEqual(['trade.convert_disabled', undefined]);
  });

  it('refuses a base amount the same way', async () => {
    const { convertQuote, statusCode, body } = await call({ symbol: 'BTC/USDT', side: 'buy', qty: '0.5' });
    expect([statusCode, body.error?.data?.cause?.code]).toEqual([503, 'trade.convert_disabled']);
    expect(convertQuote).not.toHaveBeenCalled();
  });

  it('rejects a malformed spend before the service is called', async () => {
    const { convertQuote, statusCode } = await call({ symbol: 'BTC/USDT', side: 'buy', quoteQty: '-1' });
    expect(statusCode).toBe(400);
    expect(convertQuote).not.toHaveBeenCalled();
  });

  it('an anonymous caller is refused before anything else', async () => {
    const { statusCode, body } = await call({ symbol: 'BTC/USDT', side: 'buy', qty: '1' }, { signedIn: false });
    expect([statusCode, body.result]).toEqual([401, undefined]);
  });

  it('rejects a symbol that is too short, and an accept that names no quote', async () => {
    expect((await call({ symbol: 'B', side: 'buy', qty: '1' })).statusCode).toBe(400);
    const accept = { symbol: 'BTC/USDT', side: 'buy', qty: '1', clientConvertId: 'no-quote' };
    expect((await call(accept, { path: 'convert.accept' })).statusCode).toBe(400);
  });
});
