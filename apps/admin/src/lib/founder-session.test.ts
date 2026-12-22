import { createCipheriv } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_COOKIE,
  AUTHORITY_RETRY_BUDGET_MS,
  adminSessionErrorResponse,
  assertAdminOrigin,
  assertCurrentFounder,
  authorizeAdminRequest,
  founderEdgeCall,
  openFounderSession,
  sealFounderSession,
  deviceAuthorisationOf,
  upstreamCodeOf,
  type AdminSessionConfig,
  type FounderSession,
} from './founder-session.js';

const NOW = new Date('2026-10-10T12:00:00.000Z');
const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'https://admin.example.test';
const EDGE = 'https://edge.example.test';
const ACCESS = 'real-user-access-token';

function config(overrides: Partial<AdminSessionConfig> = {}): AdminSessionConfig {
  return { origin: ORIGIN, edgeUrl: EDGE, key: Buffer.alloc(32, 7), ...overrides };
}

function session(overrides: Partial<FounderSession> = {}): FounderSession {
  return {
    userId: USER_ID,
    accessToken: ACCESS,
    refreshToken: 'refresh-token',
    issuedAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
    csrf: Buffer.alloc(32, 8).toString('base64url'),
    ...overrides,
  };
}

function cookieRequest(options: { method?: string; cookie?: string; csrf?: string; origin?: string; url?: string } = {}): Request {
  const headers = new Headers();
  if (options.cookie !== undefined) headers.set('cookie', options.cookie);
  if (options.csrf !== undefined) headers.set('x-intafaced-csrf', options.csrf);
  if (options.origin !== undefined) headers.set('origin', options.origin);
  return new Request(options.url ?? `${ORIGIN}/api/crm`, { method: options.method ?? 'GET', headers });
}

function entitlement(status: 'enabled' | 'revoked' | 'not_operator', userId = USER_ID): Response {
  const row = status === 'not_operator' ? { status, userId } : { status, userId, version: '1', changedAt: NOW.toISOString() };
  return Response.json({ result: { data: { json: row } } });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the sealed founder cookie opens only where it was made', () => {
  const open = (sealed: string, overrides: Partial<AdminSessionConfig> = {}) =>
    openFounderSession(`${ADMIN_COOKIE}=${sealed}`, config(overrides), NOW);
  const required = expect.objectContaining({ code: 'admin.session_required', status: 401 });
  const refusal = (run: () => unknown): unknown => {
    try {
      return run();
    } catch (error) {
      return error;
    }
  };

  // Catches: the cookie door refusing its own founder, so the refusals below would pass with nothing ever opening; no other test
  // opens a sealed cookie by itself.
  it('opens the session it sealed', () => {
    expect(open(sealFounderSession(session(), config(), NOW))).toEqual(session());
  });

  // Catches: the bound address dropped from both the seal and the opening, so a sign-in from another console opens here; every other
  // console test seals and opens with one address and one key, so it stays green.
  it('refuses it at another address and under another key', () => {
    const sealed = sealFounderSession(session(), config(), NOW);
    expect(refusal(() => open(sealed, { origin: 'https://other.example.test' }))).toEqual(required);
    expect(refusal(() => open(sealed, { key: Buffer.alloc(32, 8) }))).toEqual(required);
  });

  // Catches: the integrity check dropped (`decipher.final()`), so a changed cookie that still parses opens; the other tests send only
  // strings that are no session at all.
  it('refuses one changed on the way, though it still reads as a session', () => {
    const bytes = Buffer.from(sealFounderSession(session(), config(), NOW), 'base64url');
    const at = 28 + JSON.stringify(session()).indexOf('refresh-token');
    bytes.writeUInt8(bytes.readUInt8(at) ^ 1, at);
    expect(refusal(() => open(bytes.toString('base64url')))).toEqual(required);
  });

  // Catches: the exact field list dropped, so a cookie may carry fields the console never wrote; the type is gone once the cookie
  // is parsed, and no other test sends an extra field.
  it('refuses a well sealed session with a field of its own', () => {
    const iv = Buffer.alloc(12, 1);
    const cipher = createCipheriv('aes-256-gcm', config().key, iv);
    cipher.setAAD(Buffer.from(`${ADMIN_COOKIE}\n${ORIGIN}\nv1`));
    const body = Buffer.concat([cipher.update(JSON.stringify({ ...session(), scopes: 'x' }), 'utf8'), cipher.final()]);
    const sealed = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    expect(refusal(() => open(sealed))).toEqual(required);
  });
});

describe('founder admin session security boundaries', () => {
  it.each([
    ['wrong Host with forged forwarded host', { host: 'evil.example.test', 'x-forwarded-host': 'admin.example.test' }],
    ['empty Host', { host: '' }],
    ['wrong Host port', { host: 'admin.example.test:3100' }],
    ['unexpected default Host port', { host: 'admin.example.test:443' }],
    ['invalid Host port', { host: 'admin.example.test:invalid' }],
    ['Host user information', { host: 'user@admin.example.test' }],
    ['multiple Host values', { host: 'admin.example.test,evil.example.test' }],
    ['wrong forwarded scheme', { 'x-forwarded-proto': 'http' }],
    ['empty forwarded scheme', { 'x-forwarded-proto': '' }],
    ['mixed forwarded protocols', { 'x-forwarded-proto': 'https,http' }],
    ['reverse mixed forwarded protocols', { 'x-forwarded-proto': 'http,https' }],
    ['multiple matching forwarded protocols', { 'x-forwarded-proto': 'https, https' }],
    ['uppercase forwarded protocol', { 'x-forwarded-proto': 'HTTPS' }],
    ['malformed forwarded protocol', { 'x-forwarded-proto': 'https://' }],
    ['wrong browser Origin', { origin: 'https://evil.example.test' }],
    ['cross-site browser request', { 'sec-fetch-site': 'cross-site' }],
  ] as const)('refuses %s despite an otherwise configured public authority', (_label, overrides) => {
    const request = new Request('https://localhost:3100/api/crm', {
      method: 'POST',
      headers: { host: 'admin.example.test', 'x-forwarded-proto': 'https', origin: ORIGIN, ...overrides },
    });
    expect(() => assertAdminOrigin(request, config(), true)).toThrowError(
      expect.objectContaining({ code: 'admin.session_origin', status: 403 }),
    );
  });

  it.each(['fetch', 'body'] as const)(
    'refuses a stalled %s within the request deadline even when transport ignores abort',
    async (phase) => {
      vi.useFakeTimers();
      const stalled = new Promise<Response>(() => undefined);
      const bodyResponse = entitlement('enabled');
      vi.spyOn(bodyResponse, 'json').mockImplementation(() => new Promise(() => undefined));
      vi.stubGlobal(
        'fetch',
        vi.fn(() => (phase === 'fetch' ? stalled : Promise.resolve(bodyResponse))),
      );
      let completed = false;
      const outcome = founderEdgeCall(config(), 'identity', 'accountControls.operatorStatus', 'GET', {}, ACCESS).then(
        () => {
          completed = true;
          return null;
        },
        (failure: unknown) => {
          completed = true;
          return failure;
        },
      );
      await vi.advanceTimersByTimeAsync(5001);
      expect(completed).toBe(true);
      expect(await outcome).toMatchObject({ code: 'admin.upstream_unavailable', status: 503 });
    },
  );

  const authorityUnavailable = () =>
    Response.json({ error: 'try again', code: 'edge.authority_unavailable' }, { status: 503, headers: { 'retry-after': '1' } });

  // Catches: a founder read failing outright on the edge's brief 503 edge.authority_unavailable (identity slower than the
  // edge's 3 s authority check), which failed J-ops-console-07 #2's save on CI; or a retry that never gives up and so stops
  // failing closed. Only a scripted edge answer shows it: types and existing tests see one fetch per call.
  it('asks again after the edge retry-after while the live authority stalls, then fails closed past the budget', async () => {
    vi.useFakeTimers();
    const recovering = vi
      .fn()
      .mockResolvedValueOnce(authorityUnavailable())
      .mockResolvedValueOnce(authorityUnavailable())
      .mockResolvedValueOnce(entitlement('enabled'));
    vi.stubGlobal('fetch', recovering);
    const confirmed = assertCurrentFounder(session(), config());
    await vi.advanceTimersByTimeAsync(2000);
    await expect(confirmed).resolves.toEqual({ kind: 'founder' });
    expect(recovering).toHaveBeenCalledTimes(3);
    for (const [url, init] of recovering.mock.calls) {
      expect(String(url)).toContain('/api/identity/trpc/accountControls.operatorStatus');
      expect((init as RequestInit).headers).toMatchObject({ authorization: `Bearer ${ACCESS}` });
    }

    const stuck = vi.fn(async () => authorityUnavailable());
    vi.stubGlobal('fetch', stuck);
    const refused = assertCurrentFounder(session(), config()).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(AUTHORITY_RETRY_BUDGET_MS + 1000);
    expect(await refused).toMatchObject({ code: 'admin.upstream_refused', status: 503, upstream: 'edge.authority_unavailable' });
    expect(stuck.mock.calls.length).toBeGreaterThan(1);
    expect(stuck.mock.calls.length).toBeLessThanOrEqual(AUTHORITY_RETRY_BUDGET_MS / 1000);
  });

  // Catches: widening the authority retry to mutations (a founder write sent twice) or to a service's own 503, which the
  // console must pass through at once; the retry condition is a runtime check no type or schema holds.
  it('never sends a mutation twice and never retries a service-side 503', async () => {
    vi.useFakeTimers();
    const edgeRefusesWrite = vi.fn(async () => authorityUnavailable());
    vi.stubGlobal('fetch', edgeRefusesWrite);
    const write = founderEdgeCall(config(), 'ops', 'crm.update', 'POST', { id: 'x' }, ACCESS).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(AUTHORITY_RETRY_BUDGET_MS + 1000);
    expect(await write).toMatchObject({ code: 'admin.upstream_refused', upstream: 'edge.authority_unavailable' });
    expect(edgeRefusesWrite).toHaveBeenCalledTimes(1);

    const serviceDown = vi.fn(async () =>
      Response.json({ code: 'identity.unavailable' }, { status: 503, headers: { 'retry-after': '1' } }),
    );
    vi.stubGlobal('fetch', serviceDown);
    const read = assertCurrentFounder(session(), config()).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(AUTHORITY_RETRY_BUDGET_MS + 1000);
    expect(await read).toMatchObject({ code: 'admin.upstream_refused', upstream: 'identity.unavailable' });
    expect(serviceDown).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['ordinary signed-in user', 'not_operator', USER_ID],
    ['revoked founder', 'revoked', USER_ID],
    ['forged session identity', 'enabled', OTHER_USER_ID],
  ] as const)('refuses %s based on current identity authority', async (_label, status, returnedUserId) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => entitlement(status, returnedUserId)),
    );
    await expect(assertCurrentFounder(session(), config())).rejects.toMatchObject({ code: 'admin.founder_required', status: 403 });
  });

  describe('TEST staff roles (local and test stacks only)', () => {
    const ROLES = ['support', 'compliance', 'risk', 'finance'] as const;
    const staffStatus = (role: string | null, userId = USER_ID): Response =>
      Response.json({ result: { data: { json: { userId, role } } } });
    function identity(role: string | null, opts: { status?: 'not_operator' | 'revoked' | 'unconfigured'; staffUserId?: string } = {}) {
      const asked: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string | URL) => {
          const proc = String(url);
          asked.push(proc);
          if (proc.includes('staffTestStatus')) return staffStatus(role, opts.staffUserId);
          if (opts.status === 'unconfigured')
            return Response.json({ result: { data: { json: { status: 'unconfigured', userId: USER_ID } } } });
          return entitlement(opts.status ?? 'not_operator');
        }),
      );
      return asked;
    }

    it.each(ROLES)('production refuses %s: the TEST path is never asked outside APP_ENV dev or test', async (role) => {
      for (const appEnv of [undefined, '', 'prod', 'production', 'staging', 'DEV', 'Test', 'dev ']) {
        const asked = identity(role);
        await expect(assertCurrentFounder(session(), config(), { APP_ENV: appEnv })).rejects.toMatchObject({
          code: 'admin.founder_required',
          status: 403,
        });
        expect(asked.some((u) => u.includes('staffTestStatus'))).toBe(false);
      }
    });

    it.each(ROLES)('the test stack admits %s', async (role) => {
      for (const appEnv of ['dev', 'test']) {
        const asked = identity(role);
        await expect(assertCurrentFounder(session(), config(), { APP_ENV: appEnv })).resolves.toEqual({ kind: 'staff', readAreas: [] });
        expect(asked.filter((u) => u.includes('staffTestStatus'))).toHaveLength(1);
      }
    });
  });

  it('keeps the service typed code on a refusal and sends it to the browser', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { json: { message: 'ops.crm.storage_unconfigured', code: -32603, data: { httpStatus: 412 } } } }),
            {
              status: 412,
            },
          ),
      ),
    );
    const refused = await founderEdgeCall(config(), 'ops', 'outreach.metrics', 'GET', {}, ACCESS).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: 'admin.upstream_refused', status: 412, upstream: 'ops.crm.storage_unconfigured' });
    expect(await adminSessionErrorResponse(refused).json()).toEqual({
      code: 'admin.upstream_refused',
      upstream: 'ops.crm.storage_unconfigured',
    });
  });

  it("reads identity's typed code from the formatter's `data.cause.code`, beside a message in prose", async () => {
    const waiting = { flowId: USER_ID, secret: 's'.repeat(43), expiresAt: '2026-10-10T12:10:00.000Z', mailed: false };
    const body = {
      error: {
        message: 'This device has not been used to sign in to this account before. Approve it to continue.',
        code: -32003,
        data: {
          code: 'FORBIDDEN',
          httpStatus: 403,
          path: 'auth.login',
          cause: { code: 'auth.device_authorisation_required' },
          deviceAuthorisation: waiting,
        },
      },
    };
    expect(upstreamCodeOf(body)).toBe('auth.device_authorisation_required');
    expect(deviceAuthorisationOf(body)).toEqual(waiting);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body), { status: 403 })),
    );
    const refused = await founderEdgeCall(config(), 'identity', 'auth.login', 'POST', {}, undefined, { userAgent: null }).catch(
      (error: unknown) => error,
    );
    expect(await adminSessionErrorResponse(refused).json()).toEqual({
      code: 'admin.authority_refused',
      upstream: 'auth.device_authorisation_required',
      deviceAuthorisation: waiting,
    });
    expect(upstreamCodeOf({ error: { message: 'That code is not valid.', data: { cause: { code: 'auth.code_invalid' } } } })).toBe(
      'auth.code_invalid',
    );
    expect(upstreamCodeOf({ error: { data: { cause: { code: 'refused for user 3faadae7' } } } })).toBeNull();
  });

  it('never forwards free text from a service as a code', () => {
    expect(upstreamCodeOf({ error: { json: { message: 'Something went wrong for user 3faadae7' } } })).toBeNull();
    expect(upstreamCodeOf({ message: 'refused [ops.crm.revision_conflict] later' })).toBe('ops.crm.revision_conflict');
    expect(upstreamCodeOf(null)).toBeNull();
  });
});

describe('maintenance mode holds console writes', () => {
  const mode = (readOnly: boolean) =>
    Response.json({
      result: {
        data: {
          json: {
            readOnly,
            reason: readOnly ? 'Database maintenance window' : null,
            revision: readOnly ? 1 : 0,
            changedAt: readOnly ? NOW.toISOString() : null,
            requesterId: readOnly ? USER_ID : null,
            approverId: readOnly ? OTHER_USER_ID : null,
            asOf: NOW.toISOString(),
          },
        },
      },
    });

  function signedIn(path: string, method = 'POST'): Request {
    vi.stubEnv('ADMIN_SESSION_SECRET', config().key.toString('base64url'));
    vi.stubEnv('ADMIN_ORIGIN', ORIGIN);
    vi.stubEnv('EDGE_URL', EDGE);
    const current = session({ issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString() });
    return cookieRequest({
      method,
      url: `${ORIGIN}${path}`,
      cookie: `${ADMIN_COOKIE}=${sealFounderSession(current, config())}`,
      origin: ORIGIN,
      csrf: current.csrf,
    });
  }

  function upstream(answer: () => Response | Promise<Response>) {
    const fetchMock = vi.fn(async (url: string | URL | Request) =>
      String(url).includes('consoleMode.get') ? answer() : entitlement('enabled'),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it.each(['/api/console-mode', '/api/ledger-freeze', '/api/kill-switch', '/api/pay-halts', '/api/trade-ops/kill-switch', '/api/accounts'])(
    'keeps %s open while the mode is on, without reading it',
    async (path) => {
      const fetchMock = upstream(() => mode(true));
      await expect(authorizeAdminRequest(signedIn(path))).resolves.toMatchObject({ session: { userId: USER_ID } });
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('consoleMode.get'))).toBe(false);
    },
  );

  it.each([
    ['svc-ops does not answer', () => Promise.reject(new Error('connect ECONNREFUSED'))],
    ['svc-ops has no storage', () => Response.json({ error: { message: 'ops.console_mode_storage_unconfigured' } }, { status: 412 })],
    ['svc-ops answers a shape this console does not understand', () => Response.json({ result: { data: { json: { readOnly: 'yes' } } } })],
  ] as const)('fails open when %s: the write is not held', async (_why, answer) => {
    upstream(answer);
    await expect(authorizeAdminRequest(signedIn('/api/crm'))).resolves.toMatchObject({ session: { userId: USER_ID } });
  });
});
