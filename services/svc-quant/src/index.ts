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
import { openDisclosureRepository } from './disclosure/open.js';
import { openShareRepository } from './share/open.js';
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
import { forwardedPrincipal, missingAgentPermissionRead, tradeAgentPermissionRead } from './risk/agent-permission.js';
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

/**
 * svc-quant — sandboxed strategy runtime (§29).
 *
 * Paper book — no INTERNAL_SERVICE_SECRET. Saved strategies are keyed by the
 * session account in Postgres when DATABASE_URL and DATABASE_POOL_MAX are set.
 * Otherwise studio and backtest refuse by naming the missing key.
 * That is not a certified non-custodial plane.
 * Isolate is the restricted VM in ./sandbox — user code never reaches Node
 * eval, fetch, or the network. Unwired → named refuse, never a fake PnL.
 */
const testAgeDoor = testAgeDoorOpen(process.env);
const isolateWired = true;
const lake = missingLake();
const history = env.TRADE_URL ? tradeHistoryPort({ tradeUrl: env.TRADE_URL, now: () => Date.now() }) : missingHistory();
const fees = env.TRADE_URL ? tradeFeePort({ tradeUrl: env.TRADE_URL }) : missingFees();
const venuePrices = env.TRADE_URL ? tradeVenuePricePort({ tradeUrl: env.TRADE_URL, now: () => Date.now() }) : missingVenuePrices();
// The agent permission a person's wallet signed for a strategy, read from svc-trade as that person (J-algo-dev-06 #5).
const agentPermissions = env.TRADE_URL ? tradeAgentPermissionRead({ tradeUrl: env.TRADE_URL }) : missingAgentPermissionRead();
const marginRules = env.TRADE_URL ? tradeMarginRulesPort({ tradeUrl: env.TRADE_URL }) : missingMarginRules();
const venueVaultSet = env.QUANT_VENUE_VAULT !== undefined;
// Quotas by plan (AL-limits-01): the gate is checked inside every strategy and run write's own transaction.
const quota = openQuota(
  { DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX },
  { defaultProfile: env.QUANT_DEFAULT_QUOTA_PROFILE ?? null, seed: parseQuotaSeed(env.QUANT_TEST_QUOTA_SEED) },
);
const strategies = openStrategyRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX }, quota.gate);
const keyIdempotency = openKeyIdempotencyRepository(
  { DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX },
  (url, max) => postgres(url, { max, onnotice: () => undefined }),
);
const runs = openRunRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX }, quota.gate);
const disclosure = openDisclosureRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
const templates = openTemplateRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
const lifecycle = openLifecycleRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
const shares = openShareRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
const notify = openNotifyRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
const risk = openRiskRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
// Strategy teams (J-algo-dev-08): a new collaborator counts against the owner's plan inside the insert's transaction.
const team = openTeamRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX }, quota.gate);
const library = openLibraryRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
// The live approval policy and approvals (J-algo-dev-16 #4).
const approvals = openApprovalRepository({ DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX });
// The market data lake (J-algo-dev-16 #2): its own rows in svc-quant's schema, captured from svc-trade's public routes.
const lakeSettings: LakeSettings = {
  symbols: (env.QUANT_LAKE_SYMBOLS ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0),
  captureSeconds: env.QUANT_LAKE_CAPTURE_SECONDS === undefined ? null : Number(env.QUANT_LAKE_CAPTURE_SECONDS),
  retentionDays: env.QUANT_LAKE_RETENTION_DAYS === undefined ? null : Number(env.QUANT_LAKE_RETENTION_DAYS),
};
const lakeSql = env.DATABASE_URL && env.DATABASE_POOL_MAX ? postgres(env.DATABASE_URL, { max: 2, onnotice: () => undefined }) : null;
const lakeStore = lakeSql ? createPostgresLakeStore(lakeSql) : createMemoryLakeStore();

function embedOrigins(raw: string | undefined): readonly string[] | null {
  if (!raw) return null;
  const origins = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return origins.length === 0 ? null : origins;
}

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
  agentPermissions,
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
  share: {
    repository: shares.repository,
    rate: env.QUANT_SHARE_RATE === undefined ? null : Number(env.QUANT_SHARE_RATE),
    windowSec: env.QUANT_SHARE_WINDOW_SEC === undefined ? null : Number(env.QUANT_SHARE_WINDOW_SEC),
    embedOrigins: embedOrigins(env.QUANT_EMBED_ORIGINS),
  },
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
    // A key reaches only the strategy API, each procedure under its scope (J-algo-dev-14); a session is unchanged.
    createContext: ({ req, info }) => {
      const ctx = edgeContext(req);
      refuseKeyCall(
        ctx.principal,
        info.calls.map((call) => call.path),
      );
      return { ...ctx, idempotencyKeyHeader: idempotencyKeyHeaderOf(req.headers), forwarded: forwardedPrincipal(req.headers) };
    },
  } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info(
  { port: env.HTTP_PORT, isolate: ready.isolate, lake: ready.lake, refuse: ready.refuse, venueVault: venueVaultSet },
  'svc-quant ready',
);

/**
 * `ownedStreams: ['quant']`: this process creates `INTAFACED_QUANT`, whose one subject says a paper strategy filled under
 * a fill alert (AL-alerts-01). The bus is connected on first need and again on each sweep until it answers: while it is
 * unreachable nothing is marked announced, so the fills go out once it is back, with no restart.
 */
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

/** How often the server looks for new paper fills under fill alerts: a cadence, not a business value. */
const FILL_SWEEP_MS = 15_000;
let sweeping: Promise<unknown> | null = null;
const fillSweep = setInterval(() => {
  if (sweeping || !env.DATABASE_URL) return;
  sweeping = sweepFillAlerts({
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
  })
    .catch((err: unknown) => app.log.warn({ err }, 'svc-quant: fill alert sweep failed; the next sweep tries again'))
    .finally(() => {
      sweeping = null;
    });
}, FILL_SWEEP_MS);
fillSweep.unref();

// The lake's capture (J-algo-dev-16 #2): one pass per interval while symbols, interval, svc-trade and the store are set.
// A pass that fails stores nothing and the next one tries again; the time it missed reads as a gap.
let capturing: Promise<unknown> | null = null;
const lakeCapture =
  lakeSql && env.TRADE_URL && lakeSettings.symbols.length > 0 && lakeSettings.captureSeconds !== null
    ? setInterval(() => {
        if (capturing) return;
        capturing = capturePass({ tradeUrl: env.TRADE_URL!, settings: lakeSettings, store: lakeStore, now: () => Date.now() })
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
      clearInterval(fillSweep);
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
