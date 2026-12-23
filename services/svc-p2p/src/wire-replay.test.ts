import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { SCOPES, type Principal, type Scope } from '@intafaced/auth';
import {
  REGION_FAIL_CLOSED_ENV,
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  SCREENING_FAIL_CLOSED_ENV,
  UNSIGNED_SANCTIONS_ROWS_ENV,
} from '@intafaced/config';
import { encodePrincipal, procedureCallers, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import type { Env } from './env.js';
import { parseContractEscrowTokens } from './contract-escrow.js';
import { buildEdgeContext } from './edge-context.js';
import { installP2pS2sRawBody } from './s2s-auth.js';
import { registerClosureCheck } from './closure/closure-check.js';
import {
  P2pService,
  publishedDisputeEscalationRecheckSeconds,
  publishedDisputeSlaSeconds,
  publishedEscrowDeadlineSeconds,
  publishedInstrumentRetentionDays,
  publishedPaymentDeadlineSeconds,
  publishedReleaseDeadlineSeconds,
} from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { offerLimitsFromEnv } from './merchant-limits.js';
import { unconfiguredCounterpartyState } from './counterparty-state.js';
import { MerchantService } from './merchant-service.js';
import { unwiredApprovalConsumer } from './action-approval-consume.js';
import { createTakeStepUp } from './take-step-up.js';
import { createReleaseStepUp } from './release-step-up.js';
import { createInstrumentStepUp } from './instrument-step-up.js';
import { OpsReads } from './ops/ops-reads.js';
import { createP2pRouter } from './router.js';
import { BlockRfqService } from './block-rfq.js';
import { SqlBlockQuoteStore } from './block-rfq-store.js';
import { parseModeratorUserIds } from './moderation-auth.js';
import { P2pErasure } from './erasure.js';
import { instrumentKeyHealth } from './instrument-key-provider.js';
import { parseVerificationLimits } from './verification-limits.js';
import { parseActiveOrderCap, parseBuyerCancelLimit, parsePairLimits } from './take-limits.js';
import { parseReminderPolicy } from './seller-reminders.js';
import { parseToleranceBps } from './amount-mismatch.js';
import { parseAdContentRules } from './ad-content-rules.js';
import { parsePostingThresholds } from './posting-eligibility.js';
import { AdvertiserTermsAcceptances, advertiserTermsVersion, createAdvertiserTerms } from './advertiser-terms.js';
import { createLocalTestKeyProvider } from './local-test-kms.js';
import { createLocalTestReferencePrices } from './local-test-reference.js';
import { createTakeGate, unwiredContactReader } from './take-eligibility.js';

const SECRET = 'a-p2p-wire-replay-edge-secret-long-enough';
const INTERNAL = 'a-p2p-wire-replay-internal-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';
const FIXED_IDS = new Set([USER, ID, SESSION]);

const BASE_ENV: NodeJS.ProcessEnv = {
  APP_ENV: 'test',
  SERVICE_NAME: 'svc-p2p',
  DATABASE_URL: 'postgres://replay:replay@localhost:5432/replay_test',
  DATABASE_POOL_MAX: '1',
  EDGE_PRINCIPAL_SECRET: SECRET,
  INTERNAL_SERVICE_SECRET: INTERNAL,
};

const BOOT_ENV: NodeJS.ProcessEnv = {
  ...BASE_ENV,
  P2P_ESCROW_DEADLINE_SECONDS: '120',
  P2P_PAYMENT_DEADLINE_SECONDS: '180',
  P2P_RELEASE_DEADLINE_SECONDS: '1800',
  P2P_DISPUTE_SLA_SECONDS: '604800',
  P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: '3600',
  P2P_SWEEP_INTERVAL_SECONDS: '30',
  P2P_INSTRUMENT_RETENTION_DAYS: '90',
};

const STACK_ENV: NodeJS.ProcessEnv = {
  ...BOOT_ENV,
  P2P_FEE_BPS: '0',
  P2P_ACTIVE_ORDER_CAP: '20',
  P2P_BUYER_CANCEL_LIMIT: '3',
  P2P_BUYER_CANCEL_WINDOW_HOURS: '24',
  P2P_REMIND_WAIT_SECONDS: '5',
  P2P_REMIND_MAX: '3',
  P2P_ADVERTISER_TERMS_VERSION: 'TEST-2026-10-24',
  P2P_AD_CONTENT_RULES: JSON.stringify({
    messenger: ['telegram', 'whatsapp', 'wechat', 'signal app'],
    link: ['http://', 'https://', 'www.'],
    contact: ['call me', 'text me', 'my number'],
  }),
  P2P_AD_MAX_METHODS: '3',
  P2P_POSTING_THRESHOLDS: JSON.stringify({ EUR: { minKycTier: 'basic', minCompletedOrders: '0' }, USD: 'none' }),
  P2P_MISMATCH_TOLERANCE_BPS: '50',
  P2P_EXPORT_MAX_RANGE_DAYS: '90',
  P2P_EXPORT_MAX_ROWS: '1000',
  P2P_EXPORT_DAILY_QUOTA: '5',
  P2P_PAIR_LIMITS: JSON.stringify({ 'USDT/EUR': { min: '0.5', max: '500' }, 'USDT/USD': { min: '0.5', max: '500' } }),
  P2P_RECEIPT_DAILY_QUOTA: '20',
  P2P_RECEIPT_PER_TRADE_QUOTA: '5',
  P2P_REVIEW_EDIT_WINDOW_SECONDS: '600',
  P2P_VERIFICATION_LIMITS: JSON.stringify({
    currency: 'EUR',
    tiers: Object.fromEntries(
      ['none', 'basic', 'full', 'institutional'].map((t) => [
        t,
        { orderMin: '0.5', orderMax: '500', dailyMax: '600', lifetimeMax: '100000' },
      ]),
    ),
  }),
  P2P_OFFER_EDITS_PER_DAY: '20',
  P2P_SHARE_LINK_MAX_SECONDS: '86400',
  P2P_APPEAL_REVIEW_HOURS: '48',
  P2P_FOLLOWER_NOTICES_PER_DAY: '20',
};

async function loadEnv(source: NodeJS.ProcessEnv): Promise<Env> {
  const saved = process.env;
  process.env = { ...source };
  vi.resetModules();
  try {
    return (await import('./env.js')).env;
  } finally {
    process.env = saved;
  }
}

const SETUPS: ReadonlyArray<[string, Env]> = [
  ['boot', await loadEnv(BOOT_ENV)],
  ['stack', await loadEnv(STACK_ENV)],
];

const SCREENING_ENV: Record<string, string | undefined> = {
  [SANCTIONS_REGIONS_ENV]: 'KP',
  [SANCTIONS_SOURCE_ENV]: 'wire-replay-fixture',
  [UNSIGNED_SANCTIONS_ROWS_ENV]: undefined,
  [SCREENING_FAIL_CLOSED_ENV]: undefined,
  [REGION_FAIL_CLOSED_ENV]: undefined,
};

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

let db: TestDatabase | undefined;

beforeAll(async () => {
  for (const [name, value] of Object.entries({ ...BASE_ENV, ...SCREENING_ENV })) vi.stubEnv(name, value);
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is required (database name must end with _test)');
  db = await createTestDatabase({ service: 'p2p', url, migrations });
}, 120_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await db?.drop();
}, 30_000);

function createReplayP2pRouter(sql: TestDatabase['sql'], env: Env) {
  const bus = new MemoryEventBus('svc-p2p');
  const instrumentKeyProvider = createLocalTestKeyProvider(process.env);
  const instrumentKey = instrumentKeyHealth(instrumentKeyProvider?.kind);
  const instruments = new InstrumentService(sql, {
    retentionDays: publishedInstrumentRetentionDays(env.P2P_INSTRUMENT_RETENTION_DAYS),
    keyProvider: instrumentKeyProvider,
  });
  const offerLimits = offerLimitsFromEnv(env);
  const p2p: P2pService = new P2pService(sql, bus, {
    instruments,
    feeBps: env.P2P_FEE_BPS,
    tradingEnabled: env.P2P_TRADING_ENABLED,
    offerLimits,
    appealReviewHours: env.P2P_APPEAL_REVIEW_HOURS,
    followerNoticesPerDay: env.P2P_FOLLOWER_NOTICES_PER_DAY,
    reviewEditWindowSeconds: env.P2P_REVIEW_EDIT_WINDOW_SECONDS,
    exportPolicy: {
      maxRangeDays: env.P2P_EXPORT_MAX_RANGE_DAYS,
      maxRows: env.P2P_EXPORT_MAX_ROWS,
      exportDailyQuota: env.P2P_EXPORT_DAILY_QUOTA,
      receiptDailyQuota: env.P2P_RECEIPT_DAILY_QUOTA,
      receiptPerTradeQuota: env.P2P_RECEIPT_PER_TRADE_QUOTA,
    },
    merchantStatusOf: async (userId: string) => (await merchants.get(userId))?.status ?? null,
    counterpartyState: unconfiguredCounterpartyState(),
    verificationLimits: parseVerificationLimits(env.P2P_VERIFICATION_LIMITS),
    securityChangeLockSeconds: env.P2P_SECURITY_CHANGE_LOCK_SECONDS,
    takeLimits: {
      activeOrderCap: parseActiveOrderCap(env.P2P_ACTIVE_ORDER_CAP),
      pairLimits: parsePairLimits(env.P2P_PAIR_LIMITS),
      buyerCancels: parseBuyerCancelLimit(env.P2P_BUYER_CANCEL_LIMIT, env.P2P_BUYER_CANCEL_WINDOW_HOURS),
    },
    reminders: parseReminderPolicy(env.P2P_REMIND_WAIT_SECONDS, env.P2P_REMIND_MAX),
    offerEditsPerDay: parseActiveOrderCap(env.P2P_OFFER_EDITS_PER_DAY),
    shareLinkMaxSeconds: parseActiveOrderCap(env.P2P_SHARE_LINK_MAX_SECONDS),
    mismatchToleranceBps: parseToleranceBps(env.P2P_MISMATCH_TOLERANCE_BPS),
    advertiserTerms: createAdvertiserTerms({
      acceptances: new AdvertiserTermsAcceptances(sql),
      version: advertiserTermsVersion(env.P2P_ADVERTISER_TERMS_VERSION),
    }),
    adContentRules: parseAdContentRules(env.P2P_AD_CONTENT_RULES),
    postingThresholds: parsePostingThresholds(env.P2P_POSTING_THRESHOLDS),
    adMaxMethods: parseActiveOrderCap(env.P2P_AD_MAX_METHODS),
    deadlines: {
      escrowSeconds: publishedEscrowDeadlineSeconds(env.P2P_ESCROW_DEADLINE_SECONDS),
      paymentSeconds: publishedPaymentDeadlineSeconds(env.P2P_PAYMENT_DEADLINE_SECONDS),
      releaseSeconds: publishedReleaseDeadlineSeconds(env.P2P_RELEASE_DEADLINE_SECONDS),
      disputeSeconds: publishedDisputeSlaSeconds(env.P2P_DISPUTE_SLA_SECONDS),
      escalationRecheckSeconds: publishedDisputeEscalationRecheckSeconds(env.P2P_DISPUTE_ESCALATION_RECHECK_SECONDS),
    },
    referencePrices: createLocalTestReferencePrices(process.env),
  });
  const erasure = new P2pErasure(sql);
  const moderatorUserIds = parseModeratorUserIds(env.P2P_MODERATOR_USER_IDS);
  const merchants: MerchantService = new MerchantService(sql, p2p);
  const blockRfq = new BlockRfqService(new SqlBlockQuoteStore(sql), { isTradingEnabled: () => p2p.isTradingEnabled() });
  const takeGate = createTakeGate({ contact: unwiredContactReader() });
  const actionApprovals = unwiredApprovalConsumer();
  const contractEscrow = {
    tokens: parseContractEscrowTokens(env.P2P_CONTRACT_ESCROW_TOKENS),
    reader: null,
  };
  return createP2pRouter(
    p2p,
    instruments,
    erasure,
    {
      moderatorUserIds,
      offerLimits,
      blockRfq,
      approvals: actionApprovals,
      instrumentKeyProvider: instrumentKey.instrumentKeyProvider,
      opsReads: new OpsReads(sql),
      disputeResolveRequiresApproval: env.P2P_DISPUTE_RESOLVE_REQUIRES_APPROVAL,
      takeGate,
      takeStepUp: createTakeStepUp({ sql, approvals: actionApprovals }),
      releaseStepUp: createReleaseStepUp({ sql, approvals: actionApprovals }),
      instrumentStepUp: createInstrumentStepUp({ sql, approvals: actionApprovals }),
      contractEscrow,
    },
    merchants,
  );
}

async function serve(
  sql: TestDatabase['sql'],
  env: Env,
  router: ReturnType<typeof createP2pRouter>,
  routes: Array<{ method: string; url: string }>,
) {
  const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'replay-request' });
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) {
      if (method === 'HEAD' || route.url.startsWith('/trpc')) continue;
      routes.push({ method, url: route.url });
    }
  });
  installP2pS2sRawBody(app);
  registerClosureCheck(app, { sql, secret: env.INTERNAL_SERVICE_SECRET, s2s: undefined });
  const edgeContext = buildEdgeContext(env);
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router, createContext: ({ req }: { req: unknown }) => edgeContext(req as never) },
  });
  await app.ready();
  return app;
}

type How = 'signed' | 'forged' | 'none';
interface Caller {
  readonly scopes: readonly Scope[];
  readonly tier: Principal['tier'];
  readonly mfa: boolean;
  readonly region: string;
  readonly how: How;
}

const CUSTOMER: Scope[] = ['p2p:read', 'p2p:write'];
const CALLERS: ReadonlyArray<[string, Caller]> = [
  ['anon', { scopes: [], tier: 'none', mfa: false, region: 'DE', how: 'none' }],
  ['no-scope', { scopes: [], tier: 'basic', mfa: false, region: 'DE', how: 'signed' }],
  ['customer', { scopes: CUSTOMER, tier: 'basic', mfa: false, region: 'DE', how: 'signed' }],
  ['customer-US', { scopes: CUSTOMER, tier: 'basic', mfa: false, region: 'US', how: 'signed' }],
  ['customer-KP', { scopes: CUSTOMER, tier: 'basic', mfa: false, region: 'KP', how: 'signed' }],
  ['all', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'DE', how: 'signed' }],
  ['forged', { scopes: CUSTOMER, tier: 'basic', mfa: false, region: 'DE', how: 'forged' }],
];

const SERVICES = ['svc-identity', 'svc-notify', 'svc-edge', 'svc-ops'] as const;

function headers(caller: Caller): Record<string, string> {
  if (caller.how === 'none') return { 'x-intafaced-region': caller.region };
  const principal = {
    sub: USER,
    userId: USER,
    sid: SESSION,
    scopes: caller.scopes,
    tier: caller.tier,
    mfa: caller.mfa,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    ...(caller.how === 'signed' ? { 'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, caller.region) } : {}),
    'x-intafaced-region': caller.region,
  };
}

type Json = { [k: string]: unknown };

const PATTERN_TRIES = [
  '1.50',
  '1',
  '1.5',
  'USDT',
  'EUR',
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

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;

function stable(body: string, ids: Map<string, string>): string {
  return body
    .replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"')
    .replace(/"(nextCursor|cursor)":"(?:[^"\\]|\\.)*"/g, '"$1":"<cursor>"')
    .replace(UUID, (id) => {
      if (FIXED_IDS.has(id.toLowerCase())) return id;
      if (!ids.has(id)) ids.set(id, `<uuid-${ids.size + 1}>`);
      return ids.get(id)!;
    })
    .replace(ISO_TIME, '<time>');
}

async function send(
  app: Awaited<ReturnType<typeof serve>>,
  method: string,
  url: string,
  payload: string | undefined,
  h: Record<string, string>,
  ids: Map<string, string>,
): Promise<Answer> {
  const res = await app.inject({
    method: method as 'GET',
    url,
    headers: payload === undefined ? h : { ...h, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: stable(res.body, ids) };
}

async function replay(recorded: Golden['inputs'] | null): Promise<Golden> {
  const sql = db!.sql;
  const answers: Golden['answers'] = {};
  const samples: Golden['inputs'] = {};
  let callers: unknown;
  for (const [setup, env] of SETUPS) {
    await db!.truncateAll();
    const r = createReplayP2pRouter(sql, env);
    callers ??= procedureCallers(r as never);
    const anyRouter: AnyRouter = r;
    const procedures: Record<string, Proc> = anyRouter._def.procedures;
    const ids = new Map<string, string>();
    const routes: Array<{ method: string; url: string }> = [];
    const app = await serve(sql, env, r, routes);
    try {
      for (const path of Object.keys(procedures).sort()) {
        const proc = procedures[path]!;
        if (proc._def.type === 'subscription') continue;
        samples[path] ??= recorded?.[path] ?? samplesOf(sampleInput(proc));
        const query = proc._def.type === 'query';
        const request = (input: unknown) => ({
          method: query ? 'GET' : 'POST',
          url: `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`,
          payload: query ? undefined : input === undefined ? '' : JSON.stringify(input),
        });
        const call = `${setup} ${path}`;
        for (const [inputName, input] of inputs(samples[path]))
          for (const [callerName, caller] of CALLERS) {
            const { method, url, payload } = request(input);
            (answers[call] ??= {})[`${inputName} ${callerName}`] = await send(app, method, url, payload, headers(caller), ids);
          }
      }
      for (const route of [...routes].sort((a, b) => `${a.url} ${a.method}`.localeCompare(`${b.url} ${b.method}`))) {
        const name = `${route.method} ${route.url}`;
        const call = `${setup} ${name}`;
        const url = route.url.replace(/:[A-Za-z]+/g, ID);
        const takesBody = route.method !== 'GET' && route.method !== 'DELETE';
        if (takesBody) samples[name] ??= recorded?.[name] ?? samplesOf({ userId: USER, subAccountIds: [] });
        const bodies: Array<[string, unknown]> = takesBody ? inputs(samples[name]!) : [['absent', undefined]];
        for (const [inputName, input] of bodies) {
          const payload = takesBody ? (input === undefined ? '' : JSON.stringify(input)) : undefined;
          for (const [callerName, caller] of CALLERS)
            (answers[call] ??= {})[`${inputName} ${callerName}`] = await send(app, route.method, url, payload, headers(caller), ids);
          for (const service of SERVICES)
            (answers[call] ??= {})[`${inputName} ${service}`] = await send(
              app,
              route.method,
              url,
              payload,
              serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''),
              ids,
            );
        }
      }
    } finally {
      await app.close();
    }
  }
  return { callers, inputs: samples, answers };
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

const EXPECTED_CALLERS_SHA256 = 'f11873ebeb1304387dda9dd99e3a02545214b97948e3f98a732ce8c1f9421c38';
const EXPECTED_INPUTS_SHA256 = '1dd56e8e5f8b067a985a138793eb005df6ed23fed5af64e0e1534e7439965111';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  'boot POST /internal/closure-check': 'c309032bda60ec7dcb17ee4b2c9e8639a1e39a10569b7d8795f164ae4d2dbfa2',
  'boot access.eligibility': 'b6fc51bfe2b4a4652f488753c571fbc23aed343689c4d8e50592c74e78e828ed',
  'boot access.limits': '26fbacd972a8064657184d290ae0c0be3b22e5b114cdfd206f66874f55b037f3',
  'boot chat.messages.list': '2318abf3dc582a1c7c3adbd4593a5962ec094019b2d3f397704dd6291a130576',
  'boot chat.messages.send': '37be6b891da1cc8fa2040de9c88a4ec231d83f40fffee7fa06fc2ab438182028',
  'boot chat.unread': '8d0c3f98284de9684b9fa025d40e0d4797db8acc37c60f24268b77e236de7c78',
  'boot contacts.block': '6084c96eec5785610f3dd260c8546f0fdf536e3a9907d60d83ac6521f8ec77d0',
  'boot contacts.follow': '2dcadaba8fe85a719f5c1175f5868ef4dc988a408a8b10d56d26e605f2839c20',
  'boot contacts.list': '7d1f1ee9e52dff7f804bf5b85db3d33062deaa71274105b4f2baab8ef1086cf3',
  'boot contacts.unblock': '537a121889a7add39830c768665a589a4b3ea8d4c38a0365e4017b4c9b94e494',
  'boot contacts.unfollow': '0442991da3ff85b11b0a87229c8d050711ab56a184a48c964a43322f9100ae9a',
  'boot data.erase': 'f6ceada54c47b41b846f577e80af80254a5a3c034aa7a1ab04e6b62d6e444726',
  'boot data.export': '989e9cc4359418874ab4e42845a06252dcd31d3683de63740a9ffbf3a5e80328',
  'boot disputes.appendEvidence': '527ade586d241ebd6f3c1e9893566afab67e03943363c292279a6589a4c64672',
  'boot disputes.backlog': '478a6d45f5757045d96b8209ac6974ae780115fb1e59e050534c4ddab7c459c9',
  'boot disputes.contractRuling': 'a26b438557eae69006502422c41923496efaeb5a7429824200e07c4a493bbdcd',
  'boot disputes.escalate': 'c7931a3169846806ec8089b4ad761672b5785666a21b44668f54d1f2f0692e0d',
  'boot disputes.get': '94a66a1007f712614281154b7ae7a539983609ae86baef485f612904c21abeae',
  'boot disputes.list': '5008261cc5964c1246ca1d22ab6ec21b3671beffca196bb91a3eac7e9af3f174',
  'boot disputes.mine': '10c64cae94d4c6450022c74eeea6b3c8efc08b246ae757f679b27920a48ca502',
  'boot disputes.open': 'b06d81d7f657243b64411cc850ee538a02d85c7b34c4fa9c233140654157f5b5',
  'boot disputes.remarkCases': 'da410620fc77da436dc22cffa74e5834f374b51f04626bbd0c51a02556798ac8',
  'boot disputes.resolve': '2a4843e0324f9c5e25c43e583c981a2ecf0b5d8902ffeefc3a2810b3562d2cb2',
  'boot fees.schedule': '81de04c78ff34e12559f31bb8e5ef5a5b489925b6d02d200c0c6d92092984306',
  'boot fiat.list': 'f6ce16f0934d568da1e149ba5b99d35cf322c4569183ff306dcd083be34123de',
  'boot health': '3e7dae33efc2edcf92c21f2e7dd8322cbd24ad0f82d3fc3a77bf4cf4b4656a85',
  'boot instruments.accessLog': 'e26d29a735d3c5d40b49bc0a84ad55bd04ae2ef711353cf15a7cc7bc02e3a5f4',
  'boot instruments.create': '48ae6876adbd3bc59ecc08968979266749ddd38e374fb84901c9f0a37c24f31a',
  'boot instruments.list': 'ad5257cb14f328b2e9298f65d6b8de7d22b1d254b141c1f2d9cc66328fd59bf4',
  'boot instruments.methods.list': 'e1bdf5b2fda42cf5f101a3ff02b7149b216c54fc5dc2a39c8d812776b6b9c153',
  'boot instruments.methods.register': '4764820adfc5e62f2abd13ee777328fcb703a3acd746116b15fa9c9689fb3bab',
  'boot instruments.methods.setEnabled': 'bd8d4355641316c4688297bb32a47d10ed5caacb7ff291dce6c7b833a8dd2b25',
  'boot instruments.removalImpact': '91bb492ed2ae97858f58dbd75c2ee66729218616a5d54c3aa1d6c1f1d1cda6c4',
  'boot instruments.remove': '577845bc0406c4d8cc8bd7aa3d5612b65d271a8705ae19d8ba84e22747a9294a',
  'boot instruments.reveal': 'b5c2b29b7f4cfe855a2676413181a962e6cf473547453c0cc0fda17d4fcc7877',
  'boot instruments.revealMasked': 'a775e0507c559c375d7647df42e039b512f95875f8784bf47a5081109f16b131',
  'boot instruments.update': 'd9e4482f15abad23e80f784381de861b1c374015a3741744ebb45bc1345f9739',
  'boot limits.securityChange': '2470ceecaca9f601580a194bed41a9008e316f0b274ffc33cefffdf4c1e19f1e',
  'boot limits.verification': '13bd22c9b44e68166332a614914eecda54a2977cbb32b8e7462abd2f3789785b',
  'boot merchants.acceptAdvertiserTerms': 'bc03942fe2e99b304d870ac06bcfdbfe1f2e4020c78488d94ac93394fffa8acd',
  'boot merchants.advertiserTerms': '5b879890effbbd5aa6b1830dff541c104457c84fc147cef4213e5c7b27b34fe9',
  'boot merchants.apiAccess': '3c4797a43b1bbbeeee09a8fc9bf35a8b14e66d7c5c43bcba051ee80ca4261165',
  'boot merchants.decide': '2b0941f3ec7cb8fe48014ca14f9673479475bc9c9e071549f2b5c628d7833288',
  'boot merchants.history': 'ea5ddf9358a16427832d6d0cc56e2654ecd8a7481abf5a4a24a5908fb930db00',
  'boot merchants.me': '4cfd46f43ea44da40d48390b877bf9feebe851d7585a3d2ebcbbd9864dc99b59',
  'boot merchants.myOfferCeiling': '05484558422a92d6d178477b638b1b4ec8c59d422953318bedab50772bd0dfb4',
  'boot merchants.offerLimits': '79674744d3de58e9cc48e4575068765b9a7afea40ffd3a1fe68b1876b0942fa9',
  'boot merchants.postingEligibility': 'b65b9a6b7f3301a496bf93c0ca300c35be3af2a06fdf29070c101d79411d976b',
  'boot merchants.presence': 'd43553420a9169f973a29c8bb1cd7fabb5c8a829ccaa7d7c10ac4142635bb330',
  'boot merchants.setPresence': 'ed67dab6070df88a5a2aa3f88ef6c57a0d9741379aaae66178729bf6c839237b',
  'boot merchants.stats': '26e73972073ac81a2a7943f9490872ab18694f5a35895e43cf1509678b1960f5',
  'boot merchants.submitApplication': '150ec52cf694d8dfacf359ffcac57b00b2ab457aa37fd76adb3e9b38ed0ebbdf',
  'boot merchants.todos': '291ea4558773974edd4418dbd01e7d38e611266c81c806f39897cd622ae90a37',
  'boot merchants.withdraw': '4d77501930fa28252be20b4a1dbcd91d2438a3640c304d9982a275424bf9b528',
  'boot offers.bulk': '392cc21b24cea6ee42ced883352ad18f19f0e0cee83cb9ff2de260c14e73799d',
  'boot offers.close': '47f9e1fa0a8375c9eda91e361cdb3d2ed7ec3c93ea3733642ffdbc1fae96ee09',
  'boot offers.create': 'be5aedbab2cad540c88915c162808229693a3c021175b1533792cdbef72e9e8a',
  'boot offers.editQuota': '9f24a0c579b60362918a314fc3e55f22b1b1467c67dd2b1ffeab4fcb14a007c9',
  'boot offers.get': '539ce63a476e13684e4b4d46e4ebbae4954d5f17c424303c36a0c18d5999447b',
  'boot offers.list': 'c9bcbb010727b8083fca584e2db7de5ea3cfd874a224ea41f325a51913c56f15',
  'boot offers.mine': 'ee6ac4068d82f5b3844232a1e96a27bcbd6d48665cc40e7135d35e50f8fc3078',
  'boot offers.page': 'a9382fdb2a9b649e717ea8f6f7afa02660a03cef7f0be8ff5181deef38ff8be9',
  'boot offers.pause': 'd760d550fe89bcd244855b1ca5d310106ee67035a8755224863966acbf866e83',
  'boot offers.relist': '2af95037b89a1372328244b91dbb89e2451321d65911248e26855570cd41272c',
  'boot offers.resume': '87746245f79748c3cdf8f74e6db88f414a0f297d16a828fc13980910b8f2a925',
  'boot offers.setVisibility': '8cd5d06be9af3e12c8d9664f962a56c97e9aa4efe820f7960b11a3798f39e172',
  'boot offers.shareLinks.create': '06241b841a998a5744b0f83257593f69c7aaa9ca74b3e252d3d276d90e57ea37',
  'boot offers.shareLinks.list': 'e3abed80f10ebfebcaed846976b7b17d21680657c6493fce59a536ddfa76437e',
  'boot offers.shareLinks.revoke': 'cbf1a945eb7a82dd89ae8810d533a09d2eb67589d74c9988b2d5258fd6cb719f',
  'boot offers.update': '195c099fb6e49649a45e136ae6e3b922691b76f8d81c2cad45f578682b00a393',
  'boot ops.counts': '5368c14a5c4c9a689f5168ecdae84abe4f954e0d782c9945c9caa84acc832735',
  'boot ops.disputeRate24h': '67a1e988425540df5ffa0e295f850e0a87d7c6f871c48ff0d583d1d2bdef1685',
  'boot ops.lateSettlements': 'da7d0e9e6dffd4d450d97bb85f5e8d45b6023a7b2b332856f0f4b4ece493c2f3',
  'boot ops.offers': 'aaee52ce6e1bd9fcb4d57d8598a3c1fc6824b5377b4b9d47dfa595f1f83585bd',
  'boot ops.trades': '7922fb519f3765c91ca55648d0bc48cefc5a8eaf75f0249de0c7334756751435',
  'boot reputation.appeal': '0d79b1e90fb4b3730ba6acb7bd1a8c8b7bcc5ee54851d8188b0f9cbb4d15cab3',
  'boot reputation.decideAppeal': '8bc3c2294aa02a38cd28df8ca6a40ab96135f1991398918b7e1009c515b52bdb',
  'boot reputation.get': '18d1383ef1b4609360472d682851117bc92a43b4d8b36d0a02a573d6b0b31f7b',
  'boot reputation.myAppeal': 'b4c72ff6a3ffdf3bcc2c295e097f283aa9c9056fa37f742a96665132d6979a2c',
  'boot reviews.edit': '7a3e3d7264e1c9983b4c61747237c10e1d4564a22a037045603e3cb7d36c0cd0',
  'boot reviews.forTrade': '85a632914f870f974609fc31f33a84fc30a0b9c7c10c9b90438fb487df34b3c3',
  'boot reviews.leave': '2141468bf06b95909c85e055964577f5d3017acf3c044436deece13800e4c824',
  'boot reviews.list': 'aa996f094e33d3ca7edd252c9627c9600df983888e4bd5996373c0e30fec0c62',
  'boot reviews.moderate': 'f30b5310df732496f1a9205016174d7a1673b3c88bccfef95f0d2def29645884',
  'boot reviews.reply': '738bae2e960840c576600c872dd7214c67cb6d8ce6c700a1418a7061f29ac7fd',
  'boot rfq.accept': 'db89f6d3fbae46393355b44d6e8d1eed3734764bdc26bb121f51b7babec17153',
  'boot rfq.allocate': '83902cf60aa424dd3f8d0ff905928daf5d4f64a57e6c56094976758284b3db1e',
  'boot rfq.expire': '2f350f8305cd193cec991563f3922b7a2b5c1110ee940560d6a90065576e7281',
  'boot rfq.get': 'b3099369d399e1b9d6722a7c72efabcc92b05a334d111c11a575b2b6b18e514b',
  'boot rfq.giveUp': '2f64fca8e240d8fca666ac70cb313236b915b49ab80f4fdc47d9ba58b8d32211',
  'boot rfq.quote': 'e311d385328ae4db3a47697d9ebea442dacebab9cc058f5a93148010d5f040e4',
  'boot trades.attachContractDeal': 'a4b3ab196450846ffca140de81bf25b51b584f6b16231b657ec8589a99ed9ae8',
  'boot trades.cancel': 'f58b8d2b8871ba3a3b27f8b7737eadbbd46a60c578a73691581a87ad411bc944',
  'boot trades.confirmReceived': 'a03d5ed739ab93259d94558c471813ab3e4a676785bf716e2e8c2cc4f98372d6',
  'boot trades.contractEscrow': '5150afa1086a97a7c7dd93626d0b5437a924dac66d96b59f2ccd74ee2716db2f',
  'boot trades.export': '9ca159ec5a9a28a187ca47a50d3c10f1a4ff44e7de7c2c519dbda9be074f7106',
  'boot trades.get': '416875c5bcb01eeba27a1f2f89af17b1f35f6b96e4953c4043a2acd62f938a7a',
  'boot trades.list': '17181c76d524d2fef8d8b506900077d3304754a32679224145673b2627797814',
  'boot trades.lockQuote': '37e5bc33565218148a5db8c3ae34a47ab7582e71b0e2919e7261cf37aafef5de',
  'boot trades.markFiatSent': '37dbabf34be6666ff16b57e52997444d65e7faae94a367dd5258c7d3bb7b9e11',
  'boot trades.page': '2cb4be4f81059297f58f69010b635db38d94575317140313eecb8b98d52a1730',
  'boot trades.paymentInstrument': 'ddc5ad69e26142ecf5f9d40f5d18a372f6c3828c33d6e6de8c6fd5d58212bff0',
  'boot trades.quote': '2643828d83842bc4a1c179b4b0437bfe669b948248def7032c083026501180cb',
  'boot trades.receipt': 'c90b77027e7580e442d3e60ab397428b79ef70dc9e9c0b911354aaefcc9150cc',
  'boot trades.releaseStepUpWindow': 'cec3889e3c75f6391f2f712f8ef6455dea882e07aba474868d225ae96511f875',
  'boot trades.remarkCase': '1ad3b52fd1e06f40473e083b8d6df35c9fb73c6b7720fda2eb642cbc138bb0ef',
  'boot trades.remind': '88cc513bfa14e99223649c5a5b7d190b69e1dc157e1e955b854906df8fa94d2a',
  'boot trades.reportMismatch': 'b3f53c482913a256b36db57b39644ab11dc04cfb9126e642d60d0e261e35dcda',
  'boot trades.reportSensitiveRemark': 'bd675e20bf190b82473d70992dadc57126401800c04fea2cc71d53b4108f01c5',
  'boot trades.requestCancel': 'f071202afb08d580635adf701ecdb845d081399a07d2732f839dcb44ea7994c9',
  'boot trades.stepUpWindow': '1e6c2615452639d7e18ea23a20124b45c5e49aebe4be709c4614d83afff3b084',
  'boot trades.syncContractDeal': '4d732a3798be6a6569f5f106839a8a16b3e4546540cd60314ada3ed608a04a9d',
  'boot trades.take': '300582e663a1688c01ee8424715c92e0c6b0faa8c51706d78efa1ff5a903308e',
  'boot trades.validatePayment': '05854cbb960902cb991282bd62b37fe519a7f3b366ced45f8b0c82bfb7fab5c8',
  'stack POST /internal/closure-check': 'c309032bda60ec7dcb17ee4b2c9e8639a1e39a10569b7d8795f164ae4d2dbfa2',
  'stack access.eligibility': 'b6fc51bfe2b4a4652f488753c571fbc23aed343689c4d8e50592c74e78e828ed',
  'stack access.limits': 'dbc681fa3bb20227a07ccb14d75a4045b80fd6dcfeac05d5ad0b33bd72914bef',
  'stack chat.messages.list': '2318abf3dc582a1c7c3adbd4593a5962ec094019b2d3f397704dd6291a130576',
  'stack chat.messages.send': '37be6b891da1cc8fa2040de9c88a4ec231d83f40fffee7fa06fc2ab438182028',
  'stack chat.unread': '8d0c3f98284de9684b9fa025d40e0d4797db8acc37c60f24268b77e236de7c78',
  'stack contacts.block': '6084c96eec5785610f3dd260c8546f0fdf536e3a9907d60d83ac6521f8ec77d0',
  'stack contacts.follow': '2dcadaba8fe85a719f5c1175f5868ef4dc988a408a8b10d56d26e605f2839c20',
  'stack contacts.list': '7d1f1ee9e52dff7f804bf5b85db3d33062deaa71274105b4f2baab8ef1086cf3',
  'stack contacts.unblock': '537a121889a7add39830c768665a589a4b3ea8d4c38a0365e4017b4c9b94e494',
  'stack contacts.unfollow': '0442991da3ff85b11b0a87229c8d050711ab56a184a48c964a43322f9100ae9a',
  'stack data.erase': 'f6ceada54c47b41b846f577e80af80254a5a3c034aa7a1ab04e6b62d6e444726',
  'stack data.export': '989e9cc4359418874ab4e42845a06252dcd31d3683de63740a9ffbf3a5e80328',
  'stack disputes.appendEvidence': '527ade586d241ebd6f3c1e9893566afab67e03943363c292279a6589a4c64672',
  'stack disputes.backlog': '478a6d45f5757045d96b8209ac6974ae780115fb1e59e050534c4ddab7c459c9',
  'stack disputes.contractRuling': 'a26b438557eae69006502422c41923496efaeb5a7429824200e07c4a493bbdcd',
  'stack disputes.escalate': 'c7931a3169846806ec8089b4ad761672b5785666a21b44668f54d1f2f0692e0d',
  'stack disputes.get': '94a66a1007f712614281154b7ae7a539983609ae86baef485f612904c21abeae',
  'stack disputes.list': '5008261cc5964c1246ca1d22ab6ec21b3671beffca196bb91a3eac7e9af3f174',
  'stack disputes.mine': '10c64cae94d4c6450022c74eeea6b3c8efc08b246ae757f679b27920a48ca502',
  'stack disputes.open': 'b06d81d7f657243b64411cc850ee538a02d85c7b34c4fa9c233140654157f5b5',
  'stack disputes.remarkCases': 'da410620fc77da436dc22cffa74e5834f374b51f04626bbd0c51a02556798ac8',
  'stack disputes.resolve': '2a4843e0324f9c5e25c43e583c981a2ecf0b5d8902ffeefc3a2810b3562d2cb2',
  'stack fees.schedule': '3e23ad912d8e38e072bd84546c6892c5a22b9a84923600dd92a752d96b064e4c',
  'stack fiat.list': 'f6ce16f0934d568da1e149ba5b99d35cf322c4569183ff306dcd083be34123de',
  'stack health': '3e7dae33efc2edcf92c21f2e7dd8322cbd24ad0f82d3fc3a77bf4cf4b4656a85',
  'stack instruments.accessLog': 'e26d29a735d3c5d40b49bc0a84ad55bd04ae2ef711353cf15a7cc7bc02e3a5f4',
  'stack instruments.create': '48ae6876adbd3bc59ecc08968979266749ddd38e374fb84901c9f0a37c24f31a',
  'stack instruments.list': 'ad5257cb14f328b2e9298f65d6b8de7d22b1d254b141c1f2d9cc66328fd59bf4',
  'stack instruments.methods.list': 'e1bdf5b2fda42cf5f101a3ff02b7149b216c54fc5dc2a39c8d812776b6b9c153',
  'stack instruments.methods.register': '4764820adfc5e62f2abd13ee777328fcb703a3acd746116b15fa9c9689fb3bab',
  'stack instruments.methods.setEnabled': 'bd8d4355641316c4688297bb32a47d10ed5caacb7ff291dce6c7b833a8dd2b25',
  'stack instruments.removalImpact': '91bb492ed2ae97858f58dbd75c2ee66729218616a5d54c3aa1d6c1f1d1cda6c4',
  'stack instruments.remove': '577845bc0406c4d8cc8bd7aa3d5612b65d271a8705ae19d8ba84e22747a9294a',
  'stack instruments.reveal': 'b5c2b29b7f4cfe855a2676413181a962e6cf473547453c0cc0fda17d4fcc7877',
  'stack instruments.revealMasked': 'a775e0507c559c375d7647df42e039b512f95875f8784bf47a5081109f16b131',
  'stack instruments.update': 'd9e4482f15abad23e80f784381de861b1c374015a3741744ebb45bc1345f9739',
  'stack limits.securityChange': '2470ceecaca9f601580a194bed41a9008e316f0b274ffc33cefffdf4c1e19f1e',
  'stack limits.verification': '90eb575075f8ab34c80f0a50e61be04dc190ef9276526223bbf870269d473b10',
  'stack merchants.acceptAdvertiserTerms': 'e971ea70cd43638ceb8f27e6806fdd6e1872371f445df1977db798de8b3a6c96',
  'stack merchants.advertiserTerms': '6a3a79d1e00629bf933029fee58cd5961b19f89aae860c700a636b07a0bf9e56',
  'stack merchants.apiAccess': '3c4797a43b1bbbeeee09a8fc9bf35a8b14e66d7c5c43bcba051ee80ca4261165',
  'stack merchants.decide': '2b0941f3ec7cb8fe48014ca14f9673479475bc9c9e071549f2b5c628d7833288',
  'stack merchants.history': 'ea5ddf9358a16427832d6d0cc56e2654ecd8a7481abf5a4a24a5908fb930db00',
  'stack merchants.me': '4cfd46f43ea44da40d48390b877bf9feebe851d7585a3d2ebcbbd9864dc99b59',
  'stack merchants.myOfferCeiling': '05484558422a92d6d178477b638b1b4ec8c59d422953318bedab50772bd0dfb4',
  'stack merchants.offerLimits': '79674744d3de58e9cc48e4575068765b9a7afea40ffd3a1fe68b1876b0942fa9',
  'stack merchants.postingEligibility': 'b65b9a6b7f3301a496bf93c0ca300c35be3af2a06fdf29070c101d79411d976b',
  'stack merchants.presence': 'd43553420a9169f973a29c8bb1cd7fabb5c8a829ccaa7d7c10ac4142635bb330',
  'stack merchants.setPresence': 'ed67dab6070df88a5a2aa3f88ef6c57a0d9741379aaae66178729bf6c839237b',
  'stack merchants.stats': '26e73972073ac81a2a7943f9490872ab18694f5a35895e43cf1509678b1960f5',
  'stack merchants.submitApplication': '150ec52cf694d8dfacf359ffcac57b00b2ab457aa37fd76adb3e9b38ed0ebbdf',
  'stack merchants.todos': '291ea4558773974edd4418dbd01e7d38e611266c81c806f39897cd622ae90a37',
  'stack merchants.withdraw': '4d77501930fa28252be20b4a1dbcd91d2438a3640c304d9982a275424bf9b528',
  'stack offers.bulk': '392cc21b24cea6ee42ced883352ad18f19f0e0cee83cb9ff2de260c14e73799d',
  'stack offers.close': '47f9e1fa0a8375c9eda91e361cdb3d2ed7ec3c93ea3733642ffdbc1fae96ee09',
  'stack offers.create': 'be5aedbab2cad540c88915c162808229693a3c021175b1533792cdbef72e9e8a',
  'stack offers.editQuota': '1e002dbcddaca8dabe440dddf6f99c3cc5de98668c0cb2c0d209fcb63b3bdcfd',
  'stack offers.get': '539ce63a476e13684e4b4d46e4ebbae4954d5f17c424303c36a0c18d5999447b',
  'stack offers.list': 'c9bcbb010727b8083fca584e2db7de5ea3cfd874a224ea41f325a51913c56f15',
  'stack offers.mine': 'ee6ac4068d82f5b3844232a1e96a27bcbd6d48665cc40e7135d35e50f8fc3078',
  'stack offers.page': 'a9382fdb2a9b649e717ea8f6f7afa02660a03cef7f0be8ff5181deef38ff8be9',
  'stack offers.pause': 'd760d550fe89bcd244855b1ca5d310106ee67035a8755224863966acbf866e83',
  'stack offers.relist': '2af95037b89a1372328244b91dbb89e2451321d65911248e26855570cd41272c',
  'stack offers.resume': '87746245f79748c3cdf8f74e6db88f414a0f297d16a828fc13980910b8f2a925',
  'stack offers.setVisibility': '8cd5d06be9af3e12c8d9664f962a56c97e9aa4efe820f7960b11a3798f39e172',
  'stack offers.shareLinks.create': '2bcb535e2e5fe4b468bcbdfc2f18120f4cf65aeeed5e8d713566af2e8c40f9c7',
  'stack offers.shareLinks.list': 'e3abed80f10ebfebcaed846976b7b17d21680657c6493fce59a536ddfa76437e',
  'stack offers.shareLinks.revoke': 'cbf1a945eb7a82dd89ae8810d533a09d2eb67589d74c9988b2d5258fd6cb719f',
  'stack offers.update': '195c099fb6e49649a45e136ae6e3b922691b76f8d81c2cad45f578682b00a393',
  'stack ops.counts': '5368c14a5c4c9a689f5168ecdae84abe4f954e0d782c9945c9caa84acc832735',
  'stack ops.disputeRate24h': '67a1e988425540df5ffa0e295f850e0a87d7c6f871c48ff0d583d1d2bdef1685',
  'stack ops.lateSettlements': 'da7d0e9e6dffd4d450d97bb85f5e8d45b6023a7b2b332856f0f4b4ece493c2f3',
  'stack ops.offers': 'aaee52ce6e1bd9fcb4d57d8598a3c1fc6824b5377b4b9d47dfa595f1f83585bd',
  'stack ops.trades': '7922fb519f3765c91ca55648d0bc48cefc5a8eaf75f0249de0c7334756751435',
  'stack reputation.appeal': 'b092b88e6f0dd4c533a4c80fd15a3724e7bda3316ce3ca8a57ffd7024be4552a',
  'stack reputation.decideAppeal': '8bc3c2294aa02a38cd28df8ca6a40ab96135f1991398918b7e1009c515b52bdb',
  'stack reputation.get': '18d1383ef1b4609360472d682851117bc92a43b4d8b36d0a02a573d6b0b31f7b',
  'stack reputation.myAppeal': 'b4c72ff6a3ffdf3bcc2c295e097f283aa9c9056fa37f742a96665132d6979a2c',
  'stack reviews.edit': '1a152de3cca4e41c4bacc41f71ab29fbce94973b5b768abc7cbeaff38cf68720',
  'stack reviews.forTrade': '85a632914f870f974609fc31f33a84fc30a0b9c7c10c9b90438fb487df34b3c3',
  'stack reviews.leave': '2141468bf06b95909c85e055964577f5d3017acf3c044436deece13800e4c824',
  'stack reviews.list': 'aa996f094e33d3ca7edd252c9627c9600df983888e4bd5996373c0e30fec0c62',
  'stack reviews.moderate': 'f30b5310df732496f1a9205016174d7a1673b3c88bccfef95f0d2def29645884',
  'stack reviews.reply': '738bae2e960840c576600c872dd7214c67cb6d8ce6c700a1418a7061f29ac7fd',
  'stack rfq.accept': 'db89f6d3fbae46393355b44d6e8d1eed3734764bdc26bb121f51b7babec17153',
  'stack rfq.allocate': '83902cf60aa424dd3f8d0ff905928daf5d4f64a57e6c56094976758284b3db1e',
  'stack rfq.expire': '2f350f8305cd193cec991563f3922b7a2b5c1110ee940560d6a90065576e7281',
  'stack rfq.get': 'b3099369d399e1b9d6722a7c72efabcc92b05a334d111c11a575b2b6b18e514b',
  'stack rfq.giveUp': '2f64fca8e240d8fca666ac70cb313236b915b49ab80f4fdc47d9ba58b8d32211',
  'stack rfq.quote': 'e311d385328ae4db3a47697d9ebea442dacebab9cc058f5a93148010d5f040e4',
  'stack trades.attachContractDeal': 'a4b3ab196450846ffca140de81bf25b51b584f6b16231b657ec8589a99ed9ae8',
  'stack trades.cancel': 'f58b8d2b8871ba3a3b27f8b7737eadbbd46a60c578a73691581a87ad411bc944',
  'stack trades.confirmReceived': 'a03d5ed739ab93259d94558c471813ab3e4a676785bf716e2e8c2cc4f98372d6',
  'stack trades.contractEscrow': '5150afa1086a97a7c7dd93626d0b5437a924dac66d96b59f2ccd74ee2716db2f',
  'stack trades.export': '6cfdada8b63c7f189c7781d16613f4df907af6a4a84224366a3dda914e64ef64',
  'stack trades.get': '416875c5bcb01eeba27a1f2f89af17b1f35f6b96e4953c4043a2acd62f938a7a',
  'stack trades.list': '17181c76d524d2fef8d8b506900077d3304754a32679224145673b2627797814',
  'stack trades.lockQuote': '37e5bc33565218148a5db8c3ae34a47ab7582e71b0e2919e7261cf37aafef5de',
  'stack trades.markFiatSent': '37dbabf34be6666ff16b57e52997444d65e7faae94a367dd5258c7d3bb7b9e11',
  'stack trades.page': '2cb4be4f81059297f58f69010b635db38d94575317140313eecb8b98d52a1730',
  'stack trades.paymentInstrument': 'ddc5ad69e26142ecf5f9d40f5d18a372f6c3828c33d6e6de8c6fd5d58212bff0',
  'stack trades.quote': '2643828d83842bc4a1c179b4b0437bfe669b948248def7032c083026501180cb',
  'stack trades.receipt': 'eaec852f988c97bfce8836fe9217330d70d1ad77f710e31f6d666533bbc2d30a',
  'stack trades.releaseStepUpWindow': 'cec3889e3c75f6391f2f712f8ef6455dea882e07aba474868d225ae96511f875',
  'stack trades.remarkCase': '1ad3b52fd1e06f40473e083b8d6df35c9fb73c6b7720fda2eb642cbc138bb0ef',
  'stack trades.remind': '88cc513bfa14e99223649c5a5b7d190b69e1dc157e1e955b854906df8fa94d2a',
  'stack trades.reportMismatch': 'b3f53c482913a256b36db57b39644ab11dc04cfb9126e642d60d0e261e35dcda',
  'stack trades.reportSensitiveRemark': 'bd675e20bf190b82473d70992dadc57126401800c04fea2cc71d53b4108f01c5',
  'stack trades.requestCancel': 'f071202afb08d580635adf701ecdb845d081399a07d2732f839dcb44ea7994c9',
  'stack trades.stepUpWindow': '1e6c2615452639d7e18ea23a20124b45c5e49aebe4be709c4614d83afff3b084',
  'stack trades.syncContractDeal': '4d732a3798be6a6569f5f106839a8a16b3e4546540cd60314ada3ed608a04a9d',
  'stack trades.take': '300582e663a1688c01ee8424715c92e0c6b0faa8c51706d78efa1ff5a903308e',
  'stack trades.validatePayment': '05854cbb960902cb991282bd62b37fe519a7f3b366ced45f8b0c82bfb7fab5c8',
};

describe('the wire replay: svc-p2p answers every call as main did on 2026-11-19', () => {
  it('every request in the matrix gets the recorded status and body, byte for byte (pinned by per-door SHA-256)', async () => {
    const now = await replay(null);
    expect(digestOf(now.callers)).toBe(EXPECTED_CALLERS_SHA256);
    expect(digestOf(now.inputs)).toBe(EXPECTED_INPUTS_SHA256);
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([call, want]) => digestOf(now.answers[call]) !== want)
      .map(([call, want]) => `${call}: sha256 ${digestOf(now.answers[call])} != ${want}`);
    expect(diffs).toEqual([]);
  }, 600_000);
});
