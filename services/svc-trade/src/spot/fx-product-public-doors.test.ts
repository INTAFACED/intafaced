/**
 * R-fx public doors — FX separate from spot book; holiday/rail named degrade.
 *
 * Done bar:
 *   · GET forex.productStatus names convert=refused + unpublished holiday + rail socket
 *   · GET /api/v1/markets EUR/USD: product=fx, orderable=false, degrade named
 *   · convert.quote paper FX weekday → trade.fx_not_spot, inventMid never called
 *   · POST /api/v1/orders paper FX weekday → holiday calendar unpublished, no hold
 *   · crypto convert/place unchanged
 *
 * Do not dual-implement convert. Do not invent FX mids.
 */
import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client';
import { createTradeRouter } from '../router.js';
import { fakeMarket } from '../public-rest.js';
import { assertMarketOpen, assertSettlementRails, assertSpotSurface, assertTradable } from './risk.js';
import { FOREX_SETTLEMENT_SOCKET } from './forex-settlement.js';
import { TradeError, type Market } from './types.js';
import type { ConvertQuoteRequest, TradeService } from './trade-service.js';

const EDGE_SECRET = 'a-trade-r-fx-separate-public-door-edge-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '33333333-3333-4333-8333-333333333333';
const WEDNESDAY_UTC = new Date('2026-01-14T12:00:00Z');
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
    expiresAt: new Date(Date.now() + 60_000),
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

function paperFx(overrides: Partial<Market> = {}): Market {
  return fakeMarket({
    id: '00000000-0000-4000-8000-000000000002',
    symbol: 'EUR/USD',
    baseAsset: 'EUR',
    quoteAsset: 'USD',
    schedule: 'fx-global',
    assetClass: 'forex',
    paper: true,
    tickSize: parseAmount('0.00001'),
    lotSize: parseAmount('1000'),
    minQty: parseAmount('1000'),
    ...overrides,
  });
}

/** Same convert stack as buildConvertQuote before depth walk. */
function gatedConvertQuote(opts: {
  marketBySymbol: (symbol: string) => Promise<Market | null>;
  now: () => Date;
  inventMid: () => void;
}): (principal: Principal, input: ConvertQuoteRequest) => Promise<never> {
  return async (_principal, input) => {
    const symbol = input.symbol;
    if (!symbol) {
      throw new TradeError('market symbol required', 'trade.market_not_found');
    }
    const market = await opts.marketBySymbol(symbol);
    if (!market) {
      throw new TradeError(`market ${symbol} not found`, 'trade.market_not_found');
    }
    assertSpotSurface(market, 'convert');
    assertTradable(market);
    assertSettlementRails(market);
    assertMarketOpen(market, opts.now());
    opts.inventMid();
    throw new Error('convert must not invent an FX mid');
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

  it('GET convert.quote: paper FX weekday refuses before inventing a mid', async () => {
    const inventMid = vi.fn();
    const eurusd = paperFx();
    const convertQuote = vi.fn(
      gatedConvertQuote({
        marketBySymbol: async (s) => (s === eurusd.symbol ? eurusd : null),
        now: () => WEDNESDAY_UTC,
        inventMid,
      }),
    );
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

    const { statusCode, body } = await getTrpc(app, 'convert.quote', {
      symbol: 'EUR/USD',
      side: 'buy',
      qty: '1000',
    });

    expect(statusCode).toBe(403);
    expect(String(body.error?.message ?? '')).toMatch(/trade\.fx_not_spot|FX product/i);
    expect(inventMid).not.toHaveBeenCalled();
    expect(convertQuote).toHaveBeenCalled();
    await app.close();
  });
});
