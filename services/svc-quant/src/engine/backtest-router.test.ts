import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import {
  createEdgeContext,
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodePrincipal,
  signPrincipalHeader,
  type QuantSignalRules,
} from '@intafaced/contracts';
import { createQuantRouter } from '../router.js';
import { createMemoryRunRepository } from '../runs/memory-repository.js';
import { RUN_RESULT_MAX_BYTES } from '../runs/limit.js';
import { createMemoryStrategyRepository } from '../studio/memory-repository.js';
import {
  missingMarginRules,
  tradeFeePort,
  tradeHistoryPort,
  tradeMarginRulesPort,
  type FeePort,
  type HistoryPort,
  type MarginRulesPort,
  type VenueMarginRules,
} from './ports.js';
import { NO_JUDGEMENT, type Judgement } from './run.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-quant-bar-backtest-test-edge-secret-long-enough';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });
const limits = { maxOps: 5_000, maxSource: 8_000 };
const ACCOUNT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOUNT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const HOUR = 3_600_000;
const T0 = Date.parse('2026-10-20T00:00:00.000Z');
const NOW = T0 + 48 * HOUR;

const RULES: QuantSignalRules = {
  symbol: 'BTC/USDT',
  barSize: '1h',
  signal: { kind: 'ma_cross', average: 'sma', fast: '1', slow: '2' },
  sizing: { kind: 'quantity', value: '1' },
  exit: { stopLossPercent: '', takeProfitPercent: '' },
};

function signed(userId: string) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
    tier: 'basic' as const,
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  });
  return edgeContext({
    headers: {
      'x-intafaced-region': 'DE',
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, SECRET, 'DE'),
    },
    id: `req-${userId}`,
  });
}

const CLOSES = ['100', '100', '100', '110', '120', '130', '115', '100'];
function candleRows(): [number, string, string, string, string, string][] {
  return CLOSES.map((close, i) => {
    const open = i === 0 ? close : CLOSES[i - 1]!;
    const high = Number(open) > Number(close) ? open : close;
    const low = Number(open) < Number(close) ? open : close;
    return [T0 + i * HOUR, open, high, low, close, '1'];
  });
}

function fakeFetch(routes: Record<string, { status: number; body: unknown }>, seen: string[] = []) {
  return async (url: string) => {
    seen.push(url);
    const path = url.replace('http://trade.test', '').split('?')[0]!;
    const hit = routes[path];
    if (!hit) throw new Error(`no route ${path}`);
    return { ok: hit.status === 200, status: hit.status, json: async () => hit.body };
  };
}

const FEES = { status: 200, body: { version: 'local-test:v1', fees: { 'BTC/USDT': { makerBps: 8, takerBps: 10 } } } };

type Stores = { runs: ReturnType<typeof createMemoryRunRepository>; strategies: ReturnType<typeof createMemoryStrategyRepository> };

function setup(options: { history?: HistoryPort; fees?: FeePort; seen?: string[]; judgement?: Judgement; stores?: Stores } = {}) {
  const seen = options.seen ?? [];
  const fetch = fakeFetch({ '/api/v1/ohlcv/BTC%2FUSDT': { status: 200, body: candleRows() }, '/api/v1/fees/published': FEES }, seen);
  const runs = options.stores?.runs ?? createMemoryRunRepository(RUN_RESULT_MAX_BYTES);
  const strategies = options.stores?.strategies ?? createMemoryStrategyRepository();
  const appRouter = createQuantRouter({
    wired: true,
    venueVaultSet: false,
    limits,
    strategies,
    runs,
    history: options.history ?? tradeHistoryPort({ tradeUrl: 'http://trade.test', now: () => NOW, fetch }),
    fees: options.fees ?? tradeFeePort({ tradeUrl: 'http://trade.test', fetch }),
    now: () => NOW,
    judgement: options.judgement,
  });
  return { a: appRouter.createCaller(signed(ACCOUNT_A)), b: appRouter.createCaller(signed(ACCOUNT_B)), runs, strategies, seen };
}

async function saved(a: ReturnType<typeof setup>['a'], modules: QuantSignalRules | null = RULES) {
  return a.studio.save({
    name: 'cross',
    blocks: modules ? [] : [{ side: 'buy', symbol: 'BTC/USDT', qty: '1' }],
    modules,
    risk: { maxDrawdown: '500', maxNotional: '10000', kill: '100' },
    cash: '1000',
    environment: 'paper',
    clientStrategyId: modules ? 'client-rules' : 'client-blocks',
    idempotencyKey: modules ? 'studio.save:client-rules' : 'studio.save:client-blocks',
  });
}

const request = (strategyId: string) => ({
  strategyId,
  strategyVersion: 1,
  cash: '1000',
  from: new Date(T0).toISOString(),
  to: new Date(T0 + CLOSES.length * HOUR).toISOString(),
  fillTiming: 'next_open',
  costs: { feeRole: 'taker', slippageBps: '0', delayBars: '0' },
});

describe('run history, labels and the log', () => {
  it('leaves out a fills-language backtest, which has no bar result to open, and refuses to rename it', async () => {
    const { a, runs } = setup();
    const strategy = await saved(a);
    const bar = await a.backtest.start(request(strategy.id));
    const fills = await runs.begin({
      userId: ACCOUNT_A,
      idempotencyKey: 'backtest.run:client-key',
      kind: 'backtest',
      strategyId: strategy.id,
      strategyVersion: 1,
    });
    await runs.finish({ id: fills.id, userId: ACCOUNT_A, outcome: 'ok', stored: { detail: null, response: { simulated: true } } });
    expect((await a.backtest.history({ limit: 10 })).runs.map((row) => row.runId)).toEqual([bar.runId]);
    await expect(a.backtest.rename({ runId: fills.id, label: 'old' })).rejects.toThrow(/quant\.run_not_found/);
  });
});

describe('simulated margin account (AL-backtest-02, J-algo-dev-02 #5)', () => {
  const VENUE: VenueMarginRules = { venueMarket: 'BTC-PERP', maxLeverage: '20', maintenancePercent: '0.5', test: true };
  const venueOf = (rules: Partial<VenueMarginRules> = {}): MarginRulesPort => ({
    wired: true,
    rules: async () => ({ ...VENUE, ...rules }),
  });
  const accountOf = (rules: Partial<VenueMarginRules> = {}, marginCallPercent: string | null = '80') => ({
    ...NO_JUDGEMENT,
    account: { marginCallPercent, venue: venueOf(rules) },
  });
  const RULES_SET = { mode: 'netting' as const, ...VENUE, marginCallPercent: '80' };

  it('refuses a blank leverage, any rule the venue does not publish, our blank warning, and a leverage over the venue maximum, storing nothing', async () => {
    const { a, runs } = setup({ judgement: accountOf() });
    const strategy = await saved(a);
    const margin = (leverage: string) => ({ ...request(strategy.id), simulatedAccount: { leverage } });
    await expect(a.backtest.start(margin(' '))).rejects.toThrow(/quant\.account_rule_unset — leverage — fill in the leverage/);
    await expect(a.backtest.start(margin('21'))).rejects.toThrow(
      /leverage — must be from 1 up to the venue's published maximum of 20 on BTC-PERP/,
    );
    await expect(a.backtest.start(margin('0.5'))).rejects.toThrow(/quant\.account_rule_unset — leverage/);
    for (const [judgement, refusal] of [
      [accountOf({ venueMarket: null }), /maximum leverage — the venue lists no perpetual on this asset/],
      [accountOf({ maxLeverage: null }), /maximum leverage — the venue publishes none for BTC-PERP/],
      [accountOf({ maintenancePercent: null }), /maintenance level — the venue publishes no single maintenance level for BTC-PERP/],
      [accountOf({}, null), /margin call level — our warning level is not set/],
      [accountOf({ maintenancePercent: '5' }), /margin call level — our warning at 80 % is at or under the venue's close at 100 % for 20x/],
    ] as const) {
      const blank = setup({ judgement });
      const theirs = await saved(blank.a);
      await expect(blank.a.backtest.start({ ...request(theirs.id), simulatedAccount: { leverage: '20' } })).rejects.toThrow(refusal);
    }
    expect((await runs.history({ userId: ACCOUNT_A, kind: 'backtest', keyPrefix: 'algo:bt:', limit: 10, cursor: null })).runs).toEqual([]);
    expect(await a.backtest.accountRules({ symbol: 'BTC/USDT' })).toEqual(RULES_SET);
  });

  it('never reads the venue for a cash run, and refuses a margin run whose venue read does not answer', async () => {
    let reads = 0;
    const down: MarginRulesPort = {
      wired: true,
      rules: async () => {
        reads += 1;
        return missingMarginRules().rules('BTC/USDT');
      },
    };
    const { a } = setup({ judgement: { ...NO_JUDGEMENT, account: { marginCallPercent: '80', venue: down } } });
    const strategy = await saved(a);
    expect((await a.backtest.start(request(strategy.id))).account).toBeNull();
    expect(reads).toBe(0);
    await expect(a.backtest.start({ ...request(strategy.id), simulatedAccount: { leverage: '5' } })).rejects.toThrow(
      /quant\.account_rule_unset — maximum leverage — the venue's margin rules read is not wired/,
    );
  });

  it('runs on margin under its own key, with the venue rules and our warning on the result; a cash run keeps its key', async () => {
    const { a } = setup({ judgement: accountOf() });
    const strategy = await saved(a);
    const cash = await a.backtest.start(request(strategy.id));
    expect(cash.account).toBeNull();
    expect(cash.marginEvents).toEqual([]);
    const margin = await a.backtest.start({ ...request(strategy.id), simulatedAccount: { leverage: '5' } });
    expect(margin.runKey).not.toBe(cash.runKey);
    expect(margin.account).toEqual({ ...RULES_SET, leverage: '5' });
    expect(Array.isArray(margin.marginEvents)).toBe(true);
    expect(margin.equity.some((point) => point.marginLevelPercent !== undefined)).toBe(true);
    expect(await a.backtest.result({ runId: margin.runId })).toEqual(margin);
  });
});

describe("the venue's margin rules read (J-algo-dev-02 #5)", () => {
  const port = (status: number, body: unknown, seen: string[] = []) =>
    tradeMarginRulesPort({ tradeUrl: 'http://trade.test', fetch: fakeFetch({ '/api/v1/venue/margin-rules': { status, body } }, seen) });

  it("reads the perpetual on the symbol's asset: its maximum leverage in times and its maintenance level in percent", async () => {
    const seen: string[] = [];
    const read = port(200, { symbol: 'BTC-PERP', maxLeverageBps: 200_000, maintenanceRate: '0.005', test: true }, seen);
    expect(await read.rules('BTC/USDT')).toEqual({ venueMarket: 'BTC-PERP', maxLeverage: '20', maintenancePercent: '0.5', test: true });
    expect(seen).toEqual(['http://trade.test/api/v1/venue/margin-rules?base=BTC']);
  });

  it('reads a rule the venue does not publish as null, and a venue that lists no perpetual on the asset as no market', async () => {
    expect(await port(200, { symbol: 'BTC-PERP', maxLeverageBps: null, maintenanceRate: null, test: false }).rules('BTC/USDT')).toEqual({
      venueMarket: 'BTC-PERP',
      maxLeverage: null,
      maintenancePercent: null,
      test: false,
    });
    expect(await port(422, { intafacedCode: 'trade.venue.not_offered' }).rules('DOGE/USDT')).toEqual({
      venueMarket: null,
      maxLeverage: null,
      maintenancePercent: null,
      test: false,
    });
  });

  it('refuses by name when the read fails or answers no rules; nothing is assumed', async () => {
    await expect(port(503, { intafacedCode: 'trade.venue.venue_down' }).rules('BTC/USDT')).rejects.toThrow(
      /quant\.account_rule_unset — maximum leverage — the venue's margin rules read answered 503 \(trade\.venue\.venue_down\)/,
    );
    await expect(port(200, { symbol: 'BTC-PERP', maxLeverageBps: 20, maintenanceRate: 5 }).rules('BTC/USDT')).rejects.toThrow(
      /answered no rules; nothing is assumed/,
    );
  });
});
