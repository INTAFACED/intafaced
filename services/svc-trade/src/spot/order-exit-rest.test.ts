import Fastify from 'fastify';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { orderSchema } from '@intafaced/exchange-contract';
import { fakeOrder, registerPrivateRest, type OcoExitLegs, type PrivateRestDeps } from '../private-rest.js';
import type { OrderLink } from './order-links.js';
import { fakeMarket } from '../public-rest.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-trade-order-exit-edge-secret-long-enough-x';
const ALICE = '11111111-1111-4111-8111-111111111111';
const market = fakeMarket({ id: 'm-btc', symbol: 'BTC/USDT' });

function signed(userId: string): Record<string, string> {
  const p = {
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

const LEGS: OcoExitLegs = { takeProfit: '110', stopLoss: '90', stopLossLimit: null };

async function build(withStore: boolean) {
  const oco = fakeOrder({ id: 'aaaaaaaa-0000-4000-8000-000000000001', userId: ALICE, marketId: market.id, clientOrderId: 'oco-1' });
  const exit = fakeOrder({
    id: 'aaaaaaaa-0000-4000-8000-000000000002',
    userId: ALICE,
    marketId: market.id,
    clientOrderId: 'bracket:o-entry:exit',
  });
  const plain = fakeOrder({ id: 'aaaaaaaa-0000-4000-8000-000000000003', userId: ALICE, marketId: market.id, clientOrderId: 'plain-1' });
  const all = [oco, exit, plain];
  const app = Fastify();
  registerPrivateRest(app, {
    edgeSecret: SECRET,
    serviceName: 'svc-trade',
    ocoExits: withStore
      ? async (ids: readonly string[]) =>
          new Map(ids.filter((i) => i !== 'aaaaaaaa-0000-4000-8000-000000000003').map((i) => [i, LEGS] as const))
      : undefined,
    marketById: async () => market,
    openOrders: async () => all,
    orderHistory: async () => all,
    getOrder: async (_p: Principal, id: string) => all.find((o) => o.id === id)!,
    cancelOrder: async (_p: Principal, id: string) => all.find((o) => o.id === id)!,
  } as unknown as PrivateRestDeps);
  await app.ready();
  return app;
}

describe('order exit marker', () => {
  it('marks an OCO parent and a bracket exit on open orders, and leaves a plain order alone', async () => {
    const app = await build(true);
    const res = await app.inject({ method: 'GET', url: '/api/v1/orders/open?limit=50', headers: signed(ALICE) });
    const byId = new Map((res.json() as Array<{ id: string; exit?: unknown }>).map((o) => [o.id, o]));
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000001')?.exit).toEqual({ kind: 'oco', ...LEGS });
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000002')?.exit).toEqual({ kind: 'bracket_exit', ...LEGS });
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000003')?.exit).toBeUndefined();
  });

  it('marks the single-order read and the cancel reply, and the wire still parses as an order', async () => {
    const app = await build(true);
    const got = await app.inject({ method: 'GET', url: '/api/v1/orders/aaaaaaaa-0000-4000-8000-000000000001', headers: signed(ALICE) });
    expect(got.json().exit).toEqual({ kind: 'oco', ...LEGS });
    const del = await app.inject({ method: 'DELETE', url: '/api/v1/orders/aaaaaaaa-0000-4000-8000-000000000002', headers: signed(ALICE) });
    expect(del.json().exit).toEqual({ kind: 'bracket_exit', ...LEGS });
    const closed = await app.inject({ method: 'GET', url: '/api/v1/orders/closed?limit=50', headers: signed(ALICE) });
    expect(
      (closed.json() as Array<{ id: string; exit?: unknown }>).find((o) => o.id === 'aaaaaaaa-0000-4000-8000-000000000001')?.exit,
    ).toEqual({ kind: 'oco', ...LEGS });
    expect(orderSchema.shape.exit.safeParse(got.json().exit).success).toBe(true);
  });

  it('leaves orders unmarked when no store is wired', async () => {
    const app = await build(false);
    const res = await app.inject({ method: 'GET', url: '/api/v1/orders/aaaaaaaa-0000-4000-8000-000000000001', headers: signed(ALICE) });
    expect(res.json().exit).toBeUndefined();
  });
});

describe('OTO link', () => {
  const entry = fakeOrder({ id: 'aaaaaaaa-0000-4000-8000-000000000004', userId: ALICE, marketId: market.id, clientOrderId: 'oto-1' });
  const close = fakeOrder({
    id: 'aaaaaaaa-0000-4000-8000-000000000005',
    userId: ALICE,
    marketId: market.id,
    clientOrderId: 'oto:aaaaaaaa-0000-4000-8000-000000000004:close',
    side: 'sell',
  });
  const plain = fakeOrder({ id: 'aaaaaaaa-0000-4000-8000-000000000003', userId: ALICE, marketId: market.id, clientOrderId: 'plain-1' });
  const LINKS = new Map<string, OrderLink>([
    ['aaaaaaaa-0000-4000-8000-000000000004', { role: 'entry', closePrice: '110', closeOrderId: 'aaaaaaaa-0000-4000-8000-000000000005' }],
    ['aaaaaaaa-0000-4000-8000-000000000005', { role: 'close', entryOrderId: 'aaaaaaaa-0000-4000-8000-000000000004' }],
  ]);

  async function buildLinked() {
    const all = [entry, close, plain];
    const app = Fastify();
    registerPrivateRest(app, {
      edgeSecret: SECRET,
      serviceName: 'svc-trade',
      orderLinks: async (ids: readonly string[]) => new Map(ids.flatMap((i) => (LINKS.has(i) ? [[i, LINKS.get(i)!] as const] : []))),
      marketById: async () => market,
      marketBySymbol: async () => market,
      openOrders: async () => all,
      getOrder: async (_p: Principal, id: string) => all.find((o) => o.id === id)!,
      placeOrder: async () => entry,
    } as unknown as PrivateRestDeps);
    await app.ready();
    return app;
  }

  it('links an OTO entry and its close on reads, leaves a plain order alone, and the wire parses as an order', async () => {
    const app = await buildLinked();
    const res = await app.inject({ method: 'GET', url: '/api/v1/orders/open?limit=50', headers: signed(ALICE) });
    const byId = new Map((res.json() as Array<{ id: string; linked?: unknown }>).map((o) => [o.id, o]));
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000004')?.linked).toEqual({
      role: 'entry',
      closePrice: '110',
      closeOrderId: 'aaaaaaaa-0000-4000-8000-000000000005',
    });
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000005')?.linked).toEqual({
      role: 'close',
      entryOrderId: 'aaaaaaaa-0000-4000-8000-000000000004',
    });
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000003')?.linked).toBeUndefined();
    const got = await app.inject({ method: 'GET', url: '/api/v1/orders/aaaaaaaa-0000-4000-8000-000000000005', headers: signed(ALICE) });
    expect(orderSchema.safeParse(got.json()).success).toBe(true);
    expect(orderSchema.parse(got.json()).linked).toEqual({ role: 'close', entryOrderId: 'aaaaaaaa-0000-4000-8000-000000000004' });
  });

  it('refuses an order with a close attached by name, instead of placing it without the close', async () => {
    const app = await buildLinked();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { ...signed(ALICE), 'content-type': 'application/json' },
      payload: {
        symbol: 'BTC/USDT',
        type: 'limit',
        side: 'buy',
        amount: '1',
        price: '100',
        clientOrderId: 'oto-1',
        oto: true,
        close: { price: '110' },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.order_type_unsupported', message: 'an order here takes no oto, close' });
  });
});
