import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client';
import { DeskError } from '../desk/errors.js';
import { TradeError } from '../spot/types.js';
import { attachAlgoRestRoutes, type AlgoRestPort } from './algo-rest.js';
import type { TwapParent } from './types.js';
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
const T0 = new Date('2026-10-31T00:00:00Z');

function parent(over: Partial<TwapParent> = {}): TwapParent {
  return {
    id: 'algo-1',
    symbol: 'BTC/USDT',
    side: 'buy',
    kind: 'twap',
    totalQty: parseAmount('0.002'),
    durationMs: 600_000,
    sliceIntervalMs: 60_000,
    limitPrice: parseAmount('50000'),
    status: 'active',
    slicesPlanned: 10,
    nextSliceIndex: 0,
    children: [],
    misses: [],
    haltReason: null,
    participationBps: null,
    createdAt: T0,
    startedAt: T0,
    nextDueAt: T0,
    projectedEndsAt: T0,
    scheduleStretchReason: null,
    triggerPrice: null,
    triggeredAt: null,
    ...over,
  } as TwapParent;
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

const TWAP = {
  symbol: 'BTC/USDT',
  side: 'buy',
  totalQty: '0.002',
  durationMs: 600_000,
  sliceIntervalMs: 60_000,
  limitPrice: '50000',
  clientAlgoId: 'J19-7',
};

describe('the algo order public API (CB-execution-08, J-copy-bots-otc-19 #7)', () => {
  it('places a TWAP through the web engine with its kind and client algo id, and answers the parent', async () => {
    const { algo, calls } = fakeAlgo({ createTwap: async () => parent() });
    await mount(algo);
    const res = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: { ...TWAP, kind: 'TWAP', triggerPrice: '70000' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'algo-1', kind: 'twap', totalQty: '0.002', limitPrice: '50000', status: 'active' });
    const [[name, [input]]] = calls as [[string, [Record<string, unknown>]]];
    expect(name).toBe('createTwap');
    expect(input).toMatchObject({ symbol: 'BTC/USDT', side: 'buy', kind: 'twap', clientAlgoId: 'J19-7', durationMs: 600_000 });
    expect(input.totalQty).toEqual(parseAmount('0.002'));
    expect(input.triggerPrice).toEqual(parseAmount('70000'));
  });

  it('refuses each kind no engine runs by name, and an unknown kind or a malformed body as invalid, before the engine is asked', async () => {
    const { algo, calls } = fakeAlgo();
    await mount(algo);
    for (const kind of ['trigger', 'oco', 'conditional', 'Trailing']) {
      const res = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: { ...TWAP, kind } });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({
        code: 'NotSupported',
        intafacedCode: 'trade.algo_kind_not_built',
        data: { kind: kind.toLowerCase() },
      });
    }
    const unknown = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: { ...TWAP, kind: 'iceberg' } });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({ code: 'InvalidOrder', intafacedCode: 'trade.validation_failed' });
    const malformed = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: { ...TWAP, totalQty: 2 } });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toMatchObject({ intafacedCode: 'trade.validation_failed' });
    for (const kind of [1, null]) {
      const odd = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: { ...TWAP, kind } });
      expect(odd.statusCode, String(kind)).toBe(400);
      expect(odd.json()).toMatchObject({ intafacedCode: 'trade.validation_failed' });
    }
    // A field the order does not take is refused, never dropped.
    const extra = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: { ...TWAP, stopPrice: '1' } });
    expect(extra.statusCode).toBe(400);
    expect(extra.json()).toMatchObject({ intafacedCode: 'trade.validation_failed' });
    expect(calls).toEqual([]);
  });

  it("refuses amend of the caller's own parent as immutable, and another person's as not found", async () => {
    const { algo, calls } = fakeAlgo({
      getAlgo: async (_p, id) => {
        if (id === 'algo-1') return parent();
        throw new TradeError('Algo order not found', 'trade.algo_not_found');
      },
    });
    await mount(algo);
    const own = await app.inject({ method: 'PATCH', url: '/api/v1/algo/algo-1', payload: { totalQty: '0.003' } });
    expect(own.statusCode).toBe(400);
    expect(own.json()).toMatchObject({ intafacedCode: 'trade.algo_params_immutable', data: { algoId: 'algo-1' } });
    const other = await app.inject({ method: 'PATCH', url: '/api/v1/algo/algo-9', payload: { totalQty: '0.003' } });
    expect(other.statusCode).toBe(404);
    expect(other.json()).toMatchObject({ intafacedCode: 'trade.algo_not_found' });
    expect(calls.map(([name]) => name)).toEqual(['getAlgo', 'getAlgo']);
  });

  it('reads one parent with its filled quantity, lists with the query, and cancels', async () => {
    const { algo, calls } = fakeAlgo({
      getAlgo: async () => parent(),
      algoProgress: async () => ({ filledQty: '0.001' }),
      algoList: async () => ({ rows: [], nextCursor: null }),
      cancelAlgo: async () => parent({ status: 'cancelled' }),
    });
    await mount(algo);
    const one = await app.inject({ method: 'GET', url: '/api/v1/algo/algo-1' });
    expect(one.json()).toMatchObject({ id: 'algo-1', filledQty: '0.001' });
    const list = await app.inject({ method: 'GET', url: '/api/v1/algo?status=active&limit=5' });
    expect(list.statusCode).toBe(200);
    const cancel = await app.inject({ method: 'POST', url: '/api/v1/algo/algo-1/cancel' });
    expect(cancel.json()).toMatchObject({ id: 'algo-1', status: 'cancelled' });
    expect(calls).toEqual([
      ['getAlgo', ['algo-1']],
      ['algoProgress', ['algo-1']],
      ['algoList', [{ status: 'active', limit: 5 }]],
      ['cancelAlgo', ['algo-1']],
    ]);
  });

  it('a key without trade:write is refused scope.denied, and a write from a region that may not trade is refused, with no engine call', async () => {
    const { algo, calls } = fakeAlgo();
    await mount(algo, { principal: { ...OWNER, scopes: ['trade:read'] } as Principal });
    const write = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: TWAP });
    expect(write.statusCode).toBe(403);
    expect(write.json()).toMatchObject({ code: 'PermissionDenied', intafacedCode: 'scope.denied' });
    await app.close();
    await mount(algo, { allowed: false });
    const blocked = await app.inject({ method: 'POST', url: '/api/v1/algo/algo-1/cancel' });
    expect(blocked.statusCode).toBe(403);
    await app.close();
    await mount(algo, { principal: null });
    expect((await app.inject({ method: 'GET', url: '/api/v1/algo' })).statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it("answers the engine's own refusal through the shared mapping, with its data", async () => {
    const { algo } = fakeAlgo({
      createTwap: async () => {
        throw new TradeError('Bots need verification level full', 'trade.bots_verification_insufficient', { required: 'full' });
      },
    });
    await mount(algo);
    const res = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: TWAP });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.bots_verification_insufficient', data: { required: 'full' } });
  });

  it('a client algo id that already names another kind is a conflict, not that order', async () => {
    const { algo } = fakeAlgo({ createTwap: async () => parent({ kind: 'twap' }) });
    await mount(algo);
    const res = await app.inject({ method: 'POST', url: '/api/v1/algo', payload: { ...TWAP, kind: 'vwap' } });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.client_order_id_conflict', data: { algoId: 'algo-1', kind: 'twap' } });
  });

  it("answers the list's own refusals as typed 400s and a missing parent as 404, never a 500", async () => {
    const { algo } = fakeAlgo({
      algoList: async () => {
        throw new DeskError('The algo list limit is not set', 'trade.algo_list_limit_unset');
      },
      getAlgo: async () => {
        throw new DeskError('Algo order not found', 'trade.algo_report_not_found');
      },
      algoProgress: async () => ({ filledQty: '0' }),
    });
    await mount(algo);
    const list = await app.inject({ method: 'GET', url: '/api/v1/algo' });
    expect(list.statusCode).toBe(400);
    expect(list.json()).toMatchObject({ code: 'BadRequest', intafacedCode: 'trade.algo_list_limit_unset' });
    const missing = await app.inject({ method: 'GET', url: '/api/v1/algo/nope' });
    expect(missing.statusCode).toBe(404);
  });

  it('with no algo engine mounted every door answers 503 trade.algo_unavailable', async () => {
    await mount(undefined);
    const res = await app.inject({ method: 'GET', url: '/api/v1/algo' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'ExchangeNotAvailable', intafacedCode: 'trade.algo_unavailable' });
  });
});

describe('the algo order API: create, amend, cancel and query with one state for every kind (SP-conditional-algo-04, J-cex-spot-15 #6)', () => {
  it('creates, reads, amends the quantity down and cancels, each answer with its filled quantity and state', async () => {
    const { algo, calls } = fakeAlgo({
      createTwap: async () => parent(),
      getAlgo: async () => parent({ totalQty: parseAmount('0.001') }),
      amendAlgo: async () => parent({ totalQty: parseAmount('0.001') }),
      cancelAlgo: async () => parent({ status: 'cancelled', totalQty: parseAmount('0.001') }),
      algoProgress: async () => ({ filledQty: '0' }),
    });
    await mount(algo);
    const made = await app.inject({ method: 'POST', url: '/api/v1/algo/orders', payload: { ...TWAP, kind: 'twap' } });
    expect(made.statusCode, made.body).toBe(200);
    expect(made.json()).toMatchObject({ id: 'algo-1', totalQty: '0.002', filledQty: '0', state: 'live' });
    const amended = await app.inject({ method: 'PATCH', url: '/api/v1/algo/orders/algo-1', payload: { totalQty: '0.001' } });
    expect(amended.statusCode, amended.body).toBe(200);
    expect(amended.json()).toMatchObject({ totalQty: '0.001', state: 'live' });
    const read = await app.inject({ method: 'GET', url: '/api/v1/algo/orders/algo-1' });
    expect(read.json()).toMatchObject({ id: 'algo-1', totalQty: '0.001', filledQty: '0', state: 'live' });
    const gone = await app.inject({ method: 'DELETE', url: '/api/v1/algo/orders/algo-1' });
    expect(gone.json()).toMatchObject({ status: 'cancelled', state: 'canceled' });
    expect(calls.map(([name]) => name)).toEqual([
      'createTwap',
      'algoProgress',
      'amendAlgo',
      'algoProgress',
      'getAlgo',
      'algoProgress',
      'cancelAlgo',
      'algoProgress',
    ]);
    expect(calls[2]).toEqual(['amendAlgo', ['algo-1', { totalQty: parseAmount('0.001') }]]);
  });

  it('answers a larger quantity by its code, and refuses an empty, unknown-field or non-decimal amend before the engine is asked', async () => {
    const { algo, calls } = fakeAlgo({
      amendAlgo: async () => {
        throw new TradeError('only goes down', 'trade.amend_qty_up');
      },
    });
    await mount(algo);
    const up = await app.inject({ method: 'PATCH', url: '/api/v1/algo/orders/algo-1', payload: { totalQty: '0.003' } });
    expect(up.statusCode).toBe(400);
    expect(up.json()).toMatchObject({ intafacedCode: 'trade.amend_qty_up' });
    for (const payload of [{}, { limitPrice: '1' }, { totalQty: 3 }, { totalQty: '-1' }]) {
      const res = await app.inject({ method: 'PATCH', url: '/api/v1/algo/orders/algo-1', payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().code, JSON.stringify(payload)).toBe('InvalidOrder');
    }
    expect(calls.map(([name]) => name)).toEqual(['amendAlgo']);
  });

  it('moves a trigger, and a read-only key may not amend or cancel', async () => {
    const { algo, calls } = fakeAlgo({
      amendAlgo: async () => parent({ triggerPrice: parseAmount('90') }),
      algoProgress: async () => ({ filledQty: '0' }),
    });
    await mount(algo);
    const moved = await app.inject({ method: 'PATCH', url: '/api/v1/algo/orders/algo-1', payload: { triggerPrice: '90' } });
    expect(moved.json()).toMatchObject({ triggerPrice: '90', state: 'live' });
    expect(calls[0]).toEqual(['amendAlgo', ['algo-1', { triggerPrice: parseAmount('90') }]]);
    await app.close();
    const readOnly = { ...OWNER, scopes: ['trade:read'] } as Principal;
    const second = fakeAlgo({});
    await mount(second.algo, { principal: readOnly });
    for (const [method, url] of [
      ['PATCH', '/api/v1/algo/orders/algo-1'],
      ['DELETE', '/api/v1/algo/orders/algo-1'],
    ] as const) {
      const res = await app.inject({ method, url, payload: method === 'PATCH' ? { totalQty: '0.001' } : undefined });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ intafacedCode: 'scope.denied' });
    }
    expect(second.calls).toEqual([]);
  });
});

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

  it('a create that names the venue account goes to our venue engine, with its region; its id is read, amended and cancelled there', async () => {
    const { algo, calls: book } = fakeAlgo();
    const { venue, calls } = fakeVenue();
    await mount(algo, { venueAlgo: venue });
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
    // Our own book was never asked.
    expect(book).toEqual([]);
  });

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
