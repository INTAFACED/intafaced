import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCOPES, type Principal, type Scope } from '@intafaced/auth';
import { z } from 'zod';
import { createEdgeContext, encodePrincipal, procedureCallers, signPrincipalHeader } from '@intafaced/contracts';
import { BlueprintService, type BlueprintServiceOptions } from './blueprint-service.js';
import { createBlueprintRouter } from './router.js';

const GOLDEN = new URL('./wire-replay.golden.json', import.meta.url);
const RECORDED_STACK = '\\"stack\\":\\"<stack>\\",';
const SECRET = 'a-blueprint-wire-replay-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-blueprint' });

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

const SETTINGS: ReadonlyArray<[string, BlueprintServiceOptions]> = [
  ['blank', {}],
  ['set', { crewCapacity: 6, mentorShortlistSize: 3, season: 1, sharesPerOwner: 5, opensListLimit: 50 }],
];

const routerFor = (options: BlueprintServiceOptions) =>
  createBlueprintRouter(new BlueprintService(stub('sql'), stub('engine'), stub('bus'), stub('cardRenderer'), options));

async function serve(options: BlueprintServiceOptions) {
  const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'replay-request' });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router: routerFor(options), createContext: ({ req }: { req: unknown }) => edgeContext(req as never) },
  });
  await app.ready();
  return app;
}

interface Caller {
  readonly scopes: readonly Scope[] | null;
  readonly region: string;
}

const CALLERS: ReadonlyArray<[string, Caller]> = [
  ['anon', { scopes: null, region: 'DE' }],
  ['no-scope', { scopes: [], region: 'DE' }],
  ['all', { scopes: [...SCOPES], region: 'DE' }],
  ['all-US', { scopes: [...SCOPES], region: 'US' }],
];

function headers(caller: Caller): Record<string, string> {
  if (caller.scopes === null) return {};
  const principal = {
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: caller.scopes,
    tier: 'none',
    mfa: false,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, caller.region),
    'x-intafaced-region': caller.region,
  };
}

type Json = { [k: string]: unknown };

function sample(schema: unknown, depth = 0): unknown {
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

function samplesOf(valid: unknown): Samples {
  const nulls =
    valid !== null && typeof valid === 'object' && !Array.isArray(valid)
      ? Object.fromEntries(Object.keys(valid).map((k) => [k, null]))
      : null;
  return { sample: JSON.stringify(valid ?? null), 'sample-nulls': JSON.stringify(nulls) };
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
  readonly answers: Record<string, Answer>;
}

type Recorded = Omit<Golden, 'answers'> & { readonly answers: Record<string, string | Golden['answers'][string]> };

/** The recording holds each distinct answer once, as `<status> <body>`, with every request that must get it. */
function byAnswer(answers: Golden['answers']): Record<string, string> {
  const asked = new Map<string, string[]>();
  for (const [key, { status, body }] of Object.entries(answers)) {
    const answer = `${status} ${body}`;
    asked.set(answer, [...(asked.get(answer) ?? []), key]);
  }
  return Object.fromEntries([...asked].map(([answer, keys]) => [answer, keys.join(' | ')]));
}

/** Reads both shapes of a recording: `<status> <body>` with every request that must get it, or one request with its answer. */
function byRequest(recorded: Recorded['answers']): Golden['answers'] {
  const answers: Golden['answers'] = {};
  for (const [key, value] of Object.entries(recorded)) {
    if (typeof value !== 'string') answers[key] = value;
    else for (const request of value.split(' | ')) answers[request] = { status: Number(key.slice(0, 3)), body: key.slice(4) };
  }
  return answers;
}

async function replay(recorded: Golden['inputs'] | null): Promise<Golden> {
  const anyRouter: AnyRouter = routerFor({});
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const samples: Golden['inputs'] = {};
  const answers: Golden['answers'] = {};
  for (const [settingsName, options] of SETTINGS) {
    const app = await serve(options);
    try {
      for (const path of Object.keys(procedures).sort()) {
        const proc = procedures[path]!;
        if (proc._def.type === 'subscription') continue;
        samples[path] = recorded?.[path] ?? samplesOf(sampleInput(proc));
        for (const [inputName, input] of inputs(samples[path]))
          for (const [callerName, caller] of CALLERS) {
            const query = proc._def.type === 'query';
            const url = `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
            const h = headers(caller);
            const res = query
              ? await app.inject({ method: 'GET', url, headers: h })
              : await app.inject({
                  method: 'POST',
                  url,
                  headers: { ...h, 'content-type': 'application/json' },
                  payload: input === undefined ? '' : JSON.stringify(input),
                });
            answers[`${settingsName} ${path} ${inputName} ${callerName}`] = {
              status: res.statusCode,
              body: res.body.replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"'),
            };
          }
      }
    } finally {
      await app.close();
    }
  }
  return { callers: procedureCallers(anyRouter as never), inputs: samples, answers };
}

describe('the wire replay: svc-blueprint answers every call as recorded', () => {
  beforeEach(() => {
    vi.stubEnv('APP_ENV', 'test');
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'off');
    vi.stubEnv('INTAFACED_UNSIGNED_SANCTIONS_ROWS', 'off');
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', undefined);
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('every request in the matrix gets the recorded status and body, byte for byte', async () => {
    const write = process.env.WIRE_REPLAY_WRITE === '1';
    const now = await replay(write ? null : (JSON.parse(readFileSync(GOLDEN, 'utf8').replaceAll(RECORDED_STACK, '')) as Golden).inputs);
    if (write) writeFileSync(GOLDEN, `${JSON.stringify({ ...now, answers: byAnswer(now.answers) }, null, 2)}\n`);
    const file = JSON.parse(readFileSync(GOLDEN, 'utf8').replaceAll(RECORDED_STACK, '')) as Recorded;
    const golden: Golden = { ...file, answers: byRequest(file.answers) };
    expect(Object.keys(golden.answers)).toHaveLength(624);
    expect(now.callers).toEqual(golden.callers);
    expect(now.inputs).toEqual(golden.inputs);
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(golden.answers).sort());
    const diffs = Object.entries(golden.answers)
      .filter(([key, was]) => now.answers[key]?.status !== was.status || now.answers[key]?.body !== was.body)
      .map(
        ([key, was]) =>
          `${key}: ${was.status} ${was.body.slice(0, 160)} != ${now.answers[key]?.status} ${now.answers[key]?.body.slice(0, 160)}`,
      );
    expect(diffs).toEqual([]);
  }, 120_000);
});
