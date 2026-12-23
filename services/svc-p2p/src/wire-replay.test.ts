import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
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

const EXPECTED_CALLER_GROUPS: ReadonlyArray<[Record<string, unknown>, readonly string[]]> = [
  [
    { caller: 'scope', type: 'mutation' },
    [
      'chat.messages.send',
      'contacts.block',
      'contacts.follow',
      'contacts.unblock',
      'contacts.unfollow',
      'data.erase',
      'disputes.appendEvidence',
      'disputes.contractRuling',
      'disputes.escalate',
      'disputes.open',
      'disputes.resolve',
      'instruments.create',
      'instruments.methods.register',
      'instruments.methods.setEnabled',
      'instruments.remove',
      'instruments.reveal',
      'instruments.revealMasked',
      'instruments.update',
      'merchants.acceptAdvertiserTerms',
      'merchants.decide',
      'merchants.setPresence',
      'merchants.submitApplication',
      'merchants.withdraw',
      'offers.bulk',
      'offers.close',
      'offers.create',
      'offers.pause',
      'offers.relist',
      'offers.resume',
      'offers.setVisibility',
      'offers.shareLinks.create',
      'offers.shareLinks.revoke',
      'offers.update',
      'reputation.appeal',
      'reputation.decideAppeal',
      'reviews.edit',
      'reviews.leave',
      'reviews.moderate',
      'reviews.reply',
      'rfq.accept',
      'rfq.allocate',
      'rfq.expire',
      'rfq.giveUp',
      'rfq.quote',
      'trades.attachContractDeal',
      'trades.cancel',
      'trades.confirmReceived',
      'trades.lockQuote',
      'trades.markFiatSent',
      'trades.receipt',
      'trades.remind',
      'trades.reportMismatch',
      'trades.reportSensitiveRemark',
      'trades.requestCancel',
      'trades.syncContractDeal',
      'trades.take',
      'trades.validatePayment',
    ],
  ],
  [
    { caller: 'scope', type: 'query' },
    [
      'access.eligibility',
      'access.limits',
      'chat.messages.list',
      'chat.unread',
      'contacts.list',
      'data.export',
      'disputes.backlog',
      'disputes.get',
      'disputes.list',
      'disputes.mine',
      'disputes.remarkCases',
      'instruments.accessLog',
      'instruments.list',
      'instruments.methods.list',
      'instruments.removalImpact',
      'limits.securityChange',
      'limits.verification',
      'merchants.advertiserTerms',
      'merchants.apiAccess',
      'merchants.history',
      'merchants.me',
      'merchants.myOfferCeiling',
      'merchants.offerLimits',
      'merchants.postingEligibility',
      'merchants.presence',
      'merchants.stats',
      'merchants.todos',
      'offers.editQuota',
      'offers.get',
      'offers.list',
      'offers.mine',
      'offers.page',
      'offers.shareLinks.list',
      'ops.counts',
      'ops.disputeRate24h',
      'ops.lateSettlements',
      'ops.offers',
      'ops.trades',
      'reputation.get',
      'reputation.myAppeal',
      'reviews.forTrade',
      'reviews.list',
      'rfq.get',
      'trades.contractEscrow',
      'trades.export',
      'trades.get',
      'trades.list',
      'trades.page',
      'trades.paymentInstrument',
      'trades.quote',
      'trades.releaseStepUpWindow',
      'trades.remarkCase',
      'trades.stepUpWindow',
    ],
  ],
  [{ caller: 'public', type: 'query' }, ['fees.schedule', 'fiat.list', 'health']],
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '404:p2p.trade_not_found': 'all|customer',
  },
  P1: {
    '200:OK': 'all|customer|wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
  },
  P2: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '404:p2p.trade_not_found': 'all|customer',
  },
  P3: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '404:p2p.offer_not_found': 'all|customer',
  },
  P4: {
    '200:OK': 'all|customer',
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P5: {
    '200:OK': 'all|customer',
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
  },
  P6: {
    '400:BAD_REQUEST': 'all|customer|wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P7: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '404:p2p.instrument_not_found': 'all|customer',
  },
  P8: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.offer_list_limit_unset': 'all|customer',
  },
  P9: { '200:OK': 'all|anon|customer|customer-KP|customer-US|forged|no-scope|wt:all' },
  P10: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '404:p2p.trade_not_found': 'all',
    '412:p2p.moderation_unreachable': 'customer',
  },
  P11: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '412:p2p.instrument_kms_required': 'all|customer',
  },
  P12: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(admin:compliance)': 'customer|customer-KP|customer-US|no-scope',
    '412:action_approval.missing': 'all',
  },
  P13: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '404:p2p.instrument_not_found': 'all|customer',
  },
  P14: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '412:p2p.config_unset': 'all|customer',
  },
  P15: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '404:p2p.offer_not_found': 'all|customer',
  },
  P16: {
    '200:OK': 'all|wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(admin:compliance)': 'customer|customer-KP|customer-US|no-scope',
  },
  P17: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '404:p2p.rfq_not_found': 'all|customer',
  },
  P18: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.trade_list_limit_unset': 'all|customer',
  },
  P19: {
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.config_unset': 'all|customer|wt:all',
  },
  P20: {
    '400:BAD_REQUEST': 'wt:all',
    '400:p2p.review_not_eligible': 'all|customer',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P21: {
    '200:json': 'svc-identity',
    '400:p2p.closure_check_input': 'wt:svc-identity',
    '401:p2p.unauthenticated': 'all|anon|customer|customer-KP|customer-US|forged|no-scope|wt:all',
    '403:p2p.closure_check_forbidden': 'svc-edge|svc-notify|svc-ops',
  },
  P22: {
    '200:OK': 'all|customer|customer-KP|customer-US|wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(p2p:read)': 'no-scope',
  },
  P23: {
    '200:OK': 'all|customer|wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P24: {
    '200:OK': 'all|wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.moderation_unreachable': 'customer',
  },
  P25: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '404:p2p.dispute_not_found': 'all',
    '412:p2p.moderation_unreachable': 'customer',
  },
  P26: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.dispute_list_limit_unset': 'all',
    '412:p2p.moderation_unreachable': 'customer',
  },
  P27: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.dispute_list_limit_unset': 'all|customer',
  },
  P28: {
    '200:OK': 'all',
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.moderation_unreachable': 'customer',
  },
  P29: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.access_log_limit_unset': 'all|customer',
  },
  P30: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.instrument_list_limit_unset': 'all|customer',
  },
  P31: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.method_schema_list_limit_unset': 'all|customer',
  },
  P32: {
    '400:BAD_REQUEST': 'wt:all',
    '400:p2p.instrument_schema_invalid': 'all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(admin:compliance)': 'customer|customer-KP|customer-US|no-scope',
  },
  P33: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:auth.step_up_required': 'all|customer',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P34: {
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.security_change_lock_unset': 'all|customer|wt:all',
  },
  P35: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(admin:compliance)': 'customer|customer-KP|customer-US|no-scope',
    '412:p2p.merchant_history_limit_unset': 'all',
  },
  P36: {
    '400:p2p.merchant_ineligible': 'all|customer|wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P37: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '404:p2p.merchant_not_found': 'all|customer',
  },
  P38: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(admin:compliance)': 'customer|customer-KP|customer-US|no-scope',
    '412:p2p.late_settlements_list_limit_unset': 'all',
  },
  P39: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(admin:compliance)': 'customer|customer-KP|customer-US|no-scope',
    '412:p2p.ops_offers_limit_unset': 'all',
  },
  P40: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(admin:compliance)': 'customer|customer-KP|customer-US|no-scope',
    '412:p2p.ops_trades_limit_unset': 'all',
  },
  P41: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:scope.denied(admin:compliance)': 'customer|customer-KP|customer-US|no-scope',
    '404:p2p.appeal_not_found': 'all',
  },
  P42: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.review_list_limit_unset': 'all|customer',
  },
  P43: {
    '400:BAD_REQUEST': 'wt:all',
    '400:p2p.review_not_eligible': 'all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.moderation_unreachable': 'customer',
  },
  P44: {
    '400:BAD_REQUEST': 'wt:all',
    '400:p2p.rfq_allocation_refused': 'all|customer',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P45: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '404:p2p.rfq_not_found': 'all|customer',
  },
  P46: {
    '400:BAD_REQUEST': 'wt:all',
    '400:p2p.rfq_give_up_refused': 'all|customer',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P47: {
    '400:BAD_REQUEST': 'wt:all',
    '400:p2p.rfq_invalid_price': 'all|customer',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
  },
  P48: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.config_unset': 'all|customer',
  },
  P49: {
    '400:BAD_REQUEST': 'all|customer|wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
  },
  P50: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '412:p2p.contact_unverifiable': 'all|customer',
  },
  P51: { '412:p2p.fee_bps_unset': 'all|anon|customer|customer-KP|customer-US|forged|no-scope|wt:all' },
  P52: {
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
    '412:p2p.verification_limits_unset': 'all|customer|wt:all',
  },
  P53: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:write)': 'no-scope',
    '409:p2p.terms_version_stale': 'all|customer',
  },
  P54: {
    '400:BAD_REQUEST': 'wt:all',
    '400:p2p.export_range_invalid': 'all|customer',
    '401:UNAUTHORIZED': 'anon|forged',
    '403:denied.region_blocked': 'customer-KP|customer-US',
    '403:scope.denied(p2p:read)': 'no-scope',
  },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'boot disputes.appendEvidence',
    'boot disputes.open',
    'boot reviews.leave',
    'boot trades.attachContractDeal',
    'boot trades.cancel',
    'boot trades.confirmReceived',
    'boot trades.markFiatSent',
    'boot trades.remind',
    'boot trades.reportMismatch',
    'boot trades.reportSensitiveRemark',
    'boot trades.requestCancel',
    'boot trades.syncContractDeal',
    'boot trades.validatePayment',
    'stack disputes.appendEvidence',
    'stack disputes.open',
    'stack reputation.appeal',
    'stack reviews.leave',
    'stack trades.attachContractDeal',
    'stack trades.cancel',
    'stack trades.confirmReceived',
    'stack trades.markFiatSent',
    'stack trades.remind',
    'stack trades.reportMismatch',
    'stack trades.reportSensitiveRemark',
    'stack trades.requestCancel',
    'stack trades.syncContractDeal',
    'stack trades.validatePayment',
  ],
  P1: [
    'boot contacts.list',
    'boot data.export',
    'boot merchants.apiAccess',
    'boot merchants.me',
    'boot merchants.myOfferCeiling',
    'boot merchants.offerLimits',
    'boot merchants.presence',
    'boot merchants.stats',
    'boot reputation.myAppeal',
    'boot trades.releaseStepUpWindow',
    'boot trades.stepUpWindow',
    'stack access.limits',
    'stack contacts.list',
    'stack data.export',
    'stack limits.verification',
    'stack merchants.advertiserTerms',
    'stack merchants.apiAccess',
    'stack merchants.me',
    'stack merchants.myOfferCeiling',
    'stack merchants.offerLimits',
    'stack merchants.presence',
    'stack merchants.stats',
    'stack offers.editQuota',
    'stack reputation.myAppeal',
    'stack trades.releaseStepUpWindow',
    'stack trades.stepUpWindow',
  ],
  P2: [
    'boot chat.messages.list',
    'boot chat.messages.send',
    'boot chat.unread',
    'boot disputes.get',
    'boot reviews.forTrade',
    'boot trades.get',
    'boot trades.remarkCase',
    'stack chat.messages.list',
    'stack chat.messages.send',
    'stack chat.unread',
    'stack disputes.get',
    'stack reviews.forTrade',
    'stack trades.get',
    'stack trades.receipt',
    'stack trades.remarkCase',
  ],
  P3: [
    'boot offers.close',
    'boot offers.pause',
    'boot offers.resume',
    'boot offers.setVisibility',
    'boot offers.shareLinks.revoke',
    'stack offers.close',
    'stack offers.pause',
    'stack offers.resume',
    'stack offers.setVisibility',
    'stack offers.shareLinks.create',
    'stack offers.shareLinks.revoke',
  ],
  P4: [
    'boot contacts.block',
    'boot contacts.follow',
    'boot contacts.unblock',
    'boot contacts.unfollow',
    'boot merchants.setPresence',
    'stack contacts.block',
    'stack contacts.follow',
    'stack contacts.unblock',
    'stack contacts.unfollow',
    'stack merchants.setPresence',
  ],
  P5: [
    'boot merchants.postingEligibility',
    'boot merchants.todos',
    'boot reputation.get',
    'boot trades.contractEscrow',
    'stack merchants.postingEligibility',
    'stack merchants.todos',
    'stack reputation.get',
    'stack trades.contractEscrow',
  ],
  P6: [
    'boot offers.bulk',
    'boot offers.create',
    'boot offers.update',
    'boot trades.lockQuote',
    'stack offers.bulk',
    'stack offers.create',
    'stack offers.update',
    'stack trades.lockQuote',
  ],
  P7: [
    'boot instruments.remove',
    'boot instruments.reveal',
    'boot instruments.revealMasked',
    'stack instruments.remove',
    'stack instruments.reveal',
    'stack instruments.revealMasked',
  ],
  P8: ['boot offers.list', 'boot offers.mine', 'boot offers.page', 'stack offers.list', 'stack offers.mine', 'stack offers.page'],
  P9: ['boot fiat.list', 'boot health', 'stack fees.schedule', 'stack fiat.list', 'stack health'],
  P10: ['boot disputes.contractRuling', 'boot disputes.resolve', 'stack disputes.contractRuling', 'stack disputes.resolve'],
  P11: ['boot instruments.create', 'boot offers.relist', 'stack instruments.create', 'stack offers.relist'],
  P12: ['boot instruments.methods.setEnabled', 'boot merchants.decide', 'stack instruments.methods.setEnabled', 'stack merchants.decide'],
  P13: [
    'boot instruments.removalImpact',
    'boot trades.paymentInstrument',
    'stack instruments.removalImpact',
    'stack trades.paymentInstrument',
  ],
  P14: ['boot merchants.acceptAdvertiserTerms', 'boot offers.shareLinks.create', 'boot reputation.appeal', 'boot reviews.edit'],
  P15: ['boot offers.get', 'boot offers.shareLinks.list', 'stack offers.get', 'stack offers.shareLinks.list'],
  P16: ['boot ops.counts', 'boot ops.disputeRate24h', 'stack ops.counts', 'stack ops.disputeRate24h'],
  P17: ['boot rfq.accept', 'boot rfq.expire', 'stack rfq.accept', 'stack rfq.expire'],
  P18: ['boot trades.list', 'boot trades.page', 'stack trades.list', 'stack trades.page'],
  P19: ['boot access.limits', 'boot merchants.advertiserTerms', 'boot offers.editQuota'],
  P20: ['boot reviews.reply', 'stack reviews.edit', 'stack reviews.reply'],
  P21: ['boot POST /internal/closure-check', 'stack POST /internal/closure-check'],
  P22: ['boot access.eligibility', 'stack access.eligibility'],
  P23: ['boot data.erase', 'stack data.erase'],
  P24: ['boot disputes.backlog', 'stack disputes.backlog'],
  P25: ['boot disputes.escalate', 'stack disputes.escalate'],
  P26: ['boot disputes.list', 'stack disputes.list'],
  P27: ['boot disputes.mine', 'stack disputes.mine'],
  P28: ['boot disputes.remarkCases', 'stack disputes.remarkCases'],
  P29: ['boot instruments.accessLog', 'stack instruments.accessLog'],
  P30: ['boot instruments.list', 'stack instruments.list'],
  P31: ['boot instruments.methods.list', 'stack instruments.methods.list'],
  P32: ['boot instruments.methods.register', 'stack instruments.methods.register'],
  P33: ['boot instruments.update', 'stack instruments.update'],
  P34: ['boot limits.securityChange', 'stack limits.securityChange'],
  P35: ['boot merchants.history', 'stack merchants.history'],
  P36: ['boot merchants.submitApplication', 'stack merchants.submitApplication'],
  P37: ['boot merchants.withdraw', 'stack merchants.withdraw'],
  P38: ['boot ops.lateSettlements', 'stack ops.lateSettlements'],
  P39: ['boot ops.offers', 'stack ops.offers'],
  P40: ['boot ops.trades', 'stack ops.trades'],
  P41: ['boot reputation.decideAppeal', 'stack reputation.decideAppeal'],
  P42: ['boot reviews.list', 'stack reviews.list'],
  P43: ['boot reviews.moderate', 'stack reviews.moderate'],
  P44: ['boot rfq.allocate', 'stack rfq.allocate'],
  P45: ['boot rfq.get', 'stack rfq.get'],
  P46: ['boot rfq.giveUp', 'stack rfq.giveUp'],
  P47: ['boot rfq.quote', 'stack rfq.quote'],
  P48: ['boot trades.export', 'boot trades.receipt'],
  P49: ['boot trades.quote', 'stack trades.quote'],
  P50: ['boot trades.take', 'stack trades.take'],
  P51: ['boot fees.schedule'],
  P52: ['boot limits.verification'],
  P53: ['stack merchants.acceptAdvertiserTerms'],
  P54: ['stack trades.export'],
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
  app: Awaited<ReturnType<typeof serve>>,
  method: string,
  url: string,
  payload: string | undefined,
  h: Record<string, string>,
): Promise<string> {
  const res = await app.inject({
    method: method as 'GET',
    url,
    headers: payload === undefined ? h : { ...h, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { payload }),
  });
  return sigOf(res.statusCode, res.body);
}

async function replay() {
  const sql = db!.sql;
  const answers: Record<string, Record<string, string>> = {};
  let callers: unknown;
  const allCaller = CALLERS.find(([n]) => n === 'all')![1];
  for (const [setup, env] of SETUPS) {
    await db!.truncateAll();
    const r = createReplayP2pRouter(sql, env);
    callers ??= procedureCallers(r as never);
    const anyRouter: AnyRouter = r;
    const procedures: Record<string, Proc> = anyRouter._def.procedures;
    const routes: Array<{ method: string; url: string }> = [];
    const app = await serve(sql, env, r, routes);
    try {
      for (const path of Object.keys(procedures).sort()) {
        const proc = procedures[path]!;
        if (proc._def.type === 'subscription') continue;
        const valid = sampleInput(proc) ?? null;
        const query = proc._def.type === 'query';
        const mk = (input: unknown) => ({
          method: query ? 'GET' : 'POST',
          url: `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`,
          payload: query ? undefined : input === undefined ? '' : JSON.stringify(input),
        });
        const row: Record<string, string> = {};
        const v = mk(valid);
        for (const [callerName, caller] of CALLERS) row[callerName] = await send(app, v.method, v.url, v.payload, headers(caller));
        const w = mk(7);
        row['wt:all'] = await send(app, w.method, w.url, w.payload, headers(allCaller));
        answers[`${setup} ${path}`] = row;
      }
      for (const route of [...routes].sort((a, b) => `${a.url} ${a.method}`.localeCompare(`${b.url} ${b.method}`))) {
        const name = `${route.method} ${route.url}`;
        const url = route.url.replace(/:[A-Za-z]+/g, ID);
        const takesBody = route.method !== 'GET' && route.method !== 'DELETE';
        const payload = takesBody ? JSON.stringify({ userId: USER, subAccountIds: [] }) : undefined;
        const row: Record<string, string> = {};
        for (const [callerName, caller] of CALLERS) row[callerName] = await send(app, route.method, url, payload, headers(caller));
        for (const service of SERVICES)
          row[service] = await send(app, route.method, url, payload, serviceAuthHeadersForBody(service, INTERNAL, payload ?? ''));
        if (takesBody) {
          const wp = JSON.stringify(7);
          row['wt:all'] = await send(app, route.method, url, wp, headers(allCaller));
          row['wt:svc-identity'] = await send(app, route.method, url, wp, serviceAuthHeadersForBody('svc-identity', INTERNAL, wp));
        }
        answers[`${setup} ${name}`] = row;
      }
    } finally {
      await app.close();
    }
  }
  return { callers, answers };
}

describe('the wire replay: svc-p2p enforces every door caller and policy', () => {
  it('every door across boot and stack enforces its caller table, scopes, sanctions/region blocks, S2S allowlist, and validation', async () => {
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
  }, 600_000);
});
