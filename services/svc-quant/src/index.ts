import Fastify from 'fastify';
import postgres from 'postgres';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { edgeTrustFromEnv } from '@intafaced/config';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { missingLake } from './backtest/lake.js';
import {
  missingFees,
  missingHistory,
  missingMarginRules,
  missingVenuePrices,
  tradeFeePort,
  tradeHistoryPort,
  tradeMarginRulesPort,
  tradeVenuePricePort,
} from './engine/ports.js';
import { openSharedQuantSql, QUANT_PG_IDLE_TIMEOUT_SECONDS, type QuantDbEnv } from './db-open.js';
import { openDisclosureRepository } from './disclosure/open.js';
import { openTemplateRepository } from './templates/open.js';
import { env } from './env.js';
import { quantReadyHonesty } from './ready-honesty.js';
import { createQuantRouter } from './router.js';
import { idempotencyKeyHeaderOf, openKeyIdempotencyRepository, refuseKeyCall } from './key-api/key-api.js';
import { openRunRepository } from './runs/open.js';
import { openStrategyRepository } from './studio/open.js';
import { openQuota } from './quota/open.js';
import { JetStreamEventBus } from '@intafaced/events';
import { openNotifyRepository } from './notify/open.js';
import { openRiskRepository } from './risk/open.js';
import { openTeamRepository } from './team/open.js';
import { openLibraryRepository } from './library/open.js';
import { parseLicences, parseRealismChecklist } from './library/service.js';
import { sweepFillAlerts } from './notify/sweep.js';
import { openLifecycleRepository } from './lifecycle/open.js';
import { openApprovalRepository } from './approval/repository.js';
import { capturePass, createMemoryLakeStore, createPostgresLakeStore, type LakeSettings } from './lake/lake.js';
import { parseQuotaSeed } from './quota/quota.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { registerTestAgeDoor, testAgeDoorOpen } from '@intafaced/service-kit';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

const testAgeDoor = testAgeDoorOpen(process.env);
const isolateWired = true;
const lake = missingLake();
const history = env.TRADE_URL ? tradeHistoryPort({ tradeUrl: env.TRADE_URL, now: () => Date.now() }) : missingHistory();
const fees = env.TRADE_URL ? tradeFeePort({ tradeUrl: env.TRADE_URL }) : missingFees();
const venuePrices = env.TRADE_URL ? tradeVenuePricePort({ tradeUrl: env.TRADE_URL, now: () => Date.now() }) : missingVenuePrices();
const marginRules = env.TRADE_URL ? tradeMarginRulesPort({ tradeUrl: env.TRADE_URL }) : missingMarginRules();
const venueVaultSet = env.QUANT_VENUE_VAULT !== undefined;
const sharedSql = openSharedQuantSql({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
const dbEnv: QuantDbEnv = { DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX, sharedSql };
const quota = openQuota(dbEnv, {
  defaultProfile: env.QUANT_DEFAULT_QUOTA_PROFILE ?? null,
  seed: parseQuotaSeed(env.QUANT_TEST_QUOTA_SEED),
});
const strategies = openStrategyRepository(dbEnv, quota.gate);
const keyIdempotency = openKeyIdempotencyRepository(dbEnv, (url, max) =>
  postgres(url, { max, idle_timeout: QUANT_PG_IDLE_TIMEOUT_SECONDS, onnotice: () => undefined }),
);
const runs = openRunRepository(dbEnv, quota.gate);
const disclosure = openDisclosureRepository(dbEnv);
const templates = openTemplateRepository(dbEnv);
const lifecycle = openLifecycleRepository(dbEnv);
const notify = openNotifyRepository(dbEnv);
const risk = openRiskRepository(dbEnv);
const team = openTeamRepository(dbEnv, quota.gate);
const library = openLibraryRepository(dbEnv);
const approvals = openApprovalRepository(dbEnv);
const lakeSettings: LakeSettings = {
  symbols: (env.QUANT_LAKE_SYMBOLS ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0),
  captureSeconds: env.QUANT_LAKE_CAPTURE_SECONDS === undefined ? null : Number(env.QUANT_LAKE_CAPTURE_SECONDS),
  retentionDays: env.QUANT_LAKE_RETENTION_DAYS === undefined ? null : Number(env.QUANT_LAKE_RETENTION_DAYS),
};
const lakeSql = sharedSql ?? null;
const lakeStore = lakeSql ? createPostgresLakeStore(lakeSql) : createMemoryLakeStore();

export const appRouter = createQuantRouter({
  wired: isolateWired,
  venueVaultSet,
  paperFeeBps: env.QUANT_PAPER_FEE_BPS ?? null,
  limits: { maxOps: env.SANDBOX_MAX_OPS, maxSource: env.SANDBOX_MAX_SOURCE },
  lake,
  history,
  fees,
  venuePrices,
  judgement: {
    criteria: {
      minTrades: env.QUANT_OOS_MIN_TRADES ?? null,
      minReturnPercent: env.QUANT_OOS_MIN_RETURN_PERCENT ?? null,
      maxDrawdownPercent: env.QUANT_OOS_MAX_DRAWDOWN_PERCENT ?? null,
      maxShortfallPercent: env.QUANT_OOS_MAX_SHORTFALL_PERCENT ?? null,
    },
    holdoutStart: env.QUANT_HOLDOUT_START ?? null,
    checks: {
      maxSampleGapPercent: env.QUANT_CHECK_MAX_SAMPLE_GAP_PERCENT ?? null,
      maxVariants: env.QUANT_CHECK_MAX_VARIANTS ?? null,
      maxOffsetShiftPercent: env.QUANT_CHECK_MAX_OFFSET_SHIFT_PERCENT ?? null,
    },
    account: { marginCallPercent: env.QUANT_ACCOUNT_MARGIN_CALL_PERCENT ?? null, venue: marginRules },
  },
  strategies: strategies.repository,
  runs: runs.repository,
  keyIdempotency: keyIdempotency.repository,
  disclosure: disclosure.repository,
  templates: templates.repository,
  quota: quota.repository,
  notify: notify.repository,
  risk: risk.repository,
  team: team.repository,
  library: {
    repository: library.repository,
    licences: parseLicences(env.QUANT_LIBRARY_LICENCES),
    checklist: parseRealismChecklist(env.QUANT_REALISM_CHECKLIST),
  },
  editLockSeconds: env.QUANT_EDIT_LOCK_SECONDS === undefined ? null : Number(env.QUANT_EDIT_LOCK_SECONDS),
  lifecycle: lifecycle.repository,
  approvals: approvals.repository,
  monteCarlo: {
    runs: env.QUANT_MONTECARLO_RUNS === undefined ? null : Number(env.QUANT_MONTECARLO_RUNS),
    minTrades: env.QUANT_MONTECARLO_MIN_TRADES === undefined ? null : Number(env.QUANT_MONTECARLO_MIN_TRADES),
  },
  dataLake: { store: lakeStore, settings: lakeSettings },
  releaseNoteMax: env.QUANT_RELEASE_NOTE_MAX === undefined ? null : Number(env.QUANT_RELEASE_NOTE_MAX),
});
export type AppRouter = typeof appRouter;

const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000 });

const edgeContext = createEdgeContext({ secret: env.EDGE_PRINCIPAL_SECRET, ...edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });

const ready = quantReadyHonesty({ isolateWired, lakeWired: lake.wired, venueVaultSet });

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
app.get('/ready', async () => ready);

await app.register(async (scope) => {
  registerTestAgeDoor(scope, {
    open: testAgeDoor,
    internalSecret: testAgeDoor ? process.env.INTERNAL_SERVICE_SECRET?.trim() || undefined : undefined,
    subjects: team.testAge,
  });
});

await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req, info }) => {
      const ctx = edgeContext(req);
      refuseKeyCall(
        ctx.principal,
        info.calls.map((call) => call.path),
      );
      return { ...ctx, idempotencyKeyHeader: idempotencyKeyHeaderOf(req.headers) };
    },
  } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
});

let wakeFillSweep: () => void = () => undefined;
app.addHook('onResponse', (req, _reply, done) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') wakeFillSweep();
  done();
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info(
  { port: env.HTTP_PORT, isolate: ready.isolate, lake: ready.lake, refuse: ready.refuse, venueVault: venueVaultSet },
  'svc-quant ready',
);

let bus: JetStreamEventBus | null = null;
let connecting: Promise<JetStreamEventBus | null> | null = null;
const connectBus = (): Promise<JetStreamEventBus | null> => {
  if (bus) return Promise.resolve(bus);
  connecting ??= JetStreamEventBus.connect({
    servers: env.NATS_URL,
    producer: env.SERVICE_NAME,
    streamPrefix: env.NATS_STREAM_PREFIX,
    ownedStreams: ['quant'],
  })
    .then((connected) => (bus = connected))
    .catch((err: unknown) => {
      app.log.warn({ err }, 'svc-quant: event bus unreachable, fill alerts wait for the next sweep');
      return null;
    })
    .finally(() => {
      connecting = null;
    });
  return connecting;
};

const FILL_SWEEP_MS = 15_000;
const FILL_SWEEP_MAX_IDLE_MS = 60_000;
let fillSweepStopped = false;
let fillSweepTimer: NodeJS.Timeout | null = null;
let fillSweepCurrentMs = FILL_SWEEP_MS;
let fillSweepIdleStreak = 0;
let fillSweepWakeQueued = false;
let sweeping: Promise<unknown> | null = null;

const scheduleFillSweep = (delayMs: number) => {
  if (fillSweepStopped) return;
  if (fillSweepTimer) clearTimeout(fillSweepTimer);
  fillSweepTimer = setTimeout(runFillSweep, delayMs);
  fillSweepTimer.unref();
};

const runFillSweep = () => {
  fillSweepTimer = null;
  if (fillSweepStopped || sweeping) return;
  if (!env.DATABASE_URL) {
    scheduleFillSweep(FILL_SWEEP_MAX_IDLE_MS);
    return;
  }
  fillSweepWakeQueued = false;
  sweeping = (async () => {
    const ended = await runs.repository.endLost().catch((err: unknown) => {
      app.log.warn({ err }, 'svc-quant: ending cut-off runs failed; the next sweep tries again');
      return -1;
    });
    const published = await sweepFillAlerts({
      notify: notify.repository,
      runs: runs.repository,
      strategies: strategies.repository,
      prices: venuePrices,
      fees,
      sink: async () => {
        const connected = await connectBus();
        if (!connected) return null;
        return async (fill) => {
          await connected.publish('quantOrderFilled', fill, { idempotencyKey: fill.eventId });
        };
      },
      log: (message, err) => app.log.warn({ err }, message),
    }).catch((err: unknown) => {
      app.log.warn({ err }, 'svc-quant: fill alert sweep failed; the next sweep tries again');
      return -1;
    });
    if (ended !== 0 || published !== 0 || fillSweepWakeQueued) {
      fillSweepIdleStreak = 0;
      fillSweepCurrentMs = FILL_SWEEP_MS;
    } else {
      fillSweepIdleStreak += 1;
      fillSweepCurrentMs = fillSweepIdleStreak >= 2 ? Math.min(fillSweepCurrentMs * 2, FILL_SWEEP_MAX_IDLE_MS) : FILL_SWEEP_MS;
    }
  })().finally(() => {
    sweeping = null;
    if (!fillSweepStopped) scheduleFillSweep(fillSweepWakeQueued ? 0 : fillSweepCurrentMs);
  });
};

scheduleFillSweep(FILL_SWEEP_MS);
wakeFillSweep = () => {
  if (fillSweepStopped) return;
  fillSweepIdleStreak = 0;
  const wasBackedOff = fillSweepCurrentMs > FILL_SWEEP_MS;
  fillSweepCurrentMs = FILL_SWEEP_MS;
  if (sweeping) fillSweepWakeQueued = true;
  else if (wasBackedOff) scheduleFillSweep(0);
};

let capturing: Promise<unknown> | null = null;
const lakeTradeUrl = env.TRADE_URL;
const lakeCapture =
  lakeSql && lakeTradeUrl && lakeSettings.symbols.length > 0 && lakeSettings.captureSeconds !== null
    ? setInterval(() => {
        if (capturing) return;
        capturing = capturePass({
          tradeUrl: lakeTradeUrl,
          settings: lakeSettings,
          store: lakeStore,
          now: () => Date.now(),
        })
          .catch((err: unknown) => app.log.warn({ err }, 'svc-quant: lake capture pass failed; the next pass tries again'))
          .finally(() => {
            capturing = null;
          });
      }, lakeSettings.captureSeconds * 1000)
    : null;
lakeCapture?.unref();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      fillSweepStopped = true;
      if (fillSweepTimer) clearTimeout(fillSweepTimer);
      if (lakeCapture) clearInterval(lakeCapture);
      await app.close();
      await bus?.close();
      await notify.close();
      await risk.close();
      await team.close();
      await library.close();
      await strategies.close();
      await runs.close();
      await keyIdempotency.close();
      await disclosure.close();
      await templates.close();
      await quota.close();
      await lifecycle.close();
      await approvals.close();
      await lakeSql?.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
