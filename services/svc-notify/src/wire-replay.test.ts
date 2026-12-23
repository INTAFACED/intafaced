import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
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

const EXPECTED_CALLER_GROUPS: ReadonlyArray<[Record<string, unknown>, readonly string[]]> = [
  [
    { caller: 'scope', type: 'query' },
    [
      'navMetrics.searchMisses',
      'notify.alertQuota',
      'notify.alerts',
      'notify.alertTriggers',
      'notify.alertWebhookPolicy',
      'notify.categoryPrefs',
      'notify.channels',
      'notify.channelSettingProposal',
      'notify.channelSettings',
      'notify.contactPolicyProposal',
      'notify.deliveries',
      'notify.digestPrefs',
      'notify.list',
      'notify.memberNotices',
      'notify.mutePrefs',
      'notify.noticeProposal',
      'notify.operatorDeliveries',
      'notify.operatorDeliveryAggregates',
      'notify.operatorNotices',
      'notify.operatorProviderHealth',
      'notify.operatorRecipients',
      'notify.ops.deliveries',
      'notify.opsAlertEngineHealth',
      'notify.opsAlertOwnerValues.get',
      'notify.previewTemplate',
      'notify.recentDeliveries',
      'notify.targets',
      'notify.templateHistory',
      'notify.templateProposal',
      'notify.templates',
      'notify.topicPrefs',
      'notify.unreadCount',
      'notify.watchlistAlerts',
      'reconciliationAlertFeed.list',
      'statusPage.definition',
      'statusPage.maintenance.windows',
      'statusPage.postmortems.forIncidents',
      'statusPage.postmortems.proposal',
      'statusPage.subscriptions.channels',
      'statusPage.subscriptions.deliveries',
      'statusPage.subscriptions.find',
      'statusPage.subscriptions.list',
      'statusPage.templates.list',
      'telegram.status',
    ],
  ],
  [
    { caller: 'scope', type: 'mutation' },
    [
      'notify.answerWait',
      'notify.cancelAlert',
      'notify.createAlert',
      'notify.createAlerts',
      'notify.createWait',
      'notify.createWatchlistAlert',
      'notify.deleteAlert',
      'notify.draftNotice',
      'notify.evaluateAlert',
      'notify.markAllRead',
      'notify.markRead',
      'notify.operatorReleaseRecipient',
      'notify.opsAlertOwnerValues.set',
      'notify.publishContactPolicy',
      'notify.publishNotice',
      'notify.registerTarget',
      'notify.removeTarget',
      'notify.setAlertActive',
      'notify.setCategoryPref',
      'notify.setChannelSettings',
      'notify.setDigest',
      'notify.setMute',
      'notify.setTemplate',
      'notify.setTopicPref',
      'notify.stopWatchlistAlert',
      'notify.testSendTemplate',
      'notify.updateAlert',
      'notify.verifyTarget',
      'securityPage.record',
      'statusPage.configure',
      'statusPage.maintenance.move',
      'statusPage.postmortems.publish',
      'statusPage.postmortems.write',
      'statusPage.record',
      'statusPage.subscriptions.import',
      'statusPage.subscriptions.resend',
      'statusPage.templates.define',
      'statusPage.templates.retire',
      'telegram.linkCode',
      'telegram.setProfitTarget',
      'telegram.unlink',
    ],
  ],
  [
    { caller: 'public', type: 'query' },
    [
      'health',
      'notify.alertsPolicy',
      'notify.announcement',
      'notify.changelog',
      'notify.contactPolicy',
      'notify.fundingNotices',
      'notify.inboxPolicy',
      'notify.marketMaintenance',
      'notify.notice',
      'notify.noticeAudiences',
      'notify.notices',
      'notify.noticeStatus',
      'notify.pushKey',
      'notify.statusFeed',
      'notify.upcomingChanges',
      'securityPage.read',
      'statusPage.badge',
      'statusPage.postmortems.published',
      'statusPage.read',
      'statusPage.subscriptions.get',
      'statusPage.subscriptions.policy',
    ],
  ],
  [
    { caller: 'service', type: 'mutation' },
    [
      'guestNotifications.eraseSubmission',
      'guestNotifications.get',
      'guestNotifications.send',
      'guestVerification.erase',
      'guestVerification.get',
      'guestVerification.send',
      'supportCharts.alerts',
    ],
  ],
  [
    { caller: 'public', type: 'mutation' },
    [
      'navMetrics.searchMiss',
      'statusPage.subscriptions.challenge',
      'statusPage.subscriptions.confirm',
      'statusPage.subscriptions.subscribe',
      'statusPage.subscriptions.unsubscribe',
      'statusPage.subscriptions.update',
    ],
  ],
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: {
    '200:OK': 'customer|wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:read)': 'no-scope|ops|wt:ops',
  },
  P1: {
    '200:OK': 'ops',
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
  },
  P2: { '200:OK': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support|wt:customer|wt:ops' },
  P3: { '200:OK': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support', '400:BAD_REQUEST': 'wt:customer|wt:ops' },
  P4: {
    '200:OK': 'customer',
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
  },
  P5: {
    '200:OK': 'ops|wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:read)': 'customer|customer-US|no-scope|wt:customer',
  },
  P6: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '404:status.subscription_link_invalid': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support',
  },
  P7: {
    '200:OK': 'svc-support',
    '401:UNAUTHORIZED': 'anon|customer|customer-US|forged|no-scope|ops|wt:customer|wt:ops',
    '403:s2s.caller_forbidden': 'svc-ops',
  },
  P8: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '404:NOT_FOUND': 'customer',
  },
  P9: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:read)': 'customer|customer-US|no-scope|wt:customer',
    '412:notify.template_key_unknown': 'ops',
  },
  P10: {
    '200:OK': 'ops|wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
  },
  P11: {
    '200:OK': 'customer',
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:read)': 'no-scope|ops|wt:ops',
  },
  P12: {
    '200:OK': 'svc-ops',
    '401:UNAUTHORIZED': 'anon|customer|customer-US|forged|no-scope|ops|wt:customer|wt:ops',
    '403:FORBIDDEN': 'svc-support',
  },
  P13: {
    '200:OK': 'ops',
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:read)': 'customer|customer-US|no-scope|wt:customer',
  },
  P14: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '412:notify.price_unset': 'customer',
  },
  P15: {
    '200:OK': 'customer|wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
  },
  P16: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '412:notify.notice_not_found': 'ops',
  },
  P17: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:read)': 'customer|customer-US|no-scope|wt:customer',
    '412:notify.operator_deliveries_limit_unset': 'ops',
  },
  P18: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '412:notify.verify_code_pepper_unset': 'customer',
  },
  P19: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '412:notify.template_key_unknown': 'ops',
  },
  P20: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '404:status.postmortem_not_found': 'ops',
  },
  P21: {
    '200:json':
      '/v1/notices?limit=10&kind=incident:anon|/v1/notices?limit=10&kind=incident:customer|/v1/notices?limit=10:anon|/v1/notices?limit=10:customer',
    '400:notify.notice_kind_unknown': '/v1/notices?limit=10&kind=a&kind=b:anon|/v1/notices?limit=10&kind=a&kind=b:customer',
    '400:notify.notices_cursor_unknown':
      '/v1/notices?limit=10&after=22222222-2222-4222-8222-222222222222:anon|/v1/notices?limit=10&after=22222222-2222-4222-8222-222222222222:customer|/v1/notices?limit=10&after=nope:anon|/v1/notices?limit=10&after=nope:customer',
    '400:notify.notices_limit_invalid': '/v1/notices:anon|/v1/notices:customer|/v1/notices?limit=0:anon|/v1/notices?limit=0:customer',
  },
  P22: {
    '404:notify.notice_not_found':
      '/v1/notices/22222222-2222-4222-8222-222222222222:anon|/v1/notices/22222222-2222-4222-8222-222222222222:customer|/v1/notices/nope:anon|/v1/notices/nope:customer',
  },
  P23: { '200:json': '/v1/status:anon|/v1/status:customer' },
  P24: {
    '401:UNAUTHORIZED': 'anon|customer|customer-US|forged|no-scope|ops|wt:customer|wt:ops',
    '403:FORBIDDEN': 'svc-support',
    '403:guest.submission_erased': 'svc-ops',
  },
  P25: {
    '400:BAD_REQUEST': 'svc-support',
    '401:UNAUTHORIZED': 'anon|customer|customer-US|forged|no-scope|ops|wt:customer|wt:ops',
    '403:s2s.caller_forbidden': 'svc-ops',
  },
  P26: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:read)': 'customer|customer-US|no-scope|wt:customer',
    '412:PRECONDITION_FAILED': 'ops',
  },
  P27: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:read)': 'no-scope|ops|wt:ops',
    '412:notify.alerts_list_limit_unset': 'customer',
  },
  P28: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '412:notify.announcement_unset': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support',
  },
  P29: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:read)': 'customer|customer-US|no-scope|wt:customer',
    '412:notify.contact_policy_field_unset': 'ops',
  },
  P30: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '412:notify.venue_markets_unavailable': 'customer',
  },
  P31: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '412:identity.watchlists_unavailable': 'customer',
  },
  P32: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:read)': 'no-scope|ops|wt:ops',
    '412:notify.list_limit_unset': 'customer',
  },
  P33: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:read)': 'no-scope|ops|wt:ops',
    '412:notify.notice_audience_unavailable': 'customer',
  },
  P34: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '412:notify.notice_not_found': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support',
  },
  P35: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:read)': 'customer|customer-US|no-scope|wt:customer',
    '500:notify.operator_deliveries_limit_unset': 'ops',
  },
  P36: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '412:notify.recipient_unknown': 'ops',
  },
  P37: {
    '400:BAD_REQUEST': 'ops|wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
  },
  P38: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '412:notify.contact_policy_field_unset': 'ops',
  },
  P39: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '412:notify.category_unknown': 'customer',
  },
  P40: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '412:notify.approval_unavailable': 'ops',
  },
  P41: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '412:notify.digest_mode_unknown': 'customer',
  },
  P42: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '412:notify.topic_unknown': 'customer',
  },
  P43: { '412:notify.security_page_off': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support|wt:customer|wt:ops' },
  P44: { '400:BAD_REQUEST': 'wt:customer|wt:ops', '404:NOT_FOUND': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support' },
  P45: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '404:status.maintenance_unknown': 'ops',
  },
  P46: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '404:status.postmortem_incident_unknown': 'ops',
  },
  P47: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '412:status.component_unknown': 'ops',
  },
  P48: { '412:status.challenge_unset': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support|wt:customer|wt:ops' },
  P49: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '412:status.challenge_unset': 'ops',
  },
  P50: {
    '400:BAD_REQUEST': 'wt:ops',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:scope.denied(admin:write)': 'customer|customer-US|no-scope|wt:customer',
    '404:status.notice_unknown': 'ops',
  },
  P51: {
    '400:BAD_REQUEST': 'wt:customer|wt:ops',
    '412:status.challenge_unset': 'anon|customer|customer-US|forged|no-scope|ops|svc-ops|svc-support',
  },
  P52: {
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
    '412:notify.telegram_token_unset': 'customer|wt:customer',
  },
  P53: {
    '400:BAD_REQUEST': 'wt:customer',
    '400:notify.telegram_target_invalid': 'customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:write)': 'no-scope|ops|wt:ops',
  },
  P54: {
    '400:BAD_REQUEST': 'wt:customer',
    '401:UNAUTHORIZED': 'anon|forged|svc-ops|svc-support',
    '403:denied.region_blocked': 'customer-US',
    '403:scope.denied(notify:read)': 'no-scope|ops|wt:ops',
    '412:notify.alert_trigger_log_retention_unset': 'customer',
  },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'boot notify.alertQuota',
    'boot notify.alertWebhookPolicy',
    'boot notify.categoryPrefs',
    'boot notify.channels',
    'boot notify.digestPrefs',
    'boot notify.mutePrefs',
    'boot notify.targets',
    'boot notify.topicPrefs',
    'boot notify.unreadCount',
    'boot notify.watchlistAlerts',
    'boot telegram.status',
    'set notify.alertQuota',
    'set notify.alertWebhookPolicy',
    'set notify.categoryPrefs',
    'set notify.channels',
    'set notify.digestPrefs',
    'set notify.mutePrefs',
    'set notify.targets',
    'set notify.topicPrefs',
    'set notify.unreadCount',
    'set notify.watchlistAlerts',
    'set telegram.status',
  ],
  P1: [
    'boot notify.draftNotice',
    'boot notify.operatorNotices',
    'boot securityPage.record',
    'boot statusPage.configure',
    'boot statusPage.maintenance.windows',
    'boot statusPage.postmortems.forIncidents',
    'boot statusPage.subscriptions.deliveries',
    'boot statusPage.subscriptions.find',
    'boot statusPage.subscriptions.list',
    'boot statusPage.templates.define',
    'boot statusPage.templates.retire',
    'set notify.draftNotice',
    'set notify.operatorNotices',
    'set securityPage.record',
    'set statusPage.configure',
    'set statusPage.maintenance.windows',
    'set statusPage.postmortems.forIncidents',
    'set statusPage.subscriptions.deliveries',
    'set statusPage.subscriptions.find',
    'set statusPage.subscriptions.list',
    'set statusPage.templates.define',
    'set statusPage.templates.retire',
  ],
  P2: [
    'boot health',
    'boot notify.alertsPolicy',
    'boot notify.contactPolicy',
    'boot notify.inboxPolicy',
    'boot notify.marketMaintenance',
    'boot notify.noticeAudiences',
    'boot notify.noticeStatus',
    'boot notify.pushKey',
    'boot statusPage.read',
    'boot statusPage.subscriptions.policy',
    'set health',
    'set notify.alertsPolicy',
    'set notify.contactPolicy',
    'set notify.inboxPolicy',
    'set notify.marketMaintenance',
    'set notify.noticeAudiences',
    'set notify.noticeStatus',
    'set notify.pushKey',
    'set statusPage.read',
    'set statusPage.subscriptions.policy',
  ],
  P3: [
    'boot navMetrics.searchMiss',
    'boot notify.changelog',
    'boot notify.fundingNotices',
    'boot notify.notices',
    'boot notify.statusFeed',
    'boot notify.upcomingChanges',
    'boot statusPage.postmortems.published',
    'set navMetrics.searchMiss',
    'set notify.changelog',
    'set notify.fundingNotices',
    'set notify.notices',
    'set notify.statusFeed',
    'set notify.upcomingChanges',
    'set statusPage.postmortems.published',
  ],
  P4: [
    'boot notify.cancelAlert',
    'boot notify.deleteAlert',
    'boot notify.evaluateAlert',
    'boot notify.markRead',
    'boot notify.removeTarget',
    'boot notify.setMute',
    'boot notify.stopWatchlistAlert',
    'set notify.cancelAlert',
    'set notify.deleteAlert',
    'set notify.evaluateAlert',
    'set notify.markRead',
    'set notify.removeTarget',
    'set notify.setMute',
    'set notify.stopWatchlistAlert',
  ],
  P5: [
    'boot notify.channelSettings',
    'boot notify.operatorDeliveryAggregates',
    'boot notify.operatorProviderHealth',
    'boot notify.opsAlertEngineHealth',
    'boot notify.opsAlertOwnerValues.get',
    'boot notify.templates',
    'set notify.channelSettings',
    'set notify.operatorDeliveryAggregates',
    'set notify.operatorProviderHealth',
    'set notify.opsAlertEngineHealth',
    'set notify.opsAlertOwnerValues.get',
    'set notify.templates',
  ],
  P6: [
    'boot statusPage.subscriptions.confirm',
    'boot statusPage.subscriptions.get',
    'boot statusPage.subscriptions.unsubscribe',
    'boot statusPage.subscriptions.update',
    'set statusPage.subscriptions.confirm',
    'set statusPage.subscriptions.get',
    'set statusPage.subscriptions.unsubscribe',
    'set statusPage.subscriptions.update',
  ],
  P7: [
    'boot guestVerification.erase',
    'boot guestVerification.get',
    'boot supportCharts.alerts',
    'set guestVerification.erase',
    'set guestVerification.get',
    'set supportCharts.alerts',
  ],
  P8: [
    'boot notify.answerWait',
    'boot notify.setAlertActive',
    'boot notify.updateAlert',
    'set notify.answerWait',
    'set notify.setAlertActive',
    'set notify.updateAlert',
  ],
  P9: [
    'boot notify.previewTemplate',
    'boot notify.templateHistory',
    'boot notify.templateProposal',
    'set notify.previewTemplate',
    'set notify.templateHistory',
    'set notify.templateProposal',
  ],
  P10: [
    'boot statusPage.definition',
    'boot statusPage.subscriptions.channels',
    'boot statusPage.templates.list',
    'set statusPage.definition',
    'set statusPage.subscriptions.channels',
    'set statusPage.templates.list',
  ],
  P11: [
    'boot notify.deliveries',
    'boot notify.recentDeliveries',
    'set notify.alertTriggers',
    'set notify.deliveries',
    'set notify.recentDeliveries',
  ],
  P12: [
    'boot guestNotifications.eraseSubmission',
    'boot guestNotifications.get',
    'set guestNotifications.eraseSubmission',
    'set guestNotifications.get',
  ],
  P13: [
    'boot notify.channelSettingProposal',
    'boot reconciliationAlertFeed.list',
    'set notify.channelSettingProposal',
    'set reconciliationAlertFeed.list',
  ],
  P14: ['boot notify.createAlert', 'boot notify.createAlerts', 'set notify.createAlert', 'set notify.createAlerts'],
  P15: ['boot notify.markAllRead', 'boot telegram.unlink', 'set notify.markAllRead', 'set telegram.unlink'],
  P16: ['boot notify.noticeProposal', 'boot notify.publishNotice', 'set notify.noticeProposal', 'set notify.publishNotice'],
  P17: ['boot notify.operatorDeliveries', 'boot notify.ops.deliveries', 'set notify.operatorDeliveries', 'set notify.ops.deliveries'],
  P18: ['boot notify.registerTarget', 'boot notify.verifyTarget', 'set notify.registerTarget', 'set notify.verifyTarget'],
  P19: ['boot notify.setTemplate', 'boot notify.testSendTemplate', 'set notify.setTemplate', 'set notify.testSendTemplate'],
  P20: [
    'boot statusPage.postmortems.proposal',
    'boot statusPage.postmortems.publish',
    'set statusPage.postmortems.proposal',
    'set statusPage.postmortems.publish',
  ],
  P21: ['boot GET /v1/notices', 'set GET /v1/notices'],
  P22: ['boot GET /v1/notices/:id', 'set GET /v1/notices/:id'],
  P23: ['boot GET /v1/status', 'set GET /v1/status'],
  P24: ['boot guestNotifications.send', 'set guestNotifications.send'],
  P25: ['boot guestVerification.send', 'set guestVerification.send'],
  P26: ['boot navMetrics.searchMisses', 'set navMetrics.searchMisses'],
  P27: ['boot notify.alerts', 'set notify.alerts'],
  P28: ['boot notify.announcement', 'set notify.announcement'],
  P29: ['boot notify.contactPolicyProposal', 'set notify.contactPolicyProposal'],
  P30: ['boot notify.createWait', 'set notify.createWait'],
  P31: ['boot notify.createWatchlistAlert', 'set notify.createWatchlistAlert'],
  P32: ['boot notify.list', 'set notify.list'],
  P33: ['boot notify.memberNotices', 'set notify.memberNotices'],
  P34: ['boot notify.notice', 'set notify.notice'],
  P35: ['boot notify.operatorRecipients', 'set notify.operatorRecipients'],
  P36: ['boot notify.operatorReleaseRecipient', 'set notify.operatorReleaseRecipient'],
  P37: ['boot notify.opsAlertOwnerValues.set', 'set notify.opsAlertOwnerValues.set'],
  P38: ['boot notify.publishContactPolicy', 'set notify.publishContactPolicy'],
  P39: ['boot notify.setCategoryPref', 'set notify.setCategoryPref'],
  P40: ['boot notify.setChannelSettings', 'set notify.setChannelSettings'],
  P41: ['boot notify.setDigest', 'set notify.setDigest'],
  P42: ['boot notify.setTopicPref', 'set notify.setTopicPref'],
  P43: ['boot securityPage.read', 'set securityPage.read'],
  P44: ['boot statusPage.badge', 'set statusPage.badge'],
  P45: ['boot statusPage.maintenance.move', 'set statusPage.maintenance.move'],
  P46: ['boot statusPage.postmortems.write', 'set statusPage.postmortems.write'],
  P47: ['boot statusPage.record', 'set statusPage.record'],
  P48: ['boot statusPage.subscriptions.challenge', 'set statusPage.subscriptions.challenge'],
  P49: ['boot statusPage.subscriptions.import', 'set statusPage.subscriptions.import'],
  P50: ['boot statusPage.subscriptions.resend', 'set statusPage.subscriptions.resend'],
  P51: ['boot statusPage.subscriptions.subscribe', 'set statusPage.subscriptions.subscribe'],
  P52: ['boot telegram.linkCode', 'set telegram.linkCode'],
  P53: ['boot telegram.setProfitTarget', 'set telegram.setProfitTarget'],
  P54: ['boot notify.alertTriggers'],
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

function payload(query: boolean, input: unknown): string | undefined {
  return query ? undefined : input === undefined ? '' : JSON.stringify(input);
}

async function replay() {
  const answers: Record<string, Record<string, string>> = {};
  let callers: unknown;
  for (const [setup, values] of SETUPS) {
    const built = await build(dbs.get(setup)!.sql, values);
    callers ??= procedureCallers(built.router as never);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
    const anyRouter: AnyRouter = built.router;
    const procedures: Record<string, Proc> = anyRouter._def.procedures;
    const app = await serve(built);
    const send = async (method: 'GET' | 'POST', url: string, body: string | undefined, h: Record<string, string>): Promise<string> => {
      const res = await app.inject({
        method,
        url,
        headers: body === undefined ? h : { ...h, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { payload: body }),
      });
      return sigOf(res.statusCode, res.body);
    };
    try {
      for (const path of Object.keys(procedures).sort()) {
        const proc = procedures[path]!;
        if (proc._def.type === 'subscription') continue;
        const valid = sampleInput(proc) ?? null;
        const query = proc._def.type === 'query';
        const mk = (input: unknown) => ({
          url: `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`,
          body: payload(query, input),
        });
        const row: Record<string, string> = {};
        const v = mk(valid);
        for (const [name, person] of PEOPLE) row[name] = await send(query ? 'GET' : 'POST', v.url, v.body, personHeaders(person));
        for (const [service, secret] of PRODUCERS)
          row[service] = await send(query ? 'GET' : 'POST', v.url, v.body, serviceAuthHeadersForBody(service, secret, v.body ?? ''));
        const w = mk(7);
        for (const name of ['customer', 'ops'] as const)
          row[`wt:${name}`] = await send(query ? 'GET' : 'POST', w.url, w.body, personHeaders(PEOPLE.find(([n]) => n === name)![1]));
        answers[`${setup} ${path}`] = row;
      }
      for (const [route, url] of REST) {
        const row = (answers[`${setup} ${route}`] ??= {});
        for (const name of ['anon', 'customer'] as const)
          row[`${url}:${name}`] = await send('GET', url, undefined, personHeaders(PEOPLE.find(([n]) => n === name)![1]));
      }
    } finally {
      vi.useRealTimers();
      await app.close();
    }
  }
  return { callers, answers };
}

describe('the wire replay: svc-notify enforces every door caller and policy', () => {
  it('every door across boot and set enforces its caller table, scopes, region block, S2S allowlist, and validation', async () => {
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
