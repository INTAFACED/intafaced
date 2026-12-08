/**
 * An order id that is no order (`/trade/orders/not-an-order`) answers the typed not-found, never a 500. A malformed id
 * is refused before any read, the way `/orders/:id/trades` and `/orders/:id/queue` refuse it, so it never reaches the
 * `uuid` column, whose cast error would be an internal server error.
 */
import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { registerPrivateRest, type PrivateRestDeps } from './private-rest.js';
import { partial } from '@intafaced/service-kit/testing';
import { TradeError } from './spot/types.js';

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
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

/** The store as Postgres answers it: a malformed id fails the `uuid` cast; a well-formed unknown id is no row. */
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
