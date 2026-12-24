import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SCOPES, type Principal, type Scope } from '@intafaced/auth';
import { z } from 'zod';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { procedureCallers } from '@intafaced/contracts/trpc';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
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
const { ageReward } = await import('./test-age-door.js');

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
      subjects: { reward: ageReward(sql) },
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

const EXPECTED_CALLERS_SHA256 = 'c44aa0e510745d0b9d9157186bf7b1701b1f667c4fcafc5affe53988f706cc14';
const EXPECTED_INPUTS_SHA256 = '99b6385efd42d4753660ed7b3e7e2fcfabb4145cf767a0569a1b2fcd8c669152';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  'POST /internal/test/age': '87a109661be5d33b31fc867f8f0806feb2f89a10ded85335d8c50d97804452eb',
  'catalogue.get': '341cdc1fd63e824a5189002bc6726c9eccdbc956253a406e8a61e3c3d4664594',
  'catalogue.list': '872c3a2d4160440df7274ef9b4ee55f136616d0f78b30cafa80c0378375f4038',
  health: 'ddd76e6c2a9e3e4eb305b852a486abad7266213ce728730127b6d58f3b91c452',
  'ops.campaigns.create': '4d88c8e66b73eaa918ce9410dcdbc73c511e9699b443baf7c024ab618b3525f6',
  'ops.campaigns.get': '2228f12a92b6cfcf9749dcea82fb9656cad4e28df6dba622c6d7412631224ab8',
  'ops.campaigns.list': 'b2ce26791a55820bc77d49d0f9bb6fe30f0f95a441bb04cc6cd2e3a5553fe32a',
  'ops.campaigns.transition': '1a6edd076a83251c55e1f36558bb18f133ef0b7a6a9908e3d4d17e7954da2289',
  'ops.campaigns.trialPass.grant': 'e17929a04ee31683d7e81821e855864af62248d85587c0b034af79d71bef782e',
  'ops.campaigns.update': 'fcab23ad2e680079d3be42f441de77892bac8a2774ee5f0e53bd9bab5bdb680d',
  'ops.campaigns.validate': '7265cce5c550dd9378d6126f7031adbc6af0029f36ac268c914870ede18e5c2a',
  'ops.campaigns.vouchers.deactivate': '582fe987a4810a7b17dc0128c7c8d35e16f24718fa150809b07592697177771b',
  'ops.campaigns.vouchers.issue': '5858b92cd98e1d0f7900900ed73ce29cd86e3d7b04967921271759fd428229e0',
  'ops.campaigns.vouchers.list': '05fa55f6e918f9bdcae01a4fe0708e96878187cc9c7c162416d329a5e4b2710f',
  'ops.payouts.board': '20a8db642ec6bb30b9eef1a5aca1710c4b3aaaeaad6eadced6d2236cf30d19fd',
  'ops.payouts.list': '1e44f8eca4433e6dfad6222e495821b90c1dbec0effe850184a8f0d9fca598cc',
  'ops.pot.approve': 'aba34e3840020fa738f7b59e2dffe6ee6188d41140a5ca7a4aee443c6593f5ed',
  'ops.pot.list': 'c1aee7d2f5ca40d0502e2c6ab6f27698354b253aef0fc32dfebf5327237c1b1b',
  'ops.pot.request': '4c6859ac44ebe00ac1086a7eb3c6513861909e0fa9e9df742fb1d79abc02ee45',
  'ops.risk.case': '4b6c1292bc00e29e8d9a93d57c5d0009b81818be1939302a2dfa01798cf41ad5',
  'ops.risk.decideAppeal': 'c68451961d5f762c2be18a948db9dbc640ba3d6c06e95217fd0303f7afa41f56',
  'ops.risk.queue': '65c56c32a326c766ded62bc2f52ac3913a964eafeb79fd58991c426b3cb7bb54',
  'ops.risk.revoke': '888633f4229b0ce8fee8a481dbb951df80d463e8a3d1e75c1874c5cdd3f27f27',
  'ops.risk.signal': 'b2f930adcf477ac86a6de513ef3ab62feffa4baeb3454416f023283b685e061c',
  'ops.risk.withhold': '0db8fb59e629e80d415736255e6eb568116e97754eda35525d897f44e6fd8c8c',
  'participation.join': 'b3d76c9dc1db340a0fe6d44c09653a9263b9c40b584a5c91b25005866543d233',
  'participation.mine': '9b5f4057cafcbb988f0f4ee1a3d8ce7991e8b47aebe92a910edb49612908d963',
  'participation.requestReview': '19d74ff3abc918a1948a00e236d6fd86e00ec258a95f874a90a297433d806f4d',
  'points.convert': 'ff9adfc24dc2e14d116963a2decb44a3eb4bb6d9b74cad45bff3a6545ea96304',
  'points.programme': '1b9efada464e12fa8baf852e955eddf12e29656c48258a47e36f06f7b9d989c1',
  'points.redeem': '9ceae69e44fd5e03f2ff4b1b3231f4c3a961f4f6fed718999d9937cd41291b6b',
  'referral.earnings': '8b10d1a121f20057e3095b3505406a4aef56a9004f9b1d31efcc64dcea2b40cd',
  'referral.invitees': 'b6976250dd76676b5ff35b7933cf178515dc3a2f128877c634330a836b987132',
  'rewards.mine': '05094ea5aa925260bed99f457d0ffbbd8a96204509944895b347b5336258007f',
  'risk.appeal': 'bb10b89d95b369e65f855fa60a6160f94fe8ee0389813554e17b97f368b4e73d',
  'risk.mine': '7296668fd1fc05eba72b1279a33b5679e9ed77a85a44a4b50024f346bd0cdd04',
  'service.feeSaver': 'd6e7f67f4c8e4fd73825e834aa31800cd3cc36fb35dbc53734ff68cdb49b1335',
  'tasks.claim': '27e0c1b209b2075d30ee4a00c5b450435fbb5910403f581afeb86fe9b99962c0',
  'tasks.progress': 'eeebc3972c40e268d249d5a6f05bcffb393607aeb358c5ba00c776a7f649827d',
  'tasks.welcome.claim': 'f9fb471198ecced43050a2fa1eab05432f366a18b28c43fa85d2f6ce8533edbc',
  'tasks.welcome.list': '8b154c3270bb669ef2e2554c0657d7ec529fbd9c3b8bf545b74809009d11a8d3',
  'vouchers.claim': 'b49fd00848321e1c09fcd5a03c216e5df53c09ce350058087981e070aa929279',
  'vouchers.mine': '58917178f98248e7ab244dd62612aac1e38e33a4f8c62e975af3a21bf436ea6b',
  'vouchers.redeem': 'f1216421ae6be817cc05f06a0523f1e80bda21dfa4407ab65f0ecd69e9d146ac',
  'vouchers.validate': '33cc6bf64549bdfc837f15ab2f4dbd05546e6902b95460cb5547a32d6e99760a',
};

describe('the wire replay: svc-campaigns answers every call as recorded', () => {
  it('every request in the matrix gets the recorded status and body, byte for byte (pinned by per-door SHA-256)', async () => {
    const now = await replay(null);
    expect(digestOf(now.callers)).toBe(EXPECTED_CALLERS_SHA256);
    expect(digestOf(now.inputs)).toBe(EXPECTED_INPUTS_SHA256);
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([call, want]) => digestOf(now.answers[call]) !== want)
      .map(([call, want]) => `${call}: sha256 ${digestOf(now.answers[call])} != ${want}`);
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
