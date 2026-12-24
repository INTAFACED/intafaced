import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { describe, expect, it } from 'vitest';
import { installRouteInventory, privateRead } from './route-inventory.js';
import { TOGETHER_MOST, TOGETHER_PATH, attachTogether } from './together.js';

const SECRET = 'together-test-edge-secret-0123456789abcdef';
const ANA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';

const as = (userId: string, more: Partial<Principal> = {}) => {
  const principal: Principal = {
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: ['trade:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...more,
  };
  const raw = encodePrincipal(principal);
  return { 'x-intafaced-principal': raw, 'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'), 'x-intafaced-region': 'DE' };
};

/** Somebody's own rows, a door only for services, a stream and a slow read, each deciding by itself who may see it. */
function service() {
  const app = Fastify();
  installRouteInventory(app, { edgeSecret: SECRET, serviceName: 'svc-trade' });
  const context = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });
  const requirePrincipal = (req: FastifyRequest, reply: FastifyReply) => {
    const { principal } = context({ headers: req.headers });
    if (!principal) void reply.code(401).send({ intafacedCode: 'auth.required' });
    return principal;
  };
  const wallets: Record<string, string> = { '0xa': ANA, '0xb': BEN };
  app.get<{ Querystring: { owner: string } }>('/api/v1/venue/positions', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return reply;
    if (wallets[req.query.owner] !== principal.userId) return reply.code(403).send({ intafacedCode: 'trade.venue_account_not_own' });
    return { of: principal.userId };
  });
  app.get('/api/v1/venue/slow', privateRead, () => new Promise(() => undefined));
  app.get('/trpc/protections.list', async () => ({ result: { data: [] } }));
  app.get('/internal/everybody', async () => ({ everybody: [ANA, BEN] }));
  attachTogether(app, { requirePrincipal, lateMs: 50 });
  const ask = async (parts: string[], headers: Record<string, string> = as(ANA)) => {
    const res = await app.inject({ url: `${TOGETHER_PATH}?${parts.map((part) => `ask=${encodeURIComponent(part)}`).join('&')}`, headers });
    return { status: res.statusCode, body: res.json() };
  };
  return { ask };
}

describe('many reads in one question', () => {
  // Catches: a gathered part that is answered without the checks of its own route, which would show somebody else's trades.
  it('answers each part as its own route does, for the person who asks', async () => {
    const { ask } = service();
    const { body } = await ask([
      '/api/v1/venue/positions?owner=0xa',
      '/api/v1/venue/positions?owner=0xb',
      '/api/trade/trpc/protections.list',
    ]);
    expect(body.answers).toEqual([
      { status: 200, body: { of: ANA } },
      { status: 403, body: { intafacedCode: 'trade.venue_account_not_own' } },
      { status: 200, body: { result: { data: [] } } },
    ]);
  });

  it('is for somebody who signed in, not for a stranger, a key or a made-up name', async () => {
    const { ask } = service();
    const own = ['/api/v1/venue/positions?owner=0xa'];
    expect((await ask(own, {})).status).toBe(401);
    expect((await ask(own, as(ANA, { kid: 'k1', key_env: 'live' }))).status).toBe(403);
    expect((await ask(own, { ...as(BEN), 'x-intafaced-principal': as(ANA)['x-intafaced-principal'] })).status).toBe(401);
  });

  // Catches: the doors between services, which the edge never passes on, reached through a part's address.
  it('reaches only what a page may read', async () => {
    const { ask } = service();
    for (const address of [
      '/internal/everybody',
      '/api/v1/venue/../../../internal/everybody',
      '/api/v1/venue/%2e%2e/%2e%2e/%2e%2e/internal/everybody',
      '/api/trade/internal/everybody',
      '/api/trade/trpc/../internal/everybody',
      'http://127.0.0.1/api/v1/venue/positions',
      '/api/v1/orders',
      '/api/v1/venue/public-book/stream?symbol=BTC',
      `${TOGETHER_PATH}?ask=/api/v1/venue/positions`,
    ])
      expect((await ask([address])).status, address).toBe(400);
    expect((await ask([])).status).toBe(400);
    expect((await ask(Array(TOGETHER_MOST + 1).fill('/api/v1/venue/positions?owner=0xa'))).status).toBe(400);
  });

  it("doesn't wait for one slow part", async () => {
    const { ask } = service();
    const { body } = await ask(['/api/v1/venue/slow', '/api/v1/venue/positions?owner=0xa']);
    expect(body.answers).toEqual([null, { status: 200, body: { of: ANA } }]);
  });
});
