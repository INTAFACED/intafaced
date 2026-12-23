import Fastify from 'fastify';
import postgres from 'postgres';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  REGION_FAIL_CLOSED_ENV,
  SANCTIONS_REGIONS_ENV,
  SANCTIONS_SOURCE_ENV,
  SCREENING_FAIL_CLOSED_ENV,
  UNSIGNED_SANCTIONS_ROWS_ENV,
} from '@intafaced/config';
import { createEdgeContext, encodePrincipal, procedureCallers, signPrincipalHeader, type Context } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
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
import { createQuantRouter } from './router.js';
import { idempotencyKeyHeaderOf, openKeyIdempotencyRepository, refuseKeyCall } from './key-api/key-api.js';
import { openRunRepository } from './runs/open.js';
import { openStrategyRepository } from './studio/open.js';
import { openQuota } from './quota/open.js';
import { openNotifyRepository } from './notify/open.js';
import { openRiskRepository } from './risk/open.js';
import { openTeamRepository } from './team/open.js';
import { openLibraryRepository } from './library/open.js';
import { parseLicences, parseRealismChecklist } from './library/service.js';
import { openLifecycleRepository } from './lifecycle/open.js';
import { openApprovalRepository } from './approval/repository.js';
import { createMemoryLakeStore, createPostgresLakeStore, type LakeSettings } from './lake/lake.js';
import { parseQuotaSeed } from './quota/quota.js';

const SECRET = 'a-quant-wire-replay-edge-secret-long-enough';

const USER = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const OPERATOR = '33333333-3333-4333-8333-333333333333';
const MISSING = '77777777-7777-4777-8777-777777777777';
const SESSION = '55555555-5555-4555-8555-555555555555';

const HOUR = 3_600_000;
const T0 = Date.parse('2026-10-20T00:00:00.000Z');
const NOW = T0 + 48 * HOUR;

const SCREENING_ENV: Record<string, string | undefined> = {
  APP_ENV: 'test',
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
  for (const [name, value] of Object.entries(SCREENING_ENV)) vi.stubEnv(name, value);
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is required (database name must end with _test)');
  db = await createTestDatabase({ service: 'quant', url, migrations });
}, 120_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await db?.drop();
}, 30_000);

type QuantEnv = Partial<Record<string, string>>;

const CLOSES = ['100', '100', '100', '110', '120', '130', '115', '100'];
function candleRows(): [number, string, string, string, string, string][] {
  return CLOSES.map((close, i) => {
    const open = i === 0 ? close : CLOSES[i - 1]!;
    const high = Number(open) > Number(close) ? open : close;
    const low = Number(open) < Number(close) ? open : close;
    return [T0 + i * HOUR, open, high, low, close, '1'];
  });
}

async function tradeStub(url: string) {
  const path = url.replace('http://trade.test', '').split('?')[0]!;
  if (path.startsWith('/api/v1/ohlcv/')) return { ok: true, status: 200, json: async () => candleRows() };
  if (path === '/api/v1/fees/published')
    return { ok: true, status: 200, json: async () => ({ version: 'replay:v1', fees: { 'BTC/USDT': { makerBps: 8, takerBps: 10 } } }) };
  if (path === '/api/v1/venue/spot-candles')
    return {
      ok: true,
      status: 200,
      json: async () => ({
        symbol: 'BTC-USDC',
        test: true,
        value: candleRows().map(([at, open, high, low, close, volume]) => ({
          openAt: new Date(at).toISOString(),
          openPrice: open,
          highPrice: high,
          lowPrice: low,
          closePrice: close,
          baseVolume: volume,
        })),
      }),
    };
  if (path === '/api/v1/venue/margin-rules')
    return {
      ok: true,
      status: 200,
      json: async () => ({ symbol: 'BTC-PERP', maxLeverageBps: 50_000, maintenanceRate: '0.05', test: true }),
    };
  return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
}

type Closer = () => Promise<unknown>;

function build(env: QuantEnv, clock: (() => number) | undefined): { router: ReturnType<typeof createQuantRouter>; closers: Closer[] } {
  const dbEnv = { DATABASE_URL: env.DATABASE_URL, DATABASE_POOL_MAX: env.DATABASE_POOL_MAX };
  const now = clock ?? (() => Date.parse('2026-06-01T00:00:00.000Z'));
  const lake = missingLake();
  const history = env.TRADE_URL ? tradeHistoryPort({ tradeUrl: env.TRADE_URL, now, fetch: tradeStub as never }) : missingHistory();
  const fees = env.TRADE_URL ? tradeFeePort({ tradeUrl: env.TRADE_URL, fetch: tradeStub as never }) : missingFees();
  const marginRules = env.TRADE_URL ? tradeMarginRulesPort({ tradeUrl: env.TRADE_URL, fetch: tradeStub as never }) : missingMarginRules();
  const venuePrices = env.TRADE_URL
    ? tradeVenuePricePort({ tradeUrl: env.TRADE_URL, now, fetch: tradeStub as never })
    : missingVenuePrices();
  const quota = openQuota(dbEnv, {
    defaultProfile: env.QUANT_DEFAULT_QUOTA_PROFILE ?? null,
    seed: parseQuotaSeed(env.QUANT_TEST_QUOTA_SEED),
  });
  const strategies = openStrategyRepository(dbEnv, quota.gate);
  const keyIdempotency = openKeyIdempotencyRepository(dbEnv, (url, max) => postgres(url, { max, onnotice: () => undefined }));
  const runs = openRunRepository(dbEnv, quota.gate);
  const disclosure = openDisclosureRepository(dbEnv);
  const templates = openTemplateRepository(dbEnv);
  const lifecycle = openLifecycleRepository(dbEnv);
  const shares = openShareRepository(dbEnv);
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
  const lakeSql = env.DATABASE_URL && env.DATABASE_POOL_MAX ? postgres(env.DATABASE_URL, { max: 2, onnotice: () => undefined }) : null;
  const lakeStore = lakeSql ? createPostgresLakeStore(lakeSql) : createMemoryLakeStore();
  const origins = (env.QUANT_EMBED_ORIGINS ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const num = (name: string) => (env[name] === undefined ? null : Number(env[name]));
  const router = createQuantRouter({
    wired: true,
    venueVaultSet: env.QUANT_VENUE_VAULT !== undefined,
    paperFeeBps: env.QUANT_PAPER_FEE_BPS ?? null,
    limits: {
      maxOps: env.SANDBOX_MAX_OPS === undefined ? undefined : Number(env.SANDBOX_MAX_OPS),
      maxSource: env.SANDBOX_MAX_SOURCE === undefined ? undefined : Number(env.SANDBOX_MAX_SOURCE),
    },
    lake,
    history,
    fees,
    venuePrices,
    ...(clock ? { now: clock } : {}),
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
    editLockSeconds: num('QUANT_EDIT_LOCK_SECONDS'),
    lifecycle: lifecycle.repository,
    approvals: approvals.repository,
    monteCarlo: { runs: num('QUANT_MONTECARLO_RUNS'), minTrades: num('QUANT_MONTECARLO_MIN_TRADES') },
    dataLake: { store: lakeStore, settings: lakeSettings },
    releaseNoteMax: num('QUANT_RELEASE_NOTE_MAX'),
    share: {
      repository: shares.repository,
      rate: num('QUANT_SHARE_RATE'),
      windowSec: num('QUANT_SHARE_WINDOW_SEC'),
      embedOrigins: origins.length === 0 ? null : origins,
    },
  });
  const closers: Closer[] = [
    notify.close,
    risk.close,
    team.close,
    library.close,
    strategies.close,
    runs.close,
    keyIdempotency.close,
    disclosure.close,
    templates.close,
    quota.close,
    lifecycle.close,
    approvals.close,
    shares.close,
    async () => lakeSql?.end({ timeout: 5 }),
  ];
  return { router, closers };
}

function setEnv(url: string): QuantEnv {
  return {
    DATABASE_URL: url,
    DATABASE_POOL_MAX: '2',
    TRADE_URL: 'http://trade.test',
    SANDBOX_MAX_OPS: '50000',
    SANDBOX_MAX_SOURCE: '8000',
    QUANT_PAPER_FEE_BPS: '10',
    QUANT_VENUE_VAULT: 'replay-vault',
    QUANT_DEFAULT_QUOTA_PROFILE: 'TEST plan',
    QUANT_TEST_QUOTA_SEED: JSON.stringify({
      profile: 'TEST plan',
      limits: {
        strategies: '50',
        versions: '50',
        concurrent_runs: '5',
        paper_runs: '5',
        runs: '200',
        log_lines: '1000',
        storage: '10000000',
        collaborators: '5',
        notifications: '20',
      },
      sandbox: { wall_clock_ms: '5000', memory_bytes: '1000000', output_bytes: '1000000' },
    }),
    QUANT_OOS_MIN_TRADES: '1',
    QUANT_OOS_MIN_RETURN_PERCENT: '0',
    QUANT_OOS_MAX_DRAWDOWN_PERCENT: '50',
    QUANT_OOS_MAX_SHORTFALL_PERCENT: '50',
    QUANT_HOLDOUT_START: '2026-10-20T04:00:00.000Z',
    QUANT_CHECK_MAX_SAMPLE_GAP_PERCENT: '10',
    QUANT_CHECK_MAX_VARIANTS: '10',
    QUANT_CHECK_MAX_OFFSET_SHIFT_PERCENT: '10',
    QUANT_ACCOUNT_MARGIN_CALL_PERCENT: '100',
    QUANT_LIBRARY_LICENCES: 'MIT|All rights reserved',
    QUANT_REALISM_CHECKLIST: JSON.stringify({ version: 'TEST v1', items: ['costs included', 'no look-ahead'] }),
    QUANT_EDIT_LOCK_SECONDS: '300',
    QUANT_MONTECARLO_RUNS: '20',
    QUANT_MONTECARLO_MIN_TRADES: '1',
    QUANT_LAKE_SYMBOLS: 'BTC/USDT',
    QUANT_LAKE_CAPTURE_SECONDS: '60',
    QUANT_LAKE_RETENTION_DAYS: '30',
    QUANT_RELEASE_NOTE_MAX: '200',
    QUANT_SHARE_RATE: '100',
    QUANT_SHARE_WINDOW_SEC: '60',
    QUANT_EMBED_ORIGINS: 'https://embed.test',
  };
}

interface Seed {
  strategyId: string;
  runId: string;
  listingId: string;
}

type Built = { router: ReturnType<typeof createQuantRouter>; seed: Seed; closers: Closer[] };

const RULES = {
  symbol: 'BTC/USDT',
  barSize: '1h',
  signal: { kind: 'ma_cross', average: 'sma', fast: '1', slow: '2' },
  sizing: { kind: 'quantity', value: '1' },
  exit: { stopLossPercent: '', takeProfitPercent: '' },
} as const;

const saveInput = (client: string) => ({
  name: 'Replay cross',
  blocks: [],
  modules: RULES,
  risk: { maxDrawdown: '500', maxNotional: '10000', kill: '100' },
  cash: '1000',
  environment: 'paper',
  clientStrategyId: client,
  idempotencyKey: `studio.save:${client}`,
});

const backtestInput = (strategyId: string) => ({
  strategyId,
  strategyVersion: 1,
  cash: '1000',
  from: new Date(T0).toISOString(),
  to: new Date(T0 + CLOSES.length * HOUR).toISOString(),
  fillTiming: 'next_open',
  costs: { feeRole: 'taker', slippageBps: '0', delayBars: '0' },
});

const TEMPLATE_RULES = { ...RULES, signal: { ...RULES.signal, fast: '', slow: '' }, sizing: { kind: 'quantity', value: '' } } as const;

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });

function quantContext({ req, info }: { req: unknown; info: { calls: ReadonlyArray<{ path: string }> } }) {
  const ctx = edgeContext(req as never);
  refuseKeyCall(
    ctx.principal,
    info.calls.map((call) => call.path),
  );
  return { ...ctx, idempotencyKeyHeader: idempotencyKeyHeaderOf((req as { headers: Record<string, string> }).headers) };
}

async function blank(): Promise<Built> {
  const { router, closers } = build({}, undefined);
  return { router, seed: { strategyId: MISSING, runId: MISSING, listingId: MISSING }, closers };
}

async function set(): Promise<Built> {
  const { router, closers } = build(setEnv(db!.url), () => NOW);
  const caller = router.createCaller(
    quantContext({
      req: { headers: { 'x-intafaced-region': 'DE', ...headers(CALLERS.find((c) => c.name === 'signed')!) }, id: 'replay-seed' },
      info: { calls: [] },
    }) as never,
  );
  const strategy = await caller.studio.save(saveInput('replay-seed'));
  const run = await caller.backtest.start(backtestInput(strategy.id));
  const listing = await caller.library.publish({
    strategyId: strategy.id,
    strategyVersion: 1,
    title: 'Replay seed',
    description: 'The seeded listing',
    tags: ['trend'],
    visibility: 'open',
    licence: 'MIT',
    checklistVersion: 'TEST v1',
    checklistAccepted: true,
  });
  return { router, seed: { strategyId: strategy.id, runId: run.runId, listingId: listing.listingId }, closers };
}

const SETUPS: ReadonlyArray<[string, () => Promise<Built>]> = [
  ['blank', blank],
  ['set', set],
];

async function serve(router: Built['router']) {
  const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'replay-request' });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router, createContext: quantContext as never },
  });
  return app;
}

type Call = { path: string; kind: 'query' | 'mutation'; own: Array<[string, unknown]> };

function calls(seed: Seed): Call[] {
  const s = seed.strategyId;
  const r = seed.runId;
  const l = seed.listingId;
  const q = (path: string, ...own: Array<[string, unknown]>): Call => ({ path, kind: 'query', own });
  const m = (path: string, ...own: Array<[string, unknown]>): Call => ({ path, kind: 'mutation', own });
  return [
    q('health', ['valid', undefined]),
    q('sandbox.capabilities', ['valid', undefined]),
    q('quickStart', ['valid', {}], ['other-account', { accountId: MISSING }]),
    q('quota.get', ['valid', {}]),
    q('limits.get', ['valid', {}]),
    q('tier.list', ['valid', {}]),
    q('backtest.accountRules', ['valid', { symbol: 'BTC/USDT' }]),
    q('backtest.fee', ['valid', { symbol: 'BTC/USDT' }], ['unknown-symbol', { symbol: 'NOPE/USDT' }]),
    q('ops.criteria.get', ['valid', undefined]),
    m(
      'ops.criteria.set',
      ['valid', { name: 'oos.minTrades', value: '2', reason: 'replay', idempotencyKey: 'crit-1' }],
      ['bad-value', { name: 'gate.paperMinutes', value: 'soon', reason: 'replay', idempotencyKey: 'crit-2' }],
      ['paper-minutes', { name: 'gate.paperMinutes', value: '1', reason: 'replay', idempotencyKey: 'crit-4' }],
      ['gate-drawdown', { name: 'gate.maxDrawdownPercent', value: '50', reason: 'replay', idempotencyKey: 'crit-5' }],
      ['queue-page', { name: 'library.queuePageSize', value: '10', reason: 'replay', idempotencyKey: 'crit-6' }],
      ['blank-reason', { name: 'live.enabled', value: null, reason: '', idempotencyKey: 'crit-3' }],
    ),
    m('ops.disclosure.publish', ['valid', { text: 'TEST disclosure text', reason: 'replay', idempotencyKey: 'disc-1' }]),
    q('ops.disclosure.counts', ['valid', undefined]),
    m(
      'ops.lake.capture',
      ['valid', { symbol: 'BTC/USDT', capturing: false, reason: 'replay', idempotencyKey: 'lake-1' }],
      ['unknown', { symbol: 'NOPE', capturing: true, reason: 'replay', idempotencyKey: 'lake-2' }],
    ),
    m(
      'ops.template.publish',
      [
        'valid',
        {
          id: 'replay-template',
          name: 'Replay template',
          description: 'A cross',
          rules: TEMPLATE_RULES,
          releaseNote: 'first',
          reason: 'replay',
          idempotencyKey: 'tpl-1',
        },
      ],
      [
        'numbers-set',
        { id: 'replay-numbers', name: 'x', description: 'x', rules: RULES, releaseNote: 'x', reason: 'x', idempotencyKey: 'tpl-3' },
      ],
      [
        'bad-id',
        { id: 'NOPE', name: 'x', description: 'x', rules: TEMPLATE_RULES, releaseNote: 'x', reason: 'x', idempotencyKey: 'tpl-2' },
      ],
    ),
    m(
      'ops.template.listing',
      ['valid', { id: 'replay-template', listed: true, reason: 'replay', idempotencyKey: 'tpl-list-1' }],
      ['unknown', { id: 'no-such', listed: true, reason: 'replay', idempotencyKey: 'tpl-list-2' }],
    ),
    m(
      'sandbox.run',
      [
        'valid',
        { language: 'javascript', source: 'oms.buy("BTC-USD", "0.01");', cash: '10000', environment: 'paper', idempotencyKey: 'sbx-1' },
      ],
      ['no-environment', { language: 'javascript', source: 'console.log(1);', cash: '10000', idempotencyKey: 'sbx-2' }],
      ['no-cash', { language: 'javascript', source: 'console.log(1);', environment: 'paper', idempotencyKey: 'sbx-3' }],
      ['escape', { language: 'javascript', source: 'process.exit(1)', cash: '10000', environment: 'paper', idempotencyKey: 'sbx-4' }],
      [
        'as-live',
        {
          language: 'javascript',
          source: 'console.log(1);',
          cash: '10000',
          environment: 'paper',
          presentedAs: 'live',
          idempotencyKey: 'sbx-5',
        },
      ],
      ['python', { language: 'python', source: 'print(1)', cash: '10000', environment: 'paper', idempotencyKey: 'sbx-6' }],
    ),
    m(
      'studio.save',
      ['valid', saveInput('replay-call')],
      ['no-client-id', { ...saveInput('replay-x'), clientStrategyId: undefined }],
      ['no-key', { ...saveInput('replay-y'), idempotencyKey: undefined }],
      ['no-risk', { ...saveInput('replay-z'), risk: {} }],
      ['bad-qty', { ...saveInput('replay-q'), modules: null, blocks: [{ side: 'buy', symbol: 'BTC/USDT', qty: 'one' }] }],
    ),
    q('studio.compile', ['valid', { modules: RULES }], ['blank-fast', { modules: { ...RULES, signal: { ...RULES.signal, fast: '' } } }]),
    q('studio.list', ['valid', { limit: 10 }], ['no-limit', {}], ['bad-cursor', { limit: 10, cursor: 'nope' }]),
    q('studio.get', ['valid', { id: s }], ['unknown', { id: MISSING }]),
    q('studio.diff', ['valid', { id: s, from: 1, to: 1 }], ['unknown-version', { id: s, from: 1, to: 9 }]),
    m(
      'studio.update',
      ['valid', { ...saveInput('replay-seed'), id: s, idempotencyKey: 'studio.update:1', releaseNote: 'tighter risk' }],
      ['long-note', { ...saveInput('replay-seed'), id: s, idempotencyKey: 'studio.update:2', releaseNote: 'x'.repeat(201) }],
      ['unknown', { ...saveInput('replay-seed'), id: MISSING, idempotencyKey: 'studio.update:3' }],
    ),
    m(
      'studio.organise',
      ['valid', { id: s, name: 'Renamed', folder: 'Replay', idempotencyKey: 'org-1' }],
      ['bad-name', { id: s, name: 7, idempotencyKey: 'org-2' }],
    ),
    m(
      'studio.run',
      ['valid', { id: s, environment: 'paper', idempotencyKey: 'run-1' }],
      ['no-environment', { id: s, idempotencyKey: 'run-2' }],
    ),
    m(
      'studio.clone',
      ['valid', { id: s, name: 'Copy', clientStrategyId: 'replay-clone', idempotencyKey: 'clone-1' }],
      ['unknown', { id: MISSING, name: 'Copy', clientStrategyId: 'replay-clone-2', idempotencyKey: 'clone-2' }],
    ),
    q('studio.operatorList', ['valid', { limit: 10 }], ['no-limit', {}]),
    m(
      'backtest.start',
      ['valid', backtestInput(s)],
      ['blank-cash', { ...backtestInput(s), cash: '' }],
      ['open-window', { ...backtestInput(s), to: new Date(NOW + HOUR).toISOString() }],
      ['bad-day', { ...backtestInput(s), from: '2026-09-31T00:00Z' }],
      ['split', { ...backtestInput(s), split: { preset: '70/30' }, enforceHoldout: true }],
      ['margin', { ...backtestInput(s), simulatedAccount: { leverage: '2' } }],
    ),
    m(
      'backtest.run',
      [
        'valid',
        {
          strategyId: s,
          symbol: 'BTC/USDT',
          walkForward: {
            inSampleFrom: new Date(T0).toISOString(),
            inSampleTo: new Date(T0 + 4 * HOUR).toISOString(),
            outOfSampleFrom: new Date(T0 + 4 * HOUR).toISOString(),
            outOfSampleTo: new Date(T0 + 8 * HOUR).toISOString(),
          },
          environment: 'backtest',
          idempotencyKey: 'bt-1',
        },
      ],
      ['no-window', { strategyId: s, symbol: 'BTC/USDT', environment: 'backtest', idempotencyKey: 'bt-3' }],
      ['no-walk-forward', { strategyId: s, symbol: 'BTC/USDT', walkForward: null, environment: 'backtest', idempotencyKey: 'bt-2' }],
    ),
    q(
      'backtest.history',
      ['valid', { limit: 10 }],
      ['by-strategy', { limit: 10, strategyId: s }],
      ['bad-cursor', { limit: 10, cursor: 'nope' }],
    ),
    q('backtest.get', ['valid', { runId: r }], ['unknown', { runId: MISSING }]),
    q('backtest.result', ['valid', { runId: r }], ['unknown', { runId: MISSING }]),
    q('backtest.report', ['valid', { runId: r }], ['unknown', { runId: MISSING }]),
    q('backtest.monteCarlo', ['valid', { runId: r, seed: 7 }], ['unknown', { runId: MISSING, seed: 7 }]),
    m(
      'backtest.rename',
      ['valid', { runId: r, label: 'Replay label' }],
      ['unknown', { runId: MISSING, label: 'x' }],
      ['long', { runId: r, label: 'x'.repeat(200) }],
    ),
    m(
      'marketplace.claim',
      ['valid', { runId: r, environment: 'backtest', idempotencyKey: 'claim-1' }],
      ['as-live', { runId: r, presentedAs: 'live', idempotencyKey: 'claim-2' }],
    ),
    q('result.share.get', ['valid', { runId: r }], ['unknown', { runId: MISSING }]),
    m(
      'result.share.create',
      ['valid', { runId: r, seq: 0 }],
      ['stale-seq', { runId: r, seq: 5 }],
      ['no-seq', { runId: r }],
      ['unknown', { runId: MISSING, seq: 0 }],
    ),
    m('result.share.embed', ['valid', { runId: r, token: 'nope' }], ['no-token', { runId: r }]),
    q('result.share.public', ['valid', { token: 'nope' }], ['blank', { token: '' }]),
    m('result.share.revoke', ['valid', { runId: r }], ['unknown', { runId: MISSING }]),
    m(
      'paper.start',
      [
        'valid',
        {
          strategyId: s,
          strategyVersion: 1,
          cash: '1000',
          holdings: [],
          feed: 'own_venue',
          costs: { feeRole: 'taker', slippageBps: '0', delayBars: '0' },
          ordinal: 1,
        },
      ],
      [
        'blank-cash',
        {
          strategyId: s,
          strategyVersion: 1,
          cash: '',
          holdings: [],
          feed: 'own_venue',
          costs: { feeRole: 'taker', slippageBps: '0', delayBars: '0' },
          ordinal: 2,
        },
      ],
      [
        'unknown',
        {
          strategyId: MISSING,
          strategyVersion: 1,
          cash: '1000',
          holdings: [],
          feed: 'own_venue',
          costs: { feeRole: 'taker', slippageBps: '0', delayBars: '0' },
          ordinal: 3,
        },
      ],
    ),
    q('paper.list', ['valid', { strategyId: s, limit: 10 }], ['no-limit', { strategyId: s }]),
    q('paper.get', ['valid', { runId: MISSING }]),
    m('paper.stop', ['valid', { runId: MISSING }]),
    q('notify.get', ['valid', { strategyId: s }], ['unknown', { strategyId: MISSING }]),
    m('notify.set', ['valid', { strategyId: s, channels: ['inapp'] }], ['bad-channel', { strategyId: s, channels: ['pigeon'] }]),
    q('alert.list', ['valid', { strategyId: s }]),
    m(
      'alert.create',
      ['valid', { strategyId: s, strategyVersion: 1, template: 'Filled {side} {qty}', ordinal: 1 }],
      ['blank-template', { strategyId: s, strategyVersion: 1, template: '', ordinal: 2 }],
    ),
    q('risk.get', ['valid', { strategyId: s }], ['unknown', { strategyId: MISSING }]),
    m(
      'risk.set',
      [
        'valid',
        {
          strategyId: s,
          caps: { depositPercent: '50', maxPositionNotional: '1000', maxDailyLoss: '100', equityFloor: '500' },
          floorPolicy: 'reduce_only',
        },
      ],
      [
        'blank-cap',
        {
          strategyId: s,
          caps: { depositPercent: '', maxPositionNotional: '1000', maxDailyLoss: '100', equityFloor: '500' },
          floorPolicy: 'reduce_only',
        },
      ],
      [
        'bad-policy',
        {
          strategyId: s,
          caps: { depositPercent: '50', maxPositionNotional: '1000', maxDailyLoss: '100', equityFloor: '500' },
          floorPolicy: 'shrug',
        },
      ],
    ),
    m('risk.trading', ['valid', { strategyId: s, on: false }], ['unknown', { strategyId: MISSING, on: true }]),
    q('team.get', ['valid', { strategyId: s }]),
    q('team.shared', ['valid', {}]),
    m(
      'team.set',
      ['valid', { strategyId: s, memberId: MEMBER, role: 'edit', liveControl: false }],
      ['self', { strategyId: s, memberId: USER, role: 'view', liveControl: false }],
    ),
    m('team.grant', ['valid', { strategyId: s, seconds: 600, seq: 1 }], ['negative', { strategyId: s, seconds: -1, seq: 2 }]),
    m('team.lock', ['valid', { strategyId: s }], ['unknown', { strategyId: MISSING }]),
    q('team.open', ['valid', { strategyId: s }]),
    m(
      'team.save',
      ['valid', { strategyId: s, baseVersion: 1, name: 'Team edit', releaseNote: 'by the team' }],
      ['stale', { strategyId: s, baseVersion: 9, name: 'Team edit' }],
    ),
    m('team.unlock', ['valid', { strategyId: s }]),
    q('team.paperRuns', ['valid', { strategyId: s }]),
    m(
      'team.order',
      ['valid', { strategyId: s, runId: MISSING, side: 'buy', size: '1' }],
      ['bad-size', { strategyId: s, runId: MISSING, side: 'buy', size: '-1' }],
    ),
    m('team.stop', ['valid', { strategyId: s, runId: MISSING }]),
    m('team.remove', ['valid', { strategyId: s, memberId: MEMBER }], ['unknown', { strategyId: s, memberId: MISSING }]),
    q('lifecycle.get', ['valid', { strategyId: s, strategyVersion: 1 }], ['unknown', { strategyId: MISSING, strategyVersion: 1 }]),
    m(
      'lifecycle.promote',
      ['valid', { strategyId: s, strategyVersion: 1, seq: 1 }],
      ['unknown', { strategyId: MISSING, strategyVersion: 1, seq: 2 }],
    ),
    q('approval.policy.get', ['valid', {}]),
    m(
      'approval.policy.set',
      ['valid', { required: true, idempotencyKey: 'policy-1' }],
      ['blank-key', { required: false, idempotencyKey: '' }],
    ),
    m('approval.request', ['valid', { strategyId: s, strategyVersion: 1 }], ['unknown', { strategyId: MISSING, strategyVersion: 1 }]),
    q('approval.get', ['valid', { strategyId: s }]),
    m(
      'approval.decide',
      ['valid', { strategyId: s, approvalId: 'appr-1', decision: 'approved', reason: 'fine' }],
      ['bad-decision', { strategyId: s, approvalId: 'appr-1', decision: 'maybe', reason: 'x' }],
    ),
    q('live.check', ['valid', { strategyId: s, strategyVersion: 1 }], ['unknown', { strategyId: MISSING, strategyVersion: 1 }]),
    m(
      'live.deploy',
      ['valid', { strategyId: s, strategyVersion: 1, amount: '100' }],
      ['blank-amount', { strategyId: s, strategyVersion: 1, amount: '' }],
    ),
    q('library.options', ['valid', {}]),
    q(
      'library.check',
      [
        'valid',
        {
          strategyId: s,
          strategyVersion: 2,
          title: 'Replay cross',
          description: 'A cross',
          tags: ['trend'],
          visibility: 'open',
          licence: 'MIT',
        },
      ],
      [
        'bad-licence',
        {
          strategyId: s,
          strategyVersion: 2,
          title: 'Replay cross',
          description: 'A cross',
          tags: ['trend'],
          visibility: 'open',
          licence: 'GPL',
        },
      ],
    ),
    m(
      'library.publish',
      [
        'valid',
        {
          strategyId: s,
          strategyVersion: 2,
          title: 'Replay cross',
          description: 'A cross',
          tags: ['trend'],
          visibility: 'open',
          licence: 'MIT',
          checklistVersion: 'TEST v1',
          checklistAccepted: true,
        },
      ],
      [
        'unaccepted',
        {
          strategyId: s,
          strategyVersion: 2,
          title: 'Replay cross',
          description: 'A cross',
          tags: ['trend'],
          visibility: 'open',
          licence: 'MIT',
          checklistVersion: 'TEST v1',
          checklistAccepted: false,
        },
      ],
    ),
    q('library.mine', ['valid', {}]),
    q('library.browse', ['valid', { limit: 10 }], ['by-tag', { limit: 10, tag: 'trend' }], ['bad-cursor', { limit: 10, cursor: 'nope' }]),
    q('library.get', ['valid', { listingId: l }], ['unknown', { listingId: MISSING }]),
    q('library.preview', ['valid', { listingId: l }], ['unknown', { listingId: MISSING }]),
    m('library.clone', ['valid', { listingId: l }], ['unknown', { listingId: MISSING }]),
    m('library.request', ['valid', { listingId: l, seq: 0 }], ['unknown', { listingId: MISSING, seq: 0 }]),
    m('library.grant', ['valid', { listingId: l, userId: MEMBER, seq: 0 }], ['unknown', { listingId: MISSING, userId: MEMBER, seq: 0 }]),
    m('library.revoke', ['valid', { listingId: l, userId: MEMBER, seq: 0 }], ['unknown', { listingId: MISSING, userId: MEMBER, seq: 0 }]),
    m('library.review', ['valid', { listingId: l, text: 'Good' }], ['unknown', { listingId: MISSING, text: 'Good' }]),
    q('library.lineage', ['valid', { strategyId: s }]),
    q('template.list', ['valid', { limit: 10 }], ['no-limit', {}]),
    q('template.get', ['valid', { id: 'replay-template' }], ['bad-id', { id: 'NOPE' }]),
    q('disclosure.current', ['valid', undefined]),
    q('disclosure.status', ['valid', { strategyId: s, strategyVersion: 1 }]),
    m('disclosure.accept', ['valid', { strategyId: s, strategyVersion: 1, disclosureVersion: 1 }]),
    q('lake.catalogue', ['valid', {}], ['by-symbol', { symbol: 'BTC/USDT', kind: 'tick' }]),
    m('preview.act', ['valid', { room: 'editor', action: 'compile' }], ['bad-room', { room: 'kitchen', action: 'start' }]),
    q('ops.quota.profile', ['valid', { profile: 'TEST plan' }], ['unknown', { profile: 'No plan' }]),
    m(
      'ops.quota.set',
      ['valid', { profile: 'TEST plan', resource: 'runs', limit: '300', reason: 'replay', idempotencyKey: 'q-set-1' }],
      ['blank-reason', { profile: 'TEST plan', resource: 'runs', limit: '300', reason: '', idempotencyKey: 'q-set-2' }],
    ),
    m(
      'ops.quota.sandbox',
      ['valid', { profile: 'TEST plan', limit: 'wall_clock_ms', value: '5000', reason: 'replay', idempotencyKey: 'q-sbx-1' }],
      ['bad-value', { profile: 'TEST plan', limit: 'memory_bytes', value: 'lots', reason: 'replay', idempotencyKey: 'q-sbx-2' }],
    ),
    m(
      'ops.quota.tier',
      [
        'valid',
        {
          profile: 'TEST plan',
          dataFreshnessSeconds: '60',
          priorityClass: '1',
          published: true,
          reason: 'replay',
          idempotencyKey: 'q-tier-1',
        },
      ],
      [
        'unset',
        {
          profile: 'TEST plan',
          dataFreshnessSeconds: null,
          priorityClass: null,
          published: true,
          reason: 'replay',
          idempotencyKey: 'q-tier-2',
        },
      ],
    ),
    m(
      'ops.quota.assign',
      ['valid', { accountId: MEMBER, profile: 'TEST plan', reason: 'replay', idempotencyKey: 'q-assign-1' }],
      ['unknown', { accountId: MEMBER, profile: 'No plan', reason: 'replay', idempotencyKey: 'q-assign-2' }],
    ),
    m('ops.sandbox.corpus', ['valid', { profile: 'TEST plan' }]),
    q('ops.runCounts', ['valid', { from: '2026-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' }], ['unset', {}]),
    q(
      'ops.runs',
      ['valid', { from: '2026-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z', limit: 10 }],
      ['no-limit', { from: '2026-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' }],
      ['big-limit', { from: null, to: null, limit: 100_000 }],
    ),
    q('ops.strategy.source', ['valid', { strategyId: s, ownerId: USER }], ['unknown', { strategyId: MISSING, ownerId: USER }]),
    q('ops.lifecycle.audit', ['valid', undefined]),
    q('ops.library.queue', ['valid', {}], ['bad-cursor', { cursor: 'nope' }]),
    m(
      'ops.library.hide',
      ['valid', { listingId: l, reason: 'replay', seq: 0 }],
      ['unknown', { listingId: MISSING, reason: 'replay', seq: 0 }],
    ),
    m(
      'ops.library.unhide',
      ['valid', { listingId: l, reason: 'replay', seq: 1 }],
      ['unknown', { listingId: MISSING, reason: 'replay', seq: 0 }],
    ),
    m(
      'ops.library.remove',
      ['valid', { listingId: l, reason: 'replay', seq: 2 }],
      ['unknown', { listingId: MISSING, reason: 'replay', seq: 0 }],
    ),
    m(
      'ops.library.dispute.open',
      ['valid', { listingId: l, reason: 'replay', ticketRef: 'T-1', seq: 0 }],
      ['unknown', { listingId: MISSING, reason: 'replay', ticketRef: 'T-2', seq: 0 }],
    ),
    m('ops.library.dispute.resolve', ['valid', { disputeId: MISSING, reason: 'replay' }]),
    m('studio.delete', ['valid', { id: s, idempotencyKey: 'del-1' }], ['unknown', { id: MISSING, idempotencyKey: 'del-2' }]),
    q('studio.listDeleted', ['valid', { limit: 10 }], ['no-limit', {}]),
    m('studio.restore', ['valid', { id: s, idempotencyKey: 'restore-1' }], ['unknown', { id: MISSING, idempotencyKey: 'restore-2' }]),
  ];
}

type Principal = NonNullable<Context['principal']>;
type Scope = Principal['scopes'][number];
type How = 'signed' | 'forged' | 'none';
interface Caller {
  readonly name: string;
  readonly user: string;
  readonly scopes: Scope[];
  readonly tier: Principal['tier'];
  readonly mfa: boolean;
  readonly region: string;
  readonly how: How;
  readonly kid?: string;
}

const CUSTOMER: Scope[] = ['trade:read', 'trade:write'];
const OPS: Scope[] = ['admin:read', 'admin:write'];
const CALLERS: readonly Caller[] = [
  { name: 'anon', user: USER, scopes: [], tier: 'none', mfa: false, region: 'DE', how: 'none' },
  { name: 'signed', user: USER, scopes: CUSTOMER, tier: 'basic', mfa: false, region: 'DE', how: 'signed' },
  { name: 'signed-US', user: USER, scopes: CUSTOMER, tier: 'basic', mfa: false, region: 'US', how: 'signed' },
  { name: 'signed-KP', user: USER, scopes: CUSTOMER, tier: 'basic', mfa: false, region: 'KP', how: 'signed' },
  { name: 'tier-none', user: USER, scopes: CUSTOMER, tier: 'none', mfa: false, region: 'DE', how: 'signed' },
  { name: 'member', user: MEMBER, scopes: CUSTOMER, tier: 'basic', mfa: false, region: 'DE', how: 'signed' },
  { name: 'key', user: USER, scopes: ['quant:read' as Scope], tier: 'basic', mfa: false, region: 'DE', how: 'signed', kid: 'replay-key' },
  { name: 'ops', user: OPERATOR, scopes: OPS, tier: 'none', mfa: true, region: 'DE', how: 'signed' },
  { name: 'forged', user: OPERATOR, scopes: OPS, tier: 'none', mfa: true, region: 'DE', how: 'forged' },
];
const GENERIC_CALLERS = new Set(['signed', 'ops']);

function headers(caller: Caller): Record<string, string> {
  if (caller.how === 'none') return { 'x-intafaced-region': caller.region };
  const principal = {
    sub: caller.user,
    userId: caller.user,
    sid: SESSION,
    scopes: caller.scopes,
    tier: caller.tier,
    mfa: caller.mfa,
    ...(caller.kid ? { kid: caller.kid } : {}),
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    ...(caller.how === 'signed' ? { 'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, caller.region) } : {}),
    'x-intafaced-region': caller.region,
  };
}

const EXPECTED_CALLER_GROUPS: ReadonlyArray<[Record<string, unknown>, readonly string[]]> = [
  [
    { caller: 'jurisdiction', type: 'query' },
    [
      'alert.list',
      'approval.get',
      'approval.policy.get',
      'backtest.accountRules',
      'backtest.fee',
      'backtest.get',
      'backtest.history',
      'backtest.monteCarlo',
      'backtest.report',
      'backtest.result',
      'disclosure.current',
      'disclosure.status',
      'lake.catalogue',
      'library.browse',
      'library.check',
      'library.get',
      'library.lineage',
      'library.mine',
      'library.options',
      'library.preview',
      'lifecycle.get',
      'limits.get',
      'live.check',
      'notify.get',
      'paper.get',
      'paper.list',
      'quickStart',
      'quota.get',
      'result.share.get',
      'result.share.public',
      'risk.get',
      'sandbox.capabilities',
      'studio.compile',
      'studio.diff',
      'studio.get',
      'studio.list',
      'studio.listDeleted',
      'studio.operatorList',
      'team.get',
      'team.open',
      'team.paperRuns',
      'team.shared',
      'template.get',
      'template.list',
      'tier.list',
    ],
  ],
  [
    { caller: 'jurisdiction', type: 'mutation' },
    [
      'alert.create',
      'approval.decide',
      'approval.policy.set',
      'approval.request',
      'backtest.rename',
      'backtest.run',
      'backtest.start',
      'disclosure.accept',
      'library.clone',
      'library.grant',
      'library.publish',
      'library.request',
      'library.review',
      'library.revoke',
      'lifecycle.promote',
      'live.deploy',
      'marketplace.claim',
      'notify.set',
      'paper.start',
      'paper.stop',
      'result.share.create',
      'result.share.embed',
      'result.share.revoke',
      'risk.set',
      'risk.trading',
      'sandbox.run',
      'studio.clone',
      'studio.delete',
      'studio.organise',
      'studio.restore',
      'studio.run',
      'studio.save',
      'studio.update',
      'team.grant',
      'team.lock',
      'team.order',
      'team.remove',
      'team.save',
      'team.set',
      'team.stop',
      'team.unlock',
    ],
  ],
  [
    { caller: 'scope', type: 'mutation' },
    [
      'ops.criteria.set',
      'ops.disclosure.publish',
      'ops.lake.capture',
      'ops.library.dispute.open',
      'ops.library.dispute.resolve',
      'ops.library.hide',
      'ops.library.remove',
      'ops.library.unhide',
      'ops.quota.assign',
      'ops.quota.sandbox',
      'ops.quota.set',
      'ops.quota.tier',
      'ops.sandbox.corpus',
      'ops.template.listing',
      'ops.template.publish',
    ],
  ],
  [
    { caller: 'scope', type: 'query' },
    [
      'ops.criteria.get',
      'ops.disclosure.counts',
      'ops.library.queue',
      'ops.lifecycle.audit',
      'ops.quota.profile',
      'ops.runCounts',
      'ops.runs',
      'ops.strategy.source',
    ],
  ],
  [{ caller: 'public', type: 'query' }, ['health']],
  [{ type: 'mutation' }, ['preview.act']],
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'unknown:ops|unknown:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P1: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P2: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P3: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P4: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'unknown:ops|valid:ops',
  },
  P5: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'valid:member|valid:ops',
  },
  P6: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.run_not_found': 'unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P7: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.listing_not_found': 'unknown:ops',
  },
  P8: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '412:quant.database_url_unset': 'unknown:ops|unknown:signed|valid:key|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P9: {
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)': 'valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:ops|wrong-type:ops',
  },
  P10: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)': 'valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:ops',
  },
  P11: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.listing_not_found': 'unknown:ops|unknown:signed',
  },
  P12: {
    '200:OK': 'valid:ops|wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)': 'valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P13: {
    '200:OK':
      'valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:ops|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P14: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'unknown:ops|valid:ops',
  },
  P15: {
    '400:BAD_REQUEST': 'bad-room:ops|bad-room:signed|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:preview.engine_not_built': 'valid:member|valid:ops|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none',
  },
  P16: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.share_rate_unset': 'unknown:ops|unknown:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P17: {
    '200:OK': 'valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none|wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P18: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.param_unset': 'blank-fast:ops|blank-fast:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P19: {
    '200:OK': 'valid:key|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.run_not_found': 'unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P20: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.params_invalid': 'valid:signed|valid:tier-none',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.listing_not_found': 'unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P21: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)': 'valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P22: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.run_not_found': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P23: {
    '200:OK': 'valid:member',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'valid:ops|valid:signed|valid:tier-none',
  },
  P24: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'blank-template:ops|blank-template:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P25: {
    '400:BAD_REQUEST': 'bad-decision:ops|bad-decision:signed|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P26: {
    '400:BAD_REQUEST': 'blank-key:ops|blank-key:signed|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P27: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.account_rule_unset': 'valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P28: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.cost_unset':
      'unknown-symbol:ops|unknown-symbol:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P29: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '412:quant.database_url_unset':
      'bad-cursor:ops|bad-cursor:signed|by-strategy:ops|by-strategy:signed|valid:key|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P30: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.params_invalid': 'long:ops|long:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'unknown:ops|unknown:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P31: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset':
      'no-walk-forward:ops|no-walk-forward:signed|no-window:ops|no-window:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P32: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '403:scope.denied(quant:run)': 'valid:key',
    '412:quant.database_url_unset':
      'bad-day:ops|bad-day:signed|blank-cash:ops|blank-cash:signed|margin:ops|margin:signed|open-window:ops|open-window:signed|split:ops|split:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P33: {
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none|wrong-type:ops|wrong-type:signed',
  },
  P34: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.lake_store_unset':
      'by-symbol:ops|by-symbol:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P35: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.list_cursor_invalid': 'bad-cursor:ops|bad-cursor:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'by-tag:ops|by-tag:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P36: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.library_licences_unset': 'bad-licence:ops|bad-licence:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P37: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'unaccepted:ops|unaccepted:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P38: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'blank-amount:ops|blank-amount:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P39: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.simulated_as_live': 'as-live:ops|as-live:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P40: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'bad-channel:ops|bad-channel:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P41: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.criteria_reason_unset': 'blank-reason:ops',
    '400:quant.params_invalid': 'bad-value:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'bad-value:signed|blank-reason:signed|gate-drawdown:signed|paper-minutes:signed|queue-page:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'gate-drawdown:ops|paper-minutes:ops|queue-page:ops|valid:ops',
  },
  P42: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.lake_store_unset': 'unknown:ops|valid:ops',
  },
  P43: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'bad-cursor:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'bad-cursor:ops|valid:ops',
  },
  P44: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.params_invalid': 'bad-value:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'bad-value:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:ops',
  },
  P45: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.quota_reason_unset': 'blank-reason:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'blank-reason:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:ops',
  },
  P46: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'unset:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'unset:ops|valid:ops',
  },
  P47: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.ops_runs_from_unset': 'unset:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'unset:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:ops',
  },
  P48: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.ops_runs_limit_unset': 'no-limit:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'big-limit:signed|no-limit:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'big-limit:ops|valid:ops',
  },
  P49: {
    '400:BAD_REQUEST': 'bad-id:ops|wrong-type:ops',
    '400:quant.template_number_set': 'numbers-set:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'bad-id:signed|numbers-set:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:ops',
  },
  P50: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.paper_list_limit_unset': 'no-limit:ops|no-limit:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P51: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset':
      'blank-cash:ops|blank-cash:signed|unknown:ops|unknown:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P52: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'other-account:ops|other-account:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P53: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.share_rate_unset':
      'no-seq:ops|no-seq:signed|stale-seq:ops|stale-seq:signed|unknown:ops|unknown:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P54: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.share_rate_unset':
      'no-token:ops|no-token:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P55: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.share_rate_unset': 'blank:ops|blank:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P56: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset':
      'bad-policy:ops|bad-policy:signed|blank-cap:ops|blank-cap:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P57: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset':
      'as-live:ops|as-live:signed|escape:ops|escape:signed|no-cash:ops|no-cash:signed|no-environment:ops|no-environment:signed|python:ops|python:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P58: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'unknown-version:ops|unknown-version:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P59: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '412:quant.database_url_unset': 'bad-cursor:ops|bad-cursor:signed|valid:key|valid:member|valid:ops|valid:signed|valid:tier-none',
    '412:quant.studio_list_limit_unset': 'no-limit:ops|no-limit:signed',
  },
  P60: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '412:quant.studio_list_limit_unset': 'no-limit:ops|no-limit:signed',
  },
  P61: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:FORBIDDEN': 'no-limit:signed|valid:member|valid:signed|valid:tier-none',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:ops',
    '412:quant.studio_list_limit_unset': 'no-limit:ops',
  },
  P62: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'bad-name:ops|bad-name:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P63: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'no-environment:ops|no-environment:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P64: {
    '400:BAD_REQUEST': 'bad-qty:ops|bad-qty:signed|wrong-type:ops|wrong-type:signed',
    '400:quant.idempotency_key_unset': 'no-key:ops|no-key:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset':
      'no-client-id:ops|no-client-id:signed|no-risk:ops|no-risk:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P65: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset':
      'long-note:ops|long-note:signed|unknown:ops|unknown:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P66: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'negative:ops|negative:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P67: {
    '400:BAD_REQUEST': 'bad-size:ops|bad-size:signed|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P68: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'stale:ops|stale:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P69: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'self:ops|self:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P70: {
    '400:BAD_REQUEST': 'bad-id:ops|bad-id:signed|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P71: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.database_url_unset': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '412:quant.template_list_limit_unset': 'no-limit:ops|no-limit:signed',
  },
  P72: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:alert.template_invalid': 'blank-template:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'blank-template:ops|valid:member|valid:ops',
  },
  P73: {
    '400:BAD_REQUEST': 'bad-decision:ops|bad-decision:signed|wrong-type:ops|wrong-type:signed',
    '400:quant.approval_not_found': 'valid:signed|valid:tier-none',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'valid:member|valid:ops',
  },
  P74: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'blank-key:ops|blank-key:signed|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P75: {
    '200:OK': 'valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P76: {
    '200:OK': 'valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.cost_unset': 'unknown-symbol:ops|unknown-symbol:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P77: {
    '200:OK': 'by-strategy:ops|by-strategy:signed|valid:key|valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.list_cursor_invalid': 'bad-cursor:ops|bad-cursor:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
  },
  P78: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.params_invalid': 'long:ops|long:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.run_not_found': 'unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P79: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.backtest_walk_forward_required': 'no-walk-forward:signed|no-window:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'no-walk-forward:ops|no-window:ops|valid:member|valid:ops',
    '412:quant.backtest_lake_missing': 'valid:signed|valid:tier-none',
  },
  P80: {
    '200:OK': 'margin:signed|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.backtest_window_invalid': 'bad-day:signed|split:signed',
    '400:quant.backtest_window_open': 'open-window:signed',
    '400:quant.cash_unset': 'blank-cash:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '403:scope.denied(quant:run)': 'valid:key',
    '404:quant.studio_not_found': 'bad-day:ops|blank-cash:ops|margin:ops|open-window:ops|split:ops|valid:member|valid:ops',
  },
  P81: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P82: {
    '200:OK': 'by-symbol:ops|by-symbol:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P83: {
    '200:OK': 'by-tag:ops|by-tag:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.list_cursor_invalid': 'bad-cursor:ops|bad-cursor:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P84: {
    '200:OK': 'bad-licence:signed|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'bad-licence:ops|valid:member|valid:ops',
  },
  P85: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'unaccepted:ops|valid:member|valid:ops',
    '412:quant.listing_check_failed': 'unaccepted:signed|valid:signed|valid:tier-none',
  },
  P86: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.params_invalid': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.listing_not_found': 'unknown:ops|unknown:signed',
  },
  P87: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.listing_not_found': 'unknown:ops|unknown:signed',
    '412:quant.review_needs_run': 'valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P88: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'blank-amount:ops|valid:member|valid:ops',
    '412:quant.approval_required': 'blank-amount:signed|valid:signed|valid:tier-none',
  },
  P89: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.simulated_as_live': 'as-live:ops|as-live:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.run_not_found': 'valid:member|valid:ops',
  },
  P90: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.params_invalid': 'bad-channel:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'bad-channel:ops|valid:member|valid:ops',
  },
  P91: {
    '200:OK': 'gate-drawdown:ops|paper-minutes:ops|queue-page:ops|valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.criteria_reason_unset': 'blank-reason:ops',
    '400:quant.params_invalid': 'bad-value:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'bad-value:signed|blank-reason:signed|gate-drawdown:signed|paper-minutes:signed|queue-page:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P92: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.lake_symbol_unknown': 'unknown:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P93: {
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)': 'valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.dispute_not_found': 'valid:ops',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P94: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.list_cursor_invalid': 'bad-cursor:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'bad-cursor:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P95: {
    '200:OK': 'unknown:ops|valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P96: {
    '200:OK': 'unknown:ops|valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P97: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.params_invalid': 'bad-value:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'bad-value:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P98: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.quota_reason_unset': 'blank-reason:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'blank-reason:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P99: {
    '200:OK': 'unset:ops|valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'unset:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P100: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.ops_runs_from_unset': 'unset:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'unset:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P101: {
    '200:OK': 'big-limit:ops|valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '400:quant.ops_runs_limit_unset': 'no-limit:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'big-limit:signed|no-limit:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P102: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:read)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'unknown:ops',
  },
  P103: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'unknown:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.template_not_found': 'unknown:ops',
  },
  P104: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'bad-id:ops|wrong-type:ops',
    '400:quant.template_number_set': 'numbers-set:ops',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:scope.denied(admin:write)':
      'bad-id:signed|numbers-set:signed|valid:member|valid:signed|valid:signed-KP|valid:signed-US|valid:tier-none|wrong-type:signed',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P105: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.paper_list_limit_unset': 'no-limit:ops|no-limit:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P106: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.paper_cash_unset': 'blank-cash:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'blank-cash:ops|unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P107: {
    '200:OK': 'other-account:ops|other-account:signed|valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P108: {
    '200:OK': 'stale-seq:signed|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.share_seq_unset': 'no-seq:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.run_not_found': 'no-seq:ops|stale-seq:ops|unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P109: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.share_token_unset': 'no-token:ops|no-token:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.run_not_found': 'valid:member|valid:ops',
    '404:quant.share_not_found': 'valid:signed|valid:tier-none',
  },
  P110: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.share_not_found': 'blank:ops|blank:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
  },
  P111: {
    '200:OK': 'blank-cap:signed|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.risk_cap_invalid': 'bad-policy:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'bad-policy:ops|blank-cap:ops|valid:member|valid:ops',
  },
  P112: {
    '200:OK': 'python:ops|python:signed|valid:anon|valid:forged|valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.cash_unset': 'no-cash:ops|no-cash:signed',
    '400:quant.environment_required': 'no-environment:ops|no-environment:signed',
    '400:quant.sandbox_escape': 'escape:ops|escape:signed',
    '400:quant.simulated_as_live': 'as-live:ops|as-live:signed',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P113: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'unknown-version:ops|valid:member|valid:ops',
    '404:quant.version_not_found': 'unknown-version:signed',
  },
  P114: {
    '200:OK': 'valid:key|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.studio_not_found': 'unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P115: {
    '200:OK': 'valid:key|valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.list_cursor_invalid': 'bad-cursor:ops|bad-cursor:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '412:quant.studio_list_limit_unset': 'no-limit:ops|no-limit:signed',
  },
  P116: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.studio_list_limit_unset': 'no-limit:ops|no-limit:signed',
  },
  P117: {
    '200:OK': 'valid:ops',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:FORBIDDEN': 'no-limit:signed|valid:member|valid:signed|valid:tier-none',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.studio_list_limit_unset': 'no-limit:ops',
  },
  P118: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.params_invalid': 'bad-name:ops|bad-name:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'valid:member|valid:ops',
  },
  P119: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'no-environment:ops|valid:member|valid:ops',
    '412:quant.signal_rules_sandbox': 'no-environment:signed|valid:signed|valid:tier-none',
  },
  P120: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'bad-qty:ops|bad-qty:signed|wrong-type:ops|wrong-type:signed',
    '400:quant.client_strategy_id_unset': 'no-client-id:ops|no-client-id:signed',
    '400:quant.idempotency_key_unset': 'no-key:ops|no-key:signed',
    '400:quant.studio_risk_block_required': 'no-risk:ops|no-risk:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P121: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.params_invalid': 'long-note:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'long-note:ops|unknown:ops|unknown:signed|valid:member|valid:ops',
  },
  P122: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.grant_invalid': 'negative:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'negative:ops|valid:member|valid:ops',
  },
  P123: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'unknown:ops|unknown:signed|valid:ops',
    '409:quant.edit_locked': 'valid:member',
  },
  P124: {
    '400:BAD_REQUEST': 'bad-size:ops|bad-size:signed|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '403:quant.permission_denied': 'valid:member',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'valid:ops|valid:signed|valid:tier-none',
  },
  P125: {
    '200:OK': 'unknown:signed|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'unknown:ops|valid:member|valid:ops',
  },
  P126: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'stale:ops|stale:signed|valid:ops|valid:signed|valid:tier-none',
    '409:quant.edit_locked': 'valid:member',
  },
  P127: {
    '200:OK': 'valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '400:quant.team_member_invalid': 'self:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'self:ops|valid:member|valid:ops',
  },
  P128: {
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '403:quant.permission_denied': 'valid:member',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'valid:ops|valid:signed|valid:tier-none',
  },
  P129: {
    '200:OK': 'valid:member|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '404:quant.studio_not_found': 'valid:ops',
  },
  P130: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'bad-id:ops|bad-id:signed|wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
  },
  P131: {
    '200:OK': 'valid:member|valid:ops|valid:signed|valid:tier-none',
    '400:BAD_REQUEST': 'wrong-type:ops|wrong-type:signed',
    '401:UNAUTHORIZED': 'valid:anon|valid:forged',
    '403:denied.region_blocked': 'valid:signed-KP|valid:signed-US',
    '404:quant.key_no_such_endpoint': 'valid:key',
    '412:quant.template_list_limit_unset': 'no-limit:ops|no-limit:signed',
  },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'blank approval.request',
    'blank backtest.get',
    'blank backtest.monteCarlo',
    'blank library.clone',
    'blank library.get',
    'blank library.grant',
    'blank library.preview',
    'blank library.request',
    'blank library.review',
    'blank library.revoke',
    'blank lifecycle.get',
    'blank lifecycle.promote',
    'blank live.check',
    'blank notify.get',
    'blank risk.get',
    'blank risk.trading',
    'blank studio.clone',
    'blank studio.delete',
    'blank studio.restore',
    'blank team.lock',
    'blank team.remove',
  ],
  P1: [
    'blank alert.list',
    'blank approval.get',
    'blank approval.policy.get',
    'blank disclosure.accept',
    'blank disclosure.status',
    'blank library.lineage',
    'blank library.mine',
    'blank limits.get',
    'blank paper.get',
    'blank paper.stop',
    'blank quota.get',
    'blank team.get',
    'blank team.open',
    'blank team.paperRuns',
    'blank team.shared',
    'blank team.stop',
    'blank team.unlock',
    'blank tier.list',
  ],
  P2: [
    'set approval.request',
    'set lifecycle.get',
    'set lifecycle.promote',
    'set live.check',
    'set notify.get',
    'set risk.get',
    'set risk.trading',
    'set studio.clone',
    'set studio.delete',
    'set studio.restore',
  ],
  P3: [
    'blank library.options',
    'set approval.policy.get',
    'set library.mine',
    'set library.options',
    'set limits.get',
    'set quota.get',
    'set team.shared',
    'set tier.list',
  ],
  P4: [
    'blank ops.library.dispute.open',
    'blank ops.library.hide',
    'blank ops.library.remove',
    'blank ops.library.unhide',
    'blank ops.quota.assign',
    'blank ops.template.listing',
  ],
  P5: ['set alert.list', 'set approval.get', 'set disclosure.accept', 'set disclosure.status', 'set library.lineage', 'set team.get'],
  P6: ['set backtest.get', 'set backtest.monteCarlo', 'set result.share.get', 'set result.share.revoke'],
  P7: ['set ops.library.dispute.open', 'set ops.library.hide', 'set ops.library.remove', 'set ops.library.unhide'],
  P8: ['blank backtest.report', 'blank backtest.result', 'blank studio.get'],
  P9: ['blank ops.criteria.get', 'blank ops.disclosure.counts', 'blank ops.lifecycle.audit'],
  P10: ['blank ops.disclosure.publish', 'blank ops.library.dispute.resolve', 'blank ops.sandbox.corpus'],
  P11: ['set library.clone', 'set library.get', 'set library.preview'],
  P12: ['set ops.criteria.get', 'set ops.disclosure.counts', 'set ops.lifecycle.audit'],
  P13: ['blank health', 'set health'],
  P14: ['blank ops.quota.profile', 'blank ops.strategy.source'],
  P15: ['blank preview.act', 'set preview.act'],
  P16: ['blank result.share.get', 'blank result.share.revoke'],
  P17: ['blank sandbox.capabilities', 'set sandbox.capabilities'],
  P18: ['blank studio.compile', 'set studio.compile'],
  P19: ['set backtest.report', 'set backtest.result'],
  P20: ['set library.grant', 'set library.revoke'],
  P21: ['set ops.disclosure.publish', 'set ops.sandbox.corpus'],
  P22: ['set paper.get', 'set paper.stop'],
  P23: ['set team.open', 'set team.paperRuns'],
  P24: ['blank alert.create'],
  P25: ['blank approval.decide'],
  P26: ['blank approval.policy.set'],
  P27: ['blank backtest.accountRules'],
  P28: ['blank backtest.fee'],
  P29: ['blank backtest.history'],
  P30: ['blank backtest.rename'],
  P31: ['blank backtest.run'],
  P32: ['blank backtest.start'],
  P33: ['blank disclosure.current'],
  P34: ['blank lake.catalogue'],
  P35: ['blank library.browse'],
  P36: ['blank library.check'],
  P37: ['blank library.publish'],
  P38: ['blank live.deploy'],
  P39: ['blank marketplace.claim'],
  P40: ['blank notify.set'],
  P41: ['blank ops.criteria.set'],
  P42: ['blank ops.lake.capture'],
  P43: ['blank ops.library.queue'],
  P44: ['blank ops.quota.sandbox'],
  P45: ['blank ops.quota.set'],
  P46: ['blank ops.quota.tier'],
  P47: ['blank ops.runCounts'],
  P48: ['blank ops.runs'],
  P49: ['blank ops.template.publish'],
  P50: ['blank paper.list'],
  P51: ['blank paper.start'],
  P52: ['blank quickStart'],
  P53: ['blank result.share.create'],
  P54: ['blank result.share.embed'],
  P55: ['blank result.share.public'],
  P56: ['blank risk.set'],
  P57: ['blank sandbox.run'],
  P58: ['blank studio.diff'],
  P59: ['blank studio.list'],
  P60: ['blank studio.listDeleted'],
  P61: ['blank studio.operatorList'],
  P62: ['blank studio.organise'],
  P63: ['blank studio.run'],
  P64: ['blank studio.save'],
  P65: ['blank studio.update'],
  P66: ['blank team.grant'],
  P67: ['blank team.order'],
  P68: ['blank team.save'],
  P69: ['blank team.set'],
  P70: ['blank template.get'],
  P71: ['blank template.list'],
  P72: ['set alert.create'],
  P73: ['set approval.decide'],
  P74: ['set approval.policy.set'],
  P75: ['set backtest.accountRules'],
  P76: ['set backtest.fee'],
  P77: ['set backtest.history'],
  P78: ['set backtest.rename'],
  P79: ['set backtest.run'],
  P80: ['set backtest.start'],
  P81: ['set disclosure.current'],
  P82: ['set lake.catalogue'],
  P83: ['set library.browse'],
  P84: ['set library.check'],
  P85: ['set library.publish'],
  P86: ['set library.request'],
  P87: ['set library.review'],
  P88: ['set live.deploy'],
  P89: ['set marketplace.claim'],
  P90: ['set notify.set'],
  P91: ['set ops.criteria.set'],
  P92: ['set ops.lake.capture'],
  P93: ['set ops.library.dispute.resolve'],
  P94: ['set ops.library.queue'],
  P95: ['set ops.quota.assign'],
  P96: ['set ops.quota.profile'],
  P97: ['set ops.quota.sandbox'],
  P98: ['set ops.quota.set'],
  P99: ['set ops.quota.tier'],
  P100: ['set ops.runCounts'],
  P101: ['set ops.runs'],
  P102: ['set ops.strategy.source'],
  P103: ['set ops.template.listing'],
  P104: ['set ops.template.publish'],
  P105: ['set paper.list'],
  P106: ['set paper.start'],
  P107: ['set quickStart'],
  P108: ['set result.share.create'],
  P109: ['set result.share.embed'],
  P110: ['set result.share.public'],
  P111: ['set risk.set'],
  P112: ['set sandbox.run'],
  P113: ['set studio.diff'],
  P114: ['set studio.get'],
  P115: ['set studio.list'],
  P116: ['set studio.listDeleted'],
  P117: ['set studio.operatorList'],
  P118: ['set studio.organise'],
  P119: ['set studio.run'],
  P120: ['set studio.save'],
  P121: ['set studio.update'],
  P122: ['set team.grant'],
  P123: ['set team.lock'],
  P124: ['set team.order'],
  P125: ['set team.remove'],
  P126: ['set team.save'],
  P127: ['set team.set'],
  P128: ['set team.stop'],
  P129: ['set team.unlock'],
  P130: ['set template.get'],
  P131: ['set template.list'],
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

async function hit(app: Awaited<ReturnType<typeof serve>>, call: Call, input: unknown, h: Record<string, string>) {
  const url = `/trpc/${call.path}${call.kind === 'query' && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
  return call.kind === 'query'
    ? app.inject({ method: 'GET', url, headers: h })
    : app.inject({
        method: 'POST',
        url,
        headers: { ...h, 'content-type': 'application/json' },
        payload: input === undefined ? '' : JSON.stringify(input),
      });
}

async function replay() {
  const answers: Record<string, Record<string, string>> = {};
  let callers: unknown;
  const genericCallers = CALLERS.filter((c) => GENERIC_CALLERS.has(c.name));
  for (const [setup, make] of SETUPS) {
    const { router, seed, closers } = await make();
    callers ??= procedureCallers(router as never);
    const app = await serve(router);
    try {
      for (const call of calls(seed)) {
        const row: Record<string, string> = {};
        const matrix: Array<[string, unknown, readonly Caller[]]> = [
          ...call.own.map(([name, input]): [string, unknown, readonly Caller[]] => [
            name,
            input,
            name === 'valid' ? CALLERS : genericCallers,
          ]),
          ['wrong-type', 7, genericCallers],
        ];
        for (const [inputName, input, who] of matrix)
          for (const caller of who) {
            const res = await hit(app, call, input, headers(caller));
            row[`${inputName}:${caller.name}`] = sigOf(res.statusCode, res.body);
          }
        answers[`${setup} ${call.path}`] = row;
      }
    } finally {
      await app.close();
      for (const close of closers) await close();
    }
  }
  return { callers, answers };
}

describe('the wire replay: svc-quant enforces every door caller and policy', () => {
  it('every door across blank and set enforces its caller table, scopes, region/sanctions blocks, key isolation, and domain inputs', async () => {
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
