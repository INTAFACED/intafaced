import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { fakeMarket } from './public-rest.js';
import { registerPrivateRest, type PrivateRestDeps } from './private-rest.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-trade-private-rest-venue-trading-clear-edge-secret';
const USER = '11111111-1111-4111-8111-1111111110a3';
const OWNER = '0x00000000000000000000000000000000000000a3';

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-2222222220a3',
    scopes: ['trade:read', 'trade:write'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

function signedHeaders(p: Principal, region = 'DE'): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
    'x-intafaced-region': region,
  };
}

function never(name: string) {
  return async () => {
    throw new Error(`${name} should not run`);
  };
}

function deps(): PrivateRestDeps {
  const market = fakeMarket({ symbol: 'BTC/USDT' });
  return {
    edgeSecret: SECRET,
    serviceName: 'svc-trade',
    openOrders: async () => [],
    adminOpenOrders: async () => [],
    orderHistory: async () => [],
    getOrder: never('getOrder'),
    placeOrder: never('placeOrder'),
    cancelOrder: never('cancelOrder'),
    cancelAllOrders: async () => [],
    massCancelOrders: async () => [],
    myFills: async () => [],
    marketBySymbol: async (symbol) => (symbol === market.symbol ? market : null),
    marketById: async (id) => (id === market.id ? market : null),
    markets: async () => [market],
    userBalances: async () => [],
    listPositions: async () => [],
    listClosedPositions: async () => [],
    getPosition: never('getPosition'),
    openPosition: never('openPosition'),
    closePosition: never('closePosition'),
    setLeverage: never('setLeverage'),
    addIsolatedMargin: never('addIsolatedMargin'),
    reduceIsolatedMargin: never('reduceIsolatedMargin'),
    getOpenMarginCall: async () => null,
    getAdlDisclosure: never('getAdlDisclosure'),
    ackAdlDisclosure: never('ackAdlDisclosure'),
    listAdlDisclosureEvents: async () => [],
  };
}

const STOP_LOSS = {
  owner: OWNER,
  symbol: 'BTC-PERP',
  kind: 'stop_loss',
  side: 'sell',
  quantity: '0.001',
  triggerPrice: '51587',
  triggerSource: 'mark',
  clientOrderId: 'protect:11083:sl',
};

const DOORS = [
  { method: 'GET', url: `/api/v1/venue/orders?owner=${OWNER}` },
  { method: 'GET', url: `/api/v1/venue/protections?owner=${OWNER}` },
  { method: 'POST', url: '/api/v1/venue/protections', payload: STOP_LOSS },
  { method: 'GET', url: `/api/v1/venue/protection-agent?owner=${OWNER}` },
  { method: 'GET', url: `/api/v1/venue/spot-orders?owner=${OWNER}` },
] as const;

describe('the trading clear on the venue doors', () => {
  it('a person cleared by the trading checks alone reaches the venue order, protections and spot-order doors', async () => {
    const app = Fastify({ logger: false });
    registerPrivateRest(app, deps());
    await app.ready();
    const cleared = principal({ trd: true } as Partial<Principal>);
    for (const door of DOORS) {
      const res = await app.inject({ ...door, headers: signedHeaders(cleared) });
      expect({ url: door.url, code: res.json().intafacedCode }).toEqual({ url: door.url, code: 'trade.user_venue_off' });
    }
    await app.close();
  });

  it('a person with neither an approved level nor the trading clear is still refused on every one of them', async () => {
    const app = Fastify({ logger: false });
    registerPrivateRest(app, deps());
    await app.ready();
    for (const door of DOORS) {
      const res = await app.inject({ ...door, headers: signedHeaders(principal()) });
      expect({ url: door.url, status: res.statusCode, code: res.json().intafacedCode }).toEqual({
        url: door.url,
        status: 403,
        code: 'denied.kyc_required',
      });
    }
    await app.close();
  });
});
