import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { attachAlgoRestRoutes, type AlgoRestPort } from './algo-rest.js';
import { partial } from '@intafaced/service-kit/testing';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { installAgentKeyConfinement } from '../venue/agent-key-confinement.js';
import type { VenueAlgoOrders } from '../venue/venue-algo.js';

const EDGE_SECRET = 'algo-rest-test-edge-secret-0123456789';
const SESSION_ID = '22222222-2222-4222-8222-222222222222';
const OWNER = {
  sub: '11111111-1111-4111-8111-111111111111',
  userId: '11111111-1111-4111-8111-111111111111',
  sid: SESSION_ID,
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 60_000),
} as Principal;

function signedHeaders(p: Principal, region = 'DE'): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, region),
    'x-intafaced-region': region,
  };
}

/** An algo port that records each call and answers what the test sets. */
function fakeAlgo(answers: Partial<Record<keyof AlgoRestPort, (...args: unknown[]) => unknown>> = {}) {
  const calls: Array<[string, unknown[]]> = [];
  const algo = new Proxy(
    {},
    {
      get:
        (_t, name: string) =>
        async (...args: unknown[]) => {
          calls.push([name, args.slice(1)]);
          const answer = answers[name as keyof AlgoRestPort];
          if (!answer) throw new Error(`unexpected call ${name}`);
          return answer(...args);
        },
    },
  ) as AlgoRestPort;
  return { algo, calls };
}

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function mount(
  algo: AlgoRestPort | undefined,
  opts: { allowed?: boolean; principal?: Principal | null; venueAlgo?: VenueAlgoOrders | null; confined?: boolean } = {},
) {
  app = Fastify();
  if (opts.confined !== undefined) {
    installAgentKeyConfinement(app, {
      edgeSecret: EDGE_SECRET,
      serviceName: 'svc-trade',
      confined: async () => opts.confined === true,
    });
  }
  attachAlgoRestRoutes(app, algo, {
    venueAlgo: opts.venueAlgo ?? null,
    regionOf: () => 'DE',
    requirePrincipal: (_req, reply) => {
      const principal = opts.principal === undefined ? OWNER : opts.principal;
      if (!principal) void reply.code(401).send({ code: 'AuthenticationError' });
      return principal;
    },
    requireTradeJurisdiction: (_req, reply) => {
      if (opts.allowed === false) void reply.code(403).send({ code: 'PermissionDenied', intafacedCode: 'access.region_blocked' });
      return opts.allowed !== false;
    },
  });
  await app.ready();
  return app;
}

describe('the algo order API on the person’s venue account (J-cex-spot-15 #6)', () => {
  const VENUE_ID = 'aaaaaaaa-0000-4000-8000-0000000000a1';
  const OWNER_ADDR = '0x00000000000000000000000000000000000000a6';
  /** A venue engine that records each call, holds one id, and answers it as the engine's view. */
  function fakeVenue() {
    const calls: Array<[string, unknown[]]> = [];
    // The fields these routes pass through, not a whole view: the route answers whatever the engine answers.
    const view = (over: Record<string, unknown> = {}) =>
      ({ id: VENUE_ID, kind: 'twap', state: 'live', status: 'active', ...over }) as never;
    const venue = partial<VenueAlgoOrders>({
      find: async (_p: Principal, id: string) => (id === VENUE_ID ? ({ id } as never) : null),
      create: async (_p: Principal, body: object, region?: string) => (calls.push(['create', [body, region]]), view()),
      get: async (_p: Principal, id: string) => (calls.push(['get', [id]]), view()),
      amend: async (_p: Principal, id: string, change: object) => (calls.push(['amend', [id, change]]), view({ totalQty: '0.0006' })),
      cancel: async (_p: Principal, id: string) => (calls.push(['cancel', [id]]), view({ status: 'cancelled', state: 'canceled' })),
    });
    return { venue, calls };
  }

  it('with the door off such a create refuses trade.user_venue_off; a confined agent key is refused on create, read, amend and cancel', async () => {
    const { algo, calls: book } = fakeAlgo();
    await mount(algo);
    const off = await app.inject({ method: 'POST', url: '/api/v1/algo/orders', payload: { owner: OWNER_ADDR, kind: 'twap' } });
    expect(off.statusCode).toBe(404);
    expect(off.json()).toMatchObject({ intafacedCode: 'trade.user_venue_off' });
    await app.close();
    const { venue, calls } = fakeVenue();
    const key = { ...OWNER, kid: '33333333-3333-4333-8333-333333333333' } as Principal;
    await mount(algo, { venueAlgo: venue, confined: true, principal: key });
    const headers = signedHeaders(key);
    for (const req of [
      { method: 'POST' as const, url: '/api/v1/algo/orders', payload: { owner: OWNER_ADDR, kind: 'twap' } },
      { method: 'GET' as const, url: `/api/v1/algo/orders/${VENUE_ID}` },
      { method: 'PATCH' as const, url: `/api/v1/algo/orders/${VENUE_ID}`, payload: { totalQty: '0.0006' } },
      { method: 'DELETE' as const, url: `/api/v1/algo/orders/${VENUE_ID}` },
      { method: 'POST' as const, url: `/api/v1/algo/${VENUE_ID}/cancel` },
    ]) {
      const res = await app.inject({ ...req, headers });
      expect(res.statusCode, `${req.method} ${req.url}`).toBe(403);
      expect(res.json(), `${req.method} ${req.url}`).toMatchObject({ code: 'PermissionDenied', intafacedCode: 'auth.scope_denied' });
    }
    expect(calls).toEqual([]);
    expect(book).toEqual([]);
  });
});
