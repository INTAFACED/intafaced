import Fastify from 'fastify';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { LedgerError } from '@intafaced/ledger-client';
import { partial } from '@intafaced/service-kit/testing';
import { fakeOrder, registerPrivateRest, type PrivateRestDeps } from './private-rest.js';
import { fakeMarket } from './public-rest.js';
import type { PlaceOrderInput } from './spot/paper-option-orders.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-trade-developer-errors-edge-secret-long-xxxxx';
const ALICE = '11111111-1111-4111-8111-111111111111';
const market = fakeMarket({ id: 'm-btc', symbol: 'BTC/USDT' });

function signed(scopes = ['trade:read', 'trade:write']): Record<string, string> {
  const p = {
    sub: ALICE,
    userId: ALICE,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes,
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
    'content-type': 'application/json',
  };
}

async function build(ledgerFrozen = false) {
  const placed: PlaceOrderInput[] = [];
  const app = Fastify();
  registerPrivateRest(
    app,
    partial<PrivateRestDeps>({
      findClientOrder: async () => null,
      edgeSecret: SECRET,
      serviceName: 'svc-trade',
      marketBySymbol: async (s: string) => (s === 'BTC/USDT' ? market : null),
      marketById: async (id: string) => (id === market.id ? market : null),
      userBalances: async () => [],
      placeOrder: async (_p: Principal, input: PlaceOrderInput) => {
        placed.push(input);
        if (ledgerFrozen) throw new LedgerError('Ledger posting is frozen: TEST freeze', 'ledger.frozen');
        return fakeOrder({ marketId: market.id, clientOrderId: input.clientOrderId, side: input.side, type: 'limit' });
      },
    }),
  );
  await app.ready();
  return { app, placed };
}

const order = (clientOrderId: string, extra: Record<string, unknown> = {}) => ({
  symbol: 'BTC/USDT',
  type: 'limit',
  side: 'buy',
  amount: '0.001',
  price: '1',
  clientOrderId,
  ...extra,
});

describe('J-developer-04 #3: one typed 400 lists every bad field', () => {
  it('lists a bad side and a negative amount together, with the CCXT class, our code, a message and a docs link', async () => {
    const { app, placed } = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: signed(),
      payload: order('jd04-3', { side: 'sideways', amount: '-1' }),
    });
    expect(res.statusCode, res.body).toBe(400);
    const body = res.json();
    expect(body).toMatchObject({
      code: 'InvalidOrder',
      intafacedCode: 'trade.validation_failed',
      docs: '/developers/errors#trade.validation_failed',
      message: expect.stringMatching(/2 fields are invalid/),
    });
    expect(body.errors.map((e: { field: string }) => e.field).sort()).toEqual(['amount', 'side']);
    for (const entry of body.errors) expect(entry.message).toEqual(expect.any(String));
    expect(body.errors.find((e: { field: string }) => e.field === 'amount').message).toBe('amount must be a positive decimal string');
    expect(body.issues.map((i: { path: string[] }) => i.path[0]).sort()).toEqual(['amount', 'side']);
    expect(body).not.toHaveProperty('requestId');
    expect(placed).toHaveLength(0);
    await app.close();
  });

  it('keeps a single bad field as it was: its own message, one entry, the docs link of its code', async () => {
    const { app } = await build();
    const res = await app.inject({ method: 'POST', url: '/api/v1/orders', headers: signed(), payload: order('jd04-3b', { amount: '0' }) });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json()).toMatchObject({
      code: 'InvalidOrder',
      intafacedCode: 'trade.validation_failed',
      message: 'amount must be a positive decimal string',
      docs: '/developers/errors#trade.validation_failed',
      errors: [{ field: 'amount', message: 'amount must be a positive decimal string' }],
    });
    await app.close();
  });

  it('a bad tag keeps trade.invalid_tag, and its docs link names that code', async () => {
    const { app } = await build();
    const res = await app.inject({ method: 'POST', url: '/api/v1/orders', headers: signed(), payload: order('jd04-3c', { tag: '' }) });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json()).toMatchObject({
      intafacedCode: 'trade.invalid_tag',
      docs: '/developers/errors#trade.invalid_tag',
      errors: [{ field: 'tag' }],
    });
    await app.close();
  });

  it('a body that is not an object is one entry for the body, not a crash', async () => {
    const { app } = await build();
    const res = await app.inject({ method: 'POST', url: '/api/v1/orders', headers: signed(), payload: '[]' });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().errors).toEqual([{ field: 'body', message: expect.any(String) }]);
    await app.close();
  });
});

describe('J-developer-04 #6: the platform posting freeze', () => {
  it('is never told as a refusal: 503 settlement pending, and a read still answers', async () => {
    const { app, placed } = await build(true);
    const money = await app.inject({ method: 'POST', url: '/api/v1/orders', headers: signed(), payload: order('jd04-6b') });
    expect(money.statusCode, money.body).toBe(503);
    expect(money.json()).toMatchObject({ code: 'ExchangeNotAvailable', intafacedCode: 'trade.settlement_pending' });
    expect(placed).toHaveLength(1);
    const read = await app.inject({ method: 'GET', url: '/api/v1/account/balance', headers: signed() });
    expect(read.statusCode, read.body).toBe(200);
    await app.close();
  });
});
