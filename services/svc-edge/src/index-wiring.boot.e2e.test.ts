import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { createEdgeContext, generateEdgePrincipalKeyPair, signPrincipalHeaderEd25519 } from '@intafaced/contracts/edge';
import { currentAuthorityTestReply } from './test-current-authority.js';
import { bundleEntrypoint } from './test-entrypoint.js';

const HERE = dirname(fileURLToPath(import.meta.url));
let entrypoint: Awaited<ReturnType<typeof bundleEntrypoint>>;

const JWT_SECRET = 'test-only-signing-secret-at-least-32-characters-long';
const TOKENS: TokenConfig = { secret: JWT_SECRET, issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: 900 };
const OWNERSHIP = 'test-only-identity-ownership-secret-32-chars';
const INTERNAL = 'test-only-internal-service-secret-the-edge-never-holds';

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const ADMIN_SESSION = '33333333-3333-4333-8333-333333333333';
const DOWN_SESSION = '44444444-4444-4444-8444-444444444444';
const SANDBOX_KEY_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_USER = '66666666-6666-4666-8666-666666666666';
const OTHER_SESSION = '77777777-7777-4777-8777-777777777777';
const LIVE_CREDENTIALS = new Set([SESSION, OTHER_SESSION, ADMIN_SESSION, SANDBOX_KEY_ID]);
const principalKey = generateEdgePrincipalKeyPair();

const REVOKED_KEY = 'ifc_revoked_key_material_00000000';
const DOWN_KEY = 'ifc_identity_down_key_material_00';
const SANDBOX_KEY = 'ifc_sandbox_key_material_00000000';
const SANDBOX_HOST = 'sandbox.test';
const APP_ORIGIN = 'https://app.test';
const LAB_REFUSAL = {
  error: 'lab.not_understood',
  detail: 'Two parts of this are not clear yet.',
  problems: [{ at: 'exit', ask: 'When does it sell?', choices: ['after 5 candles', '2% down'] }],
};
const BANK_ERROR = '{"code":"bank.refused","error":"refused by the bank stand-in"}';

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

interface StandIn {
  readonly server: Server;
  readonly url: string;
  readonly seen: Seen[];
}

async function standIn(answer: (seen: Seen, res: ServerResponse) => void | Promise<void>): Promise<StandIn> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const one: Seen = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      seen.push(one);
      void Promise.resolve(answer(one, res)).catch(() => res.writeHead(500).end());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

/** Where surely nobody answers. A free port that was let go can be somebody else's a second later: another test's server had it, and answered (#22553). No
 * server is ever given this one, because only the machine's own administrator can have it. */
const NOBODY = 'http://127.0.0.1:2';

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

function edgeKeys(): Record<string, string> {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  return {
    S2S_AUTH_MODE: 'dual',
    S2S_KEYRING: JSON.stringify({ keys: [{ kid: 'svc-edge.boot', svc: 'svc-edge', use: 's2s', x }] }),
    S2S_SIGNING_KID: 'svc-edge.boot',
    S2S_SIGNING_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
  };
}

function edgeEnv(port: number, upstreams: Record<string, string | undefined>): Record<string, string | undefined> {
  return {
    ...process.env,
    APP_ENV: 'test',
    NODE_ENV: 'test',
    SERVICE_NAME: 'svc-edge',
    HTTP_HOST: '127.0.0.1',
    HTTP_PORT: String(port),
    LOG_LEVEL: 'info',
    OTEL_ENABLED: 'false',
    JWT_ACCESS_SECRET: JWT_SECRET,
    EDGE_PRINCIPAL_SECRET: 'test-only-edge-principal-secret-at-least-32-chars',
    EDGE_PRINCIPAL_PRIVATE_KEY: principalKey.privateKey,
    EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
    EDGE_RATE_LIMIT_MAX: '300',
    EDGE_RATE_LIMIT_WINDOW_MS: '60000',
    EDGE_BODY_LIMIT_BYTES: '1048576',
    INTAFACED_SANCTIONS_REGIONS: 'AA:test-fixture-not-a-real-list',
    EDGE_KILL_STATE_PATH: '',
    EDGE_TRUST_PROXY: undefined,
    EDGE_ALLOWED_ORIGINS: APP_ORIGIN,
    EDGE_SANDBOX_HOSTS: SANDBOX_HOST,
    IDENTITY_OWNERSHIP_SECRET: OWNERSHIP,
    INTERNAL_SERVICE_SECRET: INTERNAL,
    INFRA_LICENCE_KEY: 'test-only-retired-licence',
    INFRA_WIDGET_ORIGINS: 'https://partner.test',
    ...edgeKeys(),
    ...upstreams,
  };
}

const defined = (env: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));

interface Edge {
  readonly child: ChildProcess;
  readonly port: number;
  readonly env: Record<string, string | undefined>;
}

async function bootEdge(upstreams: Record<string, string | undefined>): Promise<Edge> {
  const port = await freePort();
  const env = edgeEnv(port, upstreams);
  const child = spawn(process.execPath, [entrypoint.file], {
    cwd: join(HERE, '..'),
    env: defined(env),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    let output = '';
    const onData = (d: Buffer) => {
      output += d.toString();
      if (/listening/i.test(output)) resolve();
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.once('exit', (code) => reject(new Error(`svc-edge exited with ${code} before listening:\n${output}`)));
  });
  return { child, port, env };
}

interface Reply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
  readonly body: Record<string, unknown>;
}

function call(edge: Edge, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: edge.port, path, method: init.method ?? 'GET', headers: init.headers ?? {} },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: Record<string, unknown> = {};
          try {
            body = JSON.parse(text) as Record<string, unknown>;
          } catch {
            body = {};
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body });
        });
      },
    );
    req.on('error', reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

async function bearer(sessionId: string, scopes: string[] = [], userId = USER): Promise<string> {
  const { token } = await issueAccessToken({ userId, sessionId, scopes, tier: 'basic', mfa: true }, TOKENS);
  return `Bearer ${token}`;
}

const identityRefusal = (status: number, intafacedCode: string) => ({
  error: { message: 'refused', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: status, intafacedCode } },
});

let identity: StandIn;
let bank: StandIn;
let pay: StandIn;
let protocol: StandIn;
let lab: StandIn;
let edge: Edge;
const children: ChildProcess[] = [];
let sandboxToken = '';

const allStandIns = () => [identity, bank, pay, protocol, lab];

beforeAll(async () => {
  entrypoint = await bundleEntrypoint();
  sandboxToken = (
    await issueAccessToken(
      { userId: USER, sessionId: SANDBOX_KEY_ID, apiKeyId: SANDBOX_KEY_ID, keyEnv: 'sandbox', scopes: ['pay:read'], tier: 'basic' },
      TOKENS,
    )
  ).token;

  identity = await standIn(async (seen, res) => {
    const path = seen.url.split('?')[0] ?? seen.url;
    if (path === '/trpc/accountControls.currentAuthority') {
      const subject = JSON.parse(seen.body) as { credential: { kind: string; sessionId?: string; apiKeyId?: string } };
      const credentialId = subject.credential.sessionId ?? subject.credential.apiKeyId ?? '';
      if (credentialId === DOWN_SESSION) return json(res, 503, { error: 'identity stand-in is down' });
      const reply = currentAuthorityTestReply(
        `${identity.url}${path}`,
        { body: seen.body },
        {
          expectedUserId: credentialId === OTHER_SESSION ? OTHER_USER : USER,
          expectedCredentialId: LIVE_CREDENTIALS.has(credentialId) ? credentialId : 'not-a-live-credential',
        },
      );
      return json(res, reply!.status, await reply!.text());
    }
    if (path.startsWith('/internal/api-keys/')) return json(res, 200, { id: SANDBOX_KEY_ID, userId: USER, revoked: false });
    if (path.startsWith('/trpc/exchangeApiKey') || path === '/trpc/apiKeys.exchange') {
      const { key } = JSON.parse(seen.body) as { key: string };
      if (key === REVOKED_KEY) return json(res, 401, identityRefusal(401, 'auth.api_key_revoked'));
      if (key === DOWN_KEY) return json(res, 503, { error: 'identity stand-in is down' });
      if (key === SANDBOX_KEY) return json(res, 200, { result: { data: { accessToken: sandboxToken } } });
      return json(res, 401, identityRefusal(401, 'auth.api_key_denied'));
    }
    if (path === '/trpc/auth.refresh') {
      return json(
        res,
        200,
        { result: { data: { ok: true } } },
        { 'set-cookie': ['ifc_rt=rotated; HttpOnly; SameSite=Strict; Path=/trpc/auth.refresh'] },
      );
    }
    return json(res, 200, {});
  });
  bank = await standIn((seen, res) => {
    if (seen.url === '/mid-body-oom') {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '128' });
      res.flushHeaders();
      res.write('{"partial":');
      setTimeout(() => res.socket?.destroy(), 30);
      return;
    }
    if (seen.url === '/proxied-error') return json(res, 400, BANK_ERROR);
    return json(res, 200, { ok: true });
  });
  pay = await standIn((seen, res) => {
    if (seen.url.startsWith('/checkout/')) {
      res.writeHead(303, { location: 'https://elsewhere.test/not-a-checkout-session' });
      return void res.end();
    }
    json(res, 200, { ok: true });
  });
  protocol = await standIn((_seen, res) => json(res, 200, { result: { data: { ok: true } } }));

  lab = await standIn((seen, res) => {
    if (seen.url === '/refuses') return json(res, 422, LAB_REFUSAL);
    if (seen.url === '/breaks') return void res.socket?.destroy();
    // Whatever stands under `/answers/` answers with the status and the body the test names.
    const [, status, body] = /^\/answers\/(\d+)\??(.*)$/.exec(seen.url) ?? [];
    if (status) return void res.writeHead(Number(status), { 'content-type': 'application/json' }).end(decodeURIComponent(body ?? ''));
    if (seen.url === '/fails') return json(res, 500, { error: 'connect ECONNREFUSED 127.0.0.1:5432', stack: 'at /app/services/lab' });
    return json(res, 200, { ok: true });
  });

  edge = await bootEdge({
    IDENTITY_URL: identity.url,
    BANK_URL: bank.url,
    PAY_URL: pay.url,
    PROTOCOL_URL: protocol.url,
    LAB_URL: lab.url,
    GET_PAID_URL: lab.url,
    FOLLOW_URL: '',
    PERSONAL_PAY_URL: NOBODY,
    ONCHAIN_DESK_URL: undefined,
    MONEY_URL: undefined,
    SAVINGS_URL: undefined,
    EDGE_PAGE_ROOMS: `record=https://record.test|${lab.url},payouts=https://payouts.test|${NOBODY}`,
  });
  children.push(edge.child);
}, 120_000);

afterAll(async () => {
  for (const child of children) child.kill();
  entrypoint?.remove();
  await Promise.all(allStandIns().map((s) => new Promise<void>((resolve) => (s ? s.server.close(() => resolve()) : resolve()))));
});

describe('index.ts: the proxy forward', () => {
  it('refuses a signed-in person calling embeddedWallet.spend and embeddedWallet.outcome at the edge (#12384)', async () => {
    const before = protocol.seen.length;
    const auth = await bearer(SESSION, ['protocol:read']);
    const spend = await call(edge, '/api/protocol/trpc/embeddedWallet.spend', {
      method: 'POST',
      headers: { authorization: auth, 'content-type': 'application/json' },
      body: JSON.stringify({ userId: USER, address: '0x4444444444444444444444444444444444444444', actionKey: 'forged:1' }),
    });
    expect(spend.status, spend.text).toBe(404);
    expect(spend.body.code).toBe('edge.s2s_not_proxied');

    const outcome = await call(edge, '/api/protocol/trpc/embeddedWallet.outcome', {
      method: 'POST',
      headers: { authorization: auth, 'content-type': 'application/json' },
      body: JSON.stringify({ userId: USER, outcome: 'quota', status: 429 }),
    });
    expect(outcome.status, outcome.text).toBe(404);
    expect(outcome.body.code).toBe('edge.s2s_not_proxied');
    expect(protocol.seen.slice(before)).toEqual([]);

    const status = await call(edge, '/api/protocol/trpc/embeddedWallet.status', { headers: { authorization: auth } });
    expect(status.status, status.text).toBe(200);
    expect(protocol.seen.slice(before).map((s) => s.url)).toEqual(['/trpc/embeddedWallet.status']);
  });

  // Catches: upstream OOM-kill mid-response body escaping the fetch try/catch and returning 500 edge.internal_error instead of 502 edge.upstream_unavailable.
  it('returns 502 edge.upstream_unavailable when an upstream drops the connection mid-body (project-state#5683)', async () => {
    const auth = await bearer(SESSION, ['bank:read']);
    const cut = await call(edge, '/api/bank/mid-body-oom', { headers: { authorization: auth } });
    expect(cut.status, cut.text).toBe(502);
    expect(cut.body.code).toBe('edge.upstream_unavailable');
  });
});

describe('index.ts: the services beside the app', () => {
  /** Whom the service would take the request for, read as it reads it: with the door's public key alone. */
  const readBy = createEdgeContext({
    edgePublicKey: principalKey.publicKey,
    principalLimits: { maxLifetimeSeconds: 30, clockSkewSeconds: 5 },
    serviceName: 'svc-lab-stand-in',
  });
  const who = (seen: Seen | undefined) => (seen === undefined ? undefined : (readBy({ headers: seen.headers }).principal?.userId ?? null));
  /** A statement about somebody else, as a caller could write it who knows its form and has a key of their own. */
  const forged = (userId: string): Record<string, string> => {
    const now = Date.now();
    const raw = JSON.stringify({
      sub: userId,
      userId,
      sid: OTHER_SESSION,
      scopes: [],
      tier: 'full',
      mfa: true,
      iat: Math.floor(now / 1000),
      expiresAt: new Date(now + 20_000).toISOString(),
    });
    return {
      'x-intafaced-principal': raw,
      'X-Intafaced-Principal-Sig': signPrincipalHeaderEd25519(raw, generateEdgePrincipalKeyPair().privateKey),
      'x-intafaced-region': 'XX',
      'x-intafaced-service': 'svc-trade',
    };
  };

  // Catches: a new door forwarding what a caller says about who they are, or somebody not signed in; no type or schema sees headers.
  it('a request reaches the service as the person who is signed in, and a person written in from outside counts for nothing', async () => {
    const before = lab.seen.length;
    const alone = await call(edge, '/api/lab/v1/drafts', { headers: forged(OTHER_USER) });
    expect(alone.status, alone.text).toBe(401);
    expect(alone.body.code).toBe('edge.sign_in_required');
    expect(lab.seen.slice(before)).toEqual([]);

    const mine = await call(edge, '/api/lab/v1/drafts?of=me', {
      method: 'POST',
      headers: { ...forged(OTHER_USER), authorization: await bearer(SESSION), 'content-type': 'application/json' },
      body: '{"text":"a"}',
    });
    expect(mine.status, mine.text).toBe(200);
    const seen = lab.seen.at(-1);
    expect(seen).toMatchObject({ method: 'POST', url: '/v1/drafts?of=me', body: '{"text":"a"}' });
    expect(who(seen)).toBe(USER);
    expect(JSON.stringify(seen?.headers)).not.toContain(OTHER_USER);
    expect(seen?.headers).not.toHaveProperty('authorization');
    expect(seen?.headers).not.toHaveProperty('x-intafaced-service');
  });

  // Catches: two people at the same moment mixed up by something the door keeps between requests.
  it('two people who ask at the same time each stay themselves', async () => {
    const before = lab.seen.length;
    const tokens = { a: await bearer(SESSION), b: await bearer(OTHER_SESSION, [], OTHER_USER) };
    const asked = Array.from({ length: 20 }, (_, n) => (n % 2 === 0 ? 'a' : 'b'));
    await Promise.all(
      asked.map((one, n) => call(edge, `/api/lab/v1/ideas?${one}=${n}`, { headers: { authorization: tokens[one as 'a' | 'b'] } })),
    );
    const seen = lab.seen.slice(before);
    expect(seen).toHaveLength(20);
    for (const one of seen) expect(who(one), one.url).toBe(one.url.includes('?a=') ? USER : OTHER_USER);
  });

  it("a session that doesn't hold and a program's key get nowhere", async () => {
    const before = lab.seen.length;
    const ended = await call(edge, '/api/lab/v1/ideas', {
      headers: { authorization: await bearer('88888888-8888-4888-8888-888888888888') },
    });
    expect(ended.status, ended.text).toBe(401);
    const key = await call(edge, '/api/lab/v1/ideas', { headers: { authorization: `Bearer ${SANDBOX_KEY}`, host: SANDBOX_HOST } });
    expect(key.status, key.text).toBe(401);
    expect(key.body.code).toBe('edge.api_key_denied');
    expect(lab.seen.slice(before)).toEqual([]);
  });

  // Catches: the door writing its own words over a refusal, so the screen can't ask about what wasn't understood.
  it('a refusal arrives with its status and its whole body, and a fault tells nothing of inside', async () => {
    const authorization = await bearer(SESSION);
    const refused = await call(edge, '/api/lab/refuses', { method: 'POST', headers: { authorization } });
    expect(refused.status, refused.text).toBe(422);
    const { requestId, ...body } = refused.body;
    expect(body).toEqual(LAB_REFUSAL);
    expect(requestId).toEqual(expect.any(String));
    const failed = await call(edge, '/api/lab/fails', { headers: { authorization } });
    expect(failed.status, failed.text).toBe(502);
    expect(failed.body).toMatchObject({ code: 'edge.upstream_unavailable', error: 'This is not available right now.' });
    expect(failed.text).not.toMatch(/ECONNREFUSED|5432|stack|services/);
  });

  // Catches: somebody who pays by a link and has no account turned away, or everything else of that room opened with it.
  it('what a room opens to anybody needs no account, and nothing beside it is open', async () => {
    const before = lab.seen.length;
    const headers = { 'x-get-paid-key': 'the-key-of-their-browser', ...forged(OTHER_USER) };
    const open = await call(edge, '/api/get-paid/v1/open/pages/abc', { headers });
    expect(open.status, open.text).toBe(200);
    const [seen] = lab.seen.slice(before);
    expect(seen?.url).toBe('/v1/open/pages/abc');
    expect(seen?.headers['x-get-paid-key']).toBe('the-key-of-their-browser');
    expect(who(seen!), 'nobody is somebody by saying so').toBeNull();
    for (const path of [
      '/api/get-paid/v1/morning',
      '/api/get-paid/v1/open',
      '/api/get-paid/v1/open/../morning',
      '/api/get-paid/v1/open/%2e%2e/morning',
      '/api/get-paid//v1/open/pages/abc',
      '/api/lab/v1/open/pages/abc',
    ]) {
      const shut = await call(edge, path, { headers });
      expect(shut.status, path).toBeGreaterThanOrEqual(400);
    }
    expect(lab.seen).toHaveLength(before + 1);
  });

  it('one that is off and one that is down say so, and tell nothing of inside', async () => {
    const authorization = await bearer(SESSION);
    for (const path of ['/api/follow/v1/x', '/api/onchain/v1/x']) {
      const off = await call(edge, path, { headers: { authorization } });
      expect(off.status, off.text).toBe(503);
      expect(off.body).toMatchObject({ code: 'edge.upstream_unwired', error: 'This is not available right now.' });
    }
    const down = await call(edge, '/api/people-pay/v1/x', { headers: { authorization } });
    expect(down.status, down.text).toBe(502);
    expect(down.body).toMatchObject({ code: 'edge.upstream_unavailable', error: 'This is not available right now.' });
    expect(down.text).not.toMatch(/127\.0\.0\.1|ECONN|localhost/);
  });

  // Catches: "not available" for a payment that did go through, so that somebody sends it again.
  it('says that it may have gone through when a room was asked to do something and its answer was lost', async () => {
    const headers = { authorization: await bearer(SESSION) };
    for (const path of ['/api/lab/breaks', '/api/lab/fails']) {
      const before = lab.seen.length;
      const lost = await call(edge, path, { method: 'POST', headers });
      expect(lost.status, lost.text).toBe(502);
      expect(lost.body).toMatchObject({ code: 'edge.unanswered', error: expect.stringMatching(/may have gone through/) });
      expect(lost.body.sent).toBeUndefined();
      expect(lab.seen.slice(before), 'it is asked once').toHaveLength(1);
      const looked = await call(edge, path, { headers });
      expect(looked.body).toMatchObject({ code: 'edge.upstream_unavailable', error: 'This is not available right now.' });
    }
    for (const path of ['/api/people-pay/v1/x', '/api/follow/v1/x']) {
      const never = await call(edge, path, { method: 'POST', headers });
      expect(never.body, path).toMatchObject({ sent: false, error: 'This is not available right now.' });
    }
  });

  // Catches: a 502, 503 or 504 of a room that stands behind a payment read as "nothing happened", and a room's own "no" that is lost over it.
  it('lets a room that was asked to do something say no only in words of its own', async () => {
    const headers = { authorization: await bearer(SESSION) };
    const answers = (status: number, body: unknown) =>
      `/api/lab/answers/${status}?${encodeURIComponent(typeof body === 'string' ? body : JSON.stringify(body))}`;
    const faults: [number, unknown][] = [
      [502, ''],
      [503, '<html>10.0.0.7 is restarting</html>'],
      [504, { message: 'upstream 10.0.0.7 timed out' }],
      [503, { statusCode: 503, code: 'FST_ERR_REOPENED_CLOSE_SERVER', error: 'Service Unavailable', message: 'closing 10.0.0.7' }],
      [502, { code: 'edge.upstream_unavailable', error: 'This is not available right now.', sent: false }],
      [500, { code: 'lab.internal', error: { code: 'lab.internal', message: 'Something went wrong on our side.' } }],
      [503, { code: 'lab.internal', error: { code: 'lab.internal', message: 'Something went wrong on our side.' } }],
    ];
    for (const [status, body] of faults) {
      const lost = await call(edge, answers(status, body), { method: 'POST', headers });
      expect([lost.status, lost.body.code], lost.text).toEqual([502, 'edge.unanswered']);
      expect(lost.body.error).toMatch(/may have gone through/);
      expect(lost.body.sent).toBeUndefined();
      const looked = await call(edge, answers(status, body), { headers });
      expect([looked.status, looked.body.code], looked.text).toEqual([502, 'edge.upstream_unavailable']);
      expect(lost.text + looked.text).not.toContain('10.0.0.7');
    }
    const refusals: [number, Record<string, unknown>][] = [
      [503, { code: 'lab.closed', error: { code: 'lab.closed', message: 'Prices stand still. Nothing was started.' } }],
      [503, { error: 'lab.closed', detail: 'Nothing was started.', problems: [{ at: 'prices' }] }],
      [409, { error: 'lab.already_there', detail: 'This one runs.' }],
    ];
    for (const [status, body] of refusals)
      for (const method of ['POST', 'GET']) {
        const no = await call(edge, answers(status, body), { method, headers });
        expect(no.status, no.text).toBe(status);
        expect(no.body).toMatchObject(typeof body.error === 'string' ? body : { code: 'lab.closed' });
        if (status === 503) expect(no.text).toContain('Nothing was started.');
      }
  });

  // Catches: a page in Search that opens nothing, and an address of inside told to anybody.
  it('the list of what runs names nothing else, and no address of inside', async () => {
    const all = await call(edge, '/api/rooms');
    expect(all.status, all.text).toBe(200);
    expect(all.body.rooms).toEqual([
      { name: 'record', page: 'https://record.test' },
      { name: 'bank' },
      { name: 'lab' },
      { name: 'get-paid' },
    ]);
    expect(all.text).not.toContain('127.0.0.1');
  });
});
