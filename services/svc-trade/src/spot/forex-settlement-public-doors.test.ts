import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client';
import { fakeMarket } from '../public-rest.js';
import { fakeOrder, registerPrivateRest, type PrivateRestDeps } from '../private-rest.js';
import { assertSettlementRails, assertTradable } from './risk.js';
import { FOREX_SETTLEMENT_REFUSE_CODE, assertProductionUnsettledAssetClassListing } from './forex-settlement.js';
import { TradeError, type Market, type OrderType } from './types.js';
import type { PlaceOrderInput } from './trade-service.js';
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

function privateDeps(overrides: Partial<PrivateRestDeps> = {}): PrivateRestDeps {
  return {
    edgeSecret: EDGE_SECRET,
    serviceName: 'svc-trade',
    openOrders: async () => [],
    orderHistory: async () => [],
    getOrder: async () => {
      throw new Error('unused');
    },
    placeOrder: async () => {
      throw new Error('unused');
    },
    cancelOrder: async () => {
      throw new Error('unused');
    },
    cancelAllOrders: async () => [],
    massCancelOrders: async () => [],
    myFills: async () => [],
    marketBySymbol: async () => null,
    marketById: async () => null,
    markets: async () => [],
    userBalances: async () => [],
    listPositions: async () => [],
    listClosedPositions: async () => [],
    getPosition: async () => {
      throw new Error('unused');
    },
    openPosition: async () => {
      throw new Error('unused');
    },
    closePosition: async () => {
      throw new Error('unused');
    },
    setLeverage: async () => {
      throw new Error('unused');
    },
    addIsolatedMargin: async () => {
      throw new Error('unused');
    },
    reduceIsolatedMargin: async () => {
      throw new Error('unused');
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

function realSettlementPlaceOrder(opts: {
  marketBySymbol: (symbol: string) => Promise<Market | null>;
  fundHold: () => void;
}): (principal: Principal, input: PlaceOrderInput) => Promise<ReturnType<typeof fakeOrder>> {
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
    opts.fundHold();
    const orderType = input.type as OrderType;
    return fakeOrder({
      marketId: market.id,
      clientOrderId: input.clientOrderId ?? null,
      side: input.side,
      type: orderType,
      qty: input.qty,
      price: input.price ?? null,
    });
  };
}

describe('D26-P1-T7 public doors — complete refuse-closed forex product', () => {
  it('a production forex listing is refused; paper, pending and crypto pass', () => {
    expect(() => assertProductionUnsettledAssetClassListing({ assetClass: 'forex', status: 'active', paper: false })).toThrow(
      expect.objectContaining({ code: FOREX_SETTLEMENT_REFUSE_CODE }),
    );
    for (const listing of [
      { assetClass: 'forex', status: 'active', paper: true },
      { assetClass: 'forex', status: 'pending', paper: false },
      { assetClass: 'crypto', status: 'active', paper: false },
    ] as const)
      expect(() => assertProductionUnsettledAssetClassListing(listing)).not.toThrow();
  });

  it('POST /api/v1/orders: production forex → trade.unsettled_asset_class_listing via real rails', async () => {
    const eurusd = fakeMarket({
      id: '00000000-0000-4000-8000-000000000002',
      symbol: 'EUR/USD',
      baseAsset: 'EUR',
      quoteAsset: 'USD',
      schedule: 'fx-global',
      assetClass: 'forex',
      paper: false,
      tickSize: parseAmount('0.00001'),
      lotSize: parseAmount('1000'),
      minQty: parseAmount('1000'),
    });
    const marketBySymbol = async (s: string) => (s === eurusd.symbol ? eurusd : null);
    const fundHold = vi.fn();
    const placeOrder = vi.fn(realSettlementPlaceOrder({ marketBySymbol, fundHold }));

    const app = Fastify({ logger: false });
    registerPrivateRest(
      app,
      privateDeps({
        placeOrder,
        marketBySymbol,
        marketById: async (id) => (id === eurusd.id ? eurusd : null),
      }),
    );
    await app.ready();

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { 'content-type': 'application/json', ...signedHeaders() },
      payload: {
        symbol: 'EUR/USD',
        type: 'limit',
        side: 'buy',
        amount: '1000',
        price: '1.10',
        clientOrderId: 't7-forex-place-1',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BadRequest');
    expect(res.json().intafacedCode).toBe(FOREX_SETTLEMENT_REFUSE_CODE);
    expect(String(res.json().message)).toContain('settlement asset');
    expect(placeOrder).toHaveBeenCalled();
    expect(fundHold).not.toHaveBeenCalled();
    await app.close();
  });

  it('POST /api/v1/orders: crypto production place clears settlement rails', async () => {
    const btc = fakeMarket({
      id: '00000000-0000-4000-8000-000000000001',
      symbol: 'BTC/USDT',
      schedule: 'crypto-24x7',
      assetClass: 'crypto',
      paper: false,
    });
    const marketBySymbol = async (s: string) => (s === btc.symbol ? btc : null);
    const fundHold = vi.fn();
    const placeOrder = vi.fn(realSettlementPlaceOrder({ marketBySymbol, fundHold }));

    const app = Fastify({ logger: false });
    registerPrivateRest(
      app,
      privateDeps({
        placeOrder,
        marketBySymbol,
        marketById: async (id) => (id === btc.id ? btc : null),
      }),
    );
    await app.ready();

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { 'content-type': 'application/json', ...signedHeaders() },
      payload: {
        symbol: 'BTC/USDT',
        type: 'limit',
        side: 'buy',
        amount: '0.01',
        price: '50000',
        clientOrderId: 't7-crypto-place-1',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(placeOrder).toHaveBeenCalled();
    expect(fundHold).toHaveBeenCalledTimes(1);
    await app.close();
  });
});
