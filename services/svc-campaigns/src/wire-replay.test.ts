import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCOPES, type Principal, type Scope } from '@intafaced/auth';
import { z } from 'zod';
import { createEdgeContext, encodePrincipal, procedureCallers, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { registerTestAgeDoor } from '@intafaced/service-kit';

for (const key of Object.keys(process.env))
  if (/^(CAMPAIGNS_|S2S_|EDGE_)|^(IDENTITY_URL|LEDGER_URL|TRADE_URL|PROTOCOL_URL|INTERNAL_SERVICE_SECRET|TEST_AGE_DOOR)$/.test(key))
    delete process.env[key];
process.env.EDGE_PRINCIPAL_SECRET = 'a-campaigns-wire-replay-edge-secret-long-enough';
process.env.DATABASE_URL = 'postgres://replay.invalid/never-opened';
process.env.DATABASE_POOL_MAX = '1';
const { wireCampaigns } = await import('./wiring.js');
const { createCampaignsRouter } = await import('./router.js');
const { PayFaults } = await import('./test-pay-fault.js');
const { ageDistributionRun, ageReward } = await import('./test-age-door.js');

const GOLDEN = new URL('./wire-replay.golden/', import.meta.url);
const RECORDED_STACK = '\\"stack\\":\\"<stack>\\",';
const goldenJson = (name: string) => new URL(`./wire-replay.golden/${name}.json`, import.meta.url);
const SHARD_BYTES = 350_000;
const SECRET = process.env.EDGE_PRINCIPAL_SECRET;
const INTERNAL = 'a-campaigns-wire-replay-internal-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const SOURCE_ADDRESS = '203.0.113.7';

function stub(name: string): never {
  const target = function () {};
  return new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      return stub(`${name}.${prop}`);
    },
    apply() {
      throw new Error(`replay stub: ${name}`);
    },
    construct() {
      throw new Error(`replay stub: new ${name}`);
    },
  }) as never;
}

async function serve(routes: Array<{ method: string; url: string; body: unknown }>) {
  const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'replay-request' });
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) {
      if (method === 'HEAD' || route.url.startsWith('/trpc')) continue;
      routes.push({ method, url: route.url, body: (route.schema as { body?: unknown } | undefined)?.body });
    }
  });
  const sql = stub('sql');
  const wiring = wireCampaigns({ sql, log: app.log, s2sKey: undefined, payFaults: new PayFaults() });
  const router = createCampaignsRouter(wiring.services);
  const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-campaigns', internalSecret: INTERNAL });
  await app.register(async (scope) => {
    registerTestAgeDoor(scope, {
      open: false,
      internalSecret: INTERNAL,
      s2s: undefined,
      subjects: { reward: ageReward(sql), distribution: ageDistributionRun(sql) },
    });
  });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }: { req: { headers: Record<string, string | string[] | undefined> } }) => {
        const forwarded = req.headers['x-real-ip'];
        return { ...edgeContext(req as never), sourceAddress: (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.trim() || null };
      },
    },
  });
  await app.ready();
  return { app, router };
}

function headers(caller: Caller): Record<string, string> {
  if (caller.scopes === null) return {};
  const principal = {
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: caller.scopes,
    tier: caller.tier,
    mfa: caller.mfa,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, caller.region),
    'x-intafaced-region': caller.region,
    'x-real-ip': SOURCE_ADDRESS,
  };
}

interface Caller {
  readonly scopes: readonly Scope[] | null;
  readonly tier: 'none' | 'basic' | 'full';
  readonly mfa: boolean;
  readonly region: string;
}

const CALLERS: ReadonlyArray<[string, Caller]> = [
  ['anon', { scopes: null, tier: 'none', mfa: false, region: 'DE' }],
  ['no-scope', { scopes: [], tier: 'basic', mfa: false, region: 'DE' }],
  ['all', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'DE' }],
  ['all-US', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'US' }],
];

const SERVICES = ['svc-trade', 'svc-edge'] as const;

type Json = { [k: string]: unknown };

const PATTERN_TRIES = [
  '1.50',
  '1',
  '1.5',
  'BTC',
  'USDC',
  'DE',
  'placeholder',
  ID,
  '2026-01-01',
  '2026-01-01T00:00:00Z',
  'a-b',
  'A',
  '0x' + 'a'.repeat(40),
];

function sample(schema: unknown, depth = 0): unknown {
  if (acceptsAnyJson(schema)) return null;
  if (typeof schema !== 'object' || schema === null || depth > 8) return null;
  const s = schema as Json;
  if ('const' in s) return s.const;
  if (Array.isArray(s.enum)) return s.enum[0];
  for (const k of ['anyOf', 'oneOf', 'allOf'] as const) {
    if (Array.isArray(s[k])) {
      const options = (s[k] as Json[]).filter((o) => o.type !== 'null');
      if (k === 'allOf') return Object.assign({}, ...options.map((o) => sample(o, depth + 1)));
      return sample(options[0] ?? s[k][0], depth + 1);
    }
  }
  const type = Array.isArray(s.type) ? (s.type as string[]).find((t) => t !== 'null') : s.type;
  switch (type) {
    case 'object': {
      const props = (s.properties ?? {}) as Record<string, unknown>;
      const out: Json = {};
      for (const key of (s.required ?? []) as string[]) out[key] = sample(props[key], depth + 1);
      return out;
    }
    case 'array':
      return typeof s.minItems === 'number' && s.minItems > 0 ? Array.from({ length: s.minItems }, () => sample(s.items, depth + 1)) : [];
    case 'integer':
    case 'number':
      return typeof s.minimum === 'number' ? s.minimum : typeof s.exclusiveMinimum === 'number' ? s.exclusiveMinimum + 1 : 1;
    case 'boolean':
      return true;
    case 'string': {
      if (s.format === 'uuid') return ID;
      if (s.format === 'date-time') return '2026-01-01T00:00:00Z';
      if (s.format === 'date') return '2026-01-01';
      if (s.format === 'email') return 'a@example.com';
      if (s.format === 'uri' || s.format === 'url') return 'https://example.com/';
      if (typeof s.pattern === 'string') {
        const re = new RegExp(s.pattern as string, 'u');
        return PATTERN_TRIES.find((t) => re.test(t)) ?? 'x';
      }
      const min = typeof s.minLength === 'number' ? s.minLength : 1;
      const max = typeof s.maxLength === 'number' ? s.maxLength : Infinity;
      return 'placeholder'.length <= max ? 'placeholder'.padEnd(min, 'x') : 'x'.repeat(Math.max(1, min));
    }
    default:
      return null;
  }
}

type Proc = { _def: { type: 'query' | 'mutation' | 'subscription'; inputs: unknown[] } };

function sampleInput(proc: Proc): unknown {
  const input = proc._def.inputs[0];
  if (input === undefined) return undefined;
  try {
    return sample(z.toJSONSchema(input as z.ZodType, { io: 'input', unrepresentable: 'any' }));
  } catch {
    return {};
  }
}

type Samples = { readonly sample: string; readonly 'sample-nulls': string };

function nulls(valid: unknown): unknown {
  return valid !== null && typeof valid === 'object' && !Array.isArray(valid)
    ? Object.fromEntries(Object.keys(valid).map((k) => [k, null]))
    : null;
}

function samplesOf(valid: unknown): Samples {
  return { sample: JSON.stringify(valid ?? null), 'sample-nulls': JSON.stringify(nulls(valid)) };
}

function inputs(samples: Samples): Array<[string, unknown]> {
  return [
    ['absent', undefined],
    ['null', null],
    ['wrong-type', 7],
    ['empty', {}],
    ['sample', JSON.parse(samples.sample)],
    ['sample-nulls', JSON.parse(samples['sample-nulls'])],
  ];
}

type Answer = { status: number; body: string };

interface Golden {
  readonly callers: unknown;
  readonly inputs: Record<string, Samples>;
  readonly answers: Record<string, Record<string, Answer>>;
}

function shardOf(call: string, depth: number): string {
  const rest = /^[A-Z]+ (\/.*)$/.exec(call);
  if (rest)
    return [
      'rest',
      ...rest[1]!
        .split('/')
        .filter((x) => x && !x.startsWith(':'))
        .slice(0, depth + 1),
    ].join('-');
  return call.split('.').slice(0, depth).join('.');
}

function shardText(calls: string[], g: Golden): string {
  const bodies: string[] = [];
  const index = new Map<string, number>();
  const rows = calls.map((call) => {
    // Each distinct answer once, as `<status> <body>`, with every request that must get it.
    const asked: Record<string, string> = {};
    for (const [k, a] of Object.entries(g.answers[call]!)) {
      if (!index.has(a.body)) index.set(a.body, bodies.push(a.body) - 1);
      const answer = `${a.status} ${index.get(a.body)}`;
      asked[answer] = asked[answer] === undefined ? k : `${asked[answer]} | ${k}`;
    }
    return `    ${JSON.stringify(call)}: ${JSON.stringify(asked)}`;
  });
  const inputs = calls.filter((c) => g.inputs[c]).map((c) => `    ${JSON.stringify(c)}: ${JSON.stringify(g.inputs[c])}`);
  return [
    '{',
    `  "inputs": {\n${inputs.join(',\n')}\n  },`,
    `  "bodies": [\n${bodies.map((b) => `    ${JSON.stringify(b)}`).join(',\n')}\n  ],`,
    `  "answers": {\n${rows.join(',\n')}\n  }`,
    '}',
    '',
  ].join('\n');
}

async function writeGolden(g: Golden) {
  const prettier = await import('prettier');
  const format = async (name: string, text: string) => {
    const file = goldenJson(name).pathname;
    return prettier.format(text, { ...(await prettier.resolveConfig(file)), filepath: file });
  };
  const files = new Map<string, string>();
  const place = async (calls: string[], depth: number) => {
    const groups = new Map<string, string[]>();
    for (const c of calls) groups.set(shardOf(c, depth), [...(groups.get(shardOf(c, depth)) ?? []), c]);
    for (const [name, group] of groups) {
      const text = await format(name, shardText(group, g));
      if (Buffer.byteLength(text) <= SHARD_BYTES) files.set(name, text);
      else if (depth < 4 && new Set(group.map((c) => shardOf(c, depth + 1))).size > 1) await place(group, depth + 1);
      else throw new Error(`shard ${name} is ${Buffer.byteLength(text)} bytes, over ${SHARD_BYTES}`);
    }
  };
  await place(Object.keys(g.answers), 1);
  rmSync(GOLDEN, { recursive: true, force: true });
  mkdirSync(GOLDEN);
  writeFileSync(goldenJson('callers'), await format('callers', JSON.stringify(g.callers)));
  for (const [name, text] of files) writeFileSync(goldenJson(name), text);
}

function readGolden(): Golden {
  const g: Golden = {
    callers: JSON.parse(readFileSync(new URL('./wire-replay.golden/callers.json', import.meta.url), 'utf8').replaceAll(RECORDED_STACK, '')),
    inputs: {},
    answers: {},
  };
  for (const file of readdirSync(GOLDEN).filter((f) => f !== 'callers.json')) {
    const shard = JSON.parse(readFileSync(goldenJson(file.replace(/\.json$/, '')), 'utf8').replaceAll(RECORDED_STACK, '')) as {
      inputs: Record<string, Samples>;
      bodies: string[];
      answers: Record<string, Record<string, string | [number, number]>>;
    };
    Object.assign(g.inputs, shard.inputs);
    for (const [call, answers] of Object.entries(shard.answers))
      for (const [key, value] of Object.entries(answers)) {
        // Both shapes: `<status> <body>` with every request that must get it, or one request with its `[status, body]`.
        const [status, i] = typeof value === 'string' ? (key.split(' ').map(Number) as [number, number]) : value;
        for (const k of typeof value === 'string' ? value.split(' | ') : [key])
          (g.answers[call] ??= {})[k] = { status, body: shard.bodies[i]! };
      }
  }
  return g;
}

async function send(
  app: Awaited<ReturnType<typeof serve>>['app'],
  method: string,
  url: string,
  payload: string | undefined,
  h: Record<string, string>,
) {
  const res = await app.inject({
    method: method as 'GET',
    url,
    headers: payload === undefined ? h : { ...h, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body.replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"') };
}

async function replay(recorded: Golden['inputs'] | null): Promise<Golden> {
  const routes: Array<{ method: string; url: string; body: unknown }> = [];
  const { app, router } = await serve(routes);
  const anyRouter: AnyRouter = router;
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const answers: Golden['answers'] = {};
  const samples: Golden['inputs'] = {};
  const ask = async (name: string, method: string, url: string, payload: string | undefined, inputName: string) => {
    for (const [callerName, caller] of CALLERS)
      (answers[name] ??= {})[`${inputName} ${callerName}`] = await send(app, method, url, payload, headers(caller));
    for (const service of SERVICES)
      (answers[name] ??= {})[`${inputName} ${service}`] = await send(
        app,
        method,
        url,
        payload,
        serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''),
      );
  };
  try {
    for (const path of Object.keys(procedures).sort()) {
      const proc = procedures[path]!;
      if (proc._def.type === 'subscription') continue;
      samples[path] = recorded?.[path] ?? samplesOf(sampleInput(proc));
      for (const [inputName, input] of inputs(samples[path])) {
        const query = proc._def.type === 'query';
        const url = `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
        await ask(path, query ? 'GET' : 'POST', url, query ? undefined : input === undefined ? '' : JSON.stringify(input), inputName);
      }
    }
    for (const route of [...routes].sort((a, b) => `${a.url} ${a.method}`.localeCompare(`${b.url} ${b.method}`))) {
      const name = `${route.method} ${route.url}`;
      const url = route.url.replace(/:[A-Za-z]+/g, ID);
      const takesBody = route.method !== 'GET' && route.method !== 'DELETE';
      if (takesBody) samples[name] = recorded?.[name] ?? samplesOf(route.body === undefined ? {} : sample(route.body));
      const bodies: Array<[string, unknown]> = takesBody ? inputs(samples[name]!) : [['absent', undefined]];
      for (const [inputName, input] of bodies)
        await ask(name, route.method, url, takesBody ? (input === undefined ? '' : JSON.stringify(input)) : undefined, inputName);
    }
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(router as never), inputs: samples, answers };
}

describe('the wire replay: svc-campaigns answers every call as recorded', () => {
  it('every request in the matrix gets the recorded status and body, byte for byte', async () => {
    const write = process.env.WIRE_REPLAY_WRITE === '1';
    const now = await replay(write ? null : readGolden().inputs);
    if (write) await writeGolden(now);
    const golden = readGolden();
    expect(now.callers).toEqual(golden.callers);
    expect(now.inputs).toEqual(golden.inputs);
    const flat = (g: Golden) =>
      Object.fromEntries(Object.entries(g.answers).flatMap(([call, a]) => Object.entries(a).map(([k, v]) => [`${call} ${k}`, v])));
    const was = flat(golden);
    const is = flat(now);
    expect(Object.keys(is).sort()).toEqual(Object.keys(was).sort());
    const diffs = Object.entries(was)
      .filter(([key, a]) => is[key]?.status !== a.status || is[key]?.body !== a.body)
      .map(([key, a]) => `${key}: ${a.status} ${a.body.slice(0, 160)} != ${is[key]?.status} ${is[key]?.body.slice(0, 160)}`);
    expect(diffs).toEqual([]);
  }, 300_000);
});

function acceptsAnyJson(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return false;
  const options = (schema as { anyOf?: unknown }).anyOf;
  if (!Array.isArray(options)) return false;
  const kinds = new Set(options.map((o: unknown) => (typeof o === 'object' && o !== null ? (o as { type?: unknown }).type : undefined)));
  return ['string', 'number', 'boolean', 'null', 'array', 'object'].every((k) => kinds.has(k));
}
