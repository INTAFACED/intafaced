import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { router } from '@intafaced/contracts/trpc';
import { attachAlgoRestRoutes } from '../algo/algo-rest.js';
import { gridRouter } from '../grid/router.js';
import { attachLiveRunRoutes } from '../quant/live-run/rest.js';
import { attachRecurringRestRoutes } from '../recurring/recurring-rest.js';
import { recurringRouter } from '../recurring/router.js';
import { bootTrade } from '../__tests__/entry.js';
import { AGENT_ORDERS_PATH, attachAgentAccountRoutes } from './agent-account-rest.js';
import { InMemoryAgentConnectionStore } from './agent-connection-store.js';
import {
  AGENT_KEY_CHECK_UNAVAILABLE_CODE,
  AGENT_KEY_CONFINED_CODE,
  installAgentKeyConfinement,
  isConfinedAgentKey,
} from './agent-key-confinement.js';
import { autoTopUpRouter } from './auto-top-up-router.js';
import { dailyLossRouter } from './daily-loss-router.js';
import { attachOwnAgentTradingRoutes } from './own-agent-trading-rest.js';
import { profitLockRouter } from './profit-lock-router.js';
import { attachProtectionRoutes } from './protections-rest.js';
import { attachSpotConditionalRoutes } from './spot-conditionals-rest.js';
import { attachUserVenueRoutes, type UserVenueRestDeps } from './user-venue-rest.js';

// J-agents-21 #9: one default-deny gate for REST and tRPC. An API key that is or was ever connected to an agent
// account may call only the assistant's own order route (POST /api/v1/venue/agent/orders). Every other REST route and
// every /trpc procedure refuses 403 `auth.scope_denied` before reaching a handler. A key never connected, and the
// person's own session, go on as before.

const EDGE_SECRET = 'agent-key-confined-test-edge-secret-0123456789';
const BOOT_EDGE_SECRET = 'test-only-edge-principal-secret-0123456789';
const USER = '11111111-1111-4111-8111-1111111111d1';
const SESSION_ID = '44444444-4444-4444-8444-4444444444d4';
const KEY = '22222222-2222-4222-8222-2222222222d2';
const OTHER_KEY = '22222222-2222-4222-8222-2222222222e9';
const ACCOUNT = '33333333-3333-4333-8333-3333333333d3';
const OWNER = '0x00000000000000000000000000000000000000a1';

const session = {
  sub: USER,
  userId: USER,
  sid: SESSION_ID,
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const apiKey = (kid = KEY) => ({ ...session, kid }) as Principal;

function signedHeaders(p: Principal, secret = EDGE_SECRET, region = 'DE'): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, secret, region),
    'x-intafaced-region': region,
  };
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function recorder(name: string, calls: string[], answer: unknown = {}) {
  return new Proxy(
    {},
    {
      get: (_target, prop: string) => async () => {
        calls.push(`${name}.${prop}`);
        return answer;
      },
    },
  );
}

async function mount(confined: (p: Principal) => Promise<boolean>) {
  app = Fastify();
  const calls: string[] = [];
  const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-trade' });

  installAgentKeyConfinement(app, {
    edgeSecret: EDGE_SECRET,
    serviceName: 'svc-trade',
    confined,
  });

  const requirePrincipal: UserVenueRestDeps['requirePrincipal'] = (req, reply) => {
    const p = edgeContext({ headers: req.headers as Record<string, string | string[] | undefined>, id: req.id }).principal;
    if (!p) {
      void reply.code(401).send({ code: 'AuthenticationError' });
      return null;
    }
    return p;
  };
  const deps: UserVenueRestDeps = { requirePrincipal, requireTradeJurisdiction: () => true };

  attachUserVenueRoutes(app, null, deps);
  attachAgentAccountRoutes(app, null, deps, null);
  attachOwnAgentTradingRoutes(app, null, deps);
  attachProtectionRoutes(app, null, deps);
  attachSpotConditionalRoutes(app, null, deps);
  attachLiveRunRoutes(app, null, { ...deps, regionOf: () => 'DE' });
  attachRecurringRestRoutes(
    app,
    recorder('recurring', calls, { ruleId: 'rule-1', clientRequestId: 'c-1', status: 'active', slots: [] }) as never,
    { ...deps, regionOf: () => 'DE' },
  );
  attachAlgoRestRoutes(app, recorder('algo', calls) as never, {
    ...deps,
    regionOf: () => 'DE',
    venueAlgo: {
      find: async () => {
        calls.push('venueAlgo.find');
        return { id: 'twap-1' };
      },
      create: async () => {
        calls.push('venueAlgo.create');
        return { id: 'twap-1', state: 'live' };
      },
      get: async () => {
        calls.push('venueAlgo.get');
        return { id: 'twap-1', state: 'live' };
      },
      amend: async () => {
        calls.push('venueAlgo.amend');
        return { id: 'twap-1', state: 'live' };
      },
      cancel: async () => {
        calls.push('venueAlgo.cancel');
        return { id: 'twap-1', state: 'canceled' };
      },
    } as never,
  });

  const trpcRouter = router({
    bots: router({
      recurring: recurringRouter(recorder('trpc.recurring', calls) as never),
      grid: gridRouter(recorder('trpc.grid', calls) as never, recorder('trpc.venueGrid', calls) as never),
    }),
    autoTopUp: autoTopUpRouter(recorder('trpc.autoTopUp', calls) as never),
    dailyLoss: dailyLossRouter(recorder('trpc.dailyLoss', calls) as never),
    profitLock: profitLockRouter(recorder('trpc.profitLock', calls) as never),
  });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: trpcRouter,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof trpcRouter>['trpcOptions'],
  });
  await app.ready();
  return { app, calls };
}

/** Every route a confined agent key must never reach: venue, recurring, algo/TWAP, live-runs, tRPC, and unmatched paths. */
const REFUSED_REQUESTS = [
  // Move money & withdraw.
  { method: 'POST' as const, url: `/api/v1/venue/agent-accounts/${ACCOUNT}/withdraw`, payload: { moveId: ACCOUNT, amount: '1' } },
  { method: 'POST' as const, url: `/api/v1/venue/agent-accounts/${ACCOUNT}/fund`, payload: { moveId: ACCOUNT, amount: '1' } },
  {
    method: 'POST' as const,
    url: '/api/v1/venue/prepare',
    payload: { owner: OWNER, signer: { role: 'agent', address: OWNER }, intent: { kind: 'withdraw', asset: 'USDC', amount: '1' } },
  },
  // Read/act on the main venue account.
  { method: 'GET' as const, url: `/api/v1/venue/balances?owner=${OWNER}` },
  { method: 'GET' as const, url: `/api/v1/venue/positions?owner=${OWNER}` },
  { method: 'GET' as const, url: '/api/v1/venue/status' },
  { method: 'GET' as const, url: '/api/v1/venue/gated-list' },
  { method: 'GET' as const, url: '/api/v1/venue/agent-accounts' },
  { method: 'POST' as const, url: '/api/v1/venue/submit', payload: { actionKey: 'order:x:1', signature: {} } },
  // Protections & conditional spot orders.
  { method: 'GET' as const, url: `/api/v1/venue/protections?owner=${OWNER}` },
  { method: 'POST' as const, url: '/api/v1/venue/protections', payload: { owner: OWNER } },
  { method: 'POST' as const, url: '/api/v1/venue/protections/breakeven', payload: { owner: OWNER } },
  { method: 'POST' as const, url: '/api/v1/venue/protections/move', payload: { owner: OWNER } },
  { method: 'POST' as const, url: '/api/v1/venue/protection-agent/prepare', payload: { owner: OWNER } },
  { method: 'POST' as const, url: '/api/v1/venue/protection-agent/revoke', payload: { owner: OWNER } },
  { method: 'GET' as const, url: `/api/v1/venue/spot-orders?owner=${OWNER}` },
  { method: 'POST' as const, url: '/api/v1/venue/spot-orders', payload: { owner: OWNER } },
  { method: 'DELETE' as const, url: `/api/v1/venue/spot-orders/${ACCOUNT}` },
  { method: 'POST' as const, url: '/api/v1/venue/spot-agent/prepare', payload: { owner: OWNER } },
  { method: 'POST' as const, url: '/api/v1/venue/spot-agent/revoke', payload: { owner: OWNER } },
  // Live runs & own agents.
  { method: 'GET' as const, url: '/api/v1/quant/live-runs' },
  { method: 'GET' as const, url: `/api/v1/venue/own-agents/${ACCOUNT}/orders` },
  // Recurring buys REST (all routes).
  { method: 'GET' as const, url: '/api/v1/recurring' },
  { method: 'GET' as const, url: '/api/v1/recurring/rule-1' },
  { method: 'GET' as const, url: '/api/v1/recurring/rule-1/runs' },
  {
    method: 'POST' as const,
    url: '/api/v1/recurring',
    payload: {
      clientId: 'rec-1',
      owner: OWNER,
      basket: [{ symbol: 'BTC-USDC', weightPct: '100' }],
      amount: '10',
      frequency: 'daily',
      maxInvestment: '30',
    },
  },
  { method: 'PATCH' as const, url: '/api/v1/recurring/rule-1', payload: { amount: '20' } },
  { method: 'POST' as const, url: '/api/v1/recurring/rule-1/top-up', payload: { clientId: 'top-1', amount: '5' } },
  { method: 'POST' as const, url: '/api/v1/recurring/rule-1/stop' },
  // Venue TWAP / algo REST (create, read, amend, cancel).
  { method: 'POST' as const, url: '/api/v1/algo', payload: { owner: OWNER, kind: 'twap' } },
  { method: 'POST' as const, url: '/api/v1/algo/orders', payload: { owner: OWNER, kind: 'twap' } },
  { method: 'GET' as const, url: '/api/v1/algo?limit=10' },
  { method: 'GET' as const, url: '/api/v1/algo/twap-1' },
  { method: 'PATCH' as const, url: '/api/v1/algo/twap-1' },
  { method: 'POST' as const, url: '/api/v1/algo/twap-1/cancel' },
  { method: 'GET' as const, url: '/api/v1/algo/orders/twap-1' },
  { method: 'PATCH' as const, url: '/api/v1/algo/orders/twap-1', payload: { totalQty: '0.5' } },
  { method: 'DELETE' as const, url: '/api/v1/algo/orders/twap-1' },
  // tRPC writes and reads (single and batched).
  {
    method: 'POST' as const,
    url: '/trpc/bots.recurring.create',
    payload: {
      clientRequestId: 'rec-trpc-1',
      funding: 'venue',
      owner: OWNER,
      basket: [{ symbol: 'BTC-USDC', weightPct: '100' }],
      amount: '10',
      frequency: 'daily',
      maxInvestment: '30',
    },
  },
  { method: 'GET' as const, url: '/trpc/bots.recurring.list' },
  { method: 'POST' as const, url: '/trpc/bots.grid.create', payload: {} },
  { method: 'POST' as const, url: '/trpc/autoTopUp.set', payload: { owner: OWNER, symbol: 'BTC-PERP' } },
  { method: 'POST' as const, url: '/trpc/dailyLoss.set', payload: { owner: OWNER, amount: '50' } },
  { method: 'POST' as const, url: '/trpc/profitLock.set', payload: { owner: OWNER, address: OWNER } },
  { method: 'GET' as const, url: '/trpc/bots.recurring.list,bots.grid.list?batch=1' },
  // Default-deny: wrong method on assistant path and unknown routes.
  { method: 'GET' as const, url: AGENT_ORDERS_PATH },
  { method: 'POST' as const, url: '/api/v1/not-a-real-route', payload: {} },
] as const;

describe('single default-deny confinement gate for REST and tRPC (J-agents-21 #9)', () => {
  it('refuses auth.scope_denied on every REST route and tRPC procedure except POST /api/v1/venue/agent/orders, before any handler runs', async () => {
    const connections = new InMemoryAgentConnectionStore();
    await connections.connectOnce({ keyId: KEY, userId: USER, accountId: ACCOUNT, createdAt: new Date(), endedAt: null });
    const asked: Principal[] = [];
    const { app: server, calls } = await mount(async (p) => {
      asked.push(p);
      return isConfinedAgentKey(connections, p);
    });
    const headers = signedHeaders(apiKey(KEY));

    for (const r of REFUSED_REQUESTS) {
      const res = await server.inject({ ...r, headers });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(403);
      expect(res.json(), `${r.method} ${r.url}`).toMatchObject({
        code: 'PermissionDenied',
        intafacedCode: AGENT_KEY_CONFINED_CODE,
      });
    }
    expect(asked.length).toBe(REFUSED_REQUESTS.length);
    expect(calls).toEqual([]);

    // The assistant's own route (with or without query string) goes through to the handler (door off here).
    for (const url of [AGENT_ORDERS_PATH, `${AGENT_ORDERS_PATH}?source=mcp`]) {
      const own = await server.inject({ method: 'POST', url, headers, payload: {} });
      expect(own.statusCode, url).toBe(404);
      expect(own.json(), url).toMatchObject({ intafacedCode: 'trade.user_venue_off' });
    }
  });

  it('keeps a key confined on REST and tRPC after its connection ends (revoke or support freeze)', async () => {
    const connections = new InMemoryAgentConnectionStore();
    await connections.connectOnce({
      keyId: KEY,
      userId: USER,
      accountId: ACCOUNT,
      createdAt: new Date('2026-11-11T10:00:00Z'),
      endedAt: null,
    });
    await connections.end(KEY, new Date('2026-11-11T11:00:00Z'));
    expect(await connections.active(KEY)).toBeNull();

    const { app: server, calls } = await mount((p) => isConfinedAgentKey(connections, p));
    const headers = signedHeaders(apiKey(KEY));

    for (const r of [
      {
        method: 'POST' as const,
        url: '/api/v1/recurring',
        payload: { clientId: 'rec-2', owner: OWNER, basket: [{ symbol: 'BTC-USDC' }], amount: '10', frequency: 'daily' },
      },
      { method: 'PATCH' as const, url: '/api/v1/algo/orders/twap-1', payload: { totalQty: '0.5' } },
      { method: 'DELETE' as const, url: '/api/v1/algo/orders/twap-1' },
      { method: 'GET' as const, url: `/api/v1/venue/balances?owner=${OWNER}` },
      { method: 'POST' as const, url: '/trpc/bots.recurring.create', payload: {} },
      { method: 'POST' as const, url: '/trpc/dailyLoss.set', payload: {} },
    ]) {
      const res = await server.inject({ ...r, headers });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(403);
      expect(res.json(), `${r.method} ${r.url}`).toMatchObject({
        code: 'PermissionDenied',
        intafacedCode: AGENT_KEY_CONFINED_CODE,
      });
    }
    expect(calls).toEqual([]);
  });

  it('admits an unconfined API key and a person session on REST and tRPC; a session never queries the connection store', async () => {
    const connections = new InMemoryAgentConnectionStore();
    await connections.connectOnce({ keyId: KEY, userId: USER, accountId: ACCOUNT, createdAt: new Date(), endedAt: null });
    let asked = 0;
    const { app: server, calls } = await mount(async (p) => {
      asked += 1;
      return isConfinedAgentKey(connections, p);
    });

    const unconfinedHeaders = signedHeaders(apiKey(OTHER_KEY));
    const recRes = await server.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      headers: unconfinedHeaders,
      payload: {
        clientId: 'rec-unconfined',
        owner: OWNER,
        basket: [{ symbol: 'BTC-USDC', weightPct: '100' }],
        amount: '10',
        frequency: 'daily',
        maxInvestment: '30',
      },
    });
    expect(recRes.statusCode).toBe(200);
    expect(calls).toContain('recurring.create');

    const algoAmend = await server.inject({
      method: 'PATCH',
      url: '/api/v1/algo/orders/twap-1',
      headers: unconfinedHeaders,
      payload: { totalQty: '0.5' },
    });
    expect(algoAmend.statusCode).toBe(200);
    expect(calls).toContain('venueAlgo.amend');

    const beforeSession = asked;
    const sessionHeaders = signedHeaders(session);
    const bal = await server.inject({ method: 'GET', url: `/api/v1/venue/balances?owner=${OWNER}`, headers: sessionHeaders });
    expect(bal.json().intafacedCode).toBe('trade.user_venue_off');
    const trpcList = await server.inject({ method: 'GET', url: '/trpc/bots.recurring.list', headers: sessionHeaders });
    expect(trpcList.statusCode).not.toBe(403);
    expect(asked).toBe(beforeSession);
  });

  it('fails closed (503 + retry-after) on both REST and tRPC when the connection store cannot be read', async () => {
    const { app: server, calls } = await mount(async () => {
      throw new Error('TEST: the connection store is down');
    });
    const headers = signedHeaders(apiKey(KEY));

    for (const r of [
      { method: 'GET' as const, url: `/api/v1/venue/balances?owner=${OWNER}` },
      { method: 'POST' as const, url: '/api/v1/recurring', payload: {} },
      { method: 'PATCH' as const, url: '/api/v1/algo/orders/twap-1', payload: { totalQty: '0.5' } },
      { method: 'POST' as const, url: '/trpc/bots.recurring.create', payload: {} },
    ]) {
      const res = await server.inject({ ...r, headers });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(503);
      expect(res.headers['retry-after'], `${r.method} ${r.url}`).toBe('1');
      expect(res.json(), `${r.method} ${r.url}`).toMatchObject({ intafacedCode: AGENT_KEY_CHECK_UNAVAILABLE_CODE });
    }
    expect(calls).toEqual([]);
  });

  it('is wired in the real svc-trade entry (index.ts) for both REST and tRPC, even for an ended connection', async () => {
    const endedRow = {
      key_id: KEY,
      user_id: USER,
      account_id: ACCOUNT,
      created_at: new Date('2026-11-11T10:00:00Z'),
      ended_at: new Date('2026-11-11T11:00:00Z'),
    };
    const booted = await bootTrade(
      { APP_ENV: 'test', LOG_LEVEL: 'fatal' },
      {
        onQuery: (text) => (text.includes('trade.user_venue_agent_connections') ? [endedRow] : undefined),
      },
    );
    try {
      const headers = { ...signedHeaders(apiKey(KEY), BOOT_EDGE_SECRET), 'content-type': 'application/json' };
      for (const [method, path, body] of [
        [
          'POST',
          '/api/v1/recurring',
          JSON.stringify({ clientId: 'c1', owner: OWNER, basket: [{ symbol: 'BTC-USDC' }], amount: '10', frequency: 'daily' }),
        ],
        ['PATCH', '/api/v1/algo/orders/twap-1', JSON.stringify({ totalQty: '0.5' })],
        ['DELETE', '/api/v1/algo/orders/twap-1', undefined],
        ['GET', `/api/v1/venue/balances?owner=${OWNER}`, undefined],
        ['POST', '/trpc/bots.recurring.create', JSON.stringify({})],
        ['POST', '/trpc/dailyLoss.set', JSON.stringify({})],
      ] as const) {
        const res = await booted.request(path, { method, headers, ...(body === undefined ? {} : { body }) });
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(await res.json(), `${method} ${path}`).toMatchObject({
          code: 'PermissionDenied',
          intafacedCode: AGENT_KEY_CONFINED_CODE,
        });
      }
      // The assistant's own route still passes confinement (door is off in this boot -> 404 trade.user_venue_off).
      const own = await booted.request(AGENT_ORDERS_PATH, { method: 'POST', headers, body: JSON.stringify({}) });
      expect(own.status).toBe(404);
      expect(await own.json()).toMatchObject({ intafacedCode: 'trade.user_venue_off' });
    } finally {
      await booted.close();
    }
  }, 120_000);
});
