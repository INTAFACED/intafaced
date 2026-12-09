import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import {
  createEdgeContext,
  encodePrincipal,
  mergeRouters,
  serviceAuthHeaders,
  serviceAuthHeadersForBody,
  signPrincipalHeader,
} from '@intafaced/contracts';
import { createSubscriptionRouter } from '../subscription-router.js';
import { PayError, type PayService } from '../payment-service.js';
import { MERCHANT_WATCH_METRICS_PATH, registerMerchantWatchMetricsRoutes } from '../agents/merchant-watch-metrics-routes.js';
import { registerSubscriptionCycleRoutes } from './internal-cycle-routes.js';
import type { SubscriptionService } from './subscription-service.js';

/**
 * REACHABILITY — the doctrine gate, for the recurring charge cycle.
 *
 * Every test here goes over the wire. `app.inject` with real headers, a real
 * `fastifyTRPCPlugin` registration, a real `createEdgeContext`. Nothing
 * constructs a router and calls a method on it, because that is the shape this
 * repository keeps getting burned by: svc-ledger's own suite records it — *"a
 * guard is worth exactly as much as the route that runs it. Test the mounted
 * path, not the one you edited."* — and the TWAP ADR counts *"six guards that
 * were correct in isolation and unreachable in place."*
 *
 * The subscription engine's entire defence against double-charging is guards. If
 * they are not reachable they are decoration.
 */

const EDGE_SECRET = 'a-pay-subscription-reachability-edge-secret-long';
const INTERNAL_SECRET = 'a-pay-subscription-reachability-internal-secret';
const USER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const MERCHANT = '55555555-5555-4555-8555-555555555555';
const MANDATE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SUB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-pay' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: ['pay:read', 'pay:write'],
    tier: 'full',
    mfa: true,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

/** Headers the EDGE really signed. Anything else is a caller's assertion. */
function signedHeaders(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

function subRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: SUB,
    mandateId: MANDATE,
    merchantId: MERCHANT,
    customerId: 'cust-1',
    nextRunAt: new Date('2026-01-01T00:00:00.000Z'),
    status: 'active' as const,
    cancelledAt: null,
    path: 'crypto_invoice',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    anchorAt: null,
    anchorOccurrence: 0,
    pausedAt: null,
    resumedAt: null,
    stalledAt: null,
    stallReason: null,
    ...overrides,
  };
}

/** The merchant surface, mounted at `/trpc` the way `index.ts` mounts it. */
async function mountTrpc(subs: Partial<Record<keyof SubscriptionService, unknown>>) {
  const pay = {
    getMerchant: async (id: string) => {
      if (id !== MERCHANT) throw new PayError('nf', 'pay.merchant_not_found');
      return { id: MERCHANT, userId: USER } as never;
    },
    getMerchantByUserId: async (userId: string) => (userId === USER ? ({ id: MERCHANT } as never) : null),
  } as unknown as PayService;

  const router = mergeRouters(createSubscriptionRouter(subs as SubscriptionService, pay, null));

  const app = Fastify({ logger: false });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });
  await app.ready();
  return app;
}

type WireBody = {
  result?: { data?: any };
  error?: { message?: string };
};

/** POST a tRPC mutation the way a client does, and hand back the parsed body. */
async function post(
  app: Awaited<ReturnType<typeof mountTrpc>>,
  path: string,
  input: Record<string, unknown>,
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const res = await app.inject({ method: 'POST', url: `/trpc/${path}`, headers, payload: input });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

// ── The merchant surface, over HTTP ─────────────────────────────────────────

describe('the subscription cycle surface is mounted and reachable', () => {
  // ── The mount boundary still holds on the new procedures ──────────────────

  it('a stranger cannot pause another merchant’s subscription', async () => {
    const pauseSubscription = vi.fn();
    const app = await mountTrpc({ getSubscription: async () => subRecord(), pauseSubscription });

    const { statusCode } = await post(
      app,
      'subscription.pause',
      { subscriptionId: SUB },
      signedHeaders(principal({ sub: STRANGER, userId: STRANGER })),
    );

    expect(statusCode).toBe(404);
    expect(pauseSubscription).not.toHaveBeenCalled();
    await app.close();
  });
});

// ── The runner's own route ──────────────────────────────────────────────────

describe('the cycle runner route is mounted and reachable', () => {
  async function mountRunner(subs: { runDueSubscriptions?: unknown; listCycles?: unknown }) {
    const app = Fastify({ logger: false });
    registerSubscriptionCycleRoutes(app, {
      internalSecret: INTERNAL_SECRET,
      subscriptions: subs as never,
    });
    await app.ready();
    return app;
  }

  function serviceHeaders(body: string = ''): Record<string, string> {
    return {
      ...(body === '' ? {} : { 'content-type': 'application/json' }),
      ...serviceAuthHeadersForBody('svc-cron', INTERNAL_SECRET, body),
    };
  }

  it('runs a pass for a caller with service credentials', async () => {
    const runDueSubscriptions = vi.fn(async () => ({ examined: 1, fired: 1, retried: 0, stalled: 0, outcomes: [] }));
    const app = await mountRunner({ runDueSubscriptions });

    const payload = JSON.stringify({ limit: 50 });
    const res = await app.inject({
      method: 'POST',
      url: '/internal/jobs/run-due-subscriptions',
      headers: serviceHeaders(payload),
      payload,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().fired).toBe(1);
    expect(runDueSubscriptions).toHaveBeenCalledWith({ limit: 50 });
    await app.close();
  });

  it('REFUSES omit — never invents a 50-row due pass; owner may pass 50', async () => {
    const runDueSubscriptions = vi.fn();
    const app = await mountRunner({ runDueSubscriptions });

    const payload = JSON.stringify({});
    const res = await app.inject({
      method: 'POST',
      url: '/internal/jobs/run-due-subscriptions',
      headers: serviceHeaders(payload),
      payload,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('pay.due_subscriptions_batch_limit_unset');
    expect(runDueSubscriptions).not.toHaveBeenCalled();
    await app.close();
  });

  /**
   * Fail-first mill: POST /internal/jobs/run-due-subscriptions is a mutate.
   * Compose INTERNAL_SERVICE_BODY_BIND stays accept-both; this door must not.
   * v1 HMAC (no body digest) is legal under accept-both and must 401 here.
   */
  it('401 for v1 HMAC without body digest on the due pass — even when bodyBind is accept-both', async () => {
    const runDueSubscriptions = vi.fn();
    const app = Fastify({ logger: false });
    registerSubscriptionCycleRoutes(app, {
      internalSecret: INTERNAL_SECRET,
      subscriptions: { runDueSubscriptions } as never,
      bodyBind: 'accept-both',
    });
    await app.ready();

    const payload = JSON.stringify({ limit: 50 });
    const res = await app.inject({
      method: 'POST',
      url: '/internal/jobs/run-due-subscriptions',
      headers: { 'content-type': 'application/json', ...serviceAuthHeaders('svc-cron', INTERNAL_SECRET) },
      payload,
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('pay.unauthenticated');
    expect(runDueSubscriptions).not.toHaveBeenCalled();
    await app.close();
  });

  it('401 when v2 HMAC is bound to a different body than the due-pass payload', async () => {
    const runDueSubscriptions = vi.fn();
    const app = await mountRunner({ runDueSubscriptions });
    const payload = JSON.stringify({ limit: 50 });
    const res = await app.inject({
      method: 'POST',
      url: '/internal/jobs/run-due-subscriptions',
      headers: serviceHeaders(JSON.stringify({ limit: 99 })),
      payload,
    });
    expect(res.statusCode).toBe(401);
    expect(runDueSubscriptions).not.toHaveBeenCalled();
    await app.close();
  });

  it('journal GET still accepts v1 HMAC under accept-both — GET stays env', async () => {
    const listCycles = vi.fn(async () => []);
    const app = Fastify({ logger: false });
    registerSubscriptionCycleRoutes(app, {
      internalSecret: INTERNAL_SECRET,
      subscriptions: { listCycles } as never,
      bodyBind: 'accept-both',
    });
    await app.ready();

    const res = await app.inject({
      method: 'GET',
      url: `/internal/subscriptions/${SUB}/cycles?limit=50`,
      headers: serviceAuthHeaders('svc-cron', INTERNAL_SECRET),
    });

    expect(res.statusCode).toBe(200);
    expect(listCycles).toHaveBeenCalledWith(SUB, { limit: 50 });
    await app.close();
  });

  /**
   * THE CLOCK IS NOT AN INPUT.
   *
   * A caller-supplied `now` on a charge cycle is a caller-supplied answer to
   * "which period is due" — i.e. a way to charge next year's twelve periods
   * today. The route accepts a `limit` and nothing else, and this asserts the
   * body cannot reach the engine's clock: the pass runs with no `now` at all.
   */
  it('ignores a caller-supplied clock — the body cannot name the period', async () => {
    const runDueSubscriptions = vi.fn(async () => ({ examined: 0, fired: 0, retried: 0, stalled: 0, outcomes: [] }));
    const app = await mountRunner({ runDueSubscriptions });

    const payload = JSON.stringify({ now: '2099-01-01T00:00:00.000Z', limit: 5 });
    const res = await app.inject({
      method: 'POST',
      url: '/internal/jobs/run-due-subscriptions',
      headers: serviceHeaders(payload),
      payload,
    });

    expect(res.statusCode).toBe(200);
    expect(runDueSubscriptions).toHaveBeenCalledWith({ limit: 5 });
    const firstCall = runDueSubscriptions.mock.calls[0] as [Record<string, unknown>] | undefined;
    expect(firstCall).toBeDefined();
    expect(firstCall![0]).not.toHaveProperty('now');
    await app.close();
  });

  it('refuses a nonsense limit rather than clamping it', async () => {
    const runDueSubscriptions = vi.fn();
    const app = await mountRunner({ runDueSubscriptions });

    for (const limit of [0, -1, 1.5, 10_000]) {
      const payload = JSON.stringify({ limit });
      const res = await app.inject({
        method: 'POST',
        url: '/internal/jobs/run-due-subscriptions',
        headers: serviceHeaders(payload),
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('pay.validation_failed');
    }
    expect(runDueSubscriptions).not.toHaveBeenCalled();
    await app.close();
  });
});

// ── The mount itself ───────────────────────────────────────────────────────

describe('the due pass and the journal read their body binding where they should', () => {
  /**
   * The booted service (boot.db.test.ts) proves index.ts mounts this registrar: its due pass refuses an omitted limit
   * with the registrar's own code. Here: which door follows the deployment's body-bind setting and which does not.
   */
  const SUB_ID = '99999999-9999-4999-8999-999999999999';
  async function mount(bodyBind?: 'accept-both' | 'require') {
    const runDueSubscriptions = vi.fn(async () => ({ examined: 0, fired: 0, retried: 0, stalled: 0, outcomes: [] }));
    const listCycles = vi.fn(async () => []);
    const app = Fastify({ logger: false });
    registerSubscriptionCycleRoutes(app, {
      internalSecret: INTERNAL_SECRET,
      subscriptions: { runDueSubscriptions, listCycles } as never,
      ...(bodyBind ? { bodyBind } : {}),
    });
    await app.ready();
    return { app, runDueSubscriptions, listCycles };
  }
  const v1 = () => serviceAuthHeaders('svc-cron', INTERNAL_SECRET);

  it('due-pass mutate hardcodes HMAC require; journal GET and merchant-watch GET stay env', async () => {
    const payload = JSON.stringify({ limit: 5 });
    for (const bodyBind of [undefined, 'accept-both', 'require'] as const) {
      const { app, runDueSubscriptions } = await mount(bodyBind);
      const due = await app.inject({
        method: 'POST',
        url: '/internal/jobs/run-due-subscriptions',
        headers: { 'content-type': 'application/json', ...v1() },
        payload,
      });
      expect(due.statusCode, `due pass, bodyBind ${bodyBind ?? 'default'}`).toBe(401);
      expect(runDueSubscriptions).not.toHaveBeenCalled();
      await app.close();
    }
    // The journal follows the setting: the default (accept-both) takes a v1 signature, require refuses it.
    for (const [bodyBind, status] of [
      [undefined, 200],
      ['accept-both', 200],
      ['require', 401],
    ] as const) {
      const { app } = await mount(bodyBind);
      const res = await app.inject({ method: 'GET', url: `/internal/subscriptions/${SUB_ID}/cycles?limit=5`, headers: v1() });
      expect(res.statusCode, `journal, bodyBind ${bodyBind ?? 'default'}`).toBe(status);
      await app.close();
    }
    // So does the merchant-watch read.
    for (const [bodyBind, refused] of [
      [undefined, false],
      ['accept-both', false],
      ['require', true],
    ] as const) {
      const app = Fastify({ logger: false });
      registerMerchantWatchMetricsRoutes(app, { internalSecret: INTERNAL_SECRET, ...(bodyBind ? { bodyBind } : {}) });
      await app.ready();
      const res = await app.inject({ method: 'GET', url: MERCHANT_WATCH_METRICS_PATH, headers: v1() });
      expect(res.statusCode === 401, `merchant watch, bodyBind ${bodyBind ?? 'default'}`).toBe(refused);
      await app.close();
    }
  });
});
