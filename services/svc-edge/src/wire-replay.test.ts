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
  ['empty', '{}'],
  ['wrong-type', '7'],
  ['malformed', '{'],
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

const EXPECTED_ALLOW_METHODS = 'GET, POST, OPTIONS';
const EXPECTED_ALLOW_HEADERS = 'authorization, content-type, idempotency-key, x-api-explorer, intafaced-version';
const EXPECTED_REFERRER = 'no-referrer';

function extractScope(msg: unknown): string {
  if (typeof msg !== 'string') return '';
  const single = /Scope "([^"]+)" is required/.exec(msg);
  if (single) return `(${single[1]})`;
  const multi = /One of ([^.]+?) is required/.exec(msg);
  if (multi) {
    const scopes = [...multi[1]!.matchAll(/[a-z]+:[a-z_]+/g)].map((m) => m[0]);
    if (scopes.length) return `(${scopes.join('|')})`;
  }
  return '';
}

function sigOf(status: number, body: string, headers: Record<string, string>): string {
  const sec =
    (headers['x-frame-options'] === 'DENY' &&
    headers['x-content-type-options'] === 'nosniff' &&
    headers['referrer-policy'] === EXPECTED_REFERRER
      ? '+sec'
      : '') +
    (headers['cache-control'] === 'no-store' ? '+nostore' : '') +
    (headers['access-control-allow-origin'] === ORIGIN && headers['access-control-allow-credentials'] === 'true' ? '+cors' : '') +
    (headers['access-control-allow-methods'] === EXPECTED_ALLOW_METHODS &&
    headers['access-control-allow-headers'] === EXPECTED_ALLOW_HEADERS
      ? '+preflight'
      : '');
  if (!body) return `${status}:empty${sec}`;
  let b: unknown;
  try {
    b = JSON.parse(body);
  } catch {
    return `${status}:text${sec}`;
  }
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    const o = b as Record<string, unknown>;
    if (o.proxied === true) {
      const hdrs = (o.headers ?? {}) as Record<string, unknown>;
      const hasP = 'x-intafaced-principal' in hdrs;
      const hasSig = 'x-intafaced-principal-sig' in hdrs;
      const leaked = 'authorization' in hdrs || 'cookie' in hdrs;
      return `${status}:proxied:${String(o.method)}:${String(o.url)}${hasP ? '+p' : ''}${hasSig ? '+sig' : ''}${leaked ? '+LEAK' : ''}${sec}`;
    }
    if (o.error && typeof o.error === 'object') {
      const e = o.error as Record<string, unknown>;
      const data = e.data as Record<string, unknown> | undefined;
      return `${status}:${String(data?.code ?? e.code)}${extractScope(e.message)}${sec}`;
    }
    if ('code' in o) {
      const msg = typeof o.error === 'string' ? o.error : o.message;
      return `${status}:${String(o.code)}${extractScope(msg)}${sec}`;
    }
    if (typeof o.error === 'string') return `${status}:err(${o.error.slice(0, 32)})${extractScope(o.error)}${sec}`;
    if ('status' in o && 'service' in o) return `${status}:health(${String(o.status)})${sec}`;
    if ('ready' in o) return `${status}:ready(${String(o.ready)})${sec}`;
  }
  return `${status}:json${sec}`;
}

const PROFILES: Record<string, Record<string, readonly string[]>> = {
  P1: {
    '200:json+sec+cors': ['absent all', 'empty all', 'malformed all', 'wrong-type all'],
    '200:json+sec': [
      'absent anon',
      'absent bad-token',
      'absent no-scope',
      'empty anon',
      'empty bad-token',
      'empty no-scope',
      'malformed anon',
      'malformed bad-token',
      'malformed no-scope',
      'wrong-type anon',
      'wrong-type bad-token',
      'wrong-type no-scope',
    ],
    '503:edge.authority_unavailable+sec': ['absent api-key', 'empty api-key', 'malformed api-key', 'wrong-type api-key'],
  },
  P2: {
    '200:json+sec+cors': ['absent all'],
    '200:json+sec': ['absent anon', 'absent bad-token', 'absent no-scope'],
    '503:edge.authority_unavailable+sec': ['absent api-key'],
  },
  P3: { '204:empty+cors+preflight': ['absent anon'] },
  P4: {
    '404:edge.s2s_not_proxied+sec+cors': ['absent all', 'empty all', 'malformed all', 'wrong-type all'],
    '404:edge.s2s_not_proxied+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'absent no-scope',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'empty no-scope',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
      'wrong-type no-scope',
    ],
  },
  P5: {
    '404:edge.s2s_not_proxied+sec+cors': ['absent all'],
    '404:edge.s2s_not_proxied+sec': ['absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'],
  },
  P6: {
    '404:edge.no_route+sec+cors': ['absent all', 'empty all', 'malformed all', 'wrong-type all'],
    '404:edge.no_route+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'absent no-scope',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'empty no-scope',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
      'wrong-type no-scope',
    ],
  },
  P7: {
    '404:edge.no_route+sec+cors': ['absent all'],
    '404:edge.no_route+sec': ['absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'],
  },
  P8: {
    '503:edge.ledger_unreachable+sec': ['absent all'],
    '401:token.invalid+sec': ['absent anon', 'absent api-key', 'absent bad-token'],
    '403:scope.denied(admin:read)+sec': ['absent no-scope'],
  },
  P9: {
    '200:json+sec': ['absent all'],
    '401:token.invalid+sec': ['absent anon', 'absent api-key', 'absent bad-token'],
    '403:scope.denied(admin:write)+sec': ['absent no-scope'],
  },
  P10: {
    '400:edge.unresolvable_path+sec+cors': ['absent all', 'empty all', 'malformed all', 'wrong-type all'],
    '400:edge.unresolvable_path+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'absent no-scope',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'empty no-scope',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
      'wrong-type no-scope',
    ],
  },
  P11: {
    '503:edge.ledger_unreachable+sec': ['absent all', 'empty all', 'wrong-type all'],
    '401:token.invalid+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
    ],
    '403:scope.denied(admin:treasury)+sec': ['absent no-scope', 'empty no-scope', 'wrong-type no-scope'],
    '400:FST_ERR_CTP_INVALID_JSON_BODY+sec': [
      'malformed all',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
    ],
  },
  P12: {
    '400:edge.unresolvable_path+sec+cors': ['absent all'],
    '400:edge.unresolvable_path+sec': ['absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'],
  },
  P13: {
    '503:edge.ledger_unreachable+sec': ['absent all'],
    '401:token.invalid+sec': ['absent anon', 'absent api-key', 'absent bad-token'],
    '403:scope.denied(admin:treasury)+sec': ['absent no-scope'],
  },
  P14: {
    '200:json+sec+nostore+cors': ['absent all'],
    '401:token.invalid+sec+nostore': ['absent anon', 'absent api-key', 'absent bad-token'],
    '200:json+sec+nostore': ['absent no-scope'],
  },
  P15: {
    '503:edge.ledger_unreachable+sec': ['absent all'],
    '401:token.invalid+sec': ['absent anon', 'absent api-key', 'absent bad-token'],
    '403:scope.denied(admin:treasury|admin:compliance)+sec': ['absent no-scope'],
  },
  P16: {
    '200:json+sec+nostore+cors': ['absent all'],
    '200:json+sec+nostore': ['absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'],
  },
  P17: { '200:json+sec+cors': ['absent all'], '200:json+sec': ['absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'] },
  P18: { '200:text': ['absent all', 'absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'] },
  P19: { '404:err(Not Found)+sec': ['absent all', 'absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'] },
  P20: {
    '200:ready(true)+sec+cors': ['absent all'],
    '200:ready(true)+sec': ['absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'],
  },
  P21: {
    '400:edge.invalid_compliance_disposition+sec': ['absent all', 'empty all', 'wrong-type all'],
    '401:token.invalid+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
    ],
    '403:scope.denied(admin:write)+sec': ['absent no-scope', 'empty no-scope', 'wrong-type no-scope'],
    '400:FST_ERR_CTP_INVALID_JSON_BODY+sec': [
      'malformed all',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
    ],
  },
  P22: {
    '400:edge.invalid_compliance_open+sec': ['absent all', 'empty all', 'wrong-type all'],
    '401:token.invalid+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
    ],
    '403:scope.denied(admin:write)+sec': ['absent no-scope', 'empty no-scope', 'wrong-type no-scope'],
    '400:FST_ERR_CTP_INVALID_JSON_BODY+sec': [
      'malformed all',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
    ],
  },
  P23: {
    '400:edge.invalid_kill_switch+sec': ['absent all', 'empty all', 'wrong-type all'],
    '401:token.invalid+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
    ],
    '403:scope.denied(admin:write)+sec': ['absent no-scope', 'empty no-scope', 'wrong-type no-scope'],
    '400:FST_ERR_CTP_INVALID_JSON_BODY+sec': [
      'malformed all',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
    ],
  },
  P24: {
    '404:edge.no_route+sec': [
      'absent all',
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'absent no-scope',
      'empty all',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'empty no-scope',
      'wrong-type all',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
      'wrong-type no-scope',
    ],
    '400:FST_ERR_CTP_INVALID_JSON_BODY+sec': [
      'malformed all',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
    ],
  },
  P25: {
    '500:err(Internal Server Error)+sec': ['absent all'],
    '401:token.invalid+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
    ],
    '403:scope.denied(admin:treasury)+sec': ['absent no-scope', 'empty no-scope', 'wrong-type no-scope'],
    '503:edge.ledger_unreachable+sec': ['empty all', 'wrong-type all'],
    '400:FST_ERR_CTP_INVALID_JSON_BODY+sec': [
      'malformed all',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
    ],
  },
  P26: {
    '503:edge.ledger_unreachable+sec': ['absent all', 'empty all', 'wrong-type all'],
    '401:token.invalid+sec': [
      'absent anon',
      'absent api-key',
      'absent bad-token',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
    ],
    '403:scope.denied(admin:treasury|admin:compliance)+sec': ['absent no-scope', 'empty no-scope', 'wrong-type no-scope'],
    '400:FST_ERR_CTP_INVALID_JSON_BODY+sec': [
      'malformed all',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
    ],
  },
  P27: {
    '400:edge.request_invalid+sec+cors': ['absent all'],
    '400:edge.request_invalid+sec': ['absent anon', 'absent api-key', 'absent bad-token', 'absent no-scope'],
    '200:json+sec+cors': ['empty all', 'malformed all', 'wrong-type all'],
    '200:json+sec': [
      'empty anon',
      'empty bad-token',
      'empty no-scope',
      'malformed anon',
      'malformed bad-token',
      'malformed no-scope',
      'wrong-type anon',
      'wrong-type bad-token',
      'wrong-type no-scope',
    ],
    '503:edge.authority_unavailable+sec': ['empty api-key', 'malformed api-key', 'wrong-type api-key'],
  },
  P28: {
    '502:edge.upstream_unavailable+sec+cors': ['absent all'],
    '502:edge.upstream_unavailable+sec': ['absent anon', 'absent bad-token', 'absent no-scope'],
    '503:edge.authority_unavailable+sec': ['absent api-key'],
    '400:err(Bad Request)': [
      'empty all',
      'empty anon',
      'empty api-key',
      'empty bad-token',
      'empty no-scope',
      'malformed all',
      'malformed anon',
      'malformed api-key',
      'malformed bad-token',
      'malformed no-scope',
      'wrong-type all',
      'wrong-type anon',
      'wrong-type api-key',
      'wrong-type bad-token',
      'wrong-type no-scope',
    ],
  },
};

const CALL_POLICY: ReadonlyArray<[call: string, profile: string, upstreamUrl?: string]> = [
  ['PATCH /api/agents/health', 'P1'],
  ['PATCH /api/agents/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/bank/health', 'P1'],
  ['PATCH /api/bank/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/campaigns/health', 'P1'],
  ['PATCH /api/campaigns/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/dex/health', 'P1'],
  ['PATCH /api/dex/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/identity/health', 'P1'],
  ['PATCH /api/identity/trpc/auth.refresh', 'P1'],
  ['PATCH /api/identity/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/indexer/health', 'P1'],
  ['PATCH /api/indexer/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/notify/health', 'P1'],
  ['PATCH /api/notify/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/ops/health', 'P1'],
  ['PATCH /api/ops/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/p2p/health', 'P1'],
  ['PATCH /api/p2p/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/pay/checkout/x', 'P1'],
  ['PATCH /api/pay/health', 'P1'],
  ['PATCH /api/pay/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/pay/v1/payments', 'P1'],
  ['PATCH /api/protocol/health', 'P1'],
  ['PATCH /api/protocol/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/quant/health', 'P1'],
  ['PATCH /api/quant/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/support/health', 'P1'],
  ['PATCH /api/support/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/tax/health', 'P1'],
  ['PATCH /api/tax/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/token/health', 'P1'],
  ['PATCH /api/token/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/trade/health', 'P1'],
  ['PATCH /api/trade/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/v1/health', 'P1'],
  ['PATCH /api/v1/internal/jobs', 'P1'],
  ['PATCH /api/v1/orders', 'P1'],
  ['PATCH /api/v1/stream/token/health', 'P1'],
  ['PATCH /api/v1/stream/token/internal/jobs', 'P1'],
  ['PATCH /api/v1/stream/token/trpc/x.y?input=%7B%7D', 'P1'],
  ['PATCH /api/v1/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/agents/health', 'P1'],
  ['POST /api/agents/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/bank/health', 'P1'],
  ['POST /api/bank/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/campaigns/health', 'P1'],
  ['POST /api/campaigns/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/dex/health', 'P1'],
  ['POST /api/dex/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/identity/health', 'P1'],
  ['POST /api/identity/trpc/auth.refresh', 'P1'],
  ['POST /api/identity/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/indexer/health', 'P1'],
  ['POST /api/indexer/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/notify/health', 'P1'],
  ['POST /api/notify/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/ops/health', 'P1'],
  ['POST /api/ops/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/p2p/health', 'P1'],
  ['POST /api/p2p/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/pay/checkout/x', 'P1'],
  ['POST /api/pay/health', 'P1'],
  ['POST /api/pay/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/pay/v1/payments', 'P1'],
  ['POST /api/protocol/health', 'P1'],
  ['POST /api/protocol/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/quant/health', 'P1'],
  ['POST /api/quant/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/support/health', 'P1'],
  ['POST /api/support/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/tax/health', 'P1'],
  ['POST /api/tax/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/token/health', 'P1'],
  ['POST /api/token/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/trade/health', 'P1'],
  ['POST /api/trade/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/v1/health', 'P1'],
  ['POST /api/v1/internal/jobs', 'P1'],
  ['POST /api/v1/orders', 'P1'],
  ['POST /api/v1/stream/token/health', 'P1'],
  ['POST /api/v1/stream/token/internal/jobs', 'P1'],
  ['POST /api/v1/stream/token/trpc/x.y?input=%7B%7D', 'P1'],
  ['POST /api/v1/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/agents/health', 'P1'],
  ['PUT /api/agents/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/bank/health', 'P1'],
  ['PUT /api/bank/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/campaigns/health', 'P1'],
  ['PUT /api/campaigns/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/dex/health', 'P1'],
  ['PUT /api/dex/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/identity/health', 'P1'],
  ['PUT /api/identity/trpc/auth.refresh', 'P1'],
  ['PUT /api/identity/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/indexer/health', 'P1'],
  ['PUT /api/indexer/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/notify/health', 'P1'],
  ['PUT /api/notify/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/ops/health', 'P1'],
  ['PUT /api/ops/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/p2p/health', 'P1'],
  ['PUT /api/p2p/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/pay/checkout/x', 'P1'],
  ['PUT /api/pay/health', 'P1'],
  ['PUT /api/pay/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/pay/v1/payments', 'P1'],
  ['PUT /api/protocol/health', 'P1'],
  ['PUT /api/protocol/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/quant/health', 'P1'],
  ['PUT /api/quant/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/support/health', 'P1'],
  ['PUT /api/support/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/tax/health', 'P1'],
  ['PUT /api/tax/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/token/health', 'P1'],
  ['PUT /api/token/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/trade/health', 'P1'],
  ['PUT /api/trade/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/v1/health', 'P1'],
  ['PUT /api/v1/internal/jobs', 'P1'],
  ['PUT /api/v1/orders', 'P1'],
  ['PUT /api/v1/stream/token/health', 'P1'],
  ['PUT /api/v1/stream/token/internal/jobs', 'P1'],
  ['PUT /api/v1/stream/token/trpc/x.y?input=%7B%7D', 'P1'],
  ['PUT /api/v1/trpc/x.y?input=%7B%7D', 'P1'],
  ['DELETE /api/agents/health', 'P2'],
  ['DELETE /api/agents/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/bank/health', 'P2'],
  ['DELETE /api/bank/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/campaigns/health', 'P2'],
  ['DELETE /api/campaigns/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/dex/health', 'P2'],
  ['DELETE /api/dex/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/identity/health', 'P2'],
  ['DELETE /api/identity/trpc/auth.refresh', 'P2'],
  ['DELETE /api/identity/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/indexer/health', 'P2'],
  ['DELETE /api/indexer/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/notify/health', 'P2'],
  ['DELETE /api/notify/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/ops/health', 'P2'],
  ['DELETE /api/ops/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/p2p/health', 'P2'],
  ['DELETE /api/p2p/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/pay/checkout/x', 'P2'],
  ['DELETE /api/pay/health', 'P2'],
  ['DELETE /api/pay/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/pay/v1/payments', 'P2'],
  ['DELETE /api/protocol/health', 'P2'],
  ['DELETE /api/protocol/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/quant/health', 'P2'],
  ['DELETE /api/quant/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/support/health', 'P2'],
  ['DELETE /api/support/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/tax/health', 'P2'],
  ['DELETE /api/tax/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/token/health', 'P2'],
  ['DELETE /api/token/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/trade/health', 'P2'],
  ['DELETE /api/trade/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/v1/health', 'P2'],
  ['DELETE /api/v1/internal/jobs', 'P2'],
  ['DELETE /api/v1/orders', 'P2'],
  ['DELETE /api/v1/stream/token/health', 'P2'],
  ['DELETE /api/v1/stream/token/internal/jobs', 'P2'],
  ['DELETE /api/v1/stream/token/trpc/x.y?input=%7B%7D', 'P2'],
  ['DELETE /api/v1/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/agents/health', 'P2'],
  ['GET /api/agents/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/bank/health', 'P2'],
  ['GET /api/bank/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/campaigns/health', 'P2'],
  ['GET /api/campaigns/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/dex/health', 'P2'],
  ['GET /api/dex/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/identity/health', 'P2'],
  ['GET /api/identity/trpc/auth.refresh', 'P2'],
  ['GET /api/identity/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/indexer/health', 'P2'],
  ['GET /api/indexer/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/notify/health', 'P2'],
  ['GET /api/notify/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/ops/health', 'P2'],
  ['GET /api/ops/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/p2p/health', 'P2'],
  ['GET /api/p2p/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/pay/checkout/x', 'P2'],
  ['GET /api/pay/health', 'P2'],
  ['GET /api/pay/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/pay/v1/payments', 'P2'],
  ['GET /api/protocol/health', 'P2'],
  ['GET /api/protocol/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/quant/health', 'P2'],
  ['GET /api/quant/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/support/health', 'P2'],
  ['GET /api/support/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/tax/health', 'P2'],
  ['GET /api/tax/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/token/health', 'P2'],
  ['GET /api/token/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/trade/health', 'P2'],
  ['GET /api/trade/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/v1/health', 'P2'],
  ['GET /api/v1/internal/jobs', 'P2'],
  ['GET /api/v1/orders', 'P2'],
  ['GET /api/v1/stream/token/health', 'P2'],
  ['GET /api/v1/stream/token/internal/jobs', 'P2'],
  ['GET /api/v1/stream/token/trpc/x.y?input=%7B%7D', 'P2'],
  ['GET /api/v1/trpc/x.y?input=%7B%7D', 'P2'],
  ['OPTIONS /api/agents/health', 'P3'],
  ['OPTIONS /api/agents/internal/jobs', 'P3'],
  ['OPTIONS /api/agents/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/bank/%2e%2e/x', 'P3'],
  ['OPTIONS /api/bank/../ledger/post', 'P3'],
  ['OPTIONS /api/bank//health', 'P3'],
  ['OPTIONS /api/bank/health', 'P3'],
  ['OPTIONS /api/bank/internal/jobs', 'P3'],
  ['OPTIONS /api/bank/test-partner/venue', 'P3'],
  ['OPTIONS /api/bank/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/campaigns/health', 'P3'],
  ['OPTIONS /api/campaigns/internal/jobs', 'P3'],
  ['OPTIONS /api/campaigns/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/dex/health', 'P3'],
  ['OPTIONS /api/dex/internal/jobs', 'P3'],
  ['OPTIONS /api/dex/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/identity/health', 'P3'],
  ['OPTIONS /api/identity/internal/jobs', 'P3'],
  ['OPTIONS /api/identity/trpc/auth.refresh', 'P3'],
  ['OPTIONS /api/identity/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/indexer/health', 'P3'],
  ['OPTIONS /api/indexer/internal/jobs', 'P3'],
  ['OPTIONS /api/indexer/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/notify/health', 'P3'],
  ['OPTIONS /api/notify/internal/jobs', 'P3'],
  ['OPTIONS /api/notify/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/ops/health', 'P3'],
  ['OPTIONS /api/ops/internal/jobs', 'P3'],
  ['OPTIONS /api/ops/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/p2p/health', 'P3'],
  ['OPTIONS /api/p2p/internal/jobs', 'P3'],
  ['OPTIONS /api/p2p/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/pay/checkout/x', 'P3'],
  ['OPTIONS /api/pay/health', 'P3'],
  ['OPTIONS /api/pay/internal/jobs', 'P3'],
  ['OPTIONS /api/pay/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/pay/v1/payments', 'P3'],
  ['OPTIONS /api/protocol/health', 'P3'],
  ['OPTIONS /api/protocol/internal/jobs', 'P3'],
  ['OPTIONS /api/protocol/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/quant/health', 'P3'],
  ['OPTIONS /api/quant/internal/jobs', 'P3'],
  ['OPTIONS /api/quant/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/support/health', 'P3'],
  ['OPTIONS /api/support/internal/jobs', 'P3'],
  ['OPTIONS /api/support/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/tax/health', 'P3'],
  ['OPTIONS /api/tax/internal/jobs', 'P3'],
  ['OPTIONS /api/tax/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/token/health', 'P3'],
  ['OPTIONS /api/token/internal/jobs', 'P3'],
  ['OPTIONS /api/token/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/trade/health', 'P3'],
  ['OPTIONS /api/trade/internal/jobs', 'P3'],
  ['OPTIONS /api/trade/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/unknown/x', 'P3'],
  ['OPTIONS /api/v1/health', 'P3'],
  ['OPTIONS /api/v1/internal/jobs', 'P3'],
  ['OPTIONS /api/v1/orders', 'P3'],
  ['OPTIONS /api/v1/stream/token/health', 'P3'],
  ['OPTIONS /api/v1/stream/token/internal/jobs', 'P3'],
  ['OPTIONS /api/v1/stream/token/trpc/x.y?input=%7B%7D', 'P3'],
  ['OPTIONS /api/v1/trpc/x.y?input=%7B%7D', 'P3'],
  ['PATCH /api/agents/internal/jobs', 'P4'],
  ['PATCH /api/bank/internal/jobs', 'P4'],
  ['PATCH /api/bank/test-partner/venue', 'P4'],
  ['PATCH /api/campaigns/internal/jobs', 'P4'],
  ['PATCH /api/dex/internal/jobs', 'P4'],
  ['PATCH /api/identity/internal/jobs', 'P4'],
  ['PATCH /api/indexer/internal/jobs', 'P4'],
  ['PATCH /api/notify/internal/jobs', 'P4'],
  ['PATCH /api/ops/internal/jobs', 'P4'],
  ['PATCH /api/p2p/internal/jobs', 'P4'],
  ['PATCH /api/pay/internal/jobs', 'P4'],
  ['PATCH /api/protocol/internal/jobs', 'P4'],
  ['PATCH /api/quant/internal/jobs', 'P4'],
  ['PATCH /api/support/internal/jobs', 'P4'],
  ['PATCH /api/tax/internal/jobs', 'P4'],
  ['PATCH /api/token/internal/jobs', 'P4'],
  ['PATCH /api/trade/internal/jobs', 'P4'],
  ['POST /api/agents/internal/jobs', 'P4'],
  ['POST /api/bank/internal/jobs', 'P4'],
  ['POST /api/bank/test-partner/venue', 'P4'],
  ['POST /api/campaigns/internal/jobs', 'P4'],
  ['POST /api/dex/internal/jobs', 'P4'],
  ['POST /api/identity/internal/jobs', 'P4'],
  ['POST /api/indexer/internal/jobs', 'P4'],
  ['POST /api/notify/internal/jobs', 'P4'],
  ['POST /api/ops/internal/jobs', 'P4'],
  ['POST /api/p2p/internal/jobs', 'P4'],
  ['POST /api/pay/internal/jobs', 'P4'],
  ['POST /api/protocol/internal/jobs', 'P4'],
  ['POST /api/quant/internal/jobs', 'P4'],
  ['POST /api/support/internal/jobs', 'P4'],
  ['POST /api/tax/internal/jobs', 'P4'],
  ['POST /api/token/internal/jobs', 'P4'],
  ['POST /api/trade/internal/jobs', 'P4'],
  ['PUT /api/agents/internal/jobs', 'P4'],
  ['PUT /api/bank/internal/jobs', 'P4'],
  ['PUT /api/bank/test-partner/venue', 'P4'],
  ['PUT /api/campaigns/internal/jobs', 'P4'],
  ['PUT /api/dex/internal/jobs', 'P4'],
  ['PUT /api/identity/internal/jobs', 'P4'],
  ['PUT /api/indexer/internal/jobs', 'P4'],
  ['PUT /api/notify/internal/jobs', 'P4'],
  ['PUT /api/ops/internal/jobs', 'P4'],
  ['PUT /api/p2p/internal/jobs', 'P4'],
  ['PUT /api/pay/internal/jobs', 'P4'],
  ['PUT /api/protocol/internal/jobs', 'P4'],
  ['PUT /api/quant/internal/jobs', 'P4'],
  ['PUT /api/support/internal/jobs', 'P4'],
  ['PUT /api/tax/internal/jobs', 'P4'],
  ['PUT /api/token/internal/jobs', 'P4'],
  ['PUT /api/trade/internal/jobs', 'P4'],
  ['DELETE /api/agents/internal/jobs', 'P5'],
  ['DELETE /api/bank/internal/jobs', 'P5'],
  ['DELETE /api/bank/test-partner/venue', 'P5'],
  ['DELETE /api/campaigns/internal/jobs', 'P5'],
  ['DELETE /api/dex/internal/jobs', 'P5'],
  ['DELETE /api/identity/internal/jobs', 'P5'],
  ['DELETE /api/indexer/internal/jobs', 'P5'],
  ['DELETE /api/notify/internal/jobs', 'P5'],
  ['DELETE /api/ops/internal/jobs', 'P5'],
  ['DELETE /api/p2p/internal/jobs', 'P5'],
  ['DELETE /api/pay/internal/jobs', 'P5'],
  ['DELETE /api/protocol/internal/jobs', 'P5'],
  ['DELETE /api/quant/internal/jobs', 'P5'],
  ['DELETE /api/support/internal/jobs', 'P5'],
  ['DELETE /api/tax/internal/jobs', 'P5'],
  ['DELETE /api/token/internal/jobs', 'P5'],
  ['DELETE /api/trade/internal/jobs', 'P5'],
  ['GET /api/agents/internal/jobs', 'P5'],
  ['GET /api/bank/internal/jobs', 'P5'],
  ['GET /api/bank/test-partner/venue', 'P5'],
  ['GET /api/campaigns/internal/jobs', 'P5'],
  ['GET /api/dex/internal/jobs', 'P5'],
  ['GET /api/identity/internal/jobs', 'P5'],
  ['GET /api/indexer/internal/jobs', 'P5'],
  ['GET /api/notify/internal/jobs', 'P5'],
  ['GET /api/ops/internal/jobs', 'P5'],
  ['GET /api/p2p/internal/jobs', 'P5'],
  ['GET /api/pay/internal/jobs', 'P5'],
  ['GET /api/protocol/internal/jobs', 'P5'],
  ['GET /api/quant/internal/jobs', 'P5'],
  ['GET /api/support/internal/jobs', 'P5'],
  ['GET /api/tax/internal/jobs', 'P5'],
  ['GET /api/token/internal/jobs', 'P5'],
  ['GET /api/trade/internal/jobs', 'P5'],
  ['PATCH /api/bank/%2e%2e/x', 'P6'],
  ['PATCH /api/bank/../ledger/post', 'P6'],
  ['PATCH /api/unknown/x', 'P6'],
  ['POST /api/bank/%2e%2e/x', 'P6'],
  ['POST /api/bank/../ledger/post', 'P6'],
  ['POST /api/unknown/x', 'P6'],
  ['PUT /api/bank/%2e%2e/x', 'P6'],
  ['PUT /api/bank/../ledger/post', 'P6'],
  ['PUT /api/unknown/x', 'P6'],
  ['DELETE /api/bank/%2e%2e/x', 'P7'],
  ['DELETE /api/bank/../ledger/post', 'P7'],
  ['DELETE /api/unknown/x', 'P7'],
  ['GET /api/bank/%2e%2e/x', 'P7'],
  ['GET /api/bank/../ledger/post', 'P7'],
  ['GET /api/unknown/x', 'P7'],
  ['GET /admin/ledger/accounts', 'P8'],
  ['GET /admin/ledger/stats', 'P8'],
  ['GET /admin/ledger/trace', 'P8'],
  ['GET /admin/ledger/transactions', 'P8'],
  ['GET /admin/ledger/transactions/22222222-2222-4222-8222-222222222222', 'P8'],
  ['GET /admin/compliance/queue', 'P9'],
  ['GET /admin/kill-switches', 'P9'],
  ['GET /admin/status', 'P9'],
  ['PATCH /api/bank//health', 'P10'],
  ['POST /api/bank//health', 'P10'],
  ['PUT /api/bank//health', 'P10'],
  ['POST /admin/ledger/reconcile', 'P11'],
  ['POST /admin/ledger/reconciliation/controls', 'P11'],
  ['POST /admin/ledger/reconciliation/controls/update', 'P11'],
  ['DELETE /api/bank//health', 'P12'],
  ['GET /api/bank//health', 'P12'],
  ['GET /admin/ledger/freeze', 'P13'],
  ['GET /admin/ledger/reconcile', 'P13'],
  ['GET /api/edge/rate-limits/keys/22222222-2222-4222-8222-222222222222/usage', 'P14'],
  ['GET /api/edge/rate-limits/usage', 'P14'],
  ['GET /admin/ledger/reconciliation/controls', 'P15'],
  ['GET /api/edge/rate-limits/costs', 'P16'],
  ['GET /health', 'P17'],
  ['GET /metrics', 'P18'],
  ['GET /not-a-route', 'P19'],
  ['GET /ready', 'P20'],
  ['POST /admin/compliance/queue/disposition', 'P21'],
  ['POST /admin/compliance/queue/open', 'P22'],
  ['POST /admin/kill-switches', 'P23'],
  ['POST /admin/ledger/22222222-2222-4222-8222-222222222222', 'P24'],
  ['POST /admin/ledger/reconciliation/controls/run', 'P25'],
  ['POST /admin/ledger/reconciliation/controls/runs', 'P26'],
  ['QUERY /api/bank/health', 'P27'],
  ['TRACE /api/bank/health', 'P28'],
];

function expandProfiles(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [call, pid, url] of CALL_POLICY) {
    const row: Record<string, string> = {};
    for (const [sig, keys] of Object.entries(PROFILES[pid]!)) {
      const resolved = url === undefined ? sig : sig.replace('{url}', url);
      for (const k of keys) row[k] = resolved;
    }
    out[call] = row;
  }
  return out;
}

describe('the wire replay: svc-edge enforces every route and door policy', () => {
  it('every route and caller/input gets the expected status, admin scope, security/CORS headers, and proxied upstream policy', async () => {
    const now = await replay();
    expect(now.routes).toEqual(EXPECTED_ROUTES);
    const expected = expandProfiles();
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(expected).sort());
    const diffs: string[] = [];
    for (const [call, row] of Object.entries(expected)) {
      const actualRow = now.answers[call] ?? {};
      for (const [key, want] of Object.entries(row)) {
        const a = actualRow[key];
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
