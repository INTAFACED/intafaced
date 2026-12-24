import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client';
import { DeskError } from '../desk/errors.js';
import { TradeError } from '../spot/types.js';
import { attachAlgoRestRoutes } from './algo-rest.js';
import { partial } from '@intafaced/service-kit/testing';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { installAgentKeyConfinement } from '../venue/agent-key-confinement.js';
import type { VenueAlgoOrders } from '../venue/venue-algo.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const EDGE_SECRET = 'algo-rest-test-edge-secret-0123456789';
const SESSION_ID = '22222222-2222-4222-8222-222222222222';
const OWNER = {
  sub: '11111111-1111-4111-8111-111111111111',
  userId: '11111111-1111-4111-8111-111111111111',
  sid: SESSION_ID,
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 60_000),
} as Principal;

function signedHeaders(p: Principal, region = 'DE'): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, region),
    'x-intafaced-region': region,
  };
}
let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function mount(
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
  attachAlgoRestRoutes(app, {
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
  function fakeVenue() {
    const calls: Array<[string, unknown[]]> = [];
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

  it('a create that names the venue account goes to our venue engine, with its region; its id is read, amended and cancelled there', async () => {
    const { venue, calls } = fakeVenue();
    await mount({ venueAlgo: venue });
    const body = { owner: OWNER_ADDR, kind: 'twap', symbol: 'BTC-USDC', side: 'buy', totalQty: '0.0012', clientAlgoId: 'v-1' };
    const made = await app.inject({ method: 'POST', url: '/api/v1/algo/orders', payload: body });
    expect(made.statusCode).toBe(200);
    expect(made.json()).toMatchObject({ id: VENUE_ID, state: 'live' });
    expect((await app.inject({ method: 'GET', url: `/api/v1/algo/orders/${VENUE_ID}` })).json()).toMatchObject({ id: VENUE_ID });
    const amended = await app.inject({ method: 'PATCH', url: `/api/v1/algo/orders/${VENUE_ID}`, payload: { totalQty: '0.0006' } });
    expect(amended.json()).toMatchObject({ totalQty: '0.0006' });
    const cancelled = await app.inject({ method: 'DELETE', url: `/api/v1/algo/orders/${VENUE_ID}` });
    expect(cancelled.json()).toMatchObject({ state: 'canceled' });
    expect(calls.map(([name]) => name)).toEqual(['create', 'get', 'amend', 'cancel']);
    expect(calls[0]![1]).toEqual([body, 'DE']);
    expect(calls[2]![1]).toEqual([VENUE_ID, { totalQty: parseAmount('0.0006') }]);
  });

  it('with the door off such a create refuses trade.user_venue_off; a confined agent key is refused on create, read, amend and cancel', async () => {
    await mount();
    const off = await app.inject({ method: 'POST', url: '/api/v1/algo/orders', payload: { owner: OWNER_ADDR, kind: 'twap' } });
    expect(off.statusCode).toBe(404);
    expect(off.json()).toMatchObject({ intafacedCode: 'trade.user_venue_off' });
    await app.close();
    const { venue, calls } = fakeVenue();
    const key = { ...OWNER, kid: '33333333-3333-4333-8333-333333333333' } as Principal;
    await mount({ venueAlgo: venue, confined: true, principal: key });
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
  });

  it('refuses an empty, unknown-field or non-decimal amend, a read-only key, a blocked region and an anonymous caller before the engine is asked', async () => {
    const { venue, calls } = fakeVenue();
    await mount({ venueAlgo: venue });
    const url = `/api/v1/algo/orders/${VENUE_ID}`;
    for (const payload of [{}, { limitPrice: '1' }, { totalQty: 3 }, { totalQty: '-1' }]) {
      const res = await app.inject({ method: 'PATCH', url, payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().code, JSON.stringify(payload)).toBe('InvalidOrder');
    }
    await app.close();
    await mount({ venueAlgo: venue, principal: { ...OWNER, scopes: ['trade:read'] } as Principal });
    for (const [method, payload] of [
      ['PATCH', { totalQty: '0.001' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'PermissionDenied', intafacedCode: 'scope.denied' });
    }
    await app.close();
    await mount({ venueAlgo: venue, allowed: false });
    expect((await app.inject({ method: 'POST', url: `/api/v1/algo/${VENUE_ID}/cancel` })).statusCode).toBe(403);
    await app.close();
    await mount({ venueAlgo: venue, principal: null });
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it("answers the engine's own refusal through the shared mapping with its data, and a missing order as 404", async () => {
    await mount({
      venueAlgo: partial<VenueAlgoOrders>({
        create: async () => {
          throw new TradeError('Bots need verification level full', 'trade.bots_verification_insufficient', { required: 'full' });
        },
        get: async () => {
          throw new DeskError('Algo order not found', 'trade.algo_report_not_found');
        },
      }),
    });
    const res = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: { owner: OWNER_ADDR, kind: 'twap' } });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.bots_verification_insufficient', data: { required: 'full' } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/algo/nope' })).statusCode).toBe(404);
  });

  it('PATCH /api/v1/algo/:id never amends: it names the door that does', async () => {
    const { venue, calls } = fakeVenue();
    await mount({ venueAlgo: venue });
    const res = await app.inject({ method: 'PATCH', url: `/api/v1/algo/${VENUE_ID}`, payload: { totalQty: '0.003' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.algo_params_immutable', data: { algoId: VENUE_ID } });
    expect(calls.map(([name]) => name)).toEqual(['get']);
  });
});
