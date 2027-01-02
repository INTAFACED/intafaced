// Control-plane, ledger lookup, rate-limit door, and CORS caller proofs (`project-state decision PR #5314`).
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AuthError,
  SCOPES,
  SESSION_SCOPES,
  expandScopes,
  issueAccessToken,
  type Principal,
  type Scope,
  type TokenConfig,
} from '@intafaced/auth';
import { createAdminApi, type LedgerOperatorCall } from './admin-api.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes, registerKillSwitchGuard } from './control-plane.js';
import { edgeOriginAllowlist, registerCors } from './cors.js';
import { KillSwitchState } from './kill-switch.js';
import { KeyBuckets } from './rate-bucket.js';
import { registerRateLimitsDoor } from './rate-limits-door.js';
import { EXPOSED_RESPONSE_HEADERS } from './reply-envelope.js';

vi.stubEnv('APP_ENV', 'test');

const TOKENS: TokenConfig = {
  secret: 'test-only-signing-secret-at-least-32-characters-long',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const API_KEY_ID = '55555555-5555-4555-8555-555555555555';
const ORIGIN = 'https://app.example.test';
const DISALLOWED_ORIGIN = 'https://evil.example.test';

const RAW_API_KEY = 'Bearer ifc_placeholder_key_for_callers_test';
const INVALID_TOKEN = 'Bearer not.a.token';

async function sessionBearer(scopes: readonly Scope[], mfa = true): Promise<string> {
  const { token } = await issueAccessToken({ userId: USER, sessionId: SESSION, scopes, tier: 'institutional', mfa }, TOKENS);
  return `Bearer ${token}`;
}

async function apiKeyBearer(scopes: readonly Scope[], mfa = true): Promise<string> {
  const { token } = await issueAccessToken(
    { userId: USER, sessionId: SESSION, apiKeyId: API_KEY_ID, scopes, tier: 'institutional', mfa },
    TOKENS,
  );
  return `Bearer ${token}`;
}

async function liveSessionOnly(principal: Principal): Promise<void> {
  if (principal.kid || principal.sub_account) {
    throw new AuthError('Operator session is not live', 'token.invalid');
  }
}

type AdminGate = 'module' | 'treasury' | 'books' | 'controlRead' | 'lookup';

const GATE_RULES: Record<
  AdminGate,
  {
    readonly allowedScopes: readonly Scope[];
    readonly mfaRequiredScopes: readonly Scope[];
  }
> = {
  module: { allowedScopes: ['admin:write'], mfaRequiredScopes: ['admin:write'] },
  treasury: { allowedScopes: ['admin:treasury'], mfaRequiredScopes: ['admin:treasury'] },
  books: { allowedScopes: ['admin:treasury', 'ledger:ops'], mfaRequiredScopes: ['admin:treasury', 'ledger:ops'] },
  controlRead: { allowedScopes: ['admin:treasury', 'admin:compliance'], mfaRequiredScopes: ['admin:treasury'] },
  lookup: { allowedScopes: ['admin:read'], mfaRequiredScopes: ['admin:read'] },
};

function deniedScopes(gate: AdminGate): Scope[] {
  const allowed = GATE_RULES[gate].allowedScopes;
  return SCOPES.filter((held) => {
    const expanded = expandScopes([held]);
    return !allowed.some((required) => expanded.has(required));
  });
}

interface AdminDoor {
  readonly route: string;
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly gate: AdminGate;
  readonly payload?: Record<string, unknown>;
  readonly expectedLedgerPath?: string;
  readonly expectedPrivilegedStatus: number;
}

const ADMIN_DOORS: readonly AdminDoor[] = [
  { route: 'GET /admin/status', method: 'GET', url: '/admin/status', gate: 'module', expectedPrivilegedStatus: 200 },
  { route: 'GET /admin/compliance/queue', method: 'GET', url: '/admin/compliance/queue', gate: 'module', expectedPrivilegedStatus: 200 },
  {
    route: 'POST /admin/compliance/queue/open',
    method: 'POST',
    url: '/admin/compliance/queue/open',
    gate: 'module',
    payload: { id: 'case-callers-1', kind: 'manual', subjectId: USER },
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'POST /admin/compliance/queue/disposition',
    method: 'POST',
    url: '/admin/compliance/queue/disposition',
    gate: 'module',
    payload: {
      itemId: 'case-preopened',
      status: 'cleared',
      reason: 'caller proof verified disposition',
      approvalId: 'appr-1',
      operationId: 'op-1',
    },
    expectedPrivilegedStatus: 200,
  },
  { route: 'GET /admin/kill-switches', method: 'GET', url: '/admin/kill-switches', gate: 'module', expectedPrivilegedStatus: 200 },
  {
    route: 'POST /admin/kill-switches',
    method: 'POST',
    url: '/admin/kill-switches',
    gate: 'module',
    payload: {
      module: 'trade',
      disabled: true,
      reason: 'caller proof halt for trade module',
      approvalId: 'appr-1',
      operationId: 'op-1',
    },
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'GET /admin/ledger/freeze',
    method: 'GET',
    url: '/admin/ledger/freeze',
    gate: 'books',
    expectedLedgerPath: '/operator/freeze',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'POST /admin/ledger/:action',
    method: 'POST',
    url: '/admin/ledger/freeze',
    gate: 'books',
    payload: { reason: 'caller proof halt ledger posting', approvalId: 'appr-1', operationId: 'op-1' },
    expectedLedgerPath: '/operator/freeze',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'POST /admin/ledger/:action',
    method: 'POST',
    url: '/admin/ledger/unfreeze',
    gate: 'books',
    payload: { approvalId: 'appr-1', operationId: 'op-1' },
    expectedLedgerPath: '/operator/unfreeze',
    expectedPrivilegedStatus: 200,
  },
  { route: 'GET /admin/ledger/reconcile', method: 'GET', url: '/admin/ledger/reconcile', gate: 'treasury', expectedPrivilegedStatus: 404 },
  {
    route: 'POST /admin/ledger/reconcile',
    method: 'POST',
    url: '/admin/ledger/reconcile',
    gate: 'treasury',
    payload: { approvalId: 'appr-1', operationId: 'op-1' },
    expectedLedgerPath: '/operator/reconcile',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'GET /admin/ledger/reconciliation/controls',
    method: 'GET',
    url: '/admin/ledger/reconciliation/controls',
    gate: 'controlRead',
    expectedLedgerPath: '/operator/reconciliation/controls',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'POST /admin/ledger/reconciliation/controls/runs',
    method: 'POST',
    url: '/admin/ledger/reconciliation/controls/runs',
    gate: 'controlRead',
    payload: { controlId: ID },
    expectedLedgerPath: '/operator/reconciliation/controls/runs',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'POST /admin/ledger/reconciliation/controls',
    method: 'POST',
    url: '/admin/ledger/reconciliation/controls',
    gate: 'treasury',
    payload: { template: 'threshold', accountSet: { mode: 'query', assetId: 'USDT' }, reason: 'define reconciliation control proof' },
    expectedLedgerPath: '/operator/reconciliation/controls',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'POST /admin/ledger/reconciliation/controls/update',
    method: 'POST',
    url: '/admin/ledger/reconciliation/controls/update',
    gate: 'treasury',
    payload: { controlId: ID, explanation: 'caller proof update', reason: 'update reconciliation control proof' },
    expectedLedgerPath: '/operator/reconciliation/controls/update',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'POST /admin/ledger/reconciliation/controls/run',
    method: 'POST',
    url: '/admin/ledger/reconciliation/controls/run',
    gate: 'treasury',
    payload: { controlId: ID, reason: 'run reconciliation control proof', approvalId: 'appr-1', operationId: 'op-1' },
    expectedLedgerPath: '/operator/reconciliation/controls/run',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'GET /admin/ledger/transactions/:txId',
    method: 'GET',
    url: `/admin/ledger/transactions/${ID}`,
    gate: 'lookup',
    expectedLedgerPath: `/operator/transactions/${ID}`,
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'GET /admin/ledger/trace',
    method: 'GET',
    url: '/admin/ledger/trace?businessKey=deposit:test:1',
    gate: 'lookup',
    expectedLedgerPath: '/operator/trace?businessKey=deposit%3Atest%3A1',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'GET /admin/ledger/transactions',
    method: 'GET',
    url: '/admin/ledger/transactions',
    gate: 'lookup',
    expectedLedgerPath: '/operator/transactions',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'GET /admin/ledger/accounts',
    method: 'GET',
    url: '/admin/ledger/accounts',
    gate: 'lookup',
    expectedLedgerPath: '/operator/accounts',
    expectedPrivilegedStatus: 200,
  },
  {
    route: 'GET /admin/ledger/stats',
    method: 'GET',
    url: '/admin/ledger/stats',
    gate: 'lookup',
    expectedLedgerPath: '/operator/stats',
    expectedPrivilegedStatus: 200,
  },
];

const LOOKUP_DOORS = ADMIN_DOORS.filter((door) => door.gate === 'lookup');

interface LedgerSeen {
  readonly path: string;
  readonly method: 'GET' | 'POST';
  readonly bearer: string;
}

const openApps: Array<{ close(): Promise<void> }> = [];

afterEach(async () => {
  while (openApps.length > 0) {
    const app = openApps.pop();
    if (app) await app.close();
  }
});

async function buildAdminApp(opts: { readonly ledgerConfigured?: boolean } = {}) {
  const app = Fastify({ logger: false });
  const mounted: string[] = [];
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) {
      if (method !== 'HEAD') mounted.push(`${method} ${route.url}`);
    }
  });

  const seen: LedgerSeen[] = [];
  const ledger: LedgerOperatorCall | null =
    opts.ledgerConfigured === false
      ? null
      : async (path, method, bearerHeader) => {
          seen.push({ path, method, bearer: bearerHeader });
          return { status: 200, body: { ok: true, path } };
        };

  const state = new KillSwitchState();
  const admin = createAdminApi(state, {
    tokens: TOKENS,
    ledger,
    sessionLive: liveSessionOnly,
    approvals: stubApprovalConsumer(APPROVER),
  });
  admin.openComplianceCase({
    id: 'case-preopened',
    kind: 'manual',
    subjectId: USER,
    openedAt: '2026-12-25T00:00:00.000Z',
  });

  registerAdminRoutes(app, admin);
  await app.ready();
  openApps.push(app);
  return { app, state, admin, seen, mounted };
}

function sendDoor(app: Awaited<ReturnType<typeof buildAdminApp>>['app'], door: AdminDoor, headers: Record<string, string>) {
  return app.inject({
    method: door.method,
    url: door.url,
    headers,
    ...(door.payload !== undefined ? { payload: door.payload } : {}),
  });
}

describe('svc-edge mounted admin routes inventory', () => {
  it('every route registered by registerAdminRoutes has its caller policy pinned in ADMIN_DOORS', async () => {
    const { mounted } = await buildAdminApp();
    expect(mounted.sort()).toEqual(Array.from(new Set(ADMIN_DOORS.map((door) => door.route))).sort());
  });
});

describe('svc-edge control-plane and lookup caller matrix', () => {
  it.each(ADMIN_DOORS)('$method $url refuses anonymous, invalid-token, API-key, unscoped, and wrong-scope callers', async (door) => {
    const { app, state, admin, seen } = await buildAdminApp();
    const refusals: ReadonlyArray<readonly [string, Record<string, string>, number, string]> = [
      ['anonymous', {}, 401, 'token.invalid'],
      ['invalid-token', { authorization: INVALID_TOKEN }, 401, 'token.invalid'],
      ['raw-api-key', { authorization: RAW_API_KEY }, 401, 'token.invalid'],
      ['api-key-jwt-all-scopes', { authorization: await apiKeyBearer(SCOPES, true) }, 401, 'scope.interactive_only'],
      ['api-key-jwt-ordinary-scope', { authorization: await apiKeyBearer(['trade:read'], false) }, 403, 'scope.denied'],
      ['unscoped-session', { authorization: await sessionBearer([], false) }, 403, 'scope.denied'],
      ['ordinary-customer-session', { authorization: await sessionBearer(SESSION_SCOPES, true) }, 403, 'scope.denied'],
      ['wrong-scopes-with-mfa', { authorization: await sessionBearer(deniedScopes(door.gate), true) }, 403, 'scope.denied'],
    ];

    for (const [label, headers, status, code] of refusals) {
      const res = await sendDoor(app, door, headers);
      expect(res.statusCode, `${door.method} ${door.url} (${label})`).toBe(status);
      expect(res.json(), `${door.method} ${door.url} (${label})`).toMatchObject({ code });
    }

    expect(seen).toEqual([]);
    expect(state.disabledModules()).toEqual([]);
    expect(admin.complianceQueueSnapshot().items.map((item) => item.id)).toEqual(['case-preopened']);
  });

  it.each(ADMIN_DOORS)('$method $url refuses an operator with the required scope when MFA is missing', async (door) => {
    const { app, seen } = await buildAdminApp();
    for (const scope of GATE_RULES[door.gate].mfaRequiredScopes) {
      const res = await sendDoor(app, door, { authorization: await sessionBearer([scope], false) });
      expect(res.statusCode, `${door.method} ${door.url} (${scope}, no mfa)`).toBe(401);
      expect(res.json(), `${door.method} ${door.url} (${scope}, no mfa)`).toMatchObject({ code: 'mfa.required' });
    }
    expect(seen).toEqual([]);
  });

  it.each(ADMIN_DOORS)('$method $url admits privileged callers with the required scope and full SCOPES', async (door) => {
    const privilegedSets: ReadonlyArray<readonly [string, readonly Scope[]]> = [
      ...GATE_RULES[door.gate].allowedScopes.map((scope) => [scope, [scope] as readonly Scope[]] as const),
      ['all-scopes', SCOPES],
    ];

    for (const [label, scopes] of privilegedSets) {
      const { app, seen } = await buildAdminApp();
      const auth = await sessionBearer(scopes, true);
      const res = await sendDoor(app, door, { authorization: auth });
      expect(res.statusCode, `${door.method} ${door.url} (${label})`).toBe(door.expectedPrivilegedStatus);
      if (door.expectedLedgerPath !== undefined) {
        expect(seen, `${door.method} ${door.url} (${label})`).toEqual([
          { path: door.expectedLedgerPath, method: door.method, bearer: auth },
        ]);
      }
    }
  });

  it('POST /admin/ledger/:action refuses unknown actions with 404 even for privileged callers', async () => {
    const { app, seen } = await buildAdminApp();
    const res = await app.inject({
      method: 'POST',
      url: '/admin/ledger/post',
      headers: { authorization: await sessionBearer(SCOPES, true) },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'edge.no_route' });
    expect(seen).toEqual([]);
  });

  it('GET /admin/ledger/reconcile returns 404 before a run and 200 after a privileged reconcile completes', async () => {
    const { app } = await buildAdminApp();
    const auth = await sessionBearer(['admin:treasury'], true);

    const before = await app.inject({ method: 'GET', url: '/admin/ledger/reconcile', headers: { authorization: auth } });
    expect(before.statusCode).toBe(404);
    expect(before.json()).toMatchObject({ code: 'edge.reconcile_never_run' });

    const ran = await app.inject({
      method: 'POST',
      url: '/admin/ledger/reconcile',
      headers: { authorization: auth },
      payload: { approvalId: 'appr-1', operationId: 'op-1' },
    });
    expect(ran.statusCode).toBe(200);

    const after = await app.inject({ method: 'GET', url: '/admin/ledger/reconcile', headers: { authorization: auth } });
    expect(after.statusCode).toBe(200);
    expect(after.json()).toMatchObject({ ok: true, path: '/operator/reconcile' });
  });
});

describe('svc-edge mounted ledger lookup routes (control-plane.ts:563-583)', () => {
  it('admits admin:treasury and admin:compliance via implied admin:read with MFA, and refuses them without MFA', async () => {
    for (const impliedScope of ['admin:treasury', 'admin:compliance'] as const) {
      const { app, seen } = await buildAdminApp();
      const withoutMfa = await sessionBearer([impliedScope], false);
      for (const door of LOOKUP_DOORS) {
        const refused = await sendDoor(app, door, { authorization: withoutMfa });
        expect(refused.statusCode, `${door.url} (${impliedScope}, no mfa)`).toBe(401);
        expect(refused.json()).toMatchObject({ code: 'mfa.required' });
      }
      expect(seen).toEqual([]);

      const withMfa = await sessionBearer([impliedScope], true);
      for (const door of LOOKUP_DOORS) {
        const res = await sendDoor(app, door, { authorization: withMfa });
        expect(res.statusCode, `${door.url} (${impliedScope}, mfa)`).toBe(200);
      }
      expect(seen.map((call) => call.path)).toEqual(LOOKUP_DOORS.map((door) => door.expectedLedgerPath));
      expect(seen.every((call) => call.bearer === withMfa)).toBe(true);
    }
  });

  it('forwards allowlisted desk query params and refuses malformed lookup parameters before calling ledger', async () => {
    const { app, seen } = await buildAdminApp();
    const auth = await sessionBearer(['admin:read'], true);

    const filteredTx = await app.inject({
      method: 'GET',
      url: '/admin/ledger/transactions?assetId=USDC',
      headers: { authorization: auth },
    });
    expect(filteredTx.statusCode).toBe(200);

    const filteredAccounts = await app.inject({
      method: 'GET',
      url: '/admin/ledger/accounts?prefix=user:',
      headers: { authorization: auth },
    });
    expect(filteredAccounts.statusCode).toBe(200);

    expect(seen).toEqual([
      { path: '/operator/transactions?assetId=USDC', method: 'GET', bearer: auth },
      { path: '/operator/accounts?prefix=user%3A', method: 'GET', bearer: auth },
    ]);

    for (const badUrl of [
      '/admin/ledger/transactions/not-a-uuid',
      '/admin/ledger/trace',
      '/admin/ledger/transactions?unknown=1',
      '/admin/ledger/accounts?unknown=1',
      '/admin/ledger/stats?unknown=1',
    ]) {
      const res = await app.inject({ method: 'GET', url: badUrl, headers: { authorization: auth } });
      expect(res.statusCode, badUrl).toBe(400);
      expect(res.json(), badUrl).toMatchObject({ code: 'edge.invalid_ledger_lookup' });
    }
    expect(seen).toHaveLength(2);
  });

  it('returns 503 edge.ledger_unreachable for privileged lookup callers when ledger is unwired, while still refusing unauthorized callers', async () => {
    const { app } = await buildAdminApp({ ledgerConfigured: false });
    const privileged = await sessionBearer(['admin:read'], true);

    for (const door of LOOKUP_DOORS) {
      const anon = await sendDoor(app, door, {});
      expect(anon.statusCode, `${door.url} (anon)`).toBe(401);

      const okCaller = await sendDoor(app, door, { authorization: privileged });
      expect(okCaller.statusCode, `${door.url} (privileged unwired)`).toBe(503);
      expect(okCaller.json()).toMatchObject({ code: 'edge.ledger_unreachable' });
    }
  });
});

describe('svc-edge rate-limits door callers', () => {
  async function buildRateLimitsApp() {
    const app = Fastify({ logger: false });
    const mounted: string[] = [];
    app.addHook('onRoute', (route) => {
      for (const method of [route.method].flat()) {
        if (method !== 'HEAD') mounted.push(`${method} ${route.url}`);
      }
    });
    registerRateLimitsDoor(app, {
      tokens: TOKENS,
      sessionLive: liveSessionOnly,
      buckets: new KeyBuckets(),
      costs: [],
      edgeLimit: null,
    });
    await app.ready();
    openApps.push(app);
    return { app, mounted };
  }

  it('pins all mounted rate-limits routes and enforces public vs live-session callers', async () => {
    const { app, mounted } = await buildRateLimitsApp();
    expect(mounted.sort()).toEqual([
      'GET /api/edge/rate-limits/costs',
      'GET /api/edge/rate-limits/keys/:keyId/usage',
      'GET /api/edge/rate-limits/usage',
    ]);

    const callers: ReadonlyArray<readonly [string, Record<string, string>, boolean]> = [
      ['anonymous', {}, false],
      ['invalid-token', { authorization: INVALID_TOKEN }, false],
      ['raw-api-key', { authorization: RAW_API_KEY }, false],
      ['api-key-jwt', { authorization: await apiKeyBearer(SCOPES, true) }, false],
      ['unscoped-session', { authorization: await sessionBearer([], false) }, true],
      ['privileged-session', { authorization: await sessionBearer(SCOPES, true) }, true],
    ];

    for (const [label, headers, sessionAllowed] of callers) {
      const costs = await app.inject({ method: 'GET', url: '/api/edge/rate-limits/costs', headers });
      expect(costs.statusCode, `costs (${label})`).toBe(200);
      expect(costs.headers['cache-control']).toBe('no-store');

      for (const url of ['/api/edge/rate-limits/usage', `/api/edge/rate-limits/keys/${ID}/usage`]) {
        const res = await app.inject({ method: 'GET', url, headers });
        expect(res.statusCode, `${url} (${label})`).toBe(sessionAllowed ? 200 : 401);
        expect(res.headers['cache-control']).toBe('no-store');
        if (!sessionAllowed) expect(res.json()).toMatchObject({ code: 'token.invalid' });
      }
    }

    const badKey = await app.inject({
      method: 'GET',
      url: '/api/edge/rate-limits/keys/not-a-uuid/usage',
      headers: { authorization: await sessionBearer([], false) },
    });
    expect(badKey.statusCode).toBe(400);
    expect(badKey.json()).toMatchObject({ code: 'edge.request_invalid' });
  });
});

describe('svc-edge CORS allowed-origin behavior', () => {
  it('parses configured origins, refuses wildcards/opaque/malformed lists, and closes the door when unset in staging/prod', () => {
    const parsed = edgeOriginAllowlist({ APP_ENV: 'prod', EDGE_ALLOWED_ORIGINS: 'HTTPS://App.Example.Test, https://admin.example.test' });
    expect(parsed.configured).toBe(true);
    expect(parsed.source).toBe('env:EDGE_ALLOWED_ORIGINS');
    expect(parsed.origins).toEqual([ORIGIN, 'https://admin.example.test']);

    for (const bad of ['*', 'null', `${ORIGIN}/`, `${ORIGIN}/path`, 'ftp://app.example.test', `${ORIGIN},${ORIGIN}`, 'not-a-url']) {
      expect(() => edgeOriginAllowlist({ APP_ENV: 'prod', EDGE_ALLOWED_ORIGINS: bad }), bad).toThrow(/Invalid EDGE_ALLOWED_ORIGINS/);
    }

    const devFallback = edgeOriginAllowlist({ APP_ENV: 'dev' });
    expect(devFallback.configured).toBe(false);
    expect(devFallback.source).toBe('dev-default');
    expect(devFallback.origins).toEqual(['http://localhost:3100', 'http://127.0.0.1:3100']);

    for (const env of ['staging', 'prod'] as const) {
      const closed = edgeOriginAllowlist({ APP_ENV: env });
      expect(closed.configured, env).toBe(false);
      expect(closed.source, env).toBe('unconfigured');
      expect(closed.origins, env).toEqual([]);
    }
  });

  it('answers OPTIONS preflight from Origin alone (before kill-switch), sets allow headers only for allowed origins, and leaves /admin off the CORS surface', async () => {
    const app = Fastify({ logger: false });
    const state = new KillSwitchState();
    state.set('trade', true, USER, 'cors preflight must not leak halted modules', APPROVER);
    const reached: string[] = [];

    const allowlist = edgeOriginAllowlist({ APP_ENV: 'prod', EDGE_ALLOWED_ORIGINS: ORIGIN });
    registerCors(app, allowlist);
    registerKillSwitchGuard(app, state);
    registerAdminRoutes(app, createAdminApi(state, { tokens: TOKENS, ledger: null, sessionLive: liveSessionOnly }));
    app.get('/health', async () => ({ ok: true }));
    app.get('/ready', async () => ({ ready: true }));
    app.all('/api/*', async (req) => {
      reached.push(`${req.method} ${req.url}`);
      return { ok: true };
    });
    await app.ready();
    openApps.push(app);

    const allowedPreflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/trade/trpc/orders.create',
      headers: { origin: ORIGIN, 'access-control-request-method': 'POST' },
    });
    expect(allowedPreflight.statusCode).toBe(204);
    expect(allowedPreflight.headers['vary']).toBe('origin');
    expect(allowedPreflight.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(allowedPreflight.headers['access-control-allow-credentials']).toBe('true');
    expect(allowedPreflight.headers['access-control-allow-methods']).toBe('GET, POST, OPTIONS');
    expect(allowedPreflight.headers['access-control-allow-headers']).toContain('authorization');
    expect(allowedPreflight.headers['access-control-max-age']).toBe('600');

    for (const badHeaders of [{ origin: DISALLOWED_ORIGIN }, {}] as const) {
      const refused = await app.inject({
        method: 'OPTIONS',
        url: '/api/bank/health',
        headers: { ...badHeaders, 'access-control-request-method': 'POST' },
      });
      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toMatchObject({ code: 'edge.origin_not_allowed' });
      expect(refused.headers['vary']).toBe('origin');
      expect(refused.headers['access-control-allow-origin']).toBeUndefined();
    }
    expect(reached).toEqual([]);

    for (const url of ['/api/bank/health', '/health', '/ready']) {
      const allowed = await app.inject({ method: 'GET', url, headers: { origin: ORIGIN } });
      expect(allowed.statusCode, url).toBe(200);
      expect(allowed.headers['vary'], url).toBe('origin');
      expect(allowed.headers['access-control-allow-origin'], url).toBe(ORIGIN);
      expect(allowed.headers['access-control-allow-credentials'], url).toBe('true');
      expect(allowed.headers['access-control-expose-headers'], url).toBe(EXPOSED_RESPONSE_HEADERS.join(', '));

      for (const headers of [{ origin: DISALLOWED_ORIGIN }, {}] as const) {
        const res = await app.inject({ method: 'GET', url, headers });
        expect(res.statusCode, url).toBe(200);
        expect(res.headers['vary'], url).toBe('origin');
        expect(res.headers['access-control-allow-origin'], url).toBeUndefined();
        expect(res.headers['access-control-allow-credentials'], url).toBeUndefined();
        expect(res.headers['access-control-expose-headers'], url).toBeUndefined();
      }
    }

    const adminWithOrigin = await app.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { origin: ORIGIN, authorization: await sessionBearer(['admin:write'], true) },
    });
    expect(adminWithOrigin.statusCode).toBe(200);
    expect(adminWithOrigin.headers['access-control-allow-origin']).toBeUndefined();
    expect(adminWithOrigin.headers['vary']).toBeUndefined();
  });
});
