import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { currentAuthorityTestReply } from './test-current-authority.js';

/**
 * How `index.ts` puts the edge together, read from the running process: the shipped entrypoint is booted with its
 * identity, bank, pay and matching upstreams pointed at loopback stand-ins that record every request they get, and each
 * test sends a request through the edge and reads the reply and what reached each stand-in.
 *
 * Every stand-in records headers and bodies, so "the edge never sends INTERNAL_SERVICE_SECRET" is checked over every
 * byte the process sent, with that secret set in its environment. The edge holds its own S2S key (dual mode), so a
 * forward with no service header shows the proxy signs nothing, not that there was nothing to sign with.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRYPOINT = join(HERE, 'index.ts');

const JWT_SECRET = 'test-only-signing-secret-at-least-32-characters-long';
const TOKENS: TokenConfig = { secret: JWT_SECRET, issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: 900 };
const OWNERSHIP = 'test-only-identity-ownership-secret-32-chars';
const INTERNAL = 'test-only-internal-service-secret-the-edge-never-holds';

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const ADMIN_SESSION = '33333333-3333-4333-8333-333333333333';
const DOWN_SESSION = '44444444-4444-4444-8444-444444444444';
const SANDBOX_KEY_ID = '55555555-5555-4555-8555-555555555555';
const LIVE_CREDENTIALS = new Set([SESSION, ADMIN_SESSION, SANDBOX_KEY_ID]);

const REVOKED_KEY = 'ifc_revoked_key_material_00000000';
const DOWN_KEY = 'ifc_identity_down_key_material_00';
const SANDBOX_KEY = 'ifc_sandbox_key_material_00000000';
const SANDBOX_HOST = 'sandbox.test';
const APP_ORIGIN = 'https://app.test';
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

/** A loopback server that records each request it gets and answers it with `answer`. */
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

/** The env the edge is booted with on top of the host's: every value index.ts reads for these tests. */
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
    EDGE_RATE_LIMIT_MAX: '300',
    EDGE_RATE_LIMIT_WINDOW_MS: '60000',
    EDGE_BODY_LIMIT_BYTES: '1048576',
    INTAFACED_SANCTIONS_REGIONS: 'AA:test-fixture-not-a-real-list',
    EDGE_KILL_STATE_PATH: '',
    EDGE_TRUST_PROXY: undefined,
    EDGE_ALLOWED_ORIGINS: APP_ORIGIN,
    EDGE_SANDBOX_HOSTS: SANDBOX_HOST,
    IDENTITY_OWNERSHIP_SECRET: OWNERSHIP,
    // Set in the host env so a read of it anywhere would show up in what the stand-ins recorded.
    INTERNAL_SERVICE_SECRET: INTERNAL,
    // The retired widget's old settings: nothing may read them.
    INFRA_LICENCE_KEY: 'test-only-retired-licence',
    INFRA_WIDGET_ORIGINS: 'https://partner.test',
    ...edgeKeys(),
    ...upstreams,
  };
}

/** A spawn env with the removed keys left out, never passed as the string "undefined". */
const defined = (env: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));

interface Edge {
  readonly child: ChildProcess;
  readonly port: number;
  readonly env: Record<string, string | undefined>;
}

/** Resolves on the edge's own "listening" log line; rejects if the process exits first. */
async function bootEdge(upstreams: Record<string, string | undefined>): Promise<Edge> {
  const port = await freePort();
  const env = edgeEnv(port, upstreams);
  const child = spawn(process.execPath, ['--import', 'tsx', ENTRYPOINT], {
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

/** One request to the edge. node:http, so a test can set the Host header a browser would. */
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

async function bearer(sessionId: string, scopes: string[] = []): Promise<string> {
  const { token } = await issueAccessToken({ userId: USER, sessionId, scopes, tier: 'basic', mfa: true }, TOKENS);
  return `Bearer ${token}`;
}

/** Identity's tRPC refusal, as its formatter puts it on the wire. */
const identityRefusal = (status: number, intafacedCode: string) => ({
  error: { message: 'refused', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: status, intafacedCode } },
});

let identity: StandIn;
let bank: StandIn;
let pay: StandIn;
let matching: StandIn;
let protocol: StandIn;
let edge: Edge;
let unwiredEdge: Edge;
const children: ChildProcess[] = [];
let sandboxToken = '';

const allStandIns = () => [identity, bank, pay, matching, protocol];

beforeAll(async () => {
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
          expectedUserId: USER,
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
  bank = await standIn((seen, res) => (seen.url === '/proxied-error' ? json(res, 400, BANK_ERROR) : json(res, 200, { ok: true })));
  pay = await standIn((seen, res) => {
    if (seen.url.startsWith('/checkout/')) {
      res.writeHead(303, { location: 'https://elsewhere.test/not-a-checkout-session' });
      return void res.end();
    }
    json(res, 200, { ok: true });
  });
  matching = await standIn((seen, res) => (seen.url === '/health' ? json(res, 200, { halted: true }) : json(res, 200, { inFlight: [] })));
  protocol = await standIn((_seen, res) => json(res, 200, { result: { data: { ok: true } } }));

  edge = await bootEdge({
    IDENTITY_URL: identity.url,
    BANK_URL: bank.url,
    PAY_URL: pay.url,
    MATCHING_URL: matching.url,
    PROTOCOL_URL: protocol.url,
  });
  children.push(edge.child);
  unwiredEdge = await bootEdge({
    IDENTITY_URL: identity.url,
    BANK_URL: bank.url,
    PAY_URL: pay.url,
    MATCHING_URL: undefined,
    PROTOCOL_URL: protocol.url,
  });
  children.push(unwiredEdge.child);
}, 120_000);

afterAll(async () => {
  for (const child of children) child.kill();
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
});
