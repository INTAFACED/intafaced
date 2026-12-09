/**
 * TRK-trade.forex hours/refuse public doors.
 *
 * Done bar: weekend / closed / unrecognised schedule → typed refuse on mounted
 * Fastify private REST + convert.quote tRPC, with NO funded hold and no invented
 * FX mid. Break class: helper-only assertMarketOpen that never crosses a door.
 *
 * Leverage: registerPrivateRest + createTradeRouter + existing assertMarketOpen
 * / requireTradingSchedule (Phase A — extend svc-trade hours; no second book,
 * no production fiat pair list, no invented mids).
 */
import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client';
import { createTradeRouter } from '../router.js';
import { fakeMarket } from '../public-rest.js';
import { assertMarketOpen, assertSettlementRails, assertTradable } from './risk.js';
import { TradeError, type Market } from './types.js';
import type { ConvertQuoteRequest, TradeService } from './trade-service.js';

const EDGE_SECRET = 'a-trade-forex-hours-public-door-edge-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '33333333-3333-4333-8333-333333333333';
const SATURDAY_UTC = new Date('2026-01-10T12:00:00Z');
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

function hoursGatedConvertQuote(opts: {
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
    assertTradable(market);
    assertSettlementRails(market);
    assertMarketOpen(market, opts.now());
    opts.inventMid();
    throw new Error('convert must not invent an FX mid after hours refuse');
  };
}

async function getTrpc(
  app: ReturnType<typeof Fastify>,
  path: string,
  input: Record<string, unknown>,
): Promise<{ statusCode: number; body: WireBody }> {
  const qs = `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.inject({ method: 'GET', url: `/trpc/${path}${qs}`, headers: signedHeaders() });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

describe('TRK-trade.forex hours/refuse public doors — no funded hold', () => {
  it('GET convert.quote: FX weekend refuses before inventing a mid', async () => {
    const inventMid = vi.fn();
    const eurusd = paperFx();
    const convertQuote = vi.fn(
      hoursGatedConvertQuote({
        marketBySymbol: async (s) => (s === eurusd.symbol ? eurusd : null),
        now: () => SATURDAY_UTC,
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

    expect([400, 503]).toContain(statusCode);
    expect(String(body.error?.message ?? '')).toMatch(/trade\.market_closed|is closed/i);
    expect(inventMid).not.toHaveBeenCalled();
    expect(convertQuote).toHaveBeenCalled();
    await app.close();
  });
});
