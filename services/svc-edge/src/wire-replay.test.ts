import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { issueAccessToken, SCOPES } from '@intafaced/auth';
import { currentAuthorityTestReply } from './test-current-authority.js';
import { UPSTREAMS } from './routes.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRYPOINT = join(HERE, 'index.ts');
const JWT_SECRET = 'an-edge-wire-replay-jwt-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '33333333-3333-4333-8333-333333333333';
const ID = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'https://app.example.test';

const ROUTE_TAP = `data:text/javascript,${encodeURIComponent(`
import diagnostics from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';
diagnostics.channel('fastify.initialization').subscribe(({ fastify }) => {
  fastify.addHook('onRoute', (r) => {
    for (const method of [r.method].flat()) appendFileSync(process.env.WIRE_REPLAY_ROUTES, JSON.stringify({ method, url: r.url }) + '\\n');
  });
});
`)}`;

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

function standIn(): Server {
  return createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = req.url ?? '';
      void (async () => {
        const authority = currentAuthorityTestReply(
          `http://stand-in${url}`,
          { body: body.toString() },
          {
            expectedUserId: USER,
            expectedCredentialId: SESSION,
            currentTier: 'full',
          },
        );
        if (authority) {
          res.writeHead(authority.status, { 'content-type': 'application/json' });
          res.end(await authority.text());
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            reached: { method: req.method, url },
            headers: Object.keys(req.headers)
              .filter((h) => h.startsWith('x-') || h === 'authorization' || h === 'cookie' || h === 'content-type')
              .sort(),
            bodyBytes: body.length,
          }),
        );
      })();
    });
  });
}

function waitForListening(proc: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = '';
    const onData = (d: Buffer) => {
      output += d.toString();
      if (/listening/i.test(output)) resolve();
    };
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);
    proc.once('exit', (code) => reject(new Error(`svc-edge exited with ${code} before listening:\n${output}`)));
  });
}

const BOOT_ATTEMPTS_WHEN_PORT_TAKEN = 5;

async function boot(routesFile: string, upstreamBase: string, pickPort: () => Promise<number> = freePort) {
  for (let attempt = 1; ; attempt++) {
    writeFileSync(routesFile, '');
    try {
      return await bootOn(await pickPort(), routesFile, upstreamBase);
    } catch (error) {
      if (attempt >= BOOT_ATTEMPTS_WHEN_PORT_TAKEN || !/\bEADDRINUSE\b/.test(String(error))) throw error;
    }
  }
}

async function bootOn(port: number, routesFile: string, upstreamBase: string) {
  const urls = Object.fromEntries(UPSTREAMS.map((u) => [u.envVar, upstreamBase]));
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', ROUTE_TAP, ENTRYPOINT], {
    cwd: join(HERE, '..'),
    env: {
      PATH: process.env.PATH,
      VITEST: 'true',
      APP_ENV: 'test',
      NODE_ENV: 'test',
      SERVICE_NAME: 'svc-edge',
      HTTP_HOST: '127.0.0.1',
      HTTP_PORT: String(port),
      LOG_LEVEL: 'info',
      OTEL_ENABLED: 'false',
      JWT_ACCESS_SECRET: JWT_SECRET,
      EDGE_PRINCIPAL_SECRET: 'an-edge-wire-replay-principal-secret-long-enough',
      IDENTITY_OWNERSHIP_SECRET: 'an-edge-wire-replay-identity-read-secret-long',
      EDGE_RATE_LIMIT_MAX: '1000000',
      EDGE_RATE_LIMIT_WINDOW_MS: '60000',
      EDGE_BODY_LIMIT_BYTES: '1048576',
      INTAFACED_SANCTIONS_REGIONS: 'AA:test-fixture-not-a-real-list',
      EDGE_ALLOWED_ORIGINS: ORIGIN,
      EDGE_KILL_STATE_PATH: '',
      EDGE_COMPLIANCE_QUEUE_PATH: join(dirname(routesFile), 'compliance.json'),
      EDGE_RECONCILE_LAST_PATH: join(dirname(routesFile), 'reconcile.json'),
      WIRE_REPLAY_ROUTES: routesFile,
      ...urls,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForListening(child);
  return { child, base: `http://127.0.0.1:${port}` };
}

type Caller = { readonly name: string; readonly headers: () => Promise<Record<string, string>> };

const bearer = async (scopes: readonly string[], mfa: boolean) => {
  const { token } = await issueAccessToken(
    { userId: USER, sessionId: SESSION, scopes: [...scopes] as never, tier: 'full', mfa },
    { secret: JWT_SECRET, issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: 900 },
  );
  return { authorization: `Bearer ${token}` };
};

const CALLERS: readonly Caller[] = [
  { name: 'anon', headers: async () => ({}) },
  { name: 'bad-token', headers: async () => ({ authorization: 'Bearer not.a.token' }) },
  { name: 'api-key', headers: async () => ({ authorization: 'Bearer ifc_replayplaceholderkey' }) },
  { name: 'no-scope', headers: () => bearer([], false) },
  { name: 'all', headers: () => bearer(SCOPES, true) },
];

const BODIES: ReadonlyArray<[string, string | undefined]> = [
  ['absent', undefined],
  ['wrong-type', '7'],
];

function apiPaths(): string[] {
  const own = UPSTREAMS.flatMap((u) => [`${u.prefix}/health`, `${u.prefix}/internal/jobs`, `${u.prefix}/trpc/x.y?input=%7B%7D`]);
  return [
    ...own,
    '/api/unknown/x',
    '/api/bank/../ledger/post',
    '/api/bank/%2e%2e/x',
    '/api/bank//health',
    '/api/bank/test-partner/venue',
    '/api/pay/v1/payments',
    '/api/pay/checkout/x',
    '/api/v1/orders',
    '/api/identity/trpc/auth.refresh',
  ];
}

const COMMON = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

type Answer = { status: number; headers: Record<string, string>; body: string };

const KEPT_HEADERS =
  /^(content-type|location|retry-after|www-authenticate|allow|access-control-.*|x-intafaced-.*|x-ratelimit-limit|cache-control|vary|set-cookie|content-security-policy|x-frame-options|x-content-type-options|strict-transport-security|referrer-policy|cross-origin-.*|idempotency-.*)$/;

const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const FIXED_IDS = new Set([USER, SESSION, ID]);

function steady(text: string, path: string): string {
  let out = text.replace(ISO, '<time>').replace(UUID, (id) => (FIXED_IDS.has(id) ? id : '<uuid>'));
  if (path.startsWith('/metrics'))
    out = out
      .split('\n')
      .filter((l) => l.startsWith('# '))
      .join('\n');
  return out.replace(/"(serverReceived|serverSent|receivedAt|sentAt|uptimeSeconds|durationMs)":\s*[0-9.]+/g, '"$1":"<n>"');
}

function raw(base: string, method: string, path: string, headers: Record<string, string>, body: string | undefined) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((resolve, reject) => {
    const req = request(`${base}${path}`, { method, headers, agent: false }, (res) => {
      if (req.reusedSocket) reject(new Error(`${method} ${path} went out on a reused socket; every request needs its own`));
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function send(base: string, method: string, path: string, body: string | undefined, h: Record<string, string>, origin: boolean) {
  const headers: Record<string, string> = { ...h, ...(origin ? { origin: ORIGIN } : {}) };
  if (method === 'OPTIONS') headers['access-control-request-method'] = 'POST';
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await raw(base, method, path, headers, body);
  const kept: Record<string, string> = {};
  for (const k of Object.keys(res.headers).sort()) if (KEPT_HEADERS.test(k)) kept[k] = steady([res.headers[k]].flat().join(', '), path);
  return { status: res.status, headers: kept, body: steady(res.body, path) } satisfies Answer;
}

interface Golden {
  readonly routes: string[];
  readonly answers: Record<string, Record<string, Answer>>;
}

async function replay(): Promise<Golden> {
  const dir = mkdtempSync(join(tmpdir(), 'edge-wire-replay-'));
  const routesFile = join(dir, 'routes.jsonl');
  writeFileSync(routesFile, '');
  const upstream = standIn();
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const { child, base } = await boot(routesFile, `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
  try {
    const mounted = readFileSync(routesFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { method: string; url: string });
    const routes = mounted.map((r) => `${r.method} ${r.url}`);
    const requests: Array<{ method: string; path: string }> = [];
    for (const r of mounted) {
      if (r.method === 'HEAD') continue;
      if (r.url === '/api/*') {
        for (const path of COMMON.includes(r.method) ? apiPaths() : ['/api/bank/health']) requests.push({ method: r.method, path });
        continue;
      }
      requests.push({ method: r.method, path: r.url.replace(/:[A-Za-z]+/g, ID).replace(/\*$/, 'x') });
    }
    requests.push({ method: 'GET', path: '/not-a-route' });
    const callers = await Promise.all(CALLERS.map(async (c) => [c.name, await c.headers()] as const));
    const answers: Golden['answers'] = {};
    for (const { method, path } of requests.sort((a, b) => `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`))) {
      const key = `${method} ${path}`;
      if (answers[key]) continue;
      const row: Record<string, Answer> = {};
      const bodies = method === 'GET' || method === 'DELETE' || method === 'OPTIONS' ? BODIES.slice(0, 1) : BODIES;
      for (const [inputName, body] of bodies)
        for (const [callerName, h] of method === 'OPTIONS' ? callers.slice(0, 1) : callers)
          row[`${inputName} ${callerName}`] = await send(base, method, path, body, h, method === 'OPTIONS' || callerName === 'all');
      answers[key] = row;
    }
    return { routes, answers };
  } finally {
    child.kill();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
}

const EXPECTED_ROUTES: readonly string[] = [
  'GET /metrics',
  'HEAD /metrics',
  'GET /health',
  'HEAD /health',
  'GET /ready',
  'HEAD /ready',
  'GET /admin/status',
  'HEAD /admin/status',
  'GET /admin/compliance/queue',
  'HEAD /admin/compliance/queue',
  'POST /admin/compliance/queue/open',
  'POST /admin/compliance/queue/disposition',
  'GET /admin/kill-switches',
  'HEAD /admin/kill-switches',
  'POST /admin/kill-switches',
  'GET /admin/ledger/freeze',
  'HEAD /admin/ledger/freeze',
  'POST /admin/ledger/:action',
  'GET /admin/ledger/reconcile',
  'HEAD /admin/ledger/reconcile',
  'POST /admin/ledger/reconcile',
  'GET /admin/ledger/reconciliation/controls',
  'HEAD /admin/ledger/reconciliation/controls',
  'POST /admin/ledger/reconciliation/controls/runs',
  'POST /admin/ledger/reconciliation/controls',
  'POST /admin/ledger/reconciliation/controls/update',
  'POST /admin/ledger/reconciliation/controls/run',
  'GET /admin/ledger/transactions/:txId',
  'HEAD /admin/ledger/transactions/:txId',
  'GET /admin/ledger/trace',
  'HEAD /admin/ledger/trace',
  'GET /admin/ledger/transactions',
  'HEAD /admin/ledger/transactions',
  'GET /admin/ledger/accounts',
  'HEAD /admin/ledger/accounts',
  'GET /admin/ledger/stats',
  'HEAD /admin/ledger/stats',
  'GET /api/edge/rate-limits/costs',
  'HEAD /api/edge/rate-limits/costs',
  'GET /api/edge/rate-limits/keys/:keyId/usage',
  'HEAD /api/edge/rate-limits/keys/:keyId/usage',
  'GET /api/edge/rate-limits/usage',
  'HEAD /api/edge/rate-limits/usage',
  'GET /api/*',
  'HEAD /api/*',
  'TRACE /api/*',
  'DELETE /api/*',
  'OPTIONS /api/*',
  'PATCH /api/*',
  'PUT /api/*',
  'POST /api/*',
  'QUERY /api/*',
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: { '204:empty+cors': 'absent:anon' },
  P1: {
    '404:edge.s2s_not_proxied+sec':
      'absent:anon|absent:api-key|absent:bad-token|absent:no-scope|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token|wrong-type:no-scope',
    '404:edge.s2s_not_proxied+sec+cors': 'absent:all|wrong-type:all',
  },
  P2: {
    '200:proxied(DELETE)+sec': 'absent:anon|absent:bad-token',
    '200:proxied(DELETE+p)+sec': 'absent:no-scope',
    '200:proxied(DELETE+p)+sec+cors': 'absent:all',
    '503:edge.authority_unavailable+sec': 'absent:api-key',
  },
  P3: {
    '200:proxied(GET)+sec': 'absent:anon|absent:bad-token',
    '200:proxied(GET+p)+sec': 'absent:no-scope',
    '200:proxied(GET+p)+sec+cors': 'absent:all',
    '503:edge.authority_unavailable+sec': 'absent:api-key',
  },
  P4: {
    '200:proxied(PATCH)+sec': 'absent:anon|absent:bad-token|wrong-type:anon|wrong-type:bad-token',
    '200:proxied(PATCH+p)+sec': 'absent:no-scope|wrong-type:no-scope',
    '200:proxied(PATCH+p)+sec+cors': 'absent:all|wrong-type:all',
    '503:edge.authority_unavailable+sec': 'absent:api-key|wrong-type:api-key',
  },
  P5: {
    '200:proxied(POST)+sec': 'absent:anon|absent:bad-token|wrong-type:anon|wrong-type:bad-token',
    '200:proxied(POST+p)+sec': 'absent:no-scope|wrong-type:no-scope',
    '200:proxied(POST+p)+sec+cors': 'absent:all|wrong-type:all',
    '503:edge.authority_unavailable+sec': 'absent:api-key|wrong-type:api-key',
  },
  P6: {
    '200:proxied(PUT)+sec': 'absent:anon|absent:bad-token|wrong-type:anon|wrong-type:bad-token',
    '200:proxied(PUT+p)+sec': 'absent:no-scope|wrong-type:no-scope',
    '200:proxied(PUT+p)+sec+cors': 'absent:all|wrong-type:all',
    '503:edge.authority_unavailable+sec': 'absent:api-key|wrong-type:api-key',
  },
  P7: {
    '404:edge.s2s_not_proxied+sec': 'absent:anon|absent:api-key|absent:bad-token|absent:no-scope',
    '404:edge.s2s_not_proxied+sec+cors': 'absent:all',
  },
  P8: {
    '404:edge.no_route+sec':
      'absent:anon|absent:api-key|absent:bad-token|absent:no-scope|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token|wrong-type:no-scope',
    '404:edge.no_route+sec+cors': 'absent:all|wrong-type:all',
  },
  P9: {
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token',
    '403:scope.denied+sec': 'absent:no-scope',
    '503:edge.ledger_unreachable+sec': 'absent:all',
  },
  P10: {
    '404:edge.no_route+sec': 'absent:anon|absent:api-key|absent:bad-token|absent:no-scope',
    '404:edge.no_route+sec+cors': 'absent:all',
  },
  P11: {
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token',
    '403:scope.denied+sec': 'absent:no-scope|wrong-type:no-scope',
    '503:edge.ledger_unreachable+sec': 'absent:all|wrong-type:all',
  },
  P12: {
    '400:edge.unresolvable_path+sec':
      'absent:anon|absent:api-key|absent:bad-token|absent:no-scope|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token|wrong-type:no-scope',
    '400:edge.unresolvable_path+sec+cors': 'absent:all|wrong-type:all',
  },
  P13: {
    '400:edge.unresolvable_path+sec': 'absent:anon|absent:api-key|absent:bad-token|absent:no-scope',
    '400:edge.unresolvable_path+sec+cors': 'absent:all',
  },
  P14: {
    '200:json+sec': 'absent:all',
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token',
    '403:scope.denied+sec': 'absent:no-scope',
  },
  P15: {
    '200:json+sec': 'absent:no-scope',
    '200:json+sec+cors': 'absent:all',
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token',
  },
  P16: { '200:OK+sec': 'absent:anon|absent:api-key|absent:bad-token|absent:no-scope', '200:OK+sec+cors': 'absent:all' },
  P17: {
    '200:OK+sec': 'absent:all',
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token',
    '403:scope.denied+sec': 'absent:no-scope',
  },
  P18: { '200:json+sec': 'absent:anon|absent:api-key|absent:bad-token|absent:no-scope', '200:json+sec+cors': 'absent:all' },
  P19: { '200:raw': 'absent:all|absent:anon|absent:api-key|absent:bad-token|absent:no-scope' },
  P20: { '404:Not Found+sec': 'absent:all|absent:anon|absent:api-key|absent:bad-token|absent:no-scope' },
  P21: {
    '400:edge.invalid_compliance_disposition+sec': 'absent:all|wrong-type:all',
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token',
    '403:scope.denied+sec': 'absent:no-scope|wrong-type:no-scope',
  },
  P22: {
    '400:edge.invalid_compliance_open+sec': 'absent:all|wrong-type:all',
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token',
    '403:scope.denied+sec': 'absent:no-scope|wrong-type:no-scope',
  },
  P23: {
    '400:edge.invalid_kill_switch+sec': 'absent:all|wrong-type:all',
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token',
    '403:scope.denied+sec': 'absent:no-scope|wrong-type:no-scope',
  },
  P24: {
    '404:edge.no_route+sec':
      'absent:all|absent:anon|absent:api-key|absent:bad-token|absent:no-scope|wrong-type:all|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token|wrong-type:no-scope',
  },
  P25: {
    '401:token.invalid+sec': 'absent:anon|absent:api-key|absent:bad-token|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token',
    '403:scope.denied+sec': 'absent:no-scope|wrong-type:no-scope',
    '500:Internal Server Error+sec': 'absent:all',
    '503:edge.ledger_unreachable+sec': 'wrong-type:all',
  },
  P26: {
    '200:proxied(QUERY)+sec': 'wrong-type:anon|wrong-type:bad-token',
    '200:proxied(QUERY+p)+sec': 'wrong-type:no-scope',
    '200:proxied(QUERY+p)+sec+cors': 'wrong-type:all',
    '400:edge.request_invalid+sec': 'absent:anon|absent:api-key|absent:bad-token|absent:no-scope',
    '400:edge.request_invalid+sec+cors': 'absent:all',
    '503:edge.authority_unavailable+sec': 'wrong-type:api-key',
  },
  P27: {
    '400:Bad Request': 'wrong-type:all|wrong-type:anon|wrong-type:api-key|wrong-type:bad-token|wrong-type:no-scope',
    '502:edge.upstream_unavailable+sec': 'absent:anon|absent:bad-token|absent:no-scope',
    '502:edge.upstream_unavailable+sec+cors': 'absent:all',
    '503:edge.authority_unavailable+sec': 'absent:api-key',
  },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'OPTIONS /api/agents/health',
    'OPTIONS /api/agents/internal/jobs',
    'OPTIONS /api/agents/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/bank/%2e%2e/x',
    'OPTIONS /api/bank/../ledger/post',
    'OPTIONS /api/bank//health',
    'OPTIONS /api/bank/health',
    'OPTIONS /api/bank/internal/jobs',
    'OPTIONS /api/bank/test-partner/venue',
    'OPTIONS /api/bank/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/campaigns/health',
    'OPTIONS /api/campaigns/internal/jobs',
    'OPTIONS /api/campaigns/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/dex/health',
    'OPTIONS /api/dex/internal/jobs',
    'OPTIONS /api/dex/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/identity/health',
    'OPTIONS /api/identity/internal/jobs',
    'OPTIONS /api/identity/trpc/auth.refresh',
    'OPTIONS /api/identity/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/indexer/health',
    'OPTIONS /api/indexer/internal/jobs',
    'OPTIONS /api/indexer/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/notify/health',
    'OPTIONS /api/notify/internal/jobs',
    'OPTIONS /api/notify/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/ops/health',
    'OPTIONS /api/ops/internal/jobs',
    'OPTIONS /api/ops/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/p2p/health',
    'OPTIONS /api/p2p/internal/jobs',
    'OPTIONS /api/p2p/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/pay/checkout/x',
    'OPTIONS /api/pay/health',
    'OPTIONS /api/pay/internal/jobs',
    'OPTIONS /api/pay/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/pay/v1/payments',
    'OPTIONS /api/protocol/health',
    'OPTIONS /api/protocol/internal/jobs',
    'OPTIONS /api/protocol/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/quant/health',
    'OPTIONS /api/quant/internal/jobs',
    'OPTIONS /api/quant/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/support/health',
    'OPTIONS /api/support/internal/jobs',
    'OPTIONS /api/support/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/tax/health',
    'OPTIONS /api/tax/internal/jobs',
    'OPTIONS /api/tax/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/token/health',
    'OPTIONS /api/token/internal/jobs',
    'OPTIONS /api/token/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/trade/health',
    'OPTIONS /api/trade/internal/jobs',
    'OPTIONS /api/trade/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/unknown/x',
    'OPTIONS /api/v1/health',
    'OPTIONS /api/v1/internal/jobs',
    'OPTIONS /api/v1/orders',
    'OPTIONS /api/v1/stream/token/health',
    'OPTIONS /api/v1/stream/token/internal/jobs',
    'OPTIONS /api/v1/stream/token/trpc/x.y?input=%7B%7D',
    'OPTIONS /api/v1/trpc/x.y?input=%7B%7D',
  ],
  P1: [
    'PATCH /api/agents/internal/jobs',
    'PATCH /api/bank/internal/jobs',
    'PATCH /api/bank/test-partner/venue',
    'PATCH /api/campaigns/internal/jobs',
    'PATCH /api/dex/internal/jobs',
    'PATCH /api/identity/internal/jobs',
    'PATCH /api/indexer/internal/jobs',
    'PATCH /api/notify/internal/jobs',
    'PATCH /api/ops/internal/jobs',
    'PATCH /api/p2p/internal/jobs',
    'PATCH /api/pay/internal/jobs',
    'PATCH /api/protocol/internal/jobs',
    'PATCH /api/quant/internal/jobs',
    'PATCH /api/support/internal/jobs',
    'PATCH /api/tax/internal/jobs',
    'PATCH /api/token/internal/jobs',
    'PATCH /api/trade/internal/jobs',
    'POST /api/agents/internal/jobs',
    'POST /api/bank/internal/jobs',
    'POST /api/bank/test-partner/venue',
    'POST /api/campaigns/internal/jobs',
    'POST /api/dex/internal/jobs',
    'POST /api/identity/internal/jobs',
    'POST /api/indexer/internal/jobs',
    'POST /api/notify/internal/jobs',
    'POST /api/ops/internal/jobs',
    'POST /api/p2p/internal/jobs',
    'POST /api/pay/internal/jobs',
    'POST /api/protocol/internal/jobs',
    'POST /api/quant/internal/jobs',
    'POST /api/support/internal/jobs',
    'POST /api/tax/internal/jobs',
    'POST /api/token/internal/jobs',
    'POST /api/trade/internal/jobs',
    'PUT /api/agents/internal/jobs',
    'PUT /api/bank/internal/jobs',
    'PUT /api/bank/test-partner/venue',
    'PUT /api/campaigns/internal/jobs',
    'PUT /api/dex/internal/jobs',
    'PUT /api/identity/internal/jobs',
    'PUT /api/indexer/internal/jobs',
    'PUT /api/notify/internal/jobs',
    'PUT /api/ops/internal/jobs',
    'PUT /api/p2p/internal/jobs',
    'PUT /api/pay/internal/jobs',
    'PUT /api/protocol/internal/jobs',
    'PUT /api/quant/internal/jobs',
    'PUT /api/support/internal/jobs',
    'PUT /api/tax/internal/jobs',
    'PUT /api/token/internal/jobs',
    'PUT /api/trade/internal/jobs',
  ],
  P2: [
    'DELETE /api/agents/health',
    'DELETE /api/agents/trpc/x.y?input=%7B%7D',
    'DELETE /api/bank/health',
    'DELETE /api/bank/trpc/x.y?input=%7B%7D',
    'DELETE /api/campaigns/health',
    'DELETE /api/campaigns/trpc/x.y?input=%7B%7D',
    'DELETE /api/dex/health',
    'DELETE /api/dex/trpc/x.y?input=%7B%7D',
    'DELETE /api/identity/health',
    'DELETE /api/identity/trpc/auth.refresh',
    'DELETE /api/identity/trpc/x.y?input=%7B%7D',
    'DELETE /api/indexer/health',
    'DELETE /api/indexer/trpc/x.y?input=%7B%7D',
    'DELETE /api/notify/health',
    'DELETE /api/notify/trpc/x.y?input=%7B%7D',
    'DELETE /api/ops/health',
    'DELETE /api/ops/trpc/x.y?input=%7B%7D',
    'DELETE /api/p2p/health',
    'DELETE /api/p2p/trpc/x.y?input=%7B%7D',
    'DELETE /api/pay/checkout/x',
    'DELETE /api/pay/health',
    'DELETE /api/pay/trpc/x.y?input=%7B%7D',
    'DELETE /api/pay/v1/payments',
    'DELETE /api/protocol/health',
    'DELETE /api/protocol/trpc/x.y?input=%7B%7D',
    'DELETE /api/quant/health',
    'DELETE /api/quant/trpc/x.y?input=%7B%7D',
    'DELETE /api/support/health',
    'DELETE /api/support/trpc/x.y?input=%7B%7D',
    'DELETE /api/tax/health',
    'DELETE /api/tax/trpc/x.y?input=%7B%7D',
    'DELETE /api/token/health',
    'DELETE /api/token/trpc/x.y?input=%7B%7D',
    'DELETE /api/trade/health',
    'DELETE /api/trade/trpc/x.y?input=%7B%7D',
    'DELETE /api/v1/health',
    'DELETE /api/v1/internal/jobs',
    'DELETE /api/v1/orders',
    'DELETE /api/v1/stream/token/health',
    'DELETE /api/v1/stream/token/internal/jobs',
    'DELETE /api/v1/stream/token/trpc/x.y?input=%7B%7D',
    'DELETE /api/v1/trpc/x.y?input=%7B%7D',
  ],
  P3: [
    'GET /api/agents/health',
    'GET /api/agents/trpc/x.y?input=%7B%7D',
    'GET /api/bank/health',
    'GET /api/bank/trpc/x.y?input=%7B%7D',
    'GET /api/campaigns/health',
    'GET /api/campaigns/trpc/x.y?input=%7B%7D',
    'GET /api/dex/health',
    'GET /api/dex/trpc/x.y?input=%7B%7D',
    'GET /api/identity/health',
    'GET /api/identity/trpc/auth.refresh',
    'GET /api/identity/trpc/x.y?input=%7B%7D',
    'GET /api/indexer/health',
    'GET /api/indexer/trpc/x.y?input=%7B%7D',
    'GET /api/notify/health',
    'GET /api/notify/trpc/x.y?input=%7B%7D',
    'GET /api/ops/health',
    'GET /api/ops/trpc/x.y?input=%7B%7D',
    'GET /api/p2p/health',
    'GET /api/p2p/trpc/x.y?input=%7B%7D',
    'GET /api/pay/checkout/x',
    'GET /api/pay/health',
    'GET /api/pay/trpc/x.y?input=%7B%7D',
    'GET /api/pay/v1/payments',
    'GET /api/protocol/health',
    'GET /api/protocol/trpc/x.y?input=%7B%7D',
    'GET /api/quant/health',
    'GET /api/quant/trpc/x.y?input=%7B%7D',
    'GET /api/support/health',
    'GET /api/support/trpc/x.y?input=%7B%7D',
    'GET /api/tax/health',
    'GET /api/tax/trpc/x.y?input=%7B%7D',
    'GET /api/token/health',
    'GET /api/token/trpc/x.y?input=%7B%7D',
    'GET /api/trade/health',
    'GET /api/trade/trpc/x.y?input=%7B%7D',
    'GET /api/v1/health',
    'GET /api/v1/internal/jobs',
    'GET /api/v1/orders',
    'GET /api/v1/stream/token/health',
    'GET /api/v1/stream/token/internal/jobs',
    'GET /api/v1/stream/token/trpc/x.y?input=%7B%7D',
    'GET /api/v1/trpc/x.y?input=%7B%7D',
  ],
  P4: [
    'PATCH /api/agents/health',
    'PATCH /api/agents/trpc/x.y?input=%7B%7D',
    'PATCH /api/bank/health',
    'PATCH /api/bank/trpc/x.y?input=%7B%7D',
    'PATCH /api/campaigns/health',
    'PATCH /api/campaigns/trpc/x.y?input=%7B%7D',
    'PATCH /api/dex/health',
    'PATCH /api/dex/trpc/x.y?input=%7B%7D',
    'PATCH /api/identity/health',
    'PATCH /api/identity/trpc/auth.refresh',
    'PATCH /api/identity/trpc/x.y?input=%7B%7D',
    'PATCH /api/indexer/health',
    'PATCH /api/indexer/trpc/x.y?input=%7B%7D',
    'PATCH /api/notify/health',
    'PATCH /api/notify/trpc/x.y?input=%7B%7D',
    'PATCH /api/ops/health',
    'PATCH /api/ops/trpc/x.y?input=%7B%7D',
    'PATCH /api/p2p/health',
    'PATCH /api/p2p/trpc/x.y?input=%7B%7D',
    'PATCH /api/pay/checkout/x',
    'PATCH /api/pay/health',
    'PATCH /api/pay/trpc/x.y?input=%7B%7D',
    'PATCH /api/pay/v1/payments',
    'PATCH /api/protocol/health',
    'PATCH /api/protocol/trpc/x.y?input=%7B%7D',
    'PATCH /api/quant/health',
    'PATCH /api/quant/trpc/x.y?input=%7B%7D',
    'PATCH /api/support/health',
    'PATCH /api/support/trpc/x.y?input=%7B%7D',
    'PATCH /api/tax/health',
    'PATCH /api/tax/trpc/x.y?input=%7B%7D',
    'PATCH /api/token/health',
    'PATCH /api/token/trpc/x.y?input=%7B%7D',
    'PATCH /api/trade/health',
    'PATCH /api/trade/trpc/x.y?input=%7B%7D',
    'PATCH /api/v1/health',
    'PATCH /api/v1/internal/jobs',
    'PATCH /api/v1/orders',
    'PATCH /api/v1/stream/token/health',
    'PATCH /api/v1/stream/token/internal/jobs',
    'PATCH /api/v1/stream/token/trpc/x.y?input=%7B%7D',
    'PATCH /api/v1/trpc/x.y?input=%7B%7D',
  ],
  P5: [
    'POST /api/agents/health',
    'POST /api/agents/trpc/x.y?input=%7B%7D',
    'POST /api/bank/health',
    'POST /api/bank/trpc/x.y?input=%7B%7D',
    'POST /api/campaigns/health',
    'POST /api/campaigns/trpc/x.y?input=%7B%7D',
    'POST /api/dex/health',
    'POST /api/dex/trpc/x.y?input=%7B%7D',
    'POST /api/identity/health',
    'POST /api/identity/trpc/auth.refresh',
    'POST /api/identity/trpc/x.y?input=%7B%7D',
    'POST /api/indexer/health',
    'POST /api/indexer/trpc/x.y?input=%7B%7D',
    'POST /api/notify/health',
    'POST /api/notify/trpc/x.y?input=%7B%7D',
    'POST /api/ops/health',
    'POST /api/ops/trpc/x.y?input=%7B%7D',
    'POST /api/p2p/health',
    'POST /api/p2p/trpc/x.y?input=%7B%7D',
    'POST /api/pay/checkout/x',
    'POST /api/pay/health',
    'POST /api/pay/trpc/x.y?input=%7B%7D',
    'POST /api/pay/v1/payments',
    'POST /api/protocol/health',
    'POST /api/protocol/trpc/x.y?input=%7B%7D',
    'POST /api/quant/health',
    'POST /api/quant/trpc/x.y?input=%7B%7D',
    'POST /api/support/health',
    'POST /api/support/trpc/x.y?input=%7B%7D',
    'POST /api/tax/health',
    'POST /api/tax/trpc/x.y?input=%7B%7D',
    'POST /api/token/health',
    'POST /api/token/trpc/x.y?input=%7B%7D',
    'POST /api/trade/health',
    'POST /api/trade/trpc/x.y?input=%7B%7D',
    'POST /api/v1/health',
    'POST /api/v1/internal/jobs',
    'POST /api/v1/orders',
    'POST /api/v1/stream/token/health',
    'POST /api/v1/stream/token/internal/jobs',
    'POST /api/v1/stream/token/trpc/x.y?input=%7B%7D',
    'POST /api/v1/trpc/x.y?input=%7B%7D',
  ],
  P6: [
    'PUT /api/agents/health',
    'PUT /api/agents/trpc/x.y?input=%7B%7D',
    'PUT /api/bank/health',
    'PUT /api/bank/trpc/x.y?input=%7B%7D',
    'PUT /api/campaigns/health',
    'PUT /api/campaigns/trpc/x.y?input=%7B%7D',
    'PUT /api/dex/health',
    'PUT /api/dex/trpc/x.y?input=%7B%7D',
    'PUT /api/identity/health',
    'PUT /api/identity/trpc/auth.refresh',
    'PUT /api/identity/trpc/x.y?input=%7B%7D',
    'PUT /api/indexer/health',
    'PUT /api/indexer/trpc/x.y?input=%7B%7D',
    'PUT /api/notify/health',
    'PUT /api/notify/trpc/x.y?input=%7B%7D',
    'PUT /api/ops/health',
    'PUT /api/ops/trpc/x.y?input=%7B%7D',
    'PUT /api/p2p/health',
    'PUT /api/p2p/trpc/x.y?input=%7B%7D',
    'PUT /api/pay/checkout/x',
    'PUT /api/pay/health',
    'PUT /api/pay/trpc/x.y?input=%7B%7D',
    'PUT /api/pay/v1/payments',
    'PUT /api/protocol/health',
    'PUT /api/protocol/trpc/x.y?input=%7B%7D',
    'PUT /api/quant/health',
    'PUT /api/quant/trpc/x.y?input=%7B%7D',
    'PUT /api/support/health',
    'PUT /api/support/trpc/x.y?input=%7B%7D',
    'PUT /api/tax/health',
    'PUT /api/tax/trpc/x.y?input=%7B%7D',
    'PUT /api/token/health',
    'PUT /api/token/trpc/x.y?input=%7B%7D',
    'PUT /api/trade/health',
    'PUT /api/trade/trpc/x.y?input=%7B%7D',
    'PUT /api/v1/health',
    'PUT /api/v1/internal/jobs',
    'PUT /api/v1/orders',
    'PUT /api/v1/stream/token/health',
    'PUT /api/v1/stream/token/internal/jobs',
    'PUT /api/v1/stream/token/trpc/x.y?input=%7B%7D',
    'PUT /api/v1/trpc/x.y?input=%7B%7D',
  ],
  P7: [
    'DELETE /api/agents/internal/jobs',
    'DELETE /api/bank/internal/jobs',
    'DELETE /api/bank/test-partner/venue',
    'DELETE /api/campaigns/internal/jobs',
    'DELETE /api/dex/internal/jobs',
    'DELETE /api/identity/internal/jobs',
    'DELETE /api/indexer/internal/jobs',
    'DELETE /api/notify/internal/jobs',
    'DELETE /api/ops/internal/jobs',
    'DELETE /api/p2p/internal/jobs',
    'DELETE /api/pay/internal/jobs',
    'DELETE /api/protocol/internal/jobs',
    'DELETE /api/quant/internal/jobs',
    'DELETE /api/support/internal/jobs',
    'DELETE /api/tax/internal/jobs',
    'DELETE /api/token/internal/jobs',
    'DELETE /api/trade/internal/jobs',
    'GET /api/agents/internal/jobs',
    'GET /api/bank/internal/jobs',
    'GET /api/bank/test-partner/venue',
    'GET /api/campaigns/internal/jobs',
    'GET /api/dex/internal/jobs',
    'GET /api/identity/internal/jobs',
    'GET /api/indexer/internal/jobs',
    'GET /api/notify/internal/jobs',
    'GET /api/ops/internal/jobs',
    'GET /api/p2p/internal/jobs',
    'GET /api/pay/internal/jobs',
    'GET /api/protocol/internal/jobs',
    'GET /api/quant/internal/jobs',
    'GET /api/support/internal/jobs',
    'GET /api/tax/internal/jobs',
    'GET /api/token/internal/jobs',
    'GET /api/trade/internal/jobs',
  ],
  P8: [
    'PATCH /api/bank/%2e%2e/x',
    'PATCH /api/bank/../ledger/post',
    'PATCH /api/unknown/x',
    'POST /api/bank/%2e%2e/x',
    'POST /api/bank/../ledger/post',
    'POST /api/unknown/x',
    'PUT /api/bank/%2e%2e/x',
    'PUT /api/bank/../ledger/post',
    'PUT /api/unknown/x',
  ],
  P9: [
    'GET /admin/ledger/accounts',
    'GET /admin/ledger/freeze',
    'GET /admin/ledger/reconcile',
    'GET /admin/ledger/reconciliation/controls',
    'GET /admin/ledger/stats',
    'GET /admin/ledger/trace',
    'GET /admin/ledger/transactions',
    'GET /admin/ledger/transactions/22222222-2222-4222-8222-222222222222',
  ],
  P10: [
    'DELETE /api/bank/%2e%2e/x',
    'DELETE /api/bank/../ledger/post',
    'DELETE /api/unknown/x',
    'GET /api/bank/%2e%2e/x',
    'GET /api/bank/../ledger/post',
    'GET /api/unknown/x',
  ],
  P11: [
    'POST /admin/ledger/reconcile',
    'POST /admin/ledger/reconciliation/controls',
    'POST /admin/ledger/reconciliation/controls/runs',
    'POST /admin/ledger/reconciliation/controls/update',
  ],
  P12: ['PATCH /api/bank//health', 'POST /api/bank//health', 'PUT /api/bank//health'],
  P13: ['DELETE /api/bank//health', 'GET /api/bank//health'],
  P14: ['GET /admin/compliance/queue', 'GET /admin/kill-switches'],
  P15: ['GET /api/edge/rate-limits/keys/22222222-2222-4222-8222-222222222222/usage', 'GET /api/edge/rate-limits/usage'],
  P16: ['GET /health', 'GET /ready'],
  P17: ['GET /admin/status'],
  P18: ['GET /api/edge/rate-limits/costs'],
  P19: ['GET /metrics'],
  P20: ['GET /not-a-route'],
  P21: ['POST /admin/compliance/queue/disposition'],
  P22: ['POST /admin/compliance/queue/open'],
  P23: ['POST /admin/kill-switches'],
  P24: ['POST /admin/ledger/22222222-2222-4222-8222-222222222222'],
  P25: ['POST /admin/ledger/reconciliation/controls/run'],
  P26: ['QUERY /api/bank/health'],
  P27: ['TRACE /api/bank/health'],
};

function sigOf(status: number, body: string, headers: Record<string, string>): string {
  const sec =
    (headers['x-frame-options'] === 'DENY' && headers['x-content-type-options'] === 'nosniff' ? '+sec' : '') +
    (headers['access-control-allow-origin'] === ORIGIN ? '+cors' : '');
  const base = (() => {
    if (!body) return `${status}:empty`;
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(body) as Record<string, unknown>;
    } catch {
      return `${status}:raw`;
    }
    if (b && typeof b === 'object' && !Array.isArray(b)) {
      if (b.error && typeof b.error === 'object') {
        const err = b.error as {
          code?: unknown;
          message?: string;
          data?: { code?: unknown; intafacedCode?: unknown; cause?: { code?: unknown } };
        };
        const code = err.data?.cause?.code ?? err.data?.intafacedCode ?? err.data?.code ?? err.code;
        const scope = /Scope "([^"]+)" is required/.exec(String(err.message ?? ''));
        return scope ? `${status}:${String(code)}(${scope[1]})` : `${status}:${String(code)}`;
      }
      if ('code' in b) return `${status}:${String(b.code)}`;
      if (typeof b.error === 'string') return `${status}:${b.error}`;
      if (b.reached && typeof b.reached === 'object') {
        const r = b.reached as { method?: string };
        const hdrs = Array.isArray(b.headers) ? (b.headers as string[]) : [];
        return `${status}:proxied(${String(r.method)}${hdrs.includes('x-intafaced-principal') ? '+p' : ''})`;
      }
      if ('result' in b || 'ok' in b || 'ready' in b || 'status' in b) return `${status}:OK`;
    }
    return `${status}:json`;
  })();
  return base + sec;
}

function expandProfiles(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [pid, calls] of Object.entries(DOORS)) {
    const row: Record<string, string> = {};
    for (const [sig, keys] of Object.entries(PROFILES[pid]!)) for (const k of keys.split('|')) row[k] = sig;
    for (const call of calls) out[call] = row;
  }
  return out;
}

describe('the wire replay: svc-edge enforces every route and door policy', () => {
  it('every route and caller/input gets the expected status, security/CORS headers, and error/proxy policy', async () => {
    const now = await replay();
    expect(now.routes).toEqual(EXPECTED_ROUTES);
    const expected = expandProfiles();
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(expected).sort());
    const diffs: string[] = [];
    for (const [call, row] of Object.entries(expected)) {
      const actualRow = now.answers[call] ?? {};
      for (const [key, want] of Object.entries(row)) {
        const [inp, clr] = key.split(':') as [string, string];
        const a = actualRow[`${inp} ${clr}`];
        const got = a ? sigOf(a.status, a.body, a.headers) : 'MISSING';
        if (got !== want) diffs.push(`${call} ${key}: want ${want}, got ${got}`);
      }
    }
    expect(diffs).toEqual([]);
  }, 300_000);
});

describe('the wire replay boot', () => {
  // Catches: the wire replay dying on EADDRINUSE when a parallel test takes freePort()'s port before svc-edge binds it; only a run that loses that race shows it, so the replay alone passes almost always
  it('starts on another port when its first port is taken before svc-edge binds it', async () => {
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(0, '127.0.0.1', resolve));
    const takenPort = (taken.address() as AddressInfo).port;
    const dir = mkdtempSync(join(tmpdir(), 'edge-wire-boot-'));
    const routesFile = join(dir, 'routes.jsonl');
    const picks = [takenPort];
    const { child, base } = await boot(routesFile, 'http://127.0.0.1:9', async () => picks.shift() ?? freePort());
    try {
      expect(base).not.toBe(`http://127.0.0.1:${takenPort}`);
      const routes = readFileSync(routesFile, 'utf8').split('\n').filter(Boolean);
      expect(routes.length).toBeGreaterThan(0);
      expect(new Set(routes).size).toBe(routes.length);
    } finally {
      child.kill();
      await new Promise<void>((resolve) => taken.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
