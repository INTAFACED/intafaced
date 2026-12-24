import { createArchiveClient } from './outreach/archive-publication.js';
import Fastify from 'fastify';
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { migrateOutreach } from './db/migrate.js';
import { OutreachCrm } from './outreach/crm.js';
import { OutreachError } from './outreach/config.js';
import { createFounderAuthority, operatorAuthorityFrom } from './outreach/authority.js';
import { assertIntakeProxyTrusted, createClientIpResolver } from './outreach/client-ip.js';
import { SqlConsoleModeStore } from './console-mode/store.js';
import { LedgerReversalDesk } from './ledger-reversals/desk.js';
import { createReversalLedger } from './ledger-reversals/ledger.js';
import { SqlReversalStore } from './ledger-reversals/store.js';
import { SqlPublicSettingsBook } from './outreach/public-settings.js';
import { createOutreachNotificationClient } from './outreach/notification-client.js';
import { OutreachNotificationWorker } from './outreach/notification-worker.js';
import { createPgComplianceStore } from './compliance/store.js';
import { createPgRestoreStore } from './restore-store.js';
import { probeRestoreArchive } from './restore/archive-probe.js';
import { createRestoreDesk } from './restore/desk.js';
import { createPgRestoreRunStore } from './restore/run-store.js';
import { createLedgerFreezeReader } from './restore/platform-halt.js';
import { createWatermarkReader } from './restore/watermark-reader.js';
import { reapplyCompletedErasures } from './outreach/restore-privacy.js';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { buildEdgeContext } from './edge-context.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { env } from './env.js';
import { createOpsRouter, type OpsRouter } from './router.js';
import { createOpsApprovalClient } from './operator-desks.js';
import { OpsError } from './codes.js';
import { homeConfigFromEnv } from './home-config.js';
import { valuationPricesFromEnv } from './valuation-prices.js';
import { createEvaluationFeedClient } from './reconciliation-alerts/feed-client.js';
import { ingestReconciliationEvaluations } from './reconciliation-alerts/ingest.js';
import { ReconciliationAlertStore } from './reconciliation-alerts/store.js';
import { createCorrectiveTxClient } from './reconciliation-alerts/transactions-client.js';
import { relayAlertEvents, subscribeRunFailed } from './reconciliation-alerts/events.js';
import { JetStreamEventBus } from '@intafaced/events';

if (process.env.OPS_OUTREACH_RESTORE_QUARANTINED === '1') throw new Error('ops.crm.restore_quarantined');

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

const archivePublisher = createArchiveClient({
  environment: env.APP_ENV,
  url: env.OPS_ERASURE_ARCHIVE_URL,
  secret: env.OPS_ERASURE_ARCHIVE_SECRET,
  fleetSecrets: [env.INTERNAL_SERVICE_SECRET, env.EDGE_PRINCIPAL_SECRET, env.OPS_NOTIFY_SERVICE_SECRET],
});
let crmSql: ReturnType<typeof postgres> | null = null;
const poolMax = Number(process.env.OPS_DATABASE_POOL_MAX);
if (process.env.DATABASE_URL && Number.isInteger(poolMax) && poolMax > 0) {
  const candidate = postgres(process.env.DATABASE_URL, {
    max: poolMax,
    idle_timeout: 30,
    onnotice: () => undefined,
    connection: { application_name: 'ops', statement_timeout: 15000 },
  });
  try {
    await migrateOutreach(candidate);
    await reapplyCompletedErasures(candidate, archivePublisher);
    crmSql = candidate;
  } catch {
    await candidate.end({ timeout: 1 });
  }
}
let outreachConfiguration: unknown = null;
try {
  outreachConfiguration = JSON.parse(process.env.OPS_OUTREACH_CONFIG ?? 'null');
} catch {}
const s2s = s2sFromEnv(env, 'svc-ops');
const s2sKey = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
const evaluationFeed = createEvaluationFeedClient({
  ledgerUrl: env.LEDGER_URL,
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: s2sKey,
});
const notificationPort = createOutreachNotificationClient({
  notifyUrl: env.NOTIFY_URL,
  secret: env.OPS_NOTIFY_SERVICE_SECRET,
  s2s: s2sKey,
});

const crm = new OutreachCrm(crmSql, outreachConfiguration, undefined, notificationPort, archivePublisher);
const notificationWorker = crmSql ? new OutreachNotificationWorker(crmSql, notificationPort) : null;
const approvalConsumer =
  env.IDENTITY_URL && env.INTERNAL_SERVICE_SECRET
    ? createOpsApprovalClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)
    : undefined;
const reconciliationAlerts = crmSql
  ? new ReconciliationAlertStore(crmSql, {
      repeatSeconds: env.OPS_RECON_ALERT_REPEAT_SECONDS ?? null,
      approvals: approvalConsumer,
      correctiveTx: createCorrectiveTxClient({
        ledgerUrl: env.LEDGER_URL,
        secret: env.INTERNAL_SERVICE_SECRET,
        s2s: s2sKey,
      }),
    })
  : null;
let reconciliationBus: JetStreamEventBus | null = null;
const ledgerReversals = new LedgerReversalDesk({
  store: crmSql ? new SqlReversalStore(crmSql) : undefined,
  ledger: createReversalLedger({ ledgerUrl: env.LEDGER_URL, secret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }),
  approvals: approvalConsumer,
  now: () => new Date(),
  onWorkerError: (requestNo, error) => {
    const code = error instanceof OpsError ? error.code : 'ops.reversal_worker_unavailable';
    app.log.warn({ code, requestNo }, 'Ledger reversal worker skipped one request; it retries on the next tick');
  },
});
const founderAuthority = createFounderAuthority({
  identityUrl: env.IDENTITY_URL,
  serviceSecret: process.env.INTERNAL_SERVICE_SECRET,
  s2s: s2sKey,
});
const operatorAuthority = operatorAuthorityFrom(founderAuthority);
const watermarkReader = createWatermarkReader({
  urls: { ledger: env.LEDGER_URL, identity: env.IDENTITY_URL, bank: env.BANK_URL, pay: env.PAY_URL },
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: s2sKey,
});
const appRouter = createOpsRouter(
  {
    crm,
    ...(crmSql ? { publicSettings: new SqlPublicSettingsBook(crmSql) } : {}),
    authority: founderAuthority,
  },
  {
    restoreArchiveUrl: env.OPS_RESTORE_ARCHIVE_URL,
    restoreArchiveProbe: (url) => probeRestoreArchive(url),
    restoreStamps: crmSql ? createPgRestoreStore(crmSql) : undefined,
    restoreReader: watermarkReader,
    restoreDesk: crmSql
      ? createRestoreDesk({
          store: createPgRestoreRunStore(crmSql),
          stamps: createPgRestoreStore(crmSql),
          reader: watermarkReader,
          halt: createLedgerFreezeReader({ ledgerUrl: env.LEDGER_URL }),
          approvals: approvalConsumer,
          archiveUrl: () => env.OPS_RESTORE_ARCHIVE_URL,
          target: () => env.OPS_RESTORE_TARGET ?? null,
          now: () => new Date().toISOString(),
        })
      : undefined,
    compliance: crmSql ? createPgComplianceStore(crmSql) : undefined,
    consoleMode: crmSql ? new SqlConsoleModeStore(crmSql) : undefined,
    ledgerReversals,
    homeConfig: homeConfigFromEnv(env),
    valuationPrices: valuationPricesFromEnv(env.OPS_VALUATION_TEST_PRICES, {
      APP_ENV: process.env.APP_ENV,
      NODE_ENV: process.env.NODE_ENV,
    }),
    reconciliationAlerts: reconciliationAlerts ?? undefined,
    reconciliationBus: () => (reconciliationBus ? 'attached' : 'detached'),
    approvals: approvalConsumer,
  },
);
const edgeContext = buildEdgeContext(env);

assertIntakeProxyTrusted(process.env.OPS_OUTREACH_CONFIG, process.env.OPS_TRUSTED_PROXY_CIDRS);
const resolveClientIp = createClientIpResolver(process.env.OPS_TRUSTED_PROXY_CIDRS);
const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000, trustProxy: false });

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
app.get('/ready', async () => ({
  ready: true,
  outreach: {
    storage: crmSql ? 'configured' : 'unavailable',
    notifications: { ingress: notificationPort.configured ? 'configured' : 'unconfigured', gateway: 'unverified' },
    engagement: { status: 'disabled', reason: 'api_access_unavailable' },
  },
  alerts: {
    storage: crmSql ? 'configured' : 'unavailable',
    reconciliationFeed: reconciliationAlerts ? (evaluationFeed.configured ? 'configured' : 'unconfigured') : 'unavailable',
    events: 'outbox_only',
    reconciliationEvents: !reconciliationAlerts
      ? 'unavailable'
      : reconciliationBus
        ? 'attached'
        : env.NATS_URL
          ? 'detached'
          : 'unconfigured',
  },
}));

await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: async ({ req }) => ({
      ...(await edgeContext(req)),
      operatorAuthority,
      outreachAbuseKey: createHash('sha256')
        .update(resolveClientIp(req.raw.socket.remoteAddress, req.headers['x-intafaced-client-ip']))
        .digest('hex'),
    }),
  } satisfies FastifyTRPCPluginOptions<OpsRouter>['trpcOptions'],
});

let wakeOpsTimers: () => void = () => undefined;
app.addHook('onResponse', (req, _reply, done) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') wakeOpsTimers();
  done();
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT }, 'svc-ops ready');

interface AdaptiveTimerOptions {
  readonly baseMs: number;
  readonly maxIdleMs: number;
  readonly run: () => Promise<boolean>;
  readonly onError: (err: unknown) => void;
}

function startAdaptiveTimer(opts: AdaptiveTimerOptions): { wake: () => void; stop: () => void; pending: () => Promise<void> | null } {
  const { baseMs, maxIdleMs, run, onError } = opts;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let inFlight: Promise<void> | null = null;
  let currentMs = baseMs;
  let idleStreak = 0;
  let wakeQueued = false;

  const schedule = (delayMs: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, delayMs);
    timer.unref();
  };

  const tick = () => {
    timer = null;
    if (stopped || inFlight) return;
    wakeQueued = false;
    inFlight = run()
      .then(
        (didWork) => {
          if (didWork || wakeQueued) {
            idleStreak = 0;
            currentMs = baseMs;
          } else {
            idleStreak += 1;
            currentMs = idleStreak >= 2 ? Math.min(currentMs * 2, maxIdleMs) : baseMs;
          }
        },
        (err: unknown) => {
          onError(err);
          idleStreak = 0;
          currentMs = baseMs;
        },
      )
      .finally(() => {
        inFlight = null;
        if (!stopped) schedule(wakeQueued ? 0 : currentMs);
      });
  };

  schedule(baseMs);
  return {
    wake() {
      if (stopped || maxIdleMs <= baseMs) return;
      idleStreak = 0;
      const wasBackedOff = currentMs > baseMs;
      currentMs = baseMs;
      if (inFlight) wakeQueued = true;
      else if (wasBackedOff) schedule(0);
    },
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    pending: () => inFlight,
  };
}

const notificationTimer = startAdaptiveTimer({
  baseMs: 1000,
  maxIdleMs: 90_000,
  run: async () => {
    if (!notificationWorker) return false;
    let processed = 0;
    for (let count = 0; count < 5; count++) {
      if (!(await notificationWorker.runOnce())) break;
      processed += 1;
    }
    return processed > 0;
  },
  onError: () => {
    app.log.warn({ code: 'ops.crm.notification_worker_unavailable' }, 'Outreach queue remains pending');
  },
});

const BUS_RETRY_MS = 15_000;
async function attachReconciliationBus(): Promise<void> {
  if (!crmSql || !reconciliationAlerts || !env.NATS_URL) return;
  let connected: JetStreamEventBus | null = null;
  try {
    connected = await JetStreamEventBus.connect({
      servers: env.NATS_URL,
      producer: env.SERVICE_NAME,
      streamPrefix: env.NATS_STREAM_PREFIX,
      ownedStreams: ['core-ops'],
    });
    await subscribeRunFailed({ sql: crmSql, bus: connected, now: () => new Date() });
    reconciliationBus = connected;
  } catch (err) {
    app.log.warn({ err, code: 'ops.reconciliation_bus_unavailable' }, 'svc-ops could not attach to the event bus; trying again');
    await connected?.close().catch(() => undefined);
    setTimeout(() => void attachReconciliationBus(), BUS_RETRY_MS).unref();
  }
}
await attachReconciliationBus();

const relayTimer = startAdaptiveTimer({
  baseMs: 3000,
  maxIdleMs: 90_000,
  run: async () => {
    const bus = reconciliationBus;
    if (!crmSql || !bus) return false;
    return (await relayAlertEvents({ sql: crmSql, bus, now: () => new Date() })) > 0;
  },
  onError: () => {
    app.log.warn({ code: 'ops.reconciliation_relay_unavailable' }, 'Reconciliation alert events stay queued for the next tick');
  },
});

const reconciliationTimer = startAdaptiveTimer({
  baseMs: 5000,
  maxIdleMs: 75_000,
  run: async () => {
    if (!reconciliationAlerts) return false;
    try {
      const taken = await ingestReconciliationEvaluations(reconciliationAlerts, evaluationFeed);
      if (taken > 0) relayTimer.wake();
      return taken > 0;
    } finally {
      if (!evaluationFeed.configured) reconciliationTimer.stop();
    }
  },
  onError: () => {
    app.log.warn({ code: 'ops.reconciliation_feed_unavailable' }, 'Reconciliation alerts will read again on the next tick');
  },
});

let retentionRun: Promise<void> | null = null;
const retentionTimer = setInterval(() => {
  if (!crmSql || retentionRun) return;
  retentionRun = (async () => {
    for (let count = 0; count < 5; count++) if (!(await crm.privacy.runRetentionOnce())) break;
  })()
    .catch((error: unknown) => {
      const code = error instanceof OutreachError ? error.code : 'ops.crm.retention_worker_unavailable';
      app.log.warn({ code }, 'Outreach erasure remains pending; inspect owner recovery status');
    })
    .finally(() => {
      retentionRun = null;
    });
}, 60000);
retentionTimer.unref();

const reversalTimer = startAdaptiveTimer({
  baseMs: 5000,
  maxIdleMs: 90_000,
  run: async () => {
    if (!ledgerReversals.active) return false;
    return (await ledgerReversals.resolve()) > 0;
  },
  onError: (error: unknown) => {
    const code = error instanceof OpsError ? error.code : 'ops.reversal_worker_unavailable';
    app.log.warn({ code }, 'Ledger reversal worker will retry on the next tick');
  },
});

wakeOpsTimers = () => {
  notificationTimer.wake();
  relayTimer.wake();
  reconciliationTimer.wake();
  reversalTimer.wake();
};

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      notificationTimer.stop();
      clearInterval(retentionTimer);
      reconciliationTimer.stop();
      reversalTimer.stop();
      relayTimer.stop();
      await app.close();
      await notificationTimer.pending();
      await retentionRun;
      await reconciliationTimer.pending();
      await reversalTimer.pending();
      await relayTimer.pending();
      await reconciliationBus?.close().catch(() => undefined);
      await crmSql?.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
