import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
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

const EXPECTED_CALLER_GROUPS: ReadonlyArray<[Record<string, unknown>, readonly string[]]> = [
  [
    { caller: 'scope', type: 'query' },
    [
      'catalogue.get',
      'catalogue.list',
      'ops.campaigns.get',
      'ops.campaigns.list',
      'ops.campaigns.validate',
      'ops.campaigns.vouchers.list',
      'ops.payouts.board',
      'ops.payouts.list',
      'ops.pot.list',
      'ops.risk.case',
      'ops.risk.queue',
      'participation.mine',
      'points.programme',
      'referral.earnings',
      'referral.invitees',
      'rewards.mine',
      'risk.mine',
      'tasks.progress',
      'tasks.welcome.list',
      'vouchers.mine',
      'vouchers.validate',
    ],
  ],
  [
    { caller: 'scope', type: 'mutation' },
    [
      'ops.campaigns.create',
      'ops.campaigns.transition',
      'ops.campaigns.trialPass.grant',
      'ops.campaigns.update',
      'ops.campaigns.vouchers.deactivate',
      'ops.campaigns.vouchers.issue',
      'ops.pot.approve',
      'ops.pot.request',
      'ops.risk.decideAppeal',
      'ops.risk.revoke',
      'ops.risk.signal',
      'ops.risk.withhold',
      'participation.join',
      'participation.requestReview',
      'points.convert',
      'points.redeem',
      'risk.appeal',
      'tasks.claim',
      'tasks.welcome.claim',
      'vouchers.claim',
      'vouchers.redeem',
    ],
  ],
  [{ caller: 'public', type: 'query' }, ['health']],
  [{ caller: 'service', type: 'mutation' }, ['service.feeSaver']],
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:ops)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all',
  },
  P1: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:read)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all',
  },
  P2: {
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:ops)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|wt:all',
  },
  P3: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:write)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all',
  },
  P4: {
    '400:BAD_REQUEST': 'wt:all',
    '400:campaign.type_unknown': 'all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:ops)': 'no-scope',
  },
  P5: {
    '400:BAD_REQUEST': 'wt:all',
    '400:campaigns.timezone_unset': 'all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:write)': 'no-scope',
  },
  P6: {
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:read)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|wt:all',
  },
  P7: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:write)': 'no-scope',
    '412:owner.decision': 'all',
  },
  P8: { '401:test_age.unauthenticated': 'all|all-US|anon|no-scope|svc-edge|wt:all', '403:test_age.door_closed': 'svc-trade|wt:svc-trade' },
  P9: {
    '400:BAD_REQUEST': 'wt:all',
    '400:campaigns.timezone_unset': 'all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:read)': 'no-scope',
  },
  P10: {
    '400:campaigns.timezone_unset': 'all|wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:read)': 'no-scope',
  },
  P11: { '200:OK': 'all|all-US|anon|no-scope|svc-edge|svc-trade|wt:all|wt:svc-trade' },
  P12: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:ops)': 'no-scope',
    '412:campaigns.reward_saga_unwired': 'all',
  },
  P13: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:ops)': 'no-scope',
    '412:campaigns.budget_unset': 'all',
  },
  P14: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:ops)': 'no-scope',
    '412:campaigns.appeal_window_unset': 'all',
  },
  P15: {
    '200:OK': 'all|wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:read)': 'no-scope',
  },
  P16: {
    '400:BAD_REQUEST': 'wt:svc-trade',
    '401:UNAUTHORIZED': 'all|all-US|anon|no-scope|wt:all',
    '403:s2s.caller_forbidden': 'svc-edge',
    '500:INTERNAL_SERVER_ERROR': 'svc-trade',
  },
  P17: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:write)': 'no-scope',
    '412:campaigns.attempt_limit_unset': 'all',
  },
  P18: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:write)': 'no-scope',
    '412:campaigns.reward_saga_unwired': 'all',
  },
  P19: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|svc-edge|svc-trade|wt:svc-trade',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(campaigns:read)': 'no-scope',
    '412:campaigns.attempt_limit_unset': 'all',
  },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'ops.campaigns.get',
    'ops.campaigns.transition',
    'ops.campaigns.trialPass.grant',
    'ops.campaigns.validate',
    'ops.campaigns.vouchers.deactivate',
    'ops.campaigns.vouchers.issue',
    'ops.campaigns.vouchers.list',
    'ops.payouts.board',
    'ops.payouts.list',
    'ops.risk.case',
    'ops.risk.decideAppeal',
    'ops.risk.signal',
    'ops.risk.withhold',
  ],
  P1: ['referral.earnings', 'referral.invitees', 'rewards.mine', 'tasks.progress', 'tasks.welcome.list', 'vouchers.mine'],
  P2: ['ops.campaigns.list', 'ops.pot.list', 'ops.risk.queue'],
  P3: ['risk.appeal', 'tasks.claim', 'tasks.welcome.claim'],
  P4: ['ops.campaigns.create', 'ops.campaigns.update'],
  P5: ['participation.join', 'participation.requestReview'],
  P6: ['participation.mine', 'risk.mine'],
  P7: ['points.convert', 'points.redeem'],
  P8: ['POST /internal/test/age'],
  P9: ['catalogue.get'],
  P10: ['catalogue.list'],
  P11: ['health'],
  P12: ['ops.pot.approve'],
  P13: ['ops.pot.request'],
  P14: ['ops.risk.revoke'],
  P15: ['points.programme'],
  P16: ['service.feeSaver'],
  P17: ['vouchers.claim'],
  P18: ['vouchers.redeem'],
  P19: ['vouchers.validate'],
};

function sigOf(status: number, body: string): string {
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

function expandCallers() {
  return EXPECTED_CALLER_GROUPS.flatMap(([meta, paths]) => paths.map((path) => ({ path, ...meta }))).sort((a, b) =>
    a.path.localeCompare(b.path),
  );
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
  return sigOf(res.statusCode, res.body);
}

async function replay() {
  const routes: Array<{ method: string; url: string; body: unknown }> = [];
  const { app, router } = await serve(routes);
  const anyRouter: AnyRouter = router;
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const answers: Record<string, Record<string, string>> = {};
  const allCaller = CALLERS.find(([n]) => n === 'all')![1];
  const askAll = async (name: string, method: string, url: string, payload: string | undefined) => {
    const row = (answers[name] ??= {});
    for (const [callerName, caller] of CALLERS) row[callerName] = await send(app, method, url, payload, headers(caller));
    for (const service of SERVICES)
      row[service] = await send(app, method, url, payload, serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''));
  };
  const askWt = async (name: string, method: string, url: string, payload: string | undefined) => {
    const row = (answers[name] ??= {});
    row['wt:all'] = await send(app, method, url, payload, headers(allCaller));
    row['wt:svc-trade'] = await send(app, method, url, payload, serviceAuthHeadersForBody('svc-trade', INTERNAL, payload ?? ''));
  };
  try {
    for (const path of Object.keys(procedures).sort()) {
      const proc = procedures[path]!;
      if (proc._def.type === 'subscription') continue;
      const valid = sampleInput(proc) ?? null;
      const query = proc._def.type === 'query';
      const mk = (input: unknown) => ({
        url: `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`,
        payload: query ? undefined : input === undefined ? '' : JSON.stringify(input),
      });
      const v = mk(valid);
      await askAll(path, query ? 'GET' : 'POST', v.url, v.payload);
      const w = mk(7);
      await askWt(path, query ? 'GET' : 'POST', w.url, w.payload);
    }
    for (const route of [...routes].sort((a, b) => `${a.url} ${a.method}`.localeCompare(`${b.url} ${b.method}`))) {
      const name = `${route.method} ${route.url}`;
      const url = route.url.replace(/:[A-Za-z]+/g, ID);
      const takesBody = route.method !== 'GET' && route.method !== 'DELETE';
      const valid = takesBody ? ((route.body === undefined ? {} : sample(route.body)) ?? null) : undefined;
      await askAll(name, route.method, url, takesBody ? JSON.stringify(valid) : undefined);
      if (takesBody) await askWt(name, route.method, url, JSON.stringify(7));
    }
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(router as never), answers };
}

describe('the wire replay: svc-campaigns enforces every door caller and policy', () => {
  it('every door enforces its caller table, region block, scopes, S2S allowlist, fail-closed posture, and validation', async () => {
    const now = await replay();
    expect(now.callers).toEqual(expandCallers());
    const expected = expandProfiles();
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(expected).sort());
    const diffs = Object.entries(expected).flatMap(([call, row]) =>
      Object.entries(row)
        .filter(([k, want]) => now.answers[call]?.[k] !== want)
        .map(([k, want]) => `${call} ${k}: want ${want}, got ${now.answers[call]?.[k] ?? 'MISSING'}`),
    );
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
