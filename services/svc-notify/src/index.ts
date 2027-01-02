import { endsPlainly, logged } from '@intafaced/feature-kit';
import Fastify, { LogController } from 'fastify';
import { databaseRetrySeconds, sslFor } from '@intafaced/db';
import postgres from 'postgres';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { edgeTrustFromEnv } from '@intafaced/config';
import { MOST_WATCHED_SCANS } from '@intafaced/contracts/notify-scan-procedures';
import { createIdentityLiveSignInsRead, createIdentityTakenBackRead } from '@intafaced/contracts/identity-live-sign-ins-client';
import { registerWaysGone } from './ways-gone.js';
import { createIdentityWatchlistsClient } from '@intafaced/contracts/identity-watchlists-client';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { createGuestIngressContext } from './guests/context.js';
import { GuestNotificationService } from './guests/service.js';
import { channelGuestMailSender, GuestVerificationService, outboxGuestMailSender } from './guests/verification.js';
import { JetStreamEventBus } from '@intafaced/events';
import { env } from './env.js';
import { PostgresNotifyStore } from './store.js';
import { PostgresRecipientHealthStore } from './recipient-health.js';
import { claimLeaseMsFromGatewayTimeout, DELIVERY_REAP_INTERVAL_MS, PostgresDeliveryStore, PostgresTargetStore } from './channel-store.js';
import { channelsFromEnv } from './channels/registry.js';
import { NotificationDispatcher } from './dispatch.js';
import { publishedMaxDeliveryAttempts } from './max-delivery-attempts.js';
import { PostgresMuteStore } from './preferences/mute-store.js';
import { PostgresCommandLog } from './preferences/account.pg.js';
import { planOutOfApp } from './preferences/gate.js';
import { CategoryPrefs } from './preferences/categories.js';
import { PostgresCategoryPrefStore } from './preferences/categories.pg.js';
import { NoticeBoard } from './notices/board.js';
import { PostgresNoticeStore } from './notices/board.pg.js';
import { SqlStatusPageBook } from './status-page/book.js';
import { registerPublicReadApi } from './public-api.js';
import { openStatusMailer } from './status-page/mailer.js';
import { StatusSubscriptions } from './status-page/subscriptions.js';
import { SqlSubscriptionStore } from './status-page/subscriptions.pg.js';
import { MAINTENANCE_SWEEP_INTERVAL_MS, MaintenanceLifecycle } from './notices/maintenance.js';
import { SqlMaintenanceStore } from './notices/maintenance.pg.js';
import { audienceMembershipFromEnv } from './notices/audiences.js';
import { noticeApprovalConsumerFromEnv } from './notices/approval.js';
import { ChannelSettings } from './ops-config/channel-settings.js';
import { PostgresChannelSettingsStore } from './ops-config/channel-settings.pg.js';
import { MessageTemplates } from './ops-config/templates.js';
import { PostgresTemplateStore } from './ops-config/templates.pg.js';
import { PostgresTargetRateLimiter } from './target-rate-limit.js';
import { NotifyService } from './notify-service.js';
import { renderInboxCopy } from './channels/render.js';
import { hearTelegram, telegramApi, telegramBot } from './telegram/bot.js';
import { TELEGRAM_SWEEP_INTERVAL_MS, TelegramDesk } from './telegram/desk.js';
import { PostgresTelegramStore, ageTelegramLinkCode } from './telegram/store.js';
import { toldOnTelegram } from './telegram/told.js';
import { registerTestAgeDoor, testAgeDoorOpen } from '@intafaced/service-kit';
import { createTradeDeskClient, telegramTestBotTransport, webhookSecretMatches } from './telegram/wire.js';
import { createNotifyRouter, type NotifyRouter } from './router.js';
import { subscribeNotificationEvents } from './events.js';
import { SqlReconAlertFeedStore } from './reconciliation-alert-feed/feed.js';
import { ALERT_SWEEP_INTERVAL_MS, AlertService, type AlertSweepReport } from './alerts/service.js';
import { runAlertSweepPass, serialSweep } from './alerts/sweep-driver.js';
import { AlertOwnerValues, parseAccountPlans } from './alerts/owner-values.js';
import { PostgresAlertStore } from './alerts/store.js';
import { PostgresWatchRuleStore, WatchRuleService } from './alerts/watch-rules.js';
import { createMarketLook } from './scans/market-look.js';
import { SCAN_LOOK_EVERY_MS, ScanWatch } from './scans/service.js';
import { PostgresScanStore } from './scans/store.js';
import { PostgresAlertTriggerLog } from './alerts/trigger-log.js';
import {
  ALERT_WEBHOOK_TICK_MS,
  httpPostWebhook,
  parseNumberList,
  PostgresAlertWebhookStore,
  runWebhookTick,
  webhookTestLoopback,
  type AlertWebhookPolicy,
} from './alerts/webhook.js';
import { createTradeHttpMarkSource } from './alerts/trade-http-mark.js';
import { snapshotPositions } from './alerts/position-reader.js';
import { createVenueHttpMarkSource, darkVenueMarks } from './alerts/venue-http-mark.js';
import { createDarkWhaleMarkSource, createTradeHttpWhaleMarkSource, parseWhaleFlowAllowlist } from './alerts/whale-mark.js';
import { ALERT_KIND_UNPUBLISHED, UNPUBLISHED_ALERT_KINDS, type MarkSource } from './alerts/types.js';
import { closeWhenAnswered, loggedRequest, quietFastifyLogController, registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { presentVenueIncident } from './venue-incident-truth.js';

endsPlainly();
registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

const sql = postgres(env.DATABASE_URL, {
  infer: true,
  max: env.DATABASE_POOL_MAX,
  backoff: databaseRetrySeconds,
  idle_timeout: 30,
  ...sslFor(env.DATABASE_URL, env.DATABASE_SSL),
  connection: { search_path: 'notify,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM notify.notifications LIMIT 1`.catch((cause) => {
  throw new Error('notify schema is missing — run migrations before starting svc-notify', { cause });
});
await sql`SELECT 1 FROM notify.deliveries LIMIT 1`.catch((cause) => {
  throw new Error('notify.deliveries is missing — run its migrations before starting svc-notify', { cause });
});
await sql`SELECT 1 FROM notify.channel_mutes LIMIT 1`.catch((cause) => {
  throw new Error('notify.channel_mutes is missing — run its migrations before starting svc-notify', { cause });
});
await sql`SELECT 1 FROM notify.target_rate_windows LIMIT 1`.catch((cause) => {
  throw new Error('notify.target_rate_windows is missing — run its migrations before starting svc-notify', {
    cause,
  });
});
await sql`SELECT 1 FROM notify.price_alerts LIMIT 1`.catch((cause) => {
  throw new Error('notify.price_alerts is missing — run its migrations before starting svc-notify', { cause });
});
await sql`SELECT 1 FROM notify.category_prefs LIMIT 1`.catch((cause) => {
  throw new Error('notify.category_prefs is missing — run its migrations before starting svc-notify', { cause });
});
await sql`SELECT 1 FROM notify.notices LIMIT 1`.catch((cause) => {
  throw new Error('notify.notices is missing — run its migrations before starting svc-notify', { cause });
});
await sql`SELECT impact, components, parent_id, resolves FROM notify.notices LIMIT 1`.catch((cause) => {
  throw new Error('notify.notices has no status feed columns — run its migrations before starting svc-notify', {
    cause,
  });
});

await sql`SELECT changelog FROM notify.notices LIMIT 1`.catch((cause) => {
  throw new Error('notify.notices has no changelog column — run its migrations before starting svc-notify', {
    cause,
  });
});
await sql`SELECT audience FROM notify.notices LIMIT 1`.catch((cause) => {
  throw new Error('notify.notices has no audience column — run its migrations before starting svc-notify', {
    cause,
  });
});
await sql`SELECT market_kind FROM notify.price_alerts LIMIT 1`.catch((cause) => {
  throw new Error('notify.price_alerts has no market_kind column — run its migrations before starting svc-notify', { cause });
});
await sql`SELECT webhook_url FROM notify.price_alerts LIMIT 1`.catch((cause) => {
  throw new Error('notify.price_alerts has no webhook_url column — run its migrations before starting svc-notify', { cause });
});
await sql`SELECT source FROM notify.price_alerts LIMIT 1`.catch((cause) => {
  throw new Error('notify.price_alerts has no source column — run its migrations before starting svc-notify', { cause });
});

await sql`SELECT checked_at FROM notify.price_alerts LIMIT 1`.catch((cause) => {
  throw new Error(
    'notify.price_alerts has no checked_at column — run migration 20261222020000_notify_alert_checked before starting svc-notify',
    { cause },
  );
});

await sql`SELECT wait FROM notify.price_alerts LIMIT 1`.catch((cause) => {
  throw new Error('notify.price_alerts has no wait column — run migration 20261223050000_notify_alert_wait before starting svc-notify', {
    cause,
  });
});

await sql`SELECT watch FROM notify.price_alerts LIMIT 1`.catch((cause) => {
  throw new Error('notify.price_alerts has no watch column — run migration 20261231150000_notify_alert_watch before starting svc-notify', {
    cause,
  });
});

await sql`SELECT 1 FROM notify.watched_scans LIMIT 1`.catch((cause) => {
  throw new Error('notify.watched_scans is missing — run migration 20261231230000_notify_watched_scans before starting svc-notify', {
    cause,
  });
});

await sql`SELECT source FROM notify.alert_fires LIMIT 1`.catch((cause) => {
  throw new Error(
    'notify.alert_fires has no source column — run migration 20261222050000_notify_alert_fire_source before starting svc-notify',
    { cause },
  );
});

await sql`SELECT sign_in FROM notify.push_devices LIMIT 1`.catch((cause) => {
  throw new Error(
    'notify.push_devices has no sign_in column — run migration 20270101120000_notify_device_sign_in before starting svc-notify',
    {
      cause,
    },
  );
});

const bus = await JetStreamEventBus.connect({
  servers: env.NATS_URL,
  producer: env.SERVICE_NAME,
  streamPrefix: env.NATS_STREAM_PREFIX,
  ownedStreams: [],
});

const store = new PostgresNotifyStore(sql);
const targets = new PostgresTargetStore(sql);
const recipientHealth = new PostgresRecipientHealthStore(sql);
const quarantineThreshold = env.NOTIFY_QUARANTINE_FAILURE_THRESHOLD ?? null;
const deliveries = new PostgresDeliveryStore(sql, {
  leaseMs: claimLeaseMsFromGatewayTimeout(env.NOTIFY_GATEWAY_TIMEOUT_MS),
});
let lastReapRetired = 0;
let lastReapAt: string | null = null;
const channels = channelsFromEnv(env);
await channels.probeAll();
if (env.NOTIFY_OPS_SERVICE_SECRET) {
  if (env.NOTIFY_OPS_SERVICE_SECRET === env.EDGE_PRINCIPAL_SECRET || env.NOTIFY_OPS_SERVICE_SECRET === env.INTERNAL_SERVICE_SECRET)
    throw new Error('Guest ops ingress requires a dedicated secret');
  await sql`SELECT 1 FROM notify.guest_notifications LIMIT 1`.catch((cause) => {
    throw new Error('Guest notification schema is missing — run the svc-notify migrations', { cause });
  });
}
const guests = new GuestNotificationService(sql, channels.get('email'), {
  enabled: env.NOTIFY_FANOUT_ENABLED && env.NOTIFY_OUT_OF_APP_ENABLED,
  timeoutMs: env.NOTIFY_GATEWAY_TIMEOUT_MS,
  addressMaxPerWindow: env.NOTIFY_GUEST_ADDRESS_MAX_PER_WINDOW,
  addressWindowMs: env.NOTIFY_GUEST_ADDRESS_WINDOW_MS,
});
const muteStore = new PostgresMuteStore(sql);
const commandLog = new PostgresCommandLog(sql);
const categories = new CategoryPrefs(new PostgresCategoryPrefStore(sql), commandLog, () => channels.status());
const s2s = s2sFromEnv(env, 'svc-notify');
if (env.NOTIFY_SUPPORT_SERVICE_SECRET || s2s.s2sMode) {
  const shared = [env.EDGE_PRINCIPAL_SECRET, env.INTERNAL_SERVICE_SECRET, env.NOTIFY_OPS_SERVICE_SECRET];
  if (env.NOTIFY_SUPPORT_SERVICE_SECRET && shared.includes(env.NOTIFY_SUPPORT_SERVICE_SECRET))
    throw new Error('Guest verification ingress requires a dedicated secret');
  await sql`SELECT 1 FROM notify.guest_verifications LIMIT 1`.catch((cause) => {
    throw new Error('Guest verification schema is missing — run the svc-notify migrations', { cause });
  });
}
const s2sKey = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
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
  noticeApprovalConsumerFromEnv(env, s2sKey),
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
const opsApprovals = noticeApprovalConsumerFromEnv(env, s2sKey);
const channelSettings = new ChannelSettings(new PostgresChannelSettingsStore(sql), opsApprovals, commandLog, () => channels.status());
const templates = new MessageTemplates(new PostgresTemplateStore(sql));
const maxAttempts = publishedMaxDeliveryAttempts(env.NOTIFY_MAX_DELIVERY_ATTEMPTS);
const identityRead = {
  service: 'svc-notify',
  baseUrl: process.env.IDENTITY_URL?.trim() ?? '',
  internalSecret: env.INTERNAL_SERVICE_SECRET ?? '',
  s2s: s2sKey,
} as const;
const takenBackAt = createIdentityTakenBackRead(identityRead);
const liveSignIns = createIdentityLiveSignInsRead(identityRead);
const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
  maxAttempts,
  outOfAppEnabled: env.NOTIFY_OUT_OF_APP_ENABLED,
  liveSignIns,
  takenBackAt,
  disabledChannels: () => channelSettings.disabled(),
  mutePrefsOf: (userId) => muteStore.get(userId),
  planOutOfApp: planOutOfApp(categories),
  recipientHealth: {
    quarantineOf: async (userId, channel, address) =>
      quarantineThreshold === null ? null : recipientHealth.quarantineOf(userId, channel, address),
    record: async (input) => {
      await recipientHealth.record({ ...input, code: input.code ?? undefined, threshold: quarantineThreshold, now: new Date() });
    },
  },
});

const targetRateLimiter = new PostgresTargetRateLimiter(sql);
const notify = new NotifyService(
  store,
  {
    fanoutEnabled: env.NOTIFY_FANOUT_ENABLED,
    verifyTtlMinutes: env.NOTIFY_VERIFY_TTL_MINUTES,
    verifyCodePepper: env.NOTIFY_VERIFY_CODE_PEPPER,
    targetRateLimiter,
  },
  {
    targets,
    deliveries,
    channels,
    dispatcher,
    muteStore,
    categories,
    notices,
    channelSettings,
    templates,
    recipientHealth,
    quarantineThreshold,
  },
);

const darkMarks: MarkSource = {
  kind: 'dark',
  async quote() {
    return {
      kind: 'unavailable',
      reason: 'dark',
      detail: 'no mark source configured — refuse rather than invent',
    };
  },
};
const venueMarks = env.TRADE_URL ? createVenueHttpMarkSource({ baseUrl: env.TRADE_URL }) : null;
const ownMarketMarks =
  env.TRADE_URL && venueMarks
    ? createTradeHttpMarkSource({ baseUrl: env.TRADE_URL, venue: venueMarks, marketsLimit: env.NOTIFY_MARKETS_LIST_LIMIT })
    : null;
const whaleAllow = parseWhaleFlowAllowlist(env.NOTIFY_WHALE_FLOW_ALLOWLIST);
const whaleMarks: MarkSource =
  env.TRADE_URL && whaleAllow.length > 0
    ? createTradeHttpWhaleMarkSource({
        baseUrl: env.TRADE_URL,
        allowlist: whaleAllow,
        marketsLimit: env.NOTIFY_MARKETS_LIST_LIMIT,
      })
    : createDarkWhaleMarkSource();
const webhookPolicy: AlertWebhookPolicy = {
  ports: parseNumberList(env.NOTIFY_ALERT_WEBHOOK_PORTS, 'NOTIFY_ALERT_WEBHOOK_PORTS', 1, 65535),
  retrySeconds: parseNumberList(env.NOTIFY_ALERT_WEBHOOK_RETRY_SECONDS, 'NOTIFY_ALERT_WEBHOOK_RETRY_SECONDS', 1, 86_400),
  testLoopback: webhookTestLoopback(env.NOTIFY_ALERT_WEBHOOK_TEST_LOOPBACK, env.APP_ENV),
  timeoutMs: env.NOTIFY_GATEWAY_TIMEOUT_MS,
};
const alertWebhooks = new PostgresAlertWebhookStore(sql);
await sql`SELECT 1 FROM notify.alert_webhook_deliveries LIMIT 1`.catch((cause) => {
  throw new Error('notify.alert_webhook_deliveries is missing — run its migrations before starting svc-notify', { cause });
});
const alerts = new AlertService(
  new PostgresAlertStore(sql),
  ownMarketMarks ?? darkMarks,
  notify,
  whaleMarks,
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
  { webhooks: alertWebhooks, policy: webhookPolicy },
);
alerts.attachVenueMarks(venueMarks ?? darkVenueMarks);
const watchlists = createIdentityWatchlistsClient({
  identityUrl: process.env.IDENTITY_URL,
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: s2sKey,
});
const watchRules = new WatchRuleService(alerts, new PostgresWatchRuleStore(sql), watchlists, async () =>
  ownMarketMarks ? ownMarketMarks.watchableIdsBySymbol() : null,
);
let telegramSweepPasses = 0;
let lastTelegramSweepAt: string | null = null;

let lastAlertSweep: AlertSweepReport | null = null;
let lastAlertSweepAt: string | null = null;

const loadVenueIncident = () =>
  presentVenueIncident({
    incidentSilence: env.NOTIFY_INCIDENT_SILENCE || !env.NOTIFY_OUT_OF_APP_ENABLED,
    allClear: env.NOTIFY_INCIDENT_ALL_CLEAR,
  });

const statusPageDeps = {
  book: statusBook,
  notices,
  subscriptions: statusSubscriptions,
  maintenance,
  publicOrigin: env.NOTIFY_PUBLIC_ORIGIN ?? null,
};
alerts.attachOwnerValues(
  new AlertOwnerValues(
    sql,
    {
      maxActivePrice: env.NOTIFY_ALERT_MAX_ACTIVE_PRICE ?? null,
      triggerLogDays: env.NOTIFY_ALERT_TRIGGER_LOG_DAYS ?? null,
    },
    parseAccountPlans(env.BANK_PLANS_JSON),
  ),
);
const reconAlertFeed = new SqlReconAlertFeedStore(sql);
let reconAlertFeedAttached = false;
const ourTelegramBot = telegramBot(env.NOTIFY_TELEGRAM_BOT_TOKEN, {
  api: telegramApi(env.NOTIFY_TELEGRAM_API, env.APP_ENV),
  timeoutMs: env.NOTIFY_GATEWAY_TIMEOUT_MS,
});
const telegramTestBot = ourTelegramBot ? null : telegramTestBotTransport(env.NOTIFY_TELEGRAM_TEST_OUTBOX, env.APP_ENV);
const tradeDesk = createTradeDeskClient({ tradeUrl: env.TRADE_URL, secret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey });
alerts.attachPositions(snapshotPositions(tradeDesk));
const scans = new ScanWatch({
  store: new PostgresScanStore(sql),
  notify,
  read: env.TRADE_URL ? createMarketLook({ baseUrl: env.TRADE_URL }) : null,
  own: {
    // The first list is the watchlist.
    async watchlist(userId) {
      const read = await watchlists.read({ userId });
      return read.state === 'read' ? new Set(read.lists[0]?.symbols) : null;
    },
    async held(userId) {
      const read = await tradeDesk.read({ userId, since: new Date().toISOString() });
      return read.state === 'read' ? new Set(read.accounts.flatMap((one) => one.positions.map(({ symbol }) => symbol))) : null;
    },
  },
  most: MOST_WATCHED_SCANS,
});
const telegramDesk = new TelegramDesk({
  store: new PostgresTelegramStore(sql),
  transport: ourTelegramBot ?? telegramTestBot,
  testBot: telegramTestBot !== null,
  bot: env.NOTIFY_TELEGRAM_BOT_NAME ?? null,
  outOfAppEnabled: env.NOTIFY_OUT_OF_APP_ENABLED,
  reader: tradeDesk,
  takenBackAt,
  async news(userId, since) {
    const { items } = await store.list({ userId, limit: 100, unreadOnly: false });
    return items
      .filter((one) => one.createdAt >= since)
      .reverse()
      .flatMap((one) => toldOnTelegram(one, env.NOTIFY_PUBLIC_ORIGIN ?? null) ?? []);
  },
});
export const appRouter = createNotifyRouter(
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
  { store: reconAlertFeed, attached: () => reconAlertFeedAttached },
  telegramDesk,
  scans,
);
export type AppRouter = typeof appRouter;

const edgeContext = createGuestIngressContext({
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  opsSecret: env.NOTIFY_OPS_SERVICE_SECRET,
  supportSecret: env.NOTIFY_SUPPORT_SERVICE_SECRET,
  ...(s2s.serviceVerifier && s2s.s2sMode ? { s2s: { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } } : {}),
});

const app = Fastify({
  logger: { level: env.LOG_LEVEL, serializers: { req: loggedRequest, err: logged.err } },
  logController: quietFastifyLogController(LogController),
  maxParamLength: 5_000,
});
retainRawBody(app);

const { subscriptions, pending } = await subscribeNotificationEvents(bus, notify, { reconAlertFeed });
reconAlertFeedAttached = !pending.some((p) => p.durable.startsWith('notify-recon-alert-'));

const health = () => ({
  service: env.SERVICE_NAME,
  fanoutEnabled: env.NOTIFY_FANOUT_ENABLED,
  venueIncident: loadVenueIncident(),
});
const ready = () => ({
  fanoutEnabled: env.NOTIFY_FANOUT_ENABLED,
  outOfAppEnabled: env.NOTIFY_OUT_OF_APP_ENABLED,
  venueIncident: loadVenueIncident(),
  channels: channels.status(),
  guestNotifications: {
    ingressConfigured: Boolean(env.NOTIFY_OPS_SERVICE_SECRET),
    gatewayConfigured: channels.get('email').unavailableReason === null,
    deliveryEvidence: 'gateway_acceptance_only',
  },
  consumers: subscriptions.length,
  pendingConsumers: pending,
  undeclaredPendingConsumers: pending.filter((c) => c.socket === null).length,
  deliveryReap: { lastRetired: lastReapRetired, lastAt: lastReapAt },
  alerts: {
    ...alerts.evaluationStatus(),
    venue: alerts.venueEvaluationStatus(),
    unpublishedKinds: UNPUBLISHED_ALERT_KINDS,
    unpublishedCode: ALERT_KIND_UNPUBLISHED,
    sweep: { lastAt: lastAlertSweepAt, ...(lastAlertSweep ?? { markets: 0, fired: 0, held: 0, refused: 0, refusals: {} }) },
  },
  telegram: { on: telegramDesk.on, sweep: { passes: telegramSweepPasses, lastAt: lastTelegramSweepAt } },
});
registerPublicReadApi(app, { notices, health, ready });

registerWaysGone(app, {
  sql,
  targets,
  liveSignIns,
  chats: () => telegramDesk.on,
  auth: { legacySecret: process.env.INTERNAL_SERVICE_SECRET, verifier: s2s.serviceVerifier, mode: s2s.s2sMode },
  readSecret: env.NOTIFY_WAYS_READ_SECRET,
});
registerTestAgeDoor(app, {
  open: testAgeDoorOpen(process.env),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined,
  subjects: { 'telegram-link-code': ageTelegramLinkCode(sql) },
  installRawBody: false,
});

app.post('/telegram/webhook', async (request, reply) => {
  if (!telegramDesk.on) return reply.code(404).send({ code: telegramDesk.offReason });
  if (!webhookSecretMatches(env.NOTIFY_TELEGRAM_WEBHOOK_SECRET, request.headers['x-telegram-bot-api-secret-token']))
    return reply.code(401).send({ code: 'notify.telegram_webhook_unauthenticated' });
  try {
    await telegramDesk.handleUpdate(request.body);
  } catch (err) {
    app.log.error({ err }, 'svc-notify telegram update failed — the chat got no answer');
  }
  return reply.code(200).send({ ok: true });
});

await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req }) => edgeContext(req),
  } satisfies FastifyTRPCPluginOptions<NotifyRouter>['trpcOptions'],
});

const reaper = setInterval(() => {
  void deliveries
    .reapExhausted(maxAttempts)
    .then((retired) => {
      lastReapRetired = retired;
      lastReapAt = new Date().toISOString();
      if (retired > 0) {
        app.log.info(
          { retired, maxAttempts },
          'svc-notify retired delivery rows that had run out of attempts — they now read as abandoned rather than pending',
        );
      }
    })
    .catch((err) => {
      app.log.error({ err }, 'svc-notify delivery sweep failed — finished rows may still read as pending until the next tick');
    });
}, DELIVERY_REAP_INTERVAL_MS);
reaper.unref();

const alertSweepRecorder = {
  onComplete(report: AlertSweepReport) {
    lastAlertSweep = report;
    lastAlertSweepAt = new Date().toISOString();
    if (report.fired > 0) {
      app.log.info({ ...report }, 'svc-notify alert sweep fired price watches into the notification fan-out');
    }
  },
  onError(err: unknown) {
    app.log.error({ err }, 'svc-notify alert sweep failed — active price watches were not evaluated on this tick');
  },
};

const alertSweepOnce = serialSweep(() => runAlertSweepPass(alerts, alertSweepRecorder, watchRules));
void alertSweepOnce();

const alertSweep = setInterval(() => {
  void alertSweepOnce();
}, ALERT_SWEEP_INTERVAL_MS);
alertSweep.unref();

// Beside the prices and never in their way: reading candles takes longer than reading one price.
const watchSweepOnce = serialSweep(async () => {
  try {
    const looked = await alerts.evaluateDueWatches();
    if (looked.fired > 0) app.log.info({ ...looked }, 'svc-notify watches rang');
  } catch (err) {
    app.log.error({ err }, 'svc-notify watch sweep failed — studies, lines and funding were not looked at on this tick');
  }
});
const watchSweep = setInterval(() => void watchSweepOnce(), ALERT_SWEEP_INTERVAL_MS);
watchSweep.unref();

const scanLookOnce = serialSweep(async () => {
  try {
    const looked = await scans.look();
    if (looked.told > 0) app.log.info({ ...looked }, 'svc-notify told of new matches of a scan');
  } catch (err) {
    app.log.error({ err }, 'svc-notify scan look failed — watched scans wait for the next one');
  }
});
const scanLook = setInterval(() => void scanLookOnce(), SCAN_LOOK_EVERY_MS);
scanLook.unref();

const postWebhook = httpPostWebhook(webhookPolicy);
let webhookTickRunning = false;
const alertWebhookWorker = setInterval(() => {
  if (webhookTickRunning) return;
  webhookTickRunning = true;
  void runWebhookTick(alertWebhooks, postWebhook, webhookPolicy)
    .catch((err) => app.log.error({ err }, 'svc-notify alert webhook tick failed — due webhooks wait for the next tick'))
    .finally(() => {
      webhookTickRunning = false;
    });
}, ALERT_WEBHOOK_TICK_MS);
alertWebhookWorker.unref();

const maintenanceSweep = setInterval(() => {
  void maintenance.sweep().catch((err) => {
    app.log.error({ err }, 'svc-notify maintenance reminder sweep failed — due reminders wait for the next tick');
  });
}, MAINTENANCE_SWEEP_INTERVAL_MS);
maintenanceSweep.unref();

let telegramSweepRunning = false;
const telegramSweep = setInterval(() => {
  if (telegramSweepRunning || !telegramDesk.on) return;
  telegramSweepRunning = true;
  void telegramDesk
    .sweep()
    .then(() => {
      telegramSweepPasses += 1;
      lastTelegramSweepAt = new Date().toISOString();
    })
    .catch((err) => app.log.error({ err }, 'svc-notify telegram desk sweep failed — alerts wait for the next tick'))
    .finally(() => {
      telegramSweepRunning = false;
    });
}, TELEGRAM_SWEEP_INTERVAL_MS);
telegramSweep.unref();

const telegramEnds = new AbortController();
if (ourTelegramBot && telegramDesk.on && !env.NOTIFY_TELEGRAM_WEBHOOK_SECRET)
  void hearTelegram(ourTelegramBot, (update) => telegramDesk.handleUpdate(update), {
    signal: telegramEnds.signal,
    failed: (err) => app.log.error({ err }, 'svc-notify could not hear Telegram — who writes to the bot waits for the next try'),
  });

const channelProbe = setInterval(() => {
  void channels.probeAll().catch(() => undefined);
}, 30_000);
channelProbe.unref();

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });

app.log.info(
  {
    port: env.HTTP_PORT,
    fanoutEnabled: env.NOTIFY_FANOUT_ENABLED,
    outOfAppEnabled: env.NOTIFY_OUT_OF_APP_ENABLED,
    channels: channels.status(),
    consumers: subscriptions.length,
    trpc: true,
  },
  'svc-notify ready',
);

for (const consumer of pending) {
  if (consumer.socket !== null) {
    app.log.info(
      { subject: consumer.subject, durable: consumer.durable, socket: consumer.socket },
      'svc-notify consumer parked on a declared socket — its publisher does not exist yet, that is recorded in the event catalog with a reason, and the consumer attaches on the first boot after one appears',
    );
    continue;
  }
  app.log.error(
    { subject: consumer.subject, durable: consumer.durable, reason: consumer.reason },
    'svc-notify consumer cannot attach and NOTHING DECLARES WHY — notifications for this subject are dark. Wire its publisher, or record it in WIRING_SOCKETS with a reason',
  );
}

for (const channel of channels.status()) {
  if (channel.available) continue;
  if (channel.reason === 'channel.unprobed') {
    app.log.info(
      { channel: channel.channel, reason: channel.reason, configured: channel.configured },
      'svc-notify channel configured, unprobed — URL+token set; this process has not POSTed',
    );
    continue;
  }
  app.log.warn(
    { channel: channel.channel, reason: channel.reason, requires: channel.requires },
    'svc-notify channel unavailable — it will refuse every message and record the refusal',
  );
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      clearInterval(reaper);
      clearInterval(channelProbe);
      clearInterval(alertSweep);
      clearInterval(watchSweep);
      clearInterval(alertWebhookWorker);
      telegramEnds.abort();
      for (const sub of subscriptions) await sub.unsubscribe().catch(() => undefined);
      await closeWhenAnswered(app);
      await bus.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
