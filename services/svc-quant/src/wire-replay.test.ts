import Fastify from 'fastify';
import postgres from 'postgres';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { createHash } from 'node:crypto';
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
const FIXED_IDS = new Set([USER, MEMBER, OPERATOR, MISSING, SESSION]);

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

function generic(call: Call): Array<[string, unknown]> {
  const valid = call.own[0]![1];
  const isObject = valid !== null && typeof valid === 'object' && !Array.isArray(valid);
  return [
    ['absent', undefined],
    ['null', null],
    ['wrong-type', 7],
    ['empty', {}],
    ['extra-key', isObject ? { ...(valid as object), extra: 1 } : { extra: 1 }],
    ['all-null', isObject ? Object.fromEntries(Object.keys(valid as object).map((k) => [k, null])) : null],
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

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;

function stable(body: string, ids: Map<string, string>): string {
  for (const [, token] of body.matchAll(/"token":"([A-Za-z0-9_-]{20,})"/g))
    if (!ids.has(token!)) ids.set(token!, `<token-${ids.size + 1}>`);
  for (const [token, place] of ids) if (place.startsWith('<token-')) body = body.split(token).join(place);
  // External: `ops.runCounts` lists `byOutcome` in the order Postgres groups the rows, which no ORDER BY fixes
  // (runs/postgres-repository.ts `counts`): the order is not part of main's answer, so it is recorded sorted.
  if (body.includes('"byOutcome":')) {
    const parsed = JSON.parse(body) as { result?: { data?: { byOutcome?: Array<{ outcome: string }> } } };
    parsed.result?.data?.byOutcome?.sort((a, b) => (a.outcome < b.outcome ? -1 : a.outcome > b.outcome ? 1 : 0));
    body = JSON.stringify(parsed);
  }
  return body
    .replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"')
    .replace(/"(nextCursor|cursor)":"(?:[^"\\]|\\.)*"/g, '"$1":"<cursor>"')
    .replace(/"duration":\d+/g, '"duration":"<duration>"')
    .replace(UUID, (id) => {
      if (FIXED_IDS.has(id)) return id;
      if (!ids.has(id)) ids.set(id, `<uuid-${ids.size + 1}>`);
      return ids.get(id)!;
    })
    .replace(ISO_TIME, '<time>');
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

interface Golden {
  readonly callers: unknown;
  readonly answers: Record<string, { status: number; body: string }>;
}

async function replay(): Promise<Golden> {
  const answers: Golden['answers'] = {};
  let callers: unknown;
  const ids = new Map<string, string>();
  for (const [setup, make] of SETUPS) {
    const { router, seed, closers } = await make();
    callers ??= procedureCallers(router as never);
    const app = await serve(router);
    try {
      for (const call of calls(seed)) {
        const matrix: Array<[string, unknown, readonly Caller[]]> = [
          ...call.own.map(([name, input]): [string, unknown, readonly Caller[]] => [name, input, CALLERS]),
          ...generic(call).map(([name, input]): [string, unknown, readonly Caller[]] => [
            name,
            input,
            CALLERS.filter((c) => GENERIC_CALLERS.has(c.name)),
          ]),
        ];
        for (const [inputName, input, who] of matrix)
          for (const caller of who) {
            const res = await hit(app, call, input, headers(caller));
            answers[`${setup} ${call.path} ${inputName} ${caller.name}`] = { status: res.statusCode, body: stable(res.body, ids) };
          }
      }
    } finally {
      await app.close();
      for (const close of closers) await close();
    }
  }
  return { callers, answers };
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

const EXPECTED_CALLERS_SHA256 = '5fded5e65067f48000c88e9b988375d6cb28d24eaf2f6f6536535f877314d320';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  'blank alert.create': '578eb7d2ba80212307afb7c4cdef8eded29f5d51d096f8a7250623ee80e6dbc4',
  'blank alert.list': '7fd43191dfd0f91be7115b5788f75c137b5441f014c7d92518d6216206bed112',
  'blank approval.decide': 'a5ee0f7e6bf10458b5f7b6b44748dd5f28147de199f9cc2f079e474e137927b2',
  'blank approval.get': '54a107b5b2e5f76f28d6e352cf698bd3c0ef376247491ba4c92f0194aca699c2',
  'blank approval.policy.get': '12fa40eba2d1c1498e7c16ef6c2a3e5f2cde3e9faec94b88362d03aaaf21d2a6',
  'blank approval.policy.set': '41c965494fa0d1da6cd4bea033aa204a17b4acdb090a265d26ccba7a70023f67',
  'blank approval.request': 'e59de51ffd58913c6c141433ca3250f9bbae198c779e33d234d7ff27eed9ad85',
  'blank backtest.accountRules': '30bd7838837b72e505000ce93329467de7fd7ca4ff2c060ad22e8c337ea0ea47',
  'blank backtest.fee': '81756b1411f59113d2478384eb91c5dd6a1d36a6d4c03439bd95c335d1a8935b',
  'blank backtest.get': 'f7c70ee178815e9e70584c60836347b53e5eb6ab0d005e25c8a58223c7874083',
  'blank backtest.history': 'f12099b91abac4976da38c90b03c579d493993fda704a9ca494906703773e467',
  'blank backtest.monteCarlo': 'dc4e45588e2427a2e625197f91ae766275f713c2a45a63969f9a5ab9a3d63049',
  'blank backtest.rename': 'e6a473b7b0d045924f74544b752a9e617825a6f429c80d282573f07c50a3cf6f',
  'blank backtest.report': '274c5f00cb1143c44d2b69ea9cac97c612f16436400c2a3f22de5f7f0d5d6f7e',
  'blank backtest.result': 'ebe2cb1d8958347726b8927881732953b5bebc2f4b1cfb57f10b460950f28666',
  'blank backtest.run': '849bfa40b00a184d4135fb6366bc44a83041408404bb36d2b98d4d71d729a1c3',
  'blank backtest.start': '054f55c81d3d221ac644018d2c502ed835e9e5d897ea5d2ec94793baf281d18a',
  'blank disclosure.accept': '08b00be2221f5b4e31d8ea30ffa3e12fb92fb82562d1c94e9e199704dbce17ec',
  'blank disclosure.current': 'eb1e5647c7fed39f2acab6f9e38c83538705223076611aff840d6cdead561c6a',
  'blank disclosure.status': 'b5f5a603a1cdccb3b37cfd316126d202d59f2569bde93582ca42136d0de5a0a2',
  'blank health': '6aa9ebb9cb74e2fe6a7e7e544b76503d4f96b05175c5a3f7b750e7a1e50ab134',
  'blank lake.catalogue': '5a705406c2be380d24b034fd0a6553c946793b64878c7a7740e16c10ce580f64',
  'blank library.browse': '503a3efdfeeca0b62989eb7267ff261224f266dda5bec423b9501d68a867660a',
  'blank library.check': '864aefc012176de8ef4381f56d32172a1948cf02190f07404661f0b2ecc61e27',
  'blank library.clone': 'a83462bab3809247980105b2dc56263a297ca6048b5299e2bf32afcf59b68590',
  'blank library.get': 'e5a7c14be49ae78b87facc404f7a61e67e4e8552026b4746509b7bfc3aa148fa',
  'blank library.grant': 'dfb051ec02fb6498ffbb586c696cd16f3f0607940f6ad828afff9612cd331b77',
  'blank library.lineage': 'fcc5944563d3c3eb352d47cd9e658a33467a988df05d9a7cf4ce9c4ed979b150',
  'blank library.mine': 'f421865c4cff4ad599cebf034c5022b037b09ed22810937088b79c94b1f0cdaf',
  'blank library.options': '070f83c15cedcecee96d7d33e81e135ed94904b6e7455ef780e1645bd4c3b14b',
  'blank library.preview': '49ce05ebcaf680b87289cf3e7836dede53409eeacc5c033ae0a08e38daccaec5',
  'blank library.publish': '5db8a3107b3b270c43c5752795ba6760ba25bb7466e58f65de9d5143f2b3b531',
  'blank library.request': 'e47a1aa7a163210adb392427677aadfbef80c9f802f6f1d43dd2501dd8f40f06',
  'blank library.review': '09326b97a9bd4f4d46c0d04a8be85c65a2f5afaa3a9d71a6e9474b86d352736a',
  'blank library.revoke': '1da8d8cde6c33252800a6a4fc9ac2b1f72c3296d8d08a41065a8aa1bf688fa92',
  'blank lifecycle.get': '7d222247986bba7f156744b2277abb298aa4ccfb2d46bb85be79b99418c3e042',
  'blank lifecycle.promote': '0ce56db4b4b36b200402329e717f4a8513c612e90b7cc475c8921f15c03ba6b4',
  'blank limits.get': '29d9d5f2eaf260a55614d275986a3909ae82012a3a6bf70bc67037d499122f39',
  'blank live.check': '072e52dd1e0ba5625555081784e7d4868f58a8ad336e0cb3429dd6f78bce89ff',
  'blank live.deploy': 'b0ba097c80fe955ce789ab98b11b64b24ea948a3e2b1c2c1a2fdccb636f923e3',
  'blank marketplace.claim': 'fcca92f74a2c079ef412236633958fc1d3042aef49f6fc05f8b0816cee4d8cc2',
  'blank notify.get': '66fc423b965fd3145da99bbb9b7e7042afe130f489d665ed7da69da6e1fdf146',
  'blank notify.set': '665deb71d3249bdc3de9ca39081f94fd9e1231caa13fdb466a7332cc01b46775',
  'blank ops.criteria.get': 'e8e484c70847c3a5821175e883394de281e561636dcc9030fbc6da52564c28d5',
  'blank ops.criteria.set': 'a01c1b805e816333062f14a094e1f11e4d8389b3aab6b1926ef5d8fe8f02b6c3',
  'blank ops.disclosure.counts': 'cdcdfcd8ccac61a5cd6feaca39947d1ce0befb51f54e164d817d7262cc508aa3',
  'blank ops.disclosure.publish': '2b8d4dc42e89afc7a4397fa2507ff544e104c1806c6413ae6b31734017d88632',
  'blank ops.lake.capture': 'e81e6c149f8b92a405986744016ada036dd67d7f2d48418cae35df36cbc22892',
  'blank ops.library.dispute.open': 'e5972282d1ed588b1536044870746092411b39d82db44c49ff9f3ca079c3a2e3',
  'blank ops.library.dispute.resolve': '56da7533ae7bcc0fecb4184547a659e072fb6849a91bc10fe411df73b5f62710',
  'blank ops.library.hide': '13464447ea4b6c22abaa44b432c52d32ea4610fbebb1b892cb099463c49ea277',
  'blank ops.library.queue': 'c58e18044ce34b21932175e297cc0e89c7dbdc336daff772ba58813a4c72820c',
  'blank ops.library.remove': '43808ef98204fa6da654b396ee71a3693ebc701c9a2ed62c289a612e009b2e98',
  'blank ops.library.unhide': '3b84b282bed550e60a17ac8317c57539ccb9c35ac77b8c0ff580c10e6afc0603',
  'blank ops.lifecycle.audit': '905eb759c8e7b86dc77f25523b3d089dac70287e7c018edcccd03a5581b02002',
  'blank ops.quota.assign': '76fff464c67d174fc9ec65135fd0a20f2ff4c3f358da85dfdd5fc9b3d3f25a00',
  'blank ops.quota.profile': 'fbeade1a23b5cdb084a25189ebb44b92cfb7c6532420e38bb911e24a2aebbed5',
  'blank ops.quota.sandbox': 'fecae70436ad5f874f0b25b3a70bffc7be9a2db2a0f848afc1c471d26183c65e',
  'blank ops.quota.set': '80291b1eaec2ecf5282e02130f2a4023c3d1882de29145ff340a66c040988274',
  'blank ops.quota.tier': 'e67003e73793f7efe600c50b7febf5282bc18c4adc24edf0e54d47c3bb02d8fe',
  'blank ops.runCounts': '5d201b31e72fac64a705cfce9776940d798952d7fb087393ba504b72b935ccbe',
  'blank ops.runs': 'b0c8d8be5e8b67143886cc58342cd3096501ac8b9dfdd5cda9437cd94c89d2b0',
  'blank ops.sandbox.corpus': '783cad6a4efa870acea9ae52b944564666e0f36d923111fc27e0c3286517eed1',
  'blank ops.strategy.source': 'bf4fd30b95efe498813d21018d4c199ebae03e1af67ccd7243ccd0ab43109e0e',
  'blank ops.template.listing': 'ff9ed85933edd02efffb0ff82752577d27c0fc5e00e2191057f5a77f92561dab',
  'blank ops.template.publish': '3ecc878138d6d0beb5dc4673007a78461b4191b01327d6e343c5b7c6209b53f1',
  'blank paper.get': '689d272c1ccf89e3e7c9f43555b160bc959909c41e241e09d0b4c4a1efb0ac37',
  'blank paper.list': '9e16693be100154ccc454d534659c9ffc05a84962f95b31edb9b13c98c227e20',
  'blank paper.start': '75fc0526c2a016c3fe2593f351955d75aef48ea10fd67965f63a63eb9541eab4',
  'blank paper.stop': '94bbac8984dc49533aa714f7b1372d9d7ffd49dc3cbf0621d50e1234044efb6e',
  'blank preview.act': 'b2647cbe04b31088415fc34a1ab2e96e3e8e1a4aee0ea2bd7cd67dca891c38f2',
  'blank quickStart': '73a060d8f5ab1133d1012036a62247f1acfce0110db817902d558b9fbeef0b5f',
  'blank quota.get': '6d444682cc203db688b2a7d38374836cbc015c46f0228b2776005b994c18a7ed',
  'blank result.share.create': 'e1c3a24764a56f0ee17ee9718f55faf6b3906a7ff7d063b973ec2d1ac23e0331',
  'blank result.share.embed': '9f9a5bfbc8481c173ab8728f31089b5c74a27e09d0da0f39acb5bb94ff6954a1',
  'blank result.share.get': '390e3943505481b5b6a9977cc16a1cd7dccfd18857c14690a73de009a9878db7',
  'blank result.share.public': '6bb7670953ecd9d93335d029cfabbfdf9c600bced6defcbd9b24ff2eaa81186b',
  'blank result.share.revoke': 'fcbf35cdc90f90454dec0d246d2f2e53402f16edeff71f024758e452f4fae449',
  'blank risk.get': '27f4f1d50d3315d522b284a1d4672cf558ee4e3975bca98fe1a1f356d3e8c407',
  'blank risk.set': '4f2f7bc5bc735086320dbca258387e2397bee2915cfe10e483d056232717b88d',
  'blank risk.trading': 'a0f04253c5555d2a8e956954797cd1cbc64a986343100bdebfa44d6fe2417f68',
  'blank sandbox.capabilities': 'b5af793c5b0a9206f6fa50a9422dcd17703e491dbcebae160a751f3227ec31b4',
  'blank sandbox.run': '250c0fa679c5bbda75e87108900672ef1020b2d4ec9e1b34f6098bd5fca87459',
  'blank studio.clone': 'cd3463468099b7df0165aedf83a398b5b9897ebee23b41c1d8395c0a12dc296e',
  'blank studio.compile': 'e9a65979643525c48f3d139a6a5824d1ac746c7095de6dc3eded6bd5910ea138',
  'blank studio.delete': '4bf84e6e8bf91952efd2daf426c7c23dd6f646a96b4a68f1251dc783f22e248f',
  'blank studio.diff': '2f940037a71ea77ee9b52d523a45c751702b4db266e6aad775f59b3e6faeeed1',
  'blank studio.get': 'abfc4bd745e22f1604c5966ec3e52a3c66bb2f0d97733b38e5ba7c897c23d1cb',
  'blank studio.list': 'd96761d3acead91c732cfba3075f6987bbc57fb8549ffd8d7a18a148ce049f54',
  'blank studio.listDeleted': '4afe2459cd8013a8ab85ae74b6c3f3f19ae6fcac66ed9b672bc793807faf54ee',
  'blank studio.operatorList': 'c12c11923c062c3bcfd930dbe198342754f7760baa45a78ffa29edd0b3334cc8',
  'blank studio.organise': 'b137aceb343719740882b03c678cea884fede01d33f801b007d980296992f1c3',
  'blank studio.restore': '4c31419c8914f64ca13e4d2d87a943f93c9cd198625f0fdf20eae116dd77c863',
  'blank studio.run': '154bcf91eece7f49b98e4bc377b408b2eaffda137be44d1a937cdd5617d322e9',
  'blank studio.save': 'a6bf7313716219e6bf22f6a93b8bcd8133a7982ed3680962ec24bd3fdaed8fa9',
  'blank studio.update': '0d7297a7635179deda046370f375c1aed811349a728ba0706811c4aff0c69235',
  'blank team.get': '66e8fbd4011e4eb66ac52e482de5bab652074cb0887de89ba096ffad3869bcc6',
  'blank team.grant': '39668afc20d909a54a155e2dee33f8b1a4c9d2d6c1f8c19726d5765501f5cfcc',
  'blank team.lock': '7b73ca8af44ffaed4221007f0e5dba427fb21bd22d2fc915ecf89905b94fd78a',
  'blank team.open': 'dcff4c5f5a52d6374cefefef0a995701979ae362b6e674cff0e28e07ff2a2d51',
  'blank team.order': '18e5f30d4763a9bd606b20d6c28ac7119e54645613f9b3fbd4daf62a2437a74b',
  'blank team.paperRuns': 'b3a48dee46e5f48923e0aa89d331933774f21b129da73cf3147c9421308497c0',
  'blank team.remove': '0efc45523e8bcf6c0afac0262bb5c494e09fed08010b7be175583a1415fda498',
  'blank team.save': '3cc770d2756c731b9d8d9138ae72bf36c3f039db6ce75e827a6d83c87247fbc7',
  'blank team.set': '2c22a1947105bd0581bc25165608f458af3b1f6083a6c0363f0680fa87d1904f',
  'blank team.shared': '70457513507305d92b0030866ed4329838ffd9e36ce76d0b28fbe0aba0bef09a',
  'blank team.stop': '8d0a67dde2d42659a661de34610feb9c40ceaf2e6f043e892e71f45c6cd2f21f',
  'blank team.unlock': '070f58b52ea8db6127731f8bc9cec292ac965ebae7d298d3527c630675f09717',
  'blank template.get': '63afe4e63c46da178dbf7f737935df6e7ee4929d141c520bbe5ab76458665019',
  'blank template.list': '9ee49d53739c16e4129b42656ce8b339b03acd779ff4adc4767c9542b8dd900c',
  'blank tier.list': 'ba0fcf307f38a0357bd13e50ca19580b21be27ab372a7d264a33af3fdf93b847',
  'set alert.create': '820936faeb9e5b2b452654dd25018a8ceabf40e32644d6dd11f54969106baed1',
  'set alert.list': '0b1a7ca4f78c282c2ec922126e302a7265fd27ee4e2557f5e726d0405dc40866',
  'set approval.decide': '83edf0b40608b40f1bb11a84feb1c76fcc55d8c99e36c2f03243ec5c75287b45',
  'set approval.get': '4f45b651ecae7914931fa2e6104df3c5edf7412912658b9d7b66bb1ed56444dd',
  'set approval.policy.get': '5568fbd8dca66f45ae21cb3177aa1ec41e73f5de25f627be07fbdb18b32adae9',
  'set approval.policy.set': '35af19a5e128efd4f8040c286727b118f823aa56b47173f600ff2361d723f671',
  'set approval.request': 'b0a1ce08404559aa757be99cf3894cbce82c28e438377b72c62e6b8a5f902f31',
  'set backtest.accountRules': '4648fdd4c57486676d198a8f35e6e92d4c046c525dfb949979c40ab17f4c04dd',
  'set backtest.fee': '3bf0e76194a5046fc0cecb166b40c5e24b7891263fb3ff54686b7815958c685e',
  'set backtest.get': '6d423f679c8388528b0574d08ba169eacbdca75cb3d1f067ace494905d3cd8ea',
  'set backtest.history': '0ad214189a84305b42d889c97cb866d146b4782397d8578dc3f90b0376fb5961',
  'set backtest.monteCarlo': '289d3da3ab7bb8f3592f521126307012f6f1980789d7523e3959d8f6e802536d',
  'set backtest.rename': '4d9b2b40297f40f1aea00291f286a0c2709501c329f28c18a1fb7bff7e28150a',
  'set backtest.report': 'dc499e238f87bd87e54f1a28525d4ab589da06ba1a062ea29aa5273d5e358788',
  'set backtest.result': '94308f2e1bb1b53cda31e49f435864d3d558f46729ebb4aa28ab5bb7665e39d3',
  'set backtest.run': 'a4be4bd5f3c0cf8c7199fc402a1212fc9724acb695da455f9e001848e42f76bb',
  'set backtest.start': '3dddbd30a4077dd9ab6e8db0c870b141da523bffe947e4478eadf0566b53321f',
  'set disclosure.accept': '0196c5864df34e5b6db9199421a2eadb653baaa557108fd6bf5ac63d30572a0e',
  'set disclosure.current': 'd007609539fcb5cc40d5ba040a5676f6e7233d777ca21e545f5123db4746e7b0',
  'set disclosure.status': '71bb11ae6835efcee5e423b8525a8c6e6f93badd540ebba169a3131c74046e87',
  'set health': 'db9771dfa273003fa39531298c98cb8d48b4349540eb2567f849e327daa36468',
  'set lake.catalogue': '596b2d4ae4b51d5dfa6e4808a4c812a044b3ee9026d7ae4b5f181c20ed8895e1',
  'set library.browse': '99873258e2a1a324a1a87b7c9a083d34493eedf3d03ed600a353619bae04db81',
  'set library.check': 'd9287de393811a750f0844c440c701ba2f4657cc27ed26aae99bb1f75c9c2e80',
  'set library.clone': '7f9df7ef83fe34df1a2ac371435e05c61544ddbde90e6f656d1f0316ec631a1a',
  'set library.get': '26f792e7cd402d04ab2caea3b0ed6f8863722396f61256d2eacc275d6f93c842',
  'set library.grant': '8573cb514552dd241dba9ed130bb152a27bdab69d295163ca7c7cc428db64751',
  'set library.lineage': '2f8b83b3f512b538c4b67148d21d02d5d332fec73d8f82ddbac0cc179725005a',
  'set library.mine': '58c297e49cb93c6dab581c37d6acd84fbe6b4a3942470c805121cff36bc4df2c',
  'set library.options': '5679011c9f23349480ae625c5e6cbdeeb87a82b6b6eda823cdb01b6d135b6000',
  'set library.preview': '005c29230ae27192f10124ee96b231d72a0ba52e51b2f83c2e1769ce4bf4788d',
  'set library.publish': '919b08f6884e8337a23621babe3d51db5f326d9f7cbed3908839696e25562619',
  'set library.request': 'fd44f9759e85c2cecce72b92776026c256a5b68eaab155b35e8103051e492148',
  'set library.review': '7b1b1e9e58c37a2e97550c7322ac5595d6c74ebf81157f8e0628c0bd0d560003',
  'set library.revoke': '91a9ba4c35d8963a329d0de8093b45c7da741d65d52e892e20855545bba80df0',
  'set lifecycle.get': '4a1bd186d0afb8672e43483e45fbdebf88ed27bce8d0c21a0cfa3a4e9a39dfac',
  'set lifecycle.promote': '764fc9b013ea42823b04066598cdf871a6f1262069cee5b8b906dc119543b561',
  'set limits.get': '0a00edc42c6c673d43fd9781c9487a7cac0b3e5155a0a979709e2da4d75aaa76',
  'set live.check': 'da345effdc4db59ceb23b755add44c1e7eb8c7ed796746028ba2218e799675c6',
  'set live.deploy': '71fbbc25c0f7dc0a566098207d747b2c19e4af33f40f45316a215d1dde942985',
  'set marketplace.claim': '03f46ea22de100b743a5406497ee1535b6e7a33018e4dc7e122f785dc34635c8',
  'set notify.get': 'b84a1f8d96ff4424791ef6ce80a2984abd2822f3fa65a6453c170de541959d48',
  'set notify.set': 'd694c6c938ac6ce15213e0bebc11241c6eac700723010bf7a4d75546375be504',
  'set ops.criteria.get': 'c7be359efa31bc4d74fb2a0e153afe1592dcb01666b77c824e27fdf51cc32d5b',
  'set ops.criteria.set': '083f1f2a32dea517aa56aa3975578651cd57588be39a8e394cf4542722d97367',
  'set ops.disclosure.counts': 'efad5ca60e8ec5a815903ca3e15cef50bf5b6a90e817575dae5ace929b7bd88f',
  'set ops.disclosure.publish': 'b5ebb9806fb6d17049f3550f1ea36c08aaca6a2e6dc9d9eb8b7863da227c5bed',
  'set ops.lake.capture': '0e77c4c7e92cc1d770b13b8334d34fb5dac8b03f87ecfed69995320afdb2da17',
  'set ops.library.dispute.open': '6b56e046be1706b6ba834e7d0b7bb1155681ca138043eb2e69abd9ea286f0503',
  'set ops.library.dispute.resolve': '5bcca3b264c38012511179d7b11377f518dab278f9add879cda8552205896c0d',
  'set ops.library.hide': 'd186d4030e967d0d9724cee9019d59ec7fec366a179c5abef7a451622a61ef4e',
  'set ops.library.queue': '15613ef60b08e6f0a3d0c888add48ca314d9459b69791832b98c75e6745cd766',
  'set ops.library.remove': '4d3182251c5884db46de671aeaf834bd6529d2210ae52b5fce78377be2ebc417',
  'set ops.library.unhide': 'a0247fe711aea338f308170c6b2f3195d7b56c5eee28e2236622d860e201ba1f',
  'set ops.lifecycle.audit': 'e8e8d4923c1b7532d918ef40ac26c5f54dc9608447d7768fcdfd5eef912f8f48',
  'set ops.quota.assign': 'dadb340f077f30921709c9a7473bade12d98641763c89439eee9d747e38cedfd',
  'set ops.quota.profile': 'd71352d74fca99d320cff6a6b051baa5d6eef807cd467a328c3a914fc5cd93f1',
  'set ops.quota.sandbox': 'fa7f22d3a791fd98056f8ad90b2d879b5df684302d96c4af895d15d5e3eab5a5',
  'set ops.quota.set': '59b73d5622dbf10ca11091c3c89e710602b5f66399b70ce0bb9d39c56d114f2b',
  'set ops.quota.tier': '746659fc8e2dc95b2b000681b8435dba099892570c71c726473d058bcabc8c91',
  'set ops.runCounts': '81f01c696602fbad257e40e1d1d91689a66ab53ac91f73c22dcf77cb0559e1d0',
  'set ops.runs': 'ae2dd0851bd50c94ac41705e6b891c73d3e25a1515c0d50b419deb5b2f169276',
  'set ops.sandbox.corpus': 'fe9203c72f5e4dd3499098261a27767e38ebf29117354508d2bc360bd9b4ae25',
  'set ops.strategy.source': '971000ae41cf81b8b522e4d2b2b7a3074326d93c62cd86f1d84cc2cef94f88ec',
  'set ops.template.listing': 'eedc8457bfe52e02680c87fcfba7dbe6488e3d60bff1f9e05863c6fc037e6a39',
  'set ops.template.publish': '0ac5c8db01015bca93f3c13c4df6649d68011508b0c7bdfaab0d317be12b790b',
  'set paper.get': 'b3bceb1f7d82f7e161fc4bee7e3918fbd2d608adda14b0bdfdca61f9ba41f600',
  'set paper.list': '6097c26aa94824967f07cd98d727a9f340991174a19e7a1eeaf95feb2f072df9',
  'set paper.start': '89ba52c80544c4ed72fc8194f029a81386e2d5cc568d25d456df2f5af6d0a6e8',
  'set paper.stop': '7faeb3afa3691cb6d774b5836063cd588317279f48b81ac32ebb8699728dbffc',
  'set preview.act': '93d3ad531569c2e21bc36bc7af3ae7439f78c23a206ab2ba585fe42d77abd44f',
  'set quickStart': 'a06700dc66f8c61aeb5e6d9525ffd74bac25b38ecd4fa47d2cfb1ef68307251e',
  'set quota.get': 'a41713bace7bf3a2f0db0eb245f692a54004e5fdb8aef7648d1044e71c2fb09e',
  'set result.share.create': '0f0c64995cb49b31609b93fd09ce7d0d1e691a47d1037279a23ec2d87b6647c1',
  'set result.share.embed': 'd8f3f3cb94e73f8f64fbb6fc42eb876c1dec5baad06de0521a3ce4b9d013ae53',
  'set result.share.get': '83db66991a348701f71a35af9121e9b27b5d3d468c3b878e4723618f43788312',
  'set result.share.public': 'd4ad16380aba368462385ac8c1f01540c9ff731f08d6cfbf542f655f14e860f0',
  'set result.share.revoke': 'c5fbd5ea3931b3096bf99a6d68e44d86435104eb0eb9fed8d8a215c73aa72e77',
  'set risk.get': '67a37858d32779e05a691bb97ed950c82af21d4d88d70a69a24e7ee81d93e84f',
  'set risk.set': '234d1eb03f330b54182abcb4fb624c96a0c3c506d34a84beea975ad8183d52ec',
  'set risk.trading': '32f5a98c3996f44f71e94fab9431413ef873b3a856466ac7074713a54c980bd4',
  'set sandbox.capabilities': '93fb5c1db089dd4ec1c4c66f84be22b16859d01feb4f6d0dceb3113961c2e2cf',
  'set sandbox.run': '2fb43a678be8117730898840003ec613780ed91698c3be6ebcd360acc85129fc',
  'set studio.clone': '07eb2900ca343644c0452b94c9dad70d97c7a20198c127d36d360e8e56926cf9',
  'set studio.compile': '1b768ca5b4c05f32231a154b43fc2e4fd06ebac5755e75e3041f51c77f33e54f',
  'set studio.delete': '9a6d37a88a7ba86e014d9b36f0c04278a18534f2eb93b067f618654924078a0d',
  'set studio.diff': 'd3481906ab074b54bc4338992c27e3cd146ec852c910403707ce9d842e7e26ff',
  'set studio.get': '71b3d13d5599ec813007addfd05cc799e4a019c74d2af3a9fc124f5a99657ad6',
  'set studio.list': '843acdd5d6948bb6f32efc787d03b972700ca5d0ad848bda2e07a300f3c28db7',
  'set studio.listDeleted': 'b48ba35e17fb9108a84a0bb9ceeb04dfec340f073e16e039273bb7d16aeecce9',
  'set studio.operatorList': 'c886dc45d2adcb9e239fa0a0166f7749a7d3c34e5cdf887aeffe102b89f35e97',
  'set studio.organise': 'dec2cc0f05f286705a03c581c4c8509ae5ab074e26681f1ecccae9d05595eb5f',
  'set studio.restore': '7d5cab473fc7003d2dbb4594dec21a6014a66c55dce895e2cc45bb095d348671',
  'set studio.run': 'cad3d6812df9149d6bcd0428058bf85bd3336605462c795535181a3b180f6a56',
  'set studio.save': '0731651f06644286bf494f248b9fdd8339c7152d39255ca11d4227f86e07d422',
  'set studio.update': 'fd9310291228fbdb1387e2b0987b058d1d25928a4936bfc808f737a4f2dac301',
  'set team.get': '1c2916b48a5a494cc6c3b3fb82c310e48fbc33c7770e527091111e2710099f93',
  'set team.grant': 'cb11df5e26637c22cf7cf2d8b65be9afc1f8822e315f9ffee64c88f1a64b681f',
  'set team.lock': '306aeed6678f538ad4f1ea315c5e433e64f3dcd51cd4e2490bcba7c78b998305',
  'set team.open': 'bf79099a07b740642d703a2b9a63ed4d701b67115085838c57232d492e3e084a',
  'set team.order': '9175b44c8b1f158dfe6bd183e4e5da845db9c974fa92a441e4f569fe592eed77',
  'set team.paperRuns': '284e64fd63bf3094bb6c73275b70b22f10cdfbd7f7098ade88e4cbbbe679b59d',
  'set team.remove': 'e54020bd034e33d61232a2247c283729d40885a48b3b56a04873620953a41805',
  'set team.save': 'cc1e517023138fa7ac14fea6d36f1e57ab471f3c0a5db66fdc46c5ede66daaf8',
  'set team.set': 'e6612b20639fc75c63dc89b078a69a0da4561b18b8a4f3ea7a4e4fefca16ae36',
  'set team.shared': '850ad7a92685b3b497842873033cf3a59867ab430344571f07f9779997950b71',
  'set team.stop': '205deee4800d845d83dee9928cd3ab8c025ba682df01db07505a829e9dfd469f',
  'set team.unlock': '33430e24e2c21154a6e4a6425b3d22c79098482d40d7a478094727ee63349495',
  'set template.get': 'b748218a9c19308cbf1c1a02c063fe1e6b65b9dfb14f285cc300ed2332c2a34b',
  'set template.list': '5a338478d691bf07b39b831accb117b38ab1d41e1f107d330ba17f498664a120',
  'set tier.list': 'fdca35ee717f0cb367d502487e5fc9bd08e8aecf9dcbab12d42fd8e6dd81e1f3',
};

describe('the wire replay: svc-quant answers as main did on 2026-11-19', () => {
  it('every request in the matrix gets the recorded status and body, byte for byte (pinned by per-door SHA-256)', async () => {
    const now = await replay();
    expect(digestOf(now.callers)).toBe(EXPECTED_CALLERS_SHA256);
    const grouped: Record<string, Record<string, { status: number; body: string }>> = {};
    for (const [k, v] of Object.entries(now.answers)) {
      const [setup, p] = k.split(' ');
      const door = `${setup} ${p}`;
      (grouped[door] ??= {})[k] = v;
    }
    expect(Object.keys(grouped).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([door, want]) => digestOf(grouped[door]) !== want)
      .map(([door, want]) => `${door}: sha256 ${digestOf(grouped[door])} != ${want}`);
    expect(diffs).toEqual([]);
  }, 600_000);
});
