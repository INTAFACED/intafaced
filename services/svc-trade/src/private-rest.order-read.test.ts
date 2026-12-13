import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { registerPrivateRest, type PrivateRestDeps } from './private-rest.js';
import { partial } from '@intafaced/service-kit/testing';
import { TradeError } from './spot/types.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-trade-private-rest-order-read-edge-secret';
const USER = '11111111-1111-4111-8111-111111111111';
const UNKNOWN = '44444444-4444-4444-8444-444444444444';

function headers(): Record<string, string> {
  const p = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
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

function read(id: string): never {
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw Object.assign(new Error(`invalid input syntax for type uuid: "${id}"`), { code: '22P02' });
  }
  throw new TradeError(`order ${id} not found`, 'trade.order_not_found');
}

async function get(url: string) {
  const calls: string[] = [];
  const app = Fastify({ logger: false });
  registerPrivateRest(
    app,
    partial<PrivateRestDeps>({
      edgeSecret: SECRET,
      serviceName: 'svc-trade',
      getOrder: async (_p: Principal, id: string) => {
        calls.push(id);
        return read(id);
      },
      orderAmendments: async (_p: Principal, id: string) => {
        calls.push(id);
        return read(id);
      },
      marketById: async () => null,
    }),
  );
  await app.ready();
  const res = await app.inject({ method: 'GET', url, headers: headers() });
  await app.close();
  return { res, calls };
}

describe('GET /api/v1/orders/:id for an id that is no order', () => {
  it('answers a malformed id with the typed not-found, before any read', async () => {
    const { res, calls } = await get('/api/v1/orders/not-an-order');
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('OrderNotFound');
    expect(calls).toEqual([]);
  });

  it('answers a well-formed unknown id with the same not-found', async () => {
    const { res } = await get(`/api/v1/orders/${UNKNOWN}`);
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('OrderNotFound');
  });

  it('answers the amendments of a malformed id with the typed not-found, before any read', async () => {
    const { res, calls } = await get('/api/v1/orders/not-an-order/amendments');
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('OrderNotFound');
    expect(calls).toEqual([]);
  });
});
