import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Principal, Scope } from '@intafaced/auth';
import {
  createIdentityWatchlistsClient,
  encodePrincipal,
  procedureCallers,
  retainRawBody,
  serviceAuthHeadersForBody,
  signPrincipalHeader,
} from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { createGuestIngressContext } from './guests/context.js';
import { GuestNotificationService } from './guests/service.js';
import { channelGuestMailSender, GuestVerificationService, outboxGuestMailSender } from './guests/verification.js';
import { PostgresNotifyStore } from './store.js';
import { PostgresRecipientHealthStore } from './recipient-health.js';
import { claimLeaseMsFromGatewayTimeout, PostgresDeliveryStore, PostgresTargetStore } from './channel-store.js';
import { channelsFromEnv } from './channels/registry.js';
import { NotificationDispatcher } from './dispatch.js';
import { publishedMaxDeliveryAttempts } from './max-delivery-attempts.js';
import { PostgresMuteStore } from './preferences/mute-store.js';
import { AccountPrefs } from './preferences/account.js';
import { PostgresCommandLog, PostgresDigestPrefStore, PostgresHoldStore, PostgresTopicPrefStore } from './preferences/account.pg.js';
import { planOutOfApp } from './preferences/gate.js';
import { CategoryPrefs } from './preferences/categories.js';
import { PostgresCategoryPrefStore } from './preferences/categories.pg.js';
import { NoticeBoard } from './notices/board.js';
import { PostgresNoticeStore } from './notices/board.pg.js';
import { SqlStatusPageBook } from './status-page/book.js';
import { readStatusPage } from './status-page/router.js';
import { registerPublicReadApi } from './public-api.js';
import { SqlNavMetricStore } from './nav-metrics/counts.js';
import { openStatusMailer } from './status-page/mailer.js';
import { StatusSubscriptions } from './status-page/subscriptions.js';
import { SqlSubscriptionStore } from './status-page/subscriptions.pg.js';
import { IncidentTemplates } from './status-page/templates.js';
import { SqlTemplateStore } from './status-page/templates.pg.js';
import { Postmortems } from './status-page/postmortems.js';
import { MaintenanceLifecycle } from './notices/maintenance.js';
import { SqlMaintenanceStore } from './notices/maintenance.pg.js';
import { SqlPostmortemStore } from './status-page/postmortems.pg.js';
import { audienceMembershipFromEnv } from './notices/audiences.js';
import { noticeApprovalConsumerFromProcessEnv } from './notices/approval.js';
import { ChannelSettings } from './ops-config/channel-settings.js';
import { PostgresChannelSettingsStore } from './ops-config/channel-settings.pg.js';
import { MessageTemplates } from './ops-config/templates.js';
import { PostgresTemplateStore } from './ops-config/templates.pg.js';
import { ContactPolicy } from './ops-config/contact-policy.js';
import { PostgresContactPolicyStore } from './ops-config/contact-policy.pg.js';
import { PostgresTargetRateLimiter } from './target-rate-limit.js';
import { NotifyService } from './notify-service.js';
import { createNotifyRouter } from './router.js';
import { SqlReconAlertFeedStore } from './reconciliation-alert-feed/feed.js';
import { AlertService } from './alerts/service.js';
import { AlertOpsReader } from './alerts/ops-health.js';
import { AlertOwnerValues, parseAccountPlans } from './alerts/owner-values.js';
import { PostgresAlertStore } from './alerts/store.js';
import { PostgresWatchRuleStore, WatchRuleService } from './alerts/watch-rules.js';
import { PostgresAlertTriggerLog } from './alerts/trigger-log.js';
import { parseNumberList, PostgresAlertWebhookStore, webhookTestLoopback, type AlertWebhookPolicy } from './alerts/webhook.js';
import { createDarkWhaleMarkSource } from './alerts/whale-mark.js';
import type { MarkSource } from './alerts/types.js';
import { presentVenueIncident } from './venue-incident-truth.js';

const SECRET = 'a-notify-wire-replay-edge-secret-long-enough';
const OPS_SECRET = 'a-notify-wire-replay-ops-producer-secret';
const SUPPORT_SECRET = 'a-notify-wire-replay-support-producer-secret';
const USER = '11111111-1111-4111-8111-111111111111';
const OPERATOR = '33333333-3333-4333-8333-333333333333';
const ID = '22222222-2222-4222-8222-222222222222';
const SID = '44444444-4444-4444-8444-444444444444';
const FIXED_IDS = new Set([USER, OPERATOR, ID, SID]);

const BASE: Record<string, string> = {
  APP_ENV: 'test',
  DATABASE_URL: 'postgres://svc_notify:svc_notify@localhost:5432/intafaced_notify_test',
  DATABASE_POOL_MAX: '10',
  EDGE_PRINCIPAL_SECRET: SECRET,
  SERVICE_NAME: 'svc-notify',
  NOTIFY_OPS_SERVICE_SECRET: OPS_SECRET,
  NOTIFY_SUPPORT_SERVICE_SECRET: SUPPORT_SECRET,
};

const SETUPS: ReadonlyArray<[string, Record<string, string>]> = [
  ['boot', { ...BASE, NOTIFY_MAX_DELIVERY_ATTEMPTS: '3', NOTIFY_VERIFY_TTL_MINUTES: '15' }],
  [
    'set',
    {
      ...BASE,
      NOTIFY_REQUIRED_CHANNELS: 'none',
      NOTIFY_MAX_DELIVERY_ATTEMPTS: '3',
      NOTIFY_VERIFY_TTL_MINUTES: '15',
      NOTIFY_ALERT_MAX_ACTIVE_PRICE: '20',
      BANK_PLANS_JSON: JSON.stringify({
        defaultPlanId: 'standard',
        plans: [
          { id: 'standard', name: 'TEST Standard', tier: 'standard', price: '0', assetId: 'USDT', period: 'month' },
          { id: 'plus', name: 'TEST Plus', tier: 'plus', price: '4.99', assetId: 'USDT', period: 'month' },
        ],
      }),
      NOTIFY_ALERT_MAX_EXPIRY_DAYS: '30',
      NOTIFY_ALERT_TEXT_MAX_LENGTH: '200',
      NOTIFY_ALERT_MAX_CONDITIONS: '3',
      NOTIFY_ALERT_TRIGGER_LOG_DAYS: '7',
      NOTIFY_ALERT_FREQUENCIES: 'every_crossing',
      NOTIFY_ALERT_BURST_WINDOW_MINUTES: '10',
      NOTIFY_ALERT_BURST_MAX_TRIGGERS: '5',
      NOTIFY_ALERT_WEBHOOK_PORTS: '443,8443',
      NOTIFY_ALERT_WEBHOOK_RETRY_SECONDS: '5,5,5',
      NOTIFY_ALERT_WEBHOOK_TEST_LOOPBACK: 'on',
      NOTIFY_MARKETS_LIST_LIMIT: '500',
      NOTIFY_INBOX_PAGE_SIZE: '20',
      NOTIFY_INBOX_UNREAD_CAP: '99',
      NOTIFY_STATUS_LINK_SECRET: 'a-notify-wire-replay-status-link-key-long-enough',
      NOTIFY_STATUS_MAIL_TRANSPORT: 'local-outbox',
      NOTIFY_STATUS_MAIL_OUTBOX: join(tmpdir(), 'notify-wire-replay-status-mail.log'),
      NOTIFY_PUBLIC_ORIGIN: 'http://localhost:5173',
    },
  ],
];

const PROCESS_SETTINGS = ['INTERNAL_SERVICE_SECRET', 'IDENTITY_URL', 'TRADE_URL', 'P2P_URL', 'S2S_AUTH_MODE', 'BANK_PLANS_JSON'] as const;

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const dbs = new Map<string, TestDatabase>();

beforeAll(async () => {
  for (const name of PROCESS_SETTINGS) vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries(SETUPS[0]![1])) vi.stubEnv(name, value);
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is required (database name must end with _test)');
  for (const [setup] of SETUPS) dbs.set(setup, await createTestDatabase({ service: 'notify', url, migrations }));
}, 240_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  for (const db of dbs.values()) await db.drop();
}, 60_000);

async function build(sql: TestDatabase['sql'], values: Record<string, string>) {
  const { envSchema } = await import('./env.js');
  const env = envSchema.parse(values) as typeof import('./env.js').env;

  const store = new PostgresNotifyStore(sql);
  const targets = new PostgresTargetStore(sql);
  const recipientHealth = new PostgresRecipientHealthStore(sql);
  const quarantineThreshold = env.NOTIFY_QUARANTINE_FAILURE_THRESHOLD ?? null;
  const deliveries = new PostgresDeliveryStore(sql, { leaseMs: claimLeaseMsFromGatewayTimeout(env.NOTIFY_GATEWAY_TIMEOUT_MS) });
  const channels = channelsFromEnv(env);
  const guests = new GuestNotificationService(sql, channels.get('email'), {
    enabled: env.NOTIFY_FANOUT_ENABLED && env.NOTIFY_OUT_OF_APP_ENABLED,
    timeoutMs: env.NOTIFY_GATEWAY_TIMEOUT_MS,
    addressMaxPerWindow: env.NOTIFY_GUEST_ADDRESS_MAX_PER_WINDOW,
    addressWindowMs: env.NOTIFY_GUEST_ADDRESS_WINDOW_MS,
  });
  const muteStore = new PostgresMuteStore(sql);
  const commandLog = new PostgresCommandLog(sql);
  const holdStore = new PostgresHoldStore(sql);
  const account = new AccountPrefs(new PostgresTopicPrefStore(sql), new PostgresDigestPrefStore(sql), commandLog, () => channels.status());
  const categories = new CategoryPrefs(new PostgresCategoryPrefStore(sql), commandLog, () => channels.status());
  const s2sKey = undefined;
  const statusBook = new SqlStatusPageBook(sql);
  const mailer = openStatusMailer({
    appEnv: env.APP_ENV,
    transport: env.NOTIFY_STATUS_MAIL_TRANSPORT,
    outboxPath: env.NOTIFY_STATUS_MAIL_OUTBOX,
    email: channels.get('email'),
    publicOrigin: env.NOTIFY_PUBLIC_ORIGIN,
  });
  const statusSubscriptions = new StatusSubscriptions({
    store: new SqlSubscriptionStore(sql),
    page: statusBook,
    mailer,
    secret: env.NOTIFY_STATUS_LINK_SECRET ?? null,
    linkTtlMinutes: env.NOTIFY_VERIFY_TTL_MINUTES ?? null,
    webhookTimeoutMs: env.NOTIFY_GATEWAY_TIMEOUT_MS,
  });
  const maintenanceStore = new SqlMaintenanceStore(sql);
  const notices = new NoticeBoard(
    new PostgresNoticeStore(sql),
    noticeApprovalConsumerFromProcessEnv(s2sKey),
    commandLog,
    undefined,
    async () => (await statusBook.definition()).components.map((component) => component.id),
    (row) => statusSubscriptions.fanOut(row),
    (ids) => maintenanceStore.closedAmong(ids),
    async () => (await statusBook.definition()).noticeCategories,
    audienceMembershipFromEnv(env, s2sKey),
  );
  const maintenance = new MaintenanceLifecycle({
    store: maintenanceStore,
    notice: (id) => notices.maintenanceNotice(id),
    upcoming: (at, limit) => notices.upcomingMaintenance(at, limit),
    remind: (notice, offset) => statusSubscriptions.remind(notice, offset),
  });
  const opsApprovals = noticeApprovalConsumerFromProcessEnv(s2sKey);
  const channelSettings = new ChannelSettings(new PostgresChannelSettingsStore(sql), opsApprovals, commandLog, () => channels.status());
  const templates = new MessageTemplates(new PostgresTemplateStore(sql), opsApprovals, commandLog, {
    verifiedAddress: async (userId, channel) => {
      const target = (await targets.verified(userId)).find((row) => row.channel === channel);
      return target ? { address: target.address, locale: target.locale } : null;
    },
    channel: (channel) => channels.get(channel),
    status: () => channels.status(),
    disabled: () => channelSettings.disabled(),
  });
  const contactPolicy = new ContactPolicy(new PostgresContactPolicyStore(sql), opsApprovals, commandLog);
  const maxAttempts = publishedMaxDeliveryAttempts(env.NOTIFY_MAX_DELIVERY_ATTEMPTS);
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts,
    outOfAppEnabled: env.NOTIFY_OUT_OF_APP_ENABLED,
    disabledChannels: () => channelSettings.disabled(),
    mutePrefsOf: (userId) => muteStore.get(userId),
    planOutOfApp: planOutOfApp({ account, holds: holdStore, now: () => new Date('2026-06-01T00:00:00.000Z'), categories }),
    loadNotification: (userId, notificationId) => store.findById(userId, notificationId),
    recipientHealth: {
      quarantineOf: async (userId, channel, address) =>
        quarantineThreshold === null ? null : recipientHealth.quarantineOf(userId, channel, address),
      record: async (input) => {
        await recipientHealth.record({
          ...input,
          code: input.code ?? undefined,
          threshold: quarantineThreshold,
          now: new Date('2026-06-01T00:00:00.000Z'),
        });
      },
    },
  });
  const notify = new NotifyService(
    store,
    {
      fanoutEnabled: env.NOTIFY_FANOUT_ENABLED,
      verifyTtlMinutes: env.NOTIFY_VERIFY_TTL_MINUTES,
      verifyCodePepper: env.NOTIFY_VERIFY_CODE_PEPPER,
      targetRateLimiter: new PostgresTargetRateLimiter(sql),
    },
    {
      targets,
      deliveries,
      channels,
      dispatcher,
      muteStore,
      account,
      categories,
      holds: holdStore,
      notices,
      channelSettings,
      templates,
      contactPolicy,
      recipientHealth,
      quarantineThreshold,
    },
  );
  const darkMarks: MarkSource = {
    kind: 'dark',
    async quote() {
      return { kind: 'unavailable', reason: 'dark', detail: 'no mark source configured — refuse rather than invent' };
    },
  };
  const webhookPolicy: AlertWebhookPolicy = {
    ports: parseNumberList(env.NOTIFY_ALERT_WEBHOOK_PORTS, 'NOTIFY_ALERT_WEBHOOK_PORTS', 1, 65535),
    retrySeconds: parseNumberList(env.NOTIFY_ALERT_WEBHOOK_RETRY_SECONDS, 'NOTIFY_ALERT_WEBHOOK_RETRY_SECONDS', 1, 86_400),
    testLoopback: webhookTestLoopback(env.NOTIFY_ALERT_WEBHOOK_TEST_LOOPBACK, env.APP_ENV),
    timeoutMs: env.NOTIFY_GATEWAY_TIMEOUT_MS,
  };
  const alerts = new AlertService(
    new PostgresAlertStore(sql),
    darkMarks,
    notify,
    createDarkWhaleMarkSource(),
    {
      maxExpiryDays: env.NOTIFY_ALERT_MAX_EXPIRY_DAYS ?? null,
      textMaxLength: env.NOTIFY_ALERT_TEXT_MAX_LENGTH ?? null,
      maxConditions: env.NOTIFY_ALERT_MAX_CONDITIONS ?? null,
      triggerLogDays: env.NOTIFY_ALERT_TRIGGER_LOG_DAYS ?? null,
      maxActivePrice: env.NOTIFY_ALERT_MAX_ACTIVE_PRICE ?? null,
      repeatFrequencies: env.NOTIFY_ALERT_FREQUENCIES ?? [],
      burstWindowMinutes: env.NOTIFY_ALERT_BURST_WINDOW_MINUTES ?? null,
      burstMaxTriggers: env.NOTIFY_ALERT_BURST_MAX_TRIGGERS ?? null,
    },
    new PostgresAlertTriggerLog(sql),
    { webhooks: new PostgresAlertWebhookStore(sql), policy: webhookPolicy },
  );
  const watchRules = new WatchRuleService(
    alerts,
    new PostgresWatchRuleStore(sql),
    createIdentityWatchlistsClient({ identityUrl: process.env.IDENTITY_URL, secret: process.env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }),
    async () => (darkMarks.marketIdsBySymbol ? darkMarks.marketIdsBySymbol() : null),
  );
  const loadVenueIncident = () =>
    presentVenueIncident({
      incidentSilence: env.NOTIFY_INCIDENT_SILENCE || !env.NOTIFY_OUT_OF_APP_ENABLED,
      allClear: env.NOTIFY_INCIDENT_ALL_CLEAR,
    });
  const incidentTemplates = new IncidentTemplates(new SqlTemplateStore(sql), async () =>
    (await statusBook.definition()).components.map((component) => component.id),
  );
  const postmortems = new Postmortems(new SqlPostmortemStore(sql), (id) => notices.incidentState(id), opsApprovals);
  const statusPageDeps = {
    book: statusBook,
    notices,
    subscriptions: statusSubscriptions,
    templates: incidentTemplates,
    postmortems,
    maintenance,
    publicOrigin: env.NOTIFY_PUBLIC_ORIGIN ?? null,
  };
  alerts.attachOpsReader(new AlertOpsReader(sql));
  alerts.attachOwnerValues(
    new AlertOwnerValues(
      sql,
      { maxActivePrice: env.NOTIFY_ALERT_MAX_ACTIVE_PRICE ?? null, triggerLogDays: env.NOTIFY_ALERT_TRIGGER_LOG_DAYS ?? null },
      parseAccountPlans(env.BANK_PLANS_JSON),
    ),
  );
  const router = createNotifyRouter(
    notify,
    alerts,
    loadVenueIncident,
    guests,
    {
      pageSize: env.NOTIFY_INBOX_PAGE_SIZE ?? null,
      unreadCap: env.NOTIFY_INBOX_UNREAD_CAP ?? null,
      retentionDays: env.NOTIFY_INBOX_RETENTION_DAYS ?? null,
    },
    statusPageDeps,
    new SqlNavMetricStore(sql),
    new GuestVerificationService(
      sql,
      mailer.kind === 'local-outbox' ? outboxGuestMailSender(mailer) : channelGuestMailSender(channels.get('email')),
      {
        origin: env.NOTIFY_PUBLIC_ORIGIN ?? null,
        enabled: env.NOTIFY_FANOUT_ENABLED && env.NOTIFY_OUT_OF_APP_ENABLED,
        timeoutMs: env.NOTIFY_GATEWAY_TIMEOUT_MS,
        addressMaxPerWindow: env.NOTIFY_GUEST_ADDRESS_MAX_PER_WINDOW,
        addressWindowMs: env.NOTIFY_GUEST_ADDRESS_WINDOW_MS,
      },
    ),
    watchRules,
    { store: new SqlReconAlertFeedStore(sql), attached: () => false },
  );
  const context = createGuestIngressContext({
    edgeSecret: env.EDGE_PRINCIPAL_SECRET,
    opsSecret: env.NOTIFY_OPS_SERVICE_SECRET,
    supportSecret: env.NOTIFY_SUPPORT_SERVICE_SECRET,
  });
  return { router, context, notices, statusPage: () => readStatusPage(statusPageDeps, new Date('2026-06-01T00:00:00.000Z')) };
}

type Built = Awaited<ReturnType<typeof build>>;

async function serve(built: Built) {
  const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'replay-request' });
  retainRawBody(app);
  registerPublicReadApi(app, { notices: built.notices, statusPage: built.statusPage });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router: built.router, createContext: ({ req }: { req: unknown }) => built.context(req as never) },
  });
  await app.ready();
  return app;
}

interface Person {
  readonly user: string;
  readonly scopes: readonly Scope[] | null;
  readonly mfa: boolean;
  readonly region: string;
  readonly signed: boolean;
}

const PEOPLE: ReadonlyArray<[string, Person]> = [
  ['anon', { user: USER, scopes: null, mfa: false, region: 'DE', signed: false }],
  ['no-scope', { user: USER, scopes: [], mfa: false, region: 'DE', signed: true }],
  ['customer', { user: USER, scopes: ['notify:read', 'notify:write'], mfa: false, region: 'DE', signed: true }],
  ['customer-US', { user: USER, scopes: ['notify:read', 'notify:write'], mfa: false, region: 'US', signed: true }],
  ['ops', { user: OPERATOR, scopes: ['admin:read', 'admin:write'], mfa: true, region: 'DE', signed: true }],
  ['forged', { user: OPERATOR, scopes: ['admin:read', 'admin:write'], mfa: true, region: 'DE', signed: false }],
];

const PRODUCERS: ReadonlyArray<[string, string]> = [
  ['svc-ops', OPS_SECRET],
  ['svc-support', SUPPORT_SECRET],
];

function personHeaders(p: Person): Record<string, string> {
  if (p.scopes === null) return { 'x-intafaced-region': p.region };
  const principal = {
    sub: p.user,
    userId: p.user,
    sid: SID,
    scopes: p.scopes,
    tier: 'none',
    mfa: p.mfa,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    ...(p.signed ? { 'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, p.region) } : {}),
    'x-intafaced-region': p.region,
  };
}

type Json = { [k: string]: unknown };

const PATTERN_TRIES = [
  '1.50',
  '1',
  '1.5',
  'BTC',
  'BTC-USD',
  'USDC',
  'DE',
  'placeholder',
  ID,
  '2026-01-01',
  '2026-01-01T00:00:00Z',
  '12:00',
  'a-b',
  'a',
  'A',
  '#000000',
  '0x' + 'a'.repeat(40),
  '123456',
  `support:guest-verify:${ID}:1`,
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

const REST: ReadonlyArray<[string, string]> = [
  ['GET /v1/notices', '/v1/notices'],
  ['GET /v1/notices', '/v1/notices?limit=10'],
  ['GET /v1/notices', '/v1/notices?limit=0'],
  ['GET /v1/notices', '/v1/notices?limit=10&after=nope'],
  ['GET /v1/notices', `/v1/notices?limit=10&after=${ID}`],
  ['GET /v1/notices', '/v1/notices?limit=10&kind=incident'],
  ['GET /v1/notices', '/v1/notices?limit=10&kind=a&kind=b'],
  ['GET /v1/notices/:id', `/v1/notices/${ID}`],
  ['GET /v1/notices/:id', '/v1/notices/nope'],
  ['GET /v1/status', '/v1/status'],
];

type Answer = { status: number; body: string };

interface Golden {
  readonly callers: unknown;
  readonly inputs: Record<string, Samples>;
  readonly answers: Record<string, Record<string, Answer>>;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;

function stable(body: string, ids: Map<string, string>, today: string): string {
  return body
    .replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"')
    .replace(/"(nextCursor|cursor)":"(?:[^"\\]|\\.)*"/g, '"$1":"<cursor>"')
    .replace(UUID, (id) => {
      if (FIXED_IDS.has(id)) return id;
      if (!ids.has(id)) ids.set(id, `<uuid-${ids.size + 1}>`);
      return ids.get(id)!;
    })
    .replace(ISO_TIME, '<time>')
    .replaceAll(`"${today}"`, '"<today>"');
}

function payload(query: boolean, input: unknown): string | undefined {
  return query ? undefined : input === undefined ? '' : JSON.stringify(input);
}

async function replay(recorded: Golden['inputs'] | null): Promise<Golden> {
  const answers: Golden['answers'] = {};
  const samples: Golden['inputs'] = {};
  let callers: unknown;
  for (const [setup, values] of SETUPS) {
    const built = await build(dbs.get(setup)!.sql, values);
    callers ??= procedureCallers(built.router as never);
    await replaySetup(setup, built, recorded, samples, answers);
  }
  return { callers, inputs: samples, answers };
}

async function replaySetup(
  setup: string,
  built: Built,
  recorded: Golden['inputs'] | null,
  samples: Golden['inputs'],
  answers: Golden['answers'],
) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
  const ids = new Map<string, string>();
  const anyRouter: AnyRouter = built.router;
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const app = await serve(built);
  const send = async (method: 'GET' | 'POST', url: string, body: string | undefined, h: Record<string, string>): Promise<Answer> => {
    const res = await app.inject({
      method,
      url,
      headers: body === undefined ? h : { ...h, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { payload: body }),
    });
    return { status: res.statusCode, body: stable(res.body, ids, new Date('2026-06-01T00:00:00.000Z').toISOString().slice(0, 10)) };
  };
  try {
    for (const path of Object.keys(procedures).sort()) {
      const proc = procedures[path]!;
      if (proc._def.type === 'subscription') continue;
      samples[path] ??= recorded?.[path] ?? samplesOf(sampleInput(proc));
      const query = proc._def.type === 'query';
      for (const [inputName, input] of inputs(samples[path])) {
        const url = `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
        const body = payload(query, input);
        for (const [name, person] of PEOPLE)
          (answers[path] ??= {})[`${setup} ${inputName} ${name}`] = await send(query ? 'GET' : 'POST', url, body, personHeaders(person));
        for (const [service, secret] of PRODUCERS)
          (answers[path] ??= {})[`${setup} ${inputName} ${service}`] = await send(
            query ? 'GET' : 'POST',
            url,
            body,
            serviceAuthHeadersForBody(service, secret, body ?? ''),
          );
      }
    }
    for (const [route, url] of REST)
      for (const name of ['anon', 'customer'])
        (answers[route] ??= {})[`${setup} ${url} ${name}`] = await send(
          'GET',
          url,
          undefined,
          personHeaders(PEOPLE.find(([n]) => n === name)![1]),
        );
  } finally {
    vi.useRealTimers();
    await app.close();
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

const RECORDED_INPUTS: Golden['inputs'] = JSON.parse(
  '{"guestNotifications.eraseSubmission":{"sample":"{\\"requestId\\":\\"22222222-2222-4222-8222-222222222222\\",\\"submissionId\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"requestId\\":null,\\"submissionId\\":null}"},"guestNotifications.get":{"sample":"{\\"businessKey\\":\\"1\\"}","sample-nulls":"{\\"businessKey\\":null}"},"guestNotifications.send":{"sample":"{\\"businessKey\\":\\"1\\",\\"contactId\\":\\"22222222-2222-4222-8222-222222222222\\",\\"submissionId\\":\\"22222222-2222-4222-8222-222222222222\\",\\"recipientEmail\\":\\"a@example.com\\",\\"message\\":{\\"kind\\":\\"enquiry_acknowledgement\\"}}","sample-nulls":"{\\"businessKey\\":null,\\"contactId\\":null,\\"submissionId\\":null,\\"recipientEmail\\":null,\\"message\\":null}"},"guestVerification.erase":{"sample":"{\\"guestRequestId\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"guestRequestId\\":null}"},"guestVerification.get":{"sample":"{\\"businessKey\\":\\"support:guest-verify:22222222-2222-4222-8222-222222222222:1\\"}","sample-nulls":"{\\"businessKey\\":null}"},"guestVerification.send":{"sample":"{\\"businessKey\\":\\"support:guest-verify:22222222-2222-4222-8222-222222222222:1\\",\\"guestRequestId\\":\\"22222222-2222-4222-8222-222222222222\\",\\"recipientEmail\\":\\"a@example.com\\",\\"link\\":\\"placeholder\\",\\"tokenId\\":\\"placeholder\\",\\"expiresAt\\":\\"2026-01-01T00:00:00Z\\"}","sample-nulls":"{\\"businessKey\\":null,\\"guestRequestId\\":null,\\"recipientEmail\\":null,\\"link\\":null,\\"tokenId\\":null,\\"expiresAt\\":null}"},"health":{"sample":"null","sample-nulls":"null"},"navMetrics.searchMiss":{"sample":"{\\"kind\\":\\"search_miss\\"}","sample-nulls":"{\\"kind\\":null}"},"navMetrics.searchMisses":{"sample":"{}","sample-nulls":"{}"},"notify.alertQuota":{"sample":"null","sample-nulls":"null"},"notify.alertTriggers":{"sample":"{\\"limit\\":1}","sample-nulls":"{\\"limit\\":null}"},"notify.alertWebhookPolicy":{"sample":"null","sample-nulls":"null"},"notify.alerts":{"sample":"{}","sample-nulls":"{}"},"notify.alertsPolicy":{"sample":"null","sample-nulls":"null"},"notify.announcement":{"sample":"{}","sample-nulls":"{}"},"notify.answerWait":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\",\\"answer\\":\\"opened\\"}","sample-nulls":"{\\"id\\":null,\\"answer\\":null}"},"notify.cancelAlert":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"id\\":null}"},"notify.categoryPrefs":{"sample":"null","sample-nulls":"null"},"notify.changelog":{"sample":"{\\"limit\\":1}","sample-nulls":"{\\"limit\\":null}"},"notify.channelSettingProposal":{"sample":"{\\"channel\\":\\"email\\",\\"enabled\\":true}","sample-nulls":"{\\"channel\\":null,\\"enabled\\":null}"},"notify.channelSettings":{"sample":"null","sample-nulls":"null"},"notify.channels":{"sample":"null","sample-nulls":"null"},"notify.contactPolicy":{"sample":"null","sample-nulls":"null"},"notify.contactPolicyProposal":{"sample":"{}","sample-nulls":"{}"},"notify.createAlert":{"sample":"{\\"marketId\\":\\"placeholder\\",\\"direction\\":\\"above\\"}","sample-nulls":"{\\"marketId\\":null,\\"direction\\":null}"},"notify.createAlerts":{"sample":"{\\"marketIds\\":[\\"placeholder\\"],\\"direction\\":\\"above\\"}","sample-nulls":"{\\"marketIds\\":null,\\"direction\\":null}"},"notify.createWait":{"sample":"{\\"symbol\\":\\"placeholder\\",\\"direction\\":\\"above\\",\\"targetPrice\\":\\"placeholder\\",\\"wait\\":{\\"sentence\\":\\"placeholder\\",\\"frame\\":\\"1h\\",\\"plan\\":{\\"do\\":\\"close\\",\\"symbol\\":\\"placeholder\\",\\"side\\":\\"long\\",\\"percent\\":1},\\"owner\\":\\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\\",\\"held\\":\\"1.50\\"}}","sample-nulls":"{\\"symbol\\":null,\\"direction\\":null,\\"targetPrice\\":null,\\"wait\\":null}"},"notify.createWatchlistAlert":{"sample":"{\\"listId\\":\\"placeholder\\",\\"condition\\":\\"crossing\\"}","sample-nulls":"{\\"listId\\":null,\\"condition\\":null}"},"notify.deleteAlert":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"id\\":null}"},"notify.deliveries":{"sample":"{\\"notificationId\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"notificationId\\":null}"},"notify.digestPrefs":{"sample":"null","sample-nulls":"null"},"notify.draftNotice":{"sample":"{\\"kind\\":\\"announcement\\",\\"title\\":\\"placeholder\\",\\"body\\":\\"placeholder\\",\\"clientRequestId\\":\\"placeholder\\"}","sample-nulls":"{\\"kind\\":null,\\"title\\":null,\\"body\\":null,\\"clientRequestId\\":null}"},"notify.evaluateAlert":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"id\\":null}"},"notify.fundingNotices":{"sample":"{\\"asset\\":\\"BTC\\",\\"network\\":\\"placeholder\\"}","sample-nulls":"{\\"asset\\":null,\\"network\\":null}"},"notify.inboxPolicy":{"sample":"null","sample-nulls":"null"},"notify.list":{"sample":"{}","sample-nulls":"{}"},"notify.markAllRead":{"sample":"null","sample-nulls":"null"},"notify.markRead":{"sample":"{\\"ids\\":[\\"22222222-2222-4222-8222-222222222222\\"]}","sample-nulls":"{\\"ids\\":null}"},"notify.marketMaintenance":{"sample":"null","sample-nulls":"null"},"notify.memberNotices":{"sample":"{\\"limit\\":1}","sample-nulls":"{\\"limit\\":null}"},"notify.mutePrefs":{"sample":"null","sample-nulls":"null"},"notify.notice":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"id\\":null}"},"notify.noticeAudiences":{"sample":"null","sample-nulls":"null"},"notify.noticeProposal":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"id\\":null}"},"notify.noticeStatus":{"sample":"null","sample-nulls":"null"},"notify.notices":{"sample":"{\\"limit\\":1}","sample-nulls":"{\\"limit\\":null}"},"notify.operatorDeliveries":{"sample":"{}","sample-nulls":"{}"},"notify.operatorDeliveryAggregates":{"sample":"null","sample-nulls":"null"},"notify.operatorNotices":{"sample":"{\\"limit\\":1}","sample-nulls":"{\\"limit\\":null}"},"notify.operatorProviderHealth":{"sample":"null","sample-nulls":"null"},"notify.operatorRecipients":{"sample":"{\\"state\\":\\"active\\"}","sample-nulls":"{\\"state\\":null}"},"notify.operatorReleaseRecipient":{"sample":"{\\"userId\\":\\"placeholder\\",\\"channel\\":\\"email\\",\\"reason\\":\\"placeholder\\",\\"reasonId\\":\\"placeholder\\"}","sample-nulls":"{\\"userId\\":null,\\"channel\\":null,\\"reason\\":null,\\"reasonId\\":null}"},"notify.ops.deliveries":{"sample":"{}","sample-nulls":"{}"},"notify.opsAlertEngineHealth":{"sample":"null","sample-nulls":"null"},"notify.opsAlertOwnerValues.get":{"sample":"null","sample-nulls":"null"},"notify.opsAlertOwnerValues.set":{"sample":"{\\"key\\":\\"priceQuota\\",\\"value\\":-9007199254740991,\\"expectedVersion\\":\\"1\\",\\"reason\\":\\"placeholder\\",\\"clientRequestId\\":\\"placeholder\\"}","sample-nulls":"{\\"key\\":null,\\"value\\":null,\\"expectedVersion\\":null,\\"reason\\":null,\\"clientRequestId\\":null}"},"notify.previewTemplate":{"sample":"{\\"key\\":\\"placeholder\\"}","sample-nulls":"{\\"key\\":null}"},"notify.publishContactPolicy":{"sample":"{\\"clientRequestId\\":\\"placeholder\\",\\"approvalId\\":\\"placeholder\\",\\"operationId\\":\\"placeholder\\"}","sample-nulls":"{\\"clientRequestId\\":null,\\"approvalId\\":null,\\"operationId\\":null}"},"notify.publishNotice":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\",\\"clientRequestId\\":\\"placeholder\\",\\"approvalId\\":\\"placeholder\\",\\"operationId\\":\\"placeholder\\"}","sample-nulls":"{\\"id\\":null,\\"clientRequestId\\":null,\\"approvalId\\":null,\\"operationId\\":null}"},"notify.pushKey":{"sample":"null","sample-nulls":"null"},"notify.recentDeliveries":{"sample":"{\\"limit\\":1}","sample-nulls":"{\\"limit\\":null}"},"notify.registerTarget":{"sample":"{\\"channel\\":\\"email\\",\\"address\\":\\"a@example.com\\"}","sample-nulls":"{\\"channel\\":null,\\"address\\":null}"},"notify.removeTarget":{"sample":"{\\"channel\\":\\"email\\"}","sample-nulls":"{\\"channel\\":null}"},"notify.setAlertActive":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\",\\"active\\":true}","sample-nulls":"{\\"id\\":null,\\"active\\":null}"},"notify.setCategoryPref":{"sample":"{\\"category\\":\\"placeholder\\",\\"channel\\":\\"placeholder\\",\\"enabled\\":true,\\"clientRequestId\\":\\"placeholder\\"}","sample-nulls":"{\\"category\\":null,\\"channel\\":null,\\"enabled\\":null,\\"clientRequestId\\":null}"},"notify.setChannelSettings":{"sample":"{\\"channel\\":\\"email\\",\\"enabled\\":true,\\"clientRequestId\\":\\"placeholder\\",\\"approvalId\\":\\"placeholder\\",\\"operationId\\":\\"placeholder\\"}","sample-nulls":"{\\"channel\\":null,\\"enabled\\":null,\\"clientRequestId\\":null,\\"approvalId\\":null,\\"operationId\\":null}"},"notify.setDigest":{"sample":"{\\"mode\\":\\"placeholder\\",\\"clientRequestId\\":\\"placeholder\\"}","sample-nulls":"{\\"mode\\":null,\\"clientRequestId\\":null}"},"notify.setMute":{"sample":"{\\"channel\\":\\"email\\",\\"muted\\":true}","sample-nulls":"{\\"channel\\":null,\\"muted\\":null}"},"notify.setTemplate":{"sample":"{\\"key\\":\\"placeholder\\",\\"subject\\":\\"placeholder\\",\\"body\\":\\"placeholder\\",\\"clientRequestId\\":\\"placeholder\\",\\"approvalId\\":\\"placeholder\\",\\"operationId\\":\\"placeholder\\"}","sample-nulls":"{\\"key\\":null,\\"subject\\":null,\\"body\\":null,\\"clientRequestId\\":null,\\"approvalId\\":null,\\"operationId\\":null}"},"notify.setTopicPref":{"sample":"{\\"topic\\":\\"placeholder\\",\\"channel\\":\\"placeholder\\",\\"enabled\\":true,\\"clientRequestId\\":\\"placeholder\\"}","sample-nulls":"{\\"topic\\":null,\\"channel\\":null,\\"enabled\\":null,\\"clientRequestId\\":null}"},"notify.statusFeed":{"sample":"{\\"days\\":1}","sample-nulls":"{\\"days\\":null}"},"notify.stopWatchlistAlert":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"id\\":null}"},"notify.targets":{"sample":"null","sample-nulls":"null"},"notify.templateHistory":{"sample":"{\\"key\\":\\"placeholder\\"}","sample-nulls":"{\\"key\\":null}"},"notify.templateProposal":{"sample":"{\\"key\\":\\"placeholder\\",\\"subject\\":\\"placeholder\\",\\"body\\":\\"placeholder\\"}","sample-nulls":"{\\"key\\":null,\\"subject\\":null,\\"body\\":null}"},"notify.templates":{"sample":"null","sample-nulls":"null"},"notify.testSendTemplate":{"sample":"{\\"key\\":\\"placeholder\\",\\"channel\\":\\"email\\",\\"clientRequestId\\":\\"placeholder\\"}","sample-nulls":"{\\"key\\":null,\\"channel\\":null,\\"clientRequestId\\":null}"},"notify.topicPrefs":{"sample":"null","sample-nulls":"null"},"notify.unreadCount":{"sample":"null","sample-nulls":"null"},"notify.upcomingChanges":{"sample":"{}","sample-nulls":"{}"},"notify.updateAlert":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"id\\":null}"},"notify.verifyTarget":{"sample":"{\\"channel\\":\\"email\\",\\"code\\":\\"123456\\"}","sample-nulls":"{\\"channel\\":null,\\"code\\":null}"},"notify.watchlistAlerts":{"sample":"null","sample-nulls":"null"},"reconciliationAlertFeed.list":{"sample":"{\\"alertId\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"alertId\\":null}"},"securityPage.read":{"sample":"null","sample-nulls":"null"},"securityPage.record":{"sample":"{\\"check\\":\\"tls-inbound\\",\\"observedAt\\":\\"2026-01-01T00:00:00Z\\",\\"result\\":\\"pass\\",\\"source\\":\\"placeholder\\"}","sample-nulls":"{\\"check\\":null,\\"observedAt\\":null,\\"result\\":null,\\"source\\":null}"},"statusPage.badge":{"sample":"{\\"componentId\\":\\"placeholder\\"}","sample-nulls":"{\\"componentId\\":null}"},"statusPage.configure":{"sample":"{\\"expectedRevision\\":0,\\"reason\\":\\"placeholder\\"}","sample-nulls":"{\\"expectedRevision\\":null,\\"reason\\":null}"},"statusPage.definition":{"sample":"null","sample-nulls":"null"},"statusPage.maintenance.move":{"sample":"{\\"id\\":\\"22222222-2222-4222-8222-222222222222\\",\\"to\\":\\"verifying\\",\\"reason\\":\\"placeholder\\"}","sample-nulls":"{\\"id\\":null,\\"to\\":null,\\"reason\\":null}"},"statusPage.maintenance.windows":{"sample":"{}","sample-nulls":"{}"},"statusPage.postmortems.forIncidents":{"sample":"{\\"incidentIds\\":[]}","sample-nulls":"{\\"incidentIds\\":null}"},"statusPage.postmortems.proposal":{"sample":"{\\"incidentId\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"incidentId\\":null}"},"statusPage.postmortems.publish":{"sample":"{\\"incidentId\\":\\"22222222-2222-4222-8222-222222222222\\",\\"approvalId\\":\\"placeholder\\",\\"operationId\\":\\"placeholder\\"}","sample-nulls":"{\\"incidentId\\":null,\\"approvalId\\":null,\\"operationId\\":null}"},"statusPage.postmortems.published":{"sample":"{}","sample-nulls":"{}"},"statusPage.postmortems.write":{"sample":"{\\"incidentId\\":\\"22222222-2222-4222-8222-222222222222\\",\\"body\\":\\"placeholder\\",\\"expectedVersion\\":0}","sample-nulls":"{\\"incidentId\\":null,\\"body\\":null,\\"expectedVersion\\":null}"},"statusPage.read":{"sample":"null","sample-nulls":"null"},"statusPage.record":{"sample":"{\\"componentId\\":\\"placeholder\\",\\"state\\":\\"operational\\",\\"observedAt\\":\\"2026-01-01T00:00:00Z\\",\\"source\\":\\"placeholder\\"}","sample-nulls":"{\\"componentId\\":null,\\"state\\":null,\\"observedAt\\":null,\\"source\\":null}"},"statusPage.subscriptions.challenge":{"sample":"null","sample-nulls":"null"},"statusPage.subscriptions.channels":{"sample":"null","sample-nulls":"null"},"statusPage.subscriptions.confirm":{"sample":"{\\"token\\":\\"placeholder\\"}","sample-nulls":"{\\"token\\":null}"},"statusPage.subscriptions.deliveries":{"sample":"{\\"noticeId\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"noticeId\\":null}"},"statusPage.subscriptions.find":{"sample":"{\\"email\\":\\"placeholder\\"}","sample-nulls":"{\\"email\\":null}"},"statusPage.subscriptions.get":{"sample":"{\\"token\\":\\"placeholder\\"}","sample-nulls":"{\\"token\\":null}"},"statusPage.subscriptions.import":{"sample":"{\\"source\\":\\"placeholder\\",\\"emails\\":[\\"placeholder\\"]}","sample-nulls":"{\\"source\\":null,\\"emails\\":null}"},"statusPage.subscriptions.list":{"sample":"{\\"state\\":\\"unconfirmed\\",\\"limit\\":1}","sample-nulls":"{\\"state\\":null,\\"limit\\":null}"},"statusPage.subscriptions.policy":{"sample":"null","sample-nulls":"null"},"statusPage.subscriptions.resend":{"sample":"{\\"noticeId\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"noticeId\\":null}"},"statusPage.subscriptions.subscribe":{"sample":"{\\"email\\":\\"a@example.com\\",\\"componentIds\\":[],\\"challenge\\":{\\"token\\":\\"placeholder\\",\\"nonce\\":\\"1\\"}}","sample-nulls":"{\\"email\\":null,\\"componentIds\\":null,\\"challenge\\":null}"},"statusPage.subscriptions.unsubscribe":{"sample":"{\\"token\\":\\"placeholder\\"}","sample-nulls":"{\\"token\\":null}"},"statusPage.subscriptions.update":{"sample":"{\\"token\\":\\"placeholder\\",\\"componentIds\\":[],\\"webhookUrl\\":\\"https://example.com/\\"}","sample-nulls":"{\\"token\\":null,\\"componentIds\\":null,\\"webhookUrl\\":null}"},"statusPage.templates.define":{"sample":"{\\"id\\":\\"placeholder\\",\\"name\\":\\"placeholder\\",\\"title\\":\\"placeholder\\",\\"body\\":\\"placeholder\\"}","sample-nulls":"{\\"id\\":null,\\"name\\":null,\\"title\\":null,\\"body\\":null}"},"statusPage.templates.list":{"sample":"null","sample-nulls":"null"},"statusPage.templates.retire":{"sample":"{\\"id\\":\\"placeholder\\"}","sample-nulls":"{\\"id\\":null}"},"supportCharts.alerts":{"sample":"{\\"userId\\":\\"22222222-2222-4222-8222-222222222222\\"}","sample-nulls":"{\\"userId\\":null}"},"telegram.linkCode":{"sample":"null","sample-nulls":"null"},"telegram.setProfitTarget":{"sample":"{\\"target\\":\\"placeholder\\"}","sample-nulls":"{\\"target\\":null}"},"telegram.status":{"sample":"null","sample-nulls":"null"},"telegram.unlink":{"sample":"null","sample-nulls":"null"}}',
);

const EXPECTED_CALLERS_SHA256 = 'e8620530618d41f9c80bccefad08fbbd89ad15574ad1d01483c2219050c53fb8';
const EXPECTED_INPUTS_SHA256 = 'fec87a7e242bbee44093dec7d23e3d0ef7c89529370d5366e04a9a121bfd3e55';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  'GET /v1/notices': 'c632ac0a7412a16a88d261e70eb86d342ed5f899db5bffa9e72dc26ef2d956c4',
  'GET /v1/notices/:id': '9be77c6de3f826ae08305017306d3dfbe63c040e236e5055cbbc152a075fc8f3',
  'GET /v1/status': 'd4dec31ebc8e78e7f219a2216f321777dc5932ad97110b3a5a950d42ada934a6',
  'guestNotifications.eraseSubmission': '4c09f339c3f2d72265cc63cb3e0d3dca87d5fa16f73a5fe90888a5b3d448e205',
  'guestNotifications.get': 'a5369bae7c5472b8ccaab8b2b9094ccec4a2f4e4d83acfda7a8f42f647d8a09f',
  'guestNotifications.send': '9f31e478cf2c19753dec2554bf203f429f013dbc7706c497576d4d6f4af81b4c',
  'guestVerification.erase': '7657b1b04d29fbd6ac30b733e47f0f48b8b29aa0f4ec3ab98975547f1cd57ea5',
  'guestVerification.get': 'd1918a4231643155c257d86e9a56ddf66b80ffafb75ef821c4a6286e9f4953bd',
  'guestVerification.send': '97c725c0f9edca6914fea594944b9d04b6bdcc80701d99e63199c9be5381b570',
  health: 'cdcd50c8e042f840dffe55f48c99ad2f67249fe542f4326893bc66d0a671d80e',
  'navMetrics.searchMiss': 'd716880ce62b24a828542ab699c8c9f878559a507d7036ab5e7208ce54ccf1c2',
  'navMetrics.searchMisses': '1fd13f3413ac3fbd0fd14adc8f4b76de60737f9c2395f7b11fbaaa00dab0b369',
  'notify.alertQuota': '7fee5036d98dfa1c80311f8c808259b950dcab8bc594f9c10e13b6db82b1a254',
  'notify.alertTriggers': '917027a6d81e11875310a70aebb8939a0ff83d02ff943cb92ea4b58fd28ae9e4',
  'notify.alertWebhookPolicy': '117db3c9c81a4152490ee4443c1dfe4656b4e0452fdcc044e6d912c0e28e6fca',
  'notify.alerts': '78296a925c5d6bdca668206b7ba3b8e2d16e1aa5576729838f335513efda4937',
  'notify.alertsPolicy': '083ce780ddc0cf2f4abf50e6bf4cc709e2eeb9ff858cb1e372327d7e0051e3b5',
  'notify.announcement': '49928510648eb12dfd65a477959e5c32aee4800a7231b6a5f6148c083f10d2a3',
  'notify.answerWait': '5103aee71d1b3c815c0c0b514d7bc83cb4614a143c6a71591cfdf73662a88bd1',
  'notify.cancelAlert': '7599f8fbc8d59b5d32efa34d5c9249bdb3116521447498447dd28d7054a1ebdc',
  'notify.categoryPrefs': '72fc1e518c9140ce02b5ab2149fdfc86dce1a054806ecda4fd7cf6fa866e9514',
  'notify.changelog': 'fc4fe8d18b807459bcb9fee6a68be59c47b4701405ad1c96c6c2ad8ff395c2e9',
  'notify.channelSettingProposal': '3593b65aba4e9ceb3b2914bd59729684a02d4494ae80d5df3a9654434e24b40e',
  'notify.channelSettings': '4d450b3d7a86e6f5865ef4c77102cd26a294ff80a3e31642b6c9ca32e194993e',
  'notify.channels': '100615d4b55929fb2cafb0e0e1cd2bd6921e164b9f95ae8b7de99001a005e87e',
  'notify.contactPolicy': 'f601b841d3c4263fc0c1d9768242acb8acedb28c881ce187686b8857622371e6',
  'notify.contactPolicyProposal': 'fe7287848c6ed3568aff89c00f1cf9e902895b309120da1196d3c2e8758e8f9d',
  'notify.createAlert': 'd15756de47dd91af861c8e2340de6bfce05476bf4b0a9a2d3dcf9beb6cbecf5e',
  'notify.createAlerts': '86005942824b991e7be09a191bbf2c059e130e7c4d61842c14f0095b761426b3',
  'notify.createWait': 'f8ebe8c08e9503ff205c8a937e4b194f32b2adf742f3ac92229319973a26cb81',
  'notify.createWatchlistAlert': '921e0b0de7f9413ac948867af2d59f0a5167a68235f6e0bbdff94dc1d788b575',
  'notify.deleteAlert': '76cbc6cbb2ef420dcefd4a0ee0d712fc1c602881c0eb6ffbf4975209c56a683e',
  'notify.deliveries': '613e49c0b706df54c982a2d461f6f7f5006cfe14cb8a97ae8d93471e12002fe9',
  'notify.digestPrefs': '1fe5675bd22b29be89fbdf3863c8abb8aab1441de0a02b6a7c7e9cb8cba0454c',
  'notify.draftNotice': '9b68c71349bd108c477ae6d92774ef04a0adf13a68eced0f81a5822996a2c31d',
  'notify.evaluateAlert': '4557854216b54644f2d3d6c6ec280a9bc738edad217496c89e93837b4a9ab813',
  'notify.fundingNotices': 'f5c0c02aeacc767d1e590602187a4404ec5dca829aadb1fcd39732a64f7bd588',
  'notify.inboxPolicy': '31db947ac74955914a27112fe8b3d40f0be7a4bd4f6d8fa5fc47b552b39e050d',
  'notify.list': 'dcc6808bd53cb387f807ba16dcfd48ba6fb01549c8abe9ff364d16d9f56d7992',
  'notify.markAllRead': '0eed747dcb3daf6ad9416e8776624998f479ae6b71ccedfae33908a686bb0f01',
  'notify.markRead': 'afc90096d48a8b85954493b1d9f83c453b3323704d7c67fb9bc4d5452ef183e6',
  'notify.marketMaintenance': 'bd869d4ce0477395c5dac8599df95670fe4992eb991829dc56b71b92a08b0d7f',
  'notify.memberNotices': 'da11e5e19344a40e365664919f148e30e1f4e791018a4036c605506a262bd7c3',
  'notify.mutePrefs': '526fa9a7bbcdc75e6d1fde74d93926ff189b21ebbdf56560ec9e498e9c1c3ca1',
  'notify.notice': '8110638b5caeb203ac462209dfcd3a04576354e47ded43a6555808e27e070f5b',
  'notify.noticeAudiences': 'd6b64fd4635e91dd21b7f38c23a0f0a110f4ecdd1c50168e3c72f589ad19f9e8',
  'notify.noticeProposal': '2c0bdc77ae0289c224351543e186cefbbd00a31535fe8ea55384d548c4e59380',
  'notify.noticeStatus': '1779bd15bf2ec60f1833ab8d10f74c7e84a3149eb6219d712075a470bc0ef7db',
  'notify.notices': '89dace2a8db647816c2399b7340b020a2723370f33d9facdd8ba327315f10ff3',
  'notify.operatorDeliveries': '97b50e8deed209b0c701148600082e005d71af01d7cf54fcc65e4b01c826311a',
  'notify.operatorDeliveryAggregates': '31883916eb5b8835813841c178d54afa64e73fe466bab71b7a6d654f10362fe5',
  'notify.operatorNotices': 'a5ae3ccf3f6655142dfbdca7fb84ed0e4b0425f8a18e95f52d7f05de33e76159',
  'notify.operatorProviderHealth': 'ef75890f160b2d3a91cff5d456465d47e6a132a71bc3207b1003d00f358d2e4e',
  'notify.operatorRecipients': 'd6d131d60a5bc9f0e86a1a308b43572ed47e0a251eaf06b1f426c68733f18ee7',
  'notify.operatorReleaseRecipient': '101670faaacf94b1e6f2e738bd35bb8d2a52ed3231f61bf69c372be47242447d',
  'notify.ops.deliveries': 'a5da844dc1623ca069d6fd5697aad14860270ac9e0982f312362bbf180735bb9',
  'notify.opsAlertEngineHealth': 'ad220857b8e3afd5edcb67795192c50dea08b4da4eb6cc93edb81b9fdc3d7b05',
  'notify.opsAlertOwnerValues.get': 'c45ed9bef9e467b60ac8ca993b3f3db4f24c27a37d0432fa373ff8fd06cacbfe',
  'notify.opsAlertOwnerValues.set': '311ec585cead520be01f7a6a83f1305e3140fb12d3978b72c429eea6f1250cb8',
  'notify.previewTemplate': '706ab7e7c0e58d62c35f55748265de19344d13706210d92b39310e61e0a5900c',
  'notify.publishContactPolicy': '279ade0309faf9cb27c42adad5a722f72826114dd24582814760d81b3e7bc7b7',
  'notify.publishNotice': '4ee939d6520d572f75118777dcc6e5a74d18e2e17ff41413041b9d93197ccd3b',
  'notify.pushKey': '267635780b0c775c022536e5dad4c4874568e7fe38891df17b7808d1825fdb69',
  'notify.recentDeliveries': 'c180f24025a6a13c27fb734dc01726ee6997f408ce36bcd187893c96f938e43c',
  'notify.registerTarget': 'd6fd8c8a29bec5f2f6b5a2c3855c2df4a692d8c61e0711b13ff846e17ae0df0e',
  'notify.removeTarget': 'ff917bec12362a725f6f4afc67adaeac46e9a5fec3e329e27f9c97311d20e8c1',
  'notify.setAlertActive': '5c208705fe6faf1afb1450508600184f2db2d761722a53e31bd7b475414f52c2',
  'notify.setCategoryPref': '74250823df5ba6ddc645562ec06ef1ae94bb466bac760c2e33d0e2907ece2e52',
  'notify.setChannelSettings': '36d5d3a8cfc3100f7180f332d8816a6a0a326c2f2f6afda7cb994389bfc4c788',
  'notify.setDigest': 'aad6d0cfc4b656974c0ba701119ed50434ab3ecd1f9233f33a7b4130fc1f39eb',
  'notify.setMute': 'cf806fd2b09c05de9dcefe68776be68db38e4601aef355f7ce7701799ce230a1',
  'notify.setTemplate': 'ecd272c264e20c73fa70d0238b84863c96b17247dd332d02baf72352769e0fe0',
  'notify.setTopicPref': '0fe4edccba0e801d31e2c60c051810d603142db3fb274a6b107f3ce0c97eab8c',
  'notify.statusFeed': '69d7cbe5ae080b2e0bc5257d017158ed277da8968f508710fb9f09e8ba34e161',
  'notify.stopWatchlistAlert': '97ff474b62de4042cb35920f5d7855137559bd1d2b0b13bb21e90a4779765b42',
  'notify.targets': '19b96d1120b224dc5a6b169c2f4c6c12b2aa95fadd0e8ffc75bb82aae6e16af6',
  'notify.templateHistory': '4cf9c04dd4a1586376190c0351bbde57345f5b4e9f46092ef355354ed5e71b60',
  'notify.templateProposal': 'd4f06850d65b8962ff05c15895511fd59459c6a9685eac27e9cbb1e606f06a6a',
  'notify.templates': '8328509346e6de92161db71851f0ed3a9564a09e617335606581ab322ea357aa',
  'notify.testSendTemplate': '8ffdda85fea590e776a1d82cbc46a9cb9b3958d6a08bb0b803730597772aacef',
  'notify.topicPrefs': '508f04e4fb225dcb20b149b09a4c17de67f4ac8969f8ff0523aab08ab462b33a',
  'notify.unreadCount': '1e45fc48da5b453c4f7c45103f84b77b0e37d564a26b5faaa73d2c6f9996c557',
  'notify.upcomingChanges': 'b517b201f568713b38afa70070e761cc63f7093d05172d0207bf4ba175848014',
  'notify.updateAlert': '9ef90be838ff32652d07a4f5c9af0a87e0966386ad7484f114c69f579213020c',
  'notify.verifyTarget': 'e76c962dfa2a8389d0771c230d711b1ccd54d24d7f36d929f1b19c706c9f8639',
  'notify.watchlistAlerts': 'f982b362c99cf1403f47c1d9b77f16290cfdd887bfb76c798598e51141b9fa08',
  'reconciliationAlertFeed.list': '18620c4742f18734c8a265a4aa1e6bf89cf07634f2e902ff330bda43b2a2ad1c',
  'securityPage.read': '191900600537f7c62530f48fef964d7dc14b7c52a1bde75009fdfe5f78d82275',
  'securityPage.record': 'f7c370a93baa332e933454e4bca867912037bd84b3d0fb198155f343cd228bde',
  'statusPage.badge': '4c8fc0ec7985d3cecfd9b141a5005e0428b8188914483f9b8bd8f7a2bb24a8b8',
  'statusPage.configure': '62c7c1d6d6f1bd8554f08e156e09610972e08127106c06fffa6f18117115ac6d',
  'statusPage.definition': 'b00e47b54106021dd811ecfc6fbe0d2ef09226aab66b32c58e077cfd346e7f19',
  'statusPage.maintenance.move': '9d0a7a210c49e209aac16e8eacedfffcf851cbe707de65df02d0e4173c249f14',
  'statusPage.maintenance.windows': '3e96ce8757e012727ae83fe3d8aaf88a6f29bd67d507f8d44794ee772a6cba6d',
  'statusPage.postmortems.forIncidents': '6737dd58a28172411094a463449227563b95c2e5743a9aea9782bf8f62b4b22c',
  'statusPage.postmortems.proposal': '6df9f13a010ee2571a861c7d8d2f673234991c693d433e650ea4d4bd9a900b81',
  'statusPage.postmortems.publish': '8ebea208eae6f2486ba5c8181f98b9c8816b242f858f317367a15487569b6d8c',
  'statusPage.postmortems.published': '4bf3028fca91e119f05964c2fa656a24f6b590130d55d9b11463b9f5a374b6dd',
  'statusPage.postmortems.write': 'ba93b934a8c122c1cfff624a46b00f8df6cef43767fff9b3e230c5009402cf42',
  'statusPage.read': 'ec0aad9c31c4c272719017ab2fafdc31ca8bd79f920879629b1ec59650de4df5',
  'statusPage.record': 'baf468acbcaebb9e427a78ec35c4cfbbe597c9c38deee7561b43b39f5429a2f6',
  'statusPage.subscriptions.challenge': '2a8e27d3e243f24171d95686daa6c79642b99d38422163d51e3b4da121c35531',
  'statusPage.subscriptions.channels': '76fcd02e1edcdcf7ffd8ca73cfcd13fb4d02e5eabc03974174e4cf0c5ff8344f',
  'statusPage.subscriptions.confirm': '4879c4eedd47aa66c28407902a739676c176e6e11cc79d8bdb2b45e9a3f637b6',
  'statusPage.subscriptions.deliveries': '654c6e41dbf0f9a3521fe4c5614a6307ab03fc4931926266aa396edfdb9f6efe',
  'statusPage.subscriptions.find': '38c20f553287d14d266b2cb6c0072f0eb0169e584e328671e4c87a29bf5c4fd2',
  'statusPage.subscriptions.get': '02625df2e3af429ba1c95faa041833bfb6814d5acd6ab77ffeeefddcb50d8903',
  'statusPage.subscriptions.import': '95b07b7354a54b761505615187c686fae676329e89108a9d0f0826db174c0164',
  'statusPage.subscriptions.list': '0d7474ec1fc66f61c3e373ccad9e95797a3e685ea877f34b2c8d8644689b5b9b',
  'statusPage.subscriptions.policy': '65dbf1606507505241974bd253666adf332d9604681d03df275806a8790fb922',
  'statusPage.subscriptions.resend': 'a5bb28ef319b51a15326d7b4e1bb9fc9753846f5d794bff51ee6967218a9d44a',
  'statusPage.subscriptions.subscribe': '3e9cf911ed26b90316db9775ea0e93f86b89f820a85db7dcd5c1c421aea59ed3',
  'statusPage.subscriptions.unsubscribe': 'ee11869020915c28497f753e1432f4af9bf9836ab2a9d5c7e5283d7ef290d7df',
  'statusPage.subscriptions.update': '22e83689e8f80a021be098b2c07758160d6ac36bc0bf1610579eaad11c9491c4',
  'statusPage.templates.define': 'a45b0a8f34f8d0513079505672b8f6ba15f8b65b74b936000b7af6f87349d940',
  'statusPage.templates.list': 'ecc0428936329fc566ff8d97ac4c226f06b272d4bbbbcbba4c5ce530ffefb35b',
  'statusPage.templates.retire': '4410ba8e72d1bb2a3366eaac804b34c2edbe5cf3cc2808bf2133586a6f8a2bdb',
  'supportCharts.alerts': '81de39e748feb273967324fb25f8d113923b46ecbd12acb6926cdadcc0d87669',
  'telegram.linkCode': '4583d680adc08f707b8e5512e1e1aa4a3e463e95aa38ff2470f0e16fc28148ad',
  'telegram.setProfitTarget': 'd22f742f3f811fc992deb3860bf2e7feff0a11ab2b17cc9b6a934620686b2012',
  'telegram.status': '5382951b81bbf59ad65e42659098cabdf5da62f51d14f9bdf90e25b675eba2e4',
  'telegram.unlink': 'bb2fe3f83f195141073f4fd76728f00cb05c7c46af14f08d9c324354744569ed',
};

describe('the wire replay: svc-notify answers every call as main did on 2026-11-19', () => {
  it('every request in the matrix gets the recorded status and body, byte for byte (pinned by per-door SHA-256)', async () => {
    const now = await replay(RECORDED_INPUTS);
    expect(digestOf(now.callers)).toBe(EXPECTED_CALLERS_SHA256);
    expect(digestOf(now.inputs)).toBe(EXPECTED_INPUTS_SHA256);
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([call, want]) => digestOf(now.answers[call]) !== want)
      .map(([call, want]) => `${call}: sha256 ${digestOf(now.answers[call])} != ${want}`);
    expect(diffs).toEqual([]);
  }, 600_000);
});
