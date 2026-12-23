import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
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

function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

function digestOf(v: unknown): string {
  return createHash('sha256').update(canonicalJson(v)).digest('hex');
}

const EXPECTED_ROUTES_SHA256 = 'db6b401709ccd1e3514b63a63b1df40ad3e28dbb10ebf442291297dded79fa21';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  'DELETE /api/agents/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/agents/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/agents/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/bank/%2e%2e/x': '647f5877f33f7defbb3657c4912e088bd1b8dcc57ece4784d8d0c880171c72dd',
  'DELETE /api/bank/../ledger/post': '647f5877f33f7defbb3657c4912e088bd1b8dcc57ece4784d8d0c880171c72dd',
  'DELETE /api/bank//health': '1e0b57fc8ee88aa2b25407edd5e31b610aa5eb130ab25a868bfc99c4a27aa0be',
  'DELETE /api/bank/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/bank/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/bank/test-partner/venue': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/bank/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/campaigns/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/campaigns/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/campaigns/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/dex/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/dex/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/dex/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/identity/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/identity/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/identity/trpc/auth.refresh': 'aafb18976bbd51b29c12c43892f8fdc8317d64475f722e01e8f091a4b40f9368',
  'DELETE /api/identity/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/indexer/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/indexer/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/indexer/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/notify/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/notify/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/notify/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/ops/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/ops/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/ops/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/p2p/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/p2p/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/p2p/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/pay/checkout/x': 'a69bc28b23a01d088f0cc6d1052838ee4cfc465e9f940f1a9ad2c41435e7bd14',
  'DELETE /api/pay/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/pay/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/pay/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/pay/v1/payments': 'c0f4432d1afd0edf6346d78fcd57fb81d6eb9620d5c73441cc8a142581fedc0b',
  'DELETE /api/protocol/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/protocol/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/protocol/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/quant/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/quant/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/quant/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/support/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/support/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/support/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/tax/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/tax/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/tax/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/token/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/token/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/token/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/trade/health': 'a7da50c480a952625dff1dd11cde34591fcf0c2e1a364fee87c83fcadb4abb89',
  'DELETE /api/trade/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'DELETE /api/trade/trpc/x.y?input=%7B%7D': '3c852206eea1d8351c6859c440b85e792d44276611637837a7a698a48672eb08',
  'DELETE /api/unknown/x': '647f5877f33f7defbb3657c4912e088bd1b8dcc57ece4784d8d0c880171c72dd',
  'DELETE /api/v1/health': '27025f2d8ae7fef0706bf8386dc9b1b6d3455a40a0e4c138a4e84cc659ff8a96',
  'DELETE /api/v1/internal/jobs': 'e4082aa670d0412cc061feeeff22184af397d450b8fa2be59d0bd301948bb14c',
  'DELETE /api/v1/orders': 'f1ad0a2e7e92fc3712d8b277c9effc09ca030a8f1ee792f695b78f6fb5519aef',
  'DELETE /api/v1/stream/token/health': '16d58ac70ebe8230308ffd8658847cf4308c5cf31f5da68955187b4ea9751ca0',
  'DELETE /api/v1/stream/token/internal/jobs': '3f09c1008952fe69da77d622865f21ccf78df75d489e05d0f5f0ac3ef10e9dbc',
  'DELETE /api/v1/stream/token/trpc/x.y?input=%7B%7D': '54dd24685b8c862b65b97486461ce6bb681e067833d67773127b944c194c1a2e',
  'DELETE /api/v1/trpc/x.y?input=%7B%7D': 'b330774d63db2e4a7e4de889dd4cdb4ca001ed0fcd96d9c4f2607a83e9bba210',
  'GET /admin/compliance/queue': '58c7b952379a6ba1888d3c788e06249a12c0cd6a43b057208c302d74b2abfa3f',
  'GET /admin/kill-switches': '6306aa946fc86e1bf4bf83d9cf12297e84bcbc06b858121aaac49978ea254430',
  'GET /admin/ledger/accounts': 'd21c0c48b276722dbc7493fbd38ee0949913aeeacf4e6512b04820a71e5aed12',
  'GET /admin/ledger/freeze': 'b207a214c678c102fe6807ef7eb7fc719c83fd4ceb71309bf23a320d070877a5',
  'GET /admin/ledger/reconcile': 'b207a214c678c102fe6807ef7eb7fc719c83fd4ceb71309bf23a320d070877a5',
  'GET /admin/ledger/reconciliation/controls': 'c53793df6ba3fe9fc27da85157b3d9a356d9230b1d8c9d46bf3ad557c27aca97',
  'GET /admin/ledger/stats': 'd21c0c48b276722dbc7493fbd38ee0949913aeeacf4e6512b04820a71e5aed12',
  'GET /admin/ledger/trace': 'd21c0c48b276722dbc7493fbd38ee0949913aeeacf4e6512b04820a71e5aed12',
  'GET /admin/ledger/transactions': 'd21c0c48b276722dbc7493fbd38ee0949913aeeacf4e6512b04820a71e5aed12',
  'GET /admin/ledger/transactions/22222222-2222-4222-8222-222222222222': 'd21c0c48b276722dbc7493fbd38ee0949913aeeacf4e6512b04820a71e5aed12',
  'GET /admin/status': '935585ec46e80b49251a8549d69173285913632f5819a8afe565de72bd8fa0fb',
  'GET /api/agents/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/agents/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/agents/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/bank/%2e%2e/x': '647f5877f33f7defbb3657c4912e088bd1b8dcc57ece4784d8d0c880171c72dd',
  'GET /api/bank/../ledger/post': '647f5877f33f7defbb3657c4912e088bd1b8dcc57ece4784d8d0c880171c72dd',
  'GET /api/bank//health': '1e0b57fc8ee88aa2b25407edd5e31b610aa5eb130ab25a868bfc99c4a27aa0be',
  'GET /api/bank/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/bank/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/bank/test-partner/venue': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/bank/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/campaigns/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/campaigns/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/campaigns/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/dex/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/dex/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/dex/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/edge/rate-limits/costs': '8f243f6c412c6f5b3641365fed6e6fead52ce4f199843cc6245b5e79521d96c3',
  'GET /api/edge/rate-limits/keys/22222222-2222-4222-8222-222222222222/usage':
    '75a4ae24ed49ba1ad65fe1e099ea9cfbef6db1ce904b76c65ece5ae317d851f1',
  'GET /api/edge/rate-limits/usage': '68eac7b9bdb1a5bfe912b4f4164cab95e5cdc0e0ad8bcd8737f1cb9d8508cbda',
  'GET /api/identity/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/identity/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/identity/trpc/auth.refresh': '773f57cfb9272fcc4a552a2a7793b6494620909b350f9ce63dd35ebc5317a002',
  'GET /api/identity/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/indexer/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/indexer/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/indexer/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/notify/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/notify/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/notify/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/ops/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/ops/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/ops/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/p2p/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/p2p/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/p2p/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/pay/checkout/x': '17d831a4cb4ed68b6ed61cd790bf398d4c6f7ef75bedb73bcae69af20f2847b2',
  'GET /api/pay/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/pay/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/pay/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/pay/v1/payments': '44348a45a7281137bb1ac983781c557aaaa9d471aa892b8bca121f9bbdea5472',
  'GET /api/protocol/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/protocol/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/protocol/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/quant/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/quant/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/quant/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/support/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/support/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/support/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/tax/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/tax/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/tax/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/token/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/token/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/token/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/trade/health': 'd0c3fd119e3a23b1e91cae3feabfe7fec7c6cc67057fa00e16f0d002fb20b007',
  'GET /api/trade/internal/jobs': '6094d472ea706562448cb6df900063b98c17ada5bf212e54ef5b3009d1c9fb3c',
  'GET /api/trade/trpc/x.y?input=%7B%7D': '622c0085afe32dfd17e6e7d9ce2693aca6b6a73e95929180bd2a4674604194a0',
  'GET /api/unknown/x': '647f5877f33f7defbb3657c4912e088bd1b8dcc57ece4784d8d0c880171c72dd',
  'GET /api/v1/health': '4b7b83314b5f270ad9ee5f752c18c38eb2b6dce71c7cca3b69bee882adedd650',
  'GET /api/v1/internal/jobs': '3df2ff9399a328aedf40cd01245f444cefd5943cf5554c0174f69c971e60b5b5',
  'GET /api/v1/orders': 'e543e62db6953b685d920e293196eb122b3d2bdb39ca932cffbf9cc60b63e75e',
  'GET /api/v1/stream/token/health': '83ebc5e937f7ea6265c8ff1a61db58e78d7aa14100ddaded63a91f60ac56ac99',
  'GET /api/v1/stream/token/internal/jobs': '9c83e108344f987056cd6ddc2d5244b60f4a2535899410fbed4695f27670f7cc',
  'GET /api/v1/stream/token/trpc/x.y?input=%7B%7D': 'e840854a80b11546fb785c409da5b35e785a2be390dc52ac43340b6e6b6e9441',
  'GET /api/v1/trpc/x.y?input=%7B%7D': '9968406be24396452283b1f4fb0e6fc915dd281abaad27dd177a9c652acee224',
  'GET /health': 'ac90a534e035cb92799fe13729b98122f286bdfa86fce3b905f700d33b00cfba',
  'GET /metrics': 'a2ab1a480268f8e3488c711a828e972960b87836796a99fedc8686195e2b820f',
  'GET /not-a-route': '1bac22fab63accac26d70a0bfe1721e70e84e7e857818e4499e01b7909397b97',
  'GET /ready': 'def6bb3021ff823e6a951a24b8de91696bfa76ae0ba95b09fd347ea9a6d5f01e',
  'OPTIONS /api/agents/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/agents/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/agents/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/bank/%2e%2e/x': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/bank/../ledger/post': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/bank//health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/bank/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/bank/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/bank/test-partner/venue': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/bank/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/campaigns/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/campaigns/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/campaigns/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/dex/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/dex/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/dex/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/identity/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/identity/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/identity/trpc/auth.refresh': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/identity/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/indexer/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/indexer/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/indexer/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/notify/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/notify/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/notify/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/ops/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/ops/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/ops/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/p2p/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/p2p/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/p2p/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/pay/checkout/x': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/pay/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/pay/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/pay/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/pay/v1/payments': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/protocol/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/protocol/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/protocol/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/quant/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/quant/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/quant/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/support/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/support/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/support/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/tax/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/tax/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/tax/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/token/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/token/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/token/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/trade/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/trade/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/trade/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/unknown/x': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/v1/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/v1/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/v1/orders': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/v1/stream/token/health': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/v1/stream/token/internal/jobs': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/v1/stream/token/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'OPTIONS /api/v1/trpc/x.y?input=%7B%7D': '5d20e137d2f4eff8622f1b3d94ae76be94efa8cc63a19738b6ec6bfab4d88751',
  'PATCH /api/agents/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/agents/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/agents/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/bank/%2e%2e/x': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'PATCH /api/bank/../ledger/post': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'PATCH /api/bank//health': 'ea5db6395e52bb2d88a990ed73bdad520810e3e0b3d22273c82db3d7b7ce643a',
  'PATCH /api/bank/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/bank/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/bank/test-partner/venue': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/bank/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/campaigns/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/campaigns/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/campaigns/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/dex/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/dex/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/dex/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/identity/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/identity/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/identity/trpc/auth.refresh': '7f3c6337a2d402d05f33e93176f980500a96bedfdb3aad72b9fa8f338343336a',
  'PATCH /api/identity/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/indexer/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/indexer/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/indexer/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/notify/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/notify/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/notify/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/ops/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/ops/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/ops/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/p2p/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/p2p/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/p2p/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/pay/checkout/x': '75a69a40b7cc45b8e59264946b432686aa56cdad21e2febb851f809fda8cd91f',
  'PATCH /api/pay/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/pay/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/pay/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/pay/v1/payments': '9c14f80caea061ea3b680719931d533bfe0587650951b1e90057f0966407a80c',
  'PATCH /api/protocol/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/protocol/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/protocol/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/quant/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/quant/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/quant/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/support/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/support/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/support/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/tax/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/tax/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/tax/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/token/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/token/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/token/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/trade/health': '2fe5e274a40f6859a6df18f8608da7b1921acaf204c9c9e5cf9bd439c7a1ad3a',
  'PATCH /api/trade/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PATCH /api/trade/trpc/x.y?input=%7B%7D': 'a8b6956d3613059e9b02b04665af43e16945a5007e942dfe2cf6d6ff60b3270c',
  'PATCH /api/unknown/x': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'PATCH /api/v1/health': '0c14f3124c683daa1667a524482272a442006a2e04e28a79173a523743007c10',
  'PATCH /api/v1/internal/jobs': 'd9716cda6bc6810ca4f2c8e635d4c7e3bd7d616f74731b2a13b1b6ccb47fc5b0',
  'PATCH /api/v1/orders': 'cd0de64fa28c09ef771737ed18ad6abed64f556ee3cd9b16a1df3a42be61c1bc',
  'PATCH /api/v1/stream/token/health': 'bc7cb3424725852116c2d313406fffa97a3a399f3c2b792f2efceefb51b361c6',
  'PATCH /api/v1/stream/token/internal/jobs': '3da2df0c8a076787a77c12d69271e164eae9cfab115a92440f8751142fdd2ca2',
  'PATCH /api/v1/stream/token/trpc/x.y?input=%7B%7D': '2a5cd2d5bad6ff109ad05407ec44ebd1bdc459063555a99d12048caf95f2003c',
  'PATCH /api/v1/trpc/x.y?input=%7B%7D': 'd866cbe0fe2616d722c0005fadcbb5fcb1797fa2f775dcbc0b1e95ea16c0ca43',
  'POST /admin/compliance/queue/disposition': '991a865940a6be2f0a9539c97b9ef83dd99c4513dd9ceceb7399fc25734b91cf',
  'POST /admin/compliance/queue/open': '4e02edee6a071a5ee3ad1ecd35c6926bf777518ccda2aed607c4f8e4cb6a19d9',
  'POST /admin/kill-switches': 'fdabf082416930a61442b0980a5f7cb1aad24a28d6171b1458f0267229996325',
  'POST /admin/ledger/22222222-2222-4222-8222-222222222222': 'f89f7526a51749fd997f76710cbb949bdb989234e618cf6e8056bfc73bb6a396',
  'POST /admin/ledger/reconcile': 'be0d3792ec7a171844d204943178350b9557bdf1fb46dae80d46fecc2c2ba745',
  'POST /admin/ledger/reconciliation/controls': 'be0d3792ec7a171844d204943178350b9557bdf1fb46dae80d46fecc2c2ba745',
  'POST /admin/ledger/reconciliation/controls/run': '6487bae10eba086d73a23bb236557f1e2faea7cf3cd8dc26b0047c30750178b3',
  'POST /admin/ledger/reconciliation/controls/runs': 'b7130f5ebac4b29923de7aab31c4a3c911c0f294cedb9f056c7e62dd7507b87c',
  'POST /admin/ledger/reconciliation/controls/update': 'be0d3792ec7a171844d204943178350b9557bdf1fb46dae80d46fecc2c2ba745',
  'POST /api/agents/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/agents/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/agents/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/bank/%2e%2e/x': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'POST /api/bank/../ledger/post': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'POST /api/bank//health': 'ea5db6395e52bb2d88a990ed73bdad520810e3e0b3d22273c82db3d7b7ce643a',
  'POST /api/bank/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/bank/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/bank/test-partner/venue': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/bank/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/campaigns/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/campaigns/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/campaigns/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/dex/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/dex/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/dex/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/identity/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/identity/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/identity/trpc/auth.refresh': '53908be99dd7076fa6e5e76b3ec0d663d52c98a4b36d36cd35c37fa64efcd262',
  'POST /api/identity/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/indexer/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/indexer/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/indexer/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/notify/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/notify/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/notify/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/ops/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/ops/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/ops/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/p2p/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/p2p/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/p2p/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/pay/checkout/x': '255aea6004f7901715b049d5686e2fd726d89cc4032f507667233a333bf65a9f',
  'POST /api/pay/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/pay/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/pay/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/pay/v1/payments': '8256a7e91d01c9467bb03f8834e52eff616cc7e80bc5e99a3d572c2e26605660',
  'POST /api/protocol/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/protocol/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/protocol/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/quant/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/quant/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/quant/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/support/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/support/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/support/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/tax/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/tax/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/tax/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/token/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/token/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/token/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/trade/health': '93909af1c44753007e87226d81f0c092f81149517faa1bc59631eff319c3b2c7',
  'POST /api/trade/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'POST /api/trade/trpc/x.y?input=%7B%7D': '3368a664abe3262e0aa3cb77b4cc888fe4a5a1898cab70bf5c04816e63adb5cf',
  'POST /api/unknown/x': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'POST /api/v1/health': '5f05852ebdc907bf93f1d7e6edfb6b5ae555399d471e3c02f3ee276e757b0b87',
  'POST /api/v1/internal/jobs': 'c2b3cfa059bac6536879a6551ea2180f06e086c9e5359c99f272f761bc0d07e1',
  'POST /api/v1/orders': 'f5b0cd33f4be367fea22767059a74dd0673d39005ca3fe5cdaac34962ea283b2',
  'POST /api/v1/stream/token/health': 'cd1a8b06c869d837d8db712a6ef8107fd5ad7630a73e550ef7f902364caf7737',
  'POST /api/v1/stream/token/internal/jobs': 'c01c6b4526e5ae69eabde15fea3ca7e1b31718260e2db0f854c8169d9b900ff4',
  'POST /api/v1/stream/token/trpc/x.y?input=%7B%7D': '4622a8753872d4b937d770d606183ce36b76e68916eb8fc24f7447c23cc66897',
  'POST /api/v1/trpc/x.y?input=%7B%7D': 'a0770f60173a197d922426b1e0fa8ca55fd22f216b1cb12ec18d1234f194d6da',
  'PUT /api/agents/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/agents/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/agents/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/bank/%2e%2e/x': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'PUT /api/bank/../ledger/post': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'PUT /api/bank//health': 'ea5db6395e52bb2d88a990ed73bdad520810e3e0b3d22273c82db3d7b7ce643a',
  'PUT /api/bank/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/bank/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/bank/test-partner/venue': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/bank/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/campaigns/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/campaigns/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/campaigns/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/dex/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/dex/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/dex/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/identity/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/identity/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/identity/trpc/auth.refresh': '0ccfedc1345200bcbb07b5a4ac058db2a5c32f83142f4b44440c1f8c96d6f70a',
  'PUT /api/identity/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/indexer/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/indexer/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/indexer/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/notify/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/notify/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/notify/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/ops/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/ops/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/ops/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/p2p/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/p2p/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/p2p/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/pay/checkout/x': '2065229130aac9bf008ce96f01fe85e3003476ae6bbd161238cc7d7ce26be85b',
  'PUT /api/pay/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/pay/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/pay/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/pay/v1/payments': '3db5eabe6887a44f75af76ab1d4893bdde76920c369b6abd4b5c32e228c757ac',
  'PUT /api/protocol/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/protocol/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/protocol/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/quant/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/quant/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/quant/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/support/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/support/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/support/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/tax/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/tax/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/tax/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/token/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/token/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/token/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/trade/health': '7aa74c28f5d6d1f68863a9d7bbbf55ef9b2431f3fe4f500262da81f03c460f67',
  'PUT /api/trade/internal/jobs': '78c128207e6ec7ce9e25b101df6b6cb06422f4db732965b18a649757d007bc88',
  'PUT /api/trade/trpc/x.y?input=%7B%7D': 'b1eab451849f625017b740170de3fdca715731a01d73d57562836566416b4db7',
  'PUT /api/unknown/x': '6d227046e3ef58c2f69298063fc109b3dc689c1fcfb0a2c4f3322202711643d8',
  'PUT /api/v1/health': '407c445b079110d55c495a5c91bf4fc20346ec9a85fbd42fd13b071915272616',
  'PUT /api/v1/internal/jobs': 'a0af45940ad75bdb9018d1e4a485aa2729d5e9f87f33750a3cb31dab74b0aa7e',
  'PUT /api/v1/orders': '1c99375c45618846173c23fe42d5506d2aee5335086706ee25ba886161fcc71d',
  'PUT /api/v1/stream/token/health': 'f58f807a48c95b4c9753e239f99f6b0a422180a5d0ede26e167b15df41c1ee3f',
  'PUT /api/v1/stream/token/internal/jobs': '220cadaf6556dab9419cb8c9f8becb0196d8e419baed73d34338778b4fdbd58c',
  'PUT /api/v1/stream/token/trpc/x.y?input=%7B%7D': '1932703c77f06ea329b61040e19544f8ce9b5c19e07cd71f575c763cf9f3ac4c',
  'PUT /api/v1/trpc/x.y?input=%7B%7D': '98eb1abc0348a1fdf1a5cca1acb028fbbbebf57233ae363b909bd4dff279ffb5',
  'QUERY /api/bank/health': 'f96373af12befa9dbc354a71a6f0318badb05f97bda5e32eb3cc92c05432defb',
  'TRACE /api/bank/health': '6b669b48be81d8091dd47e6341bfe0053bc2a5ce2e32bfb0f2ca5024edff8afc',
};

describe('the wire replay: svc-edge answers every mounted route as recorded', () => {
  it('every request in the matrix gets the recorded status, headers, and body, byte for byte (pinned by per-door SHA-256)', async () => {
    const now = await replay();
    expect(digestOf(now.routes)).toBe(EXPECTED_ROUTES_SHA256);
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([call, want]) => digestOf(now.answers[call]) !== want)
      .map(([call, want]) => `${call}: sha256 ${digestOf(now.answers[call])} != ${want}`);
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
