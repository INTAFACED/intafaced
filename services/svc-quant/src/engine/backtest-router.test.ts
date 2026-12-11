import { describe, expect, it } from 'vitest';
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
import { trackRun } from '../runs/track.js';
import { RUN_RESULT_MAX_BYTES } from '../runs/limit.js';
import { createMemoryStrategyRepository } from '../studio/memory-repository.js';
import {
  HISTORY_BARS_BACK,
  missingMarginRules,
  tradeFeePort,
  tradeHistoryPort,
  tradeMarginRulesPort,
  type FeePort,
  type HistoryPort,
  type MarginRulesPort,
  type VenueMarginRules,
} from './ports.js';
import { NO_JUDGEMENT, prepareBacktest, runOnBars, type Judgement } from './run.js';
import { parseAmount } from '@intafaced/ledger-client/money';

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
    expiresAt: new Date(Date.now() + 60_000),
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

/** Candle rows as svc-trade's ohlcv route answers them: [openTimeMs, open, high, low, close, volume]. */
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

describe('bar backtest', () => {
  it('refuses each blank cost by name before anything runs or is stored', async () => {
    const { a, runs } = setup();
    const strategy = await saved(a);
    const base = request(strategy.id);
    await expect(a.backtest.start({ ...base, costs: { ...base.costs, slippageBps: '' } })).rejects.toThrow(/quant\.cost_unset — slippage/);
    await expect(a.backtest.start({ ...base, costs: { ...base.costs, delayBars: ' ' } })).rejects.toThrow(/quant\.cost_unset — delay/);
    await expect(a.backtest.start({ ...base, costs: { ...base.costs, feeRole: '' } })).rejects.toThrow(/quant\.cost_unset — fees/);
    await expect(a.backtest.start({ ...base, fillTiming: '' })).rejects.toThrow(/quant\.fill_timing_unset/);
    await expect(a.backtest.start({ ...base, cash: '' })).rejects.toThrow(/quant\.cash_unset/);
    await expect(a.backtest.start({ ...base, to: new Date(NOW + HOUR).toISOString() })).rejects.toThrow(/quant\.backtest_window_open/);
    await expect(a.backtest.start({ ...base, from: '2026-10-20T00:00' })).rejects.toThrow(/quant\.backtest_window_invalid/);
    // Date.parse would read 31 September as 1 October; the service refuses a day that does not exist.
    await expect(a.backtest.start({ ...base, from: '2026-09-31T00:00Z' })).rejects.toThrow(/quant\.backtest_window_invalid — from/);
    await expect(a.backtest.start({ ...base, fillTiming: 'bar_close' })).rejects.toThrow(/quant\.fill_timing_unset/);
    const blocks = await saved(a, null);
    await expect(a.backtest.start(request(blocks.id))).rejects.toThrow(/quant\.backtest_rules_required/);
    expect((await runs.list({ from: null, to: null, kind: null, userId: ACCOUNT_A, limit: 10, cursor: null })).runs).toEqual([]);
  });

  it('runs on the closed bars with the published fee, stores one run, and reads it back for the same inputs', async () => {
    const { a, b, runs } = setup();
    const strategy = await saved(a);
    const first = await a.backtest.start(request(strategy.id));
    expect(first.trades.map((t) => t.side)).toEqual(['buy', 'sell']);
    expect(first.costs).toEqual({ feeScheduleVersion: 'local-test:v1', feeRole: 'taker', feeBps: 10, slippageBps: '0', delayBars: 0 });
    expect(first.totals).toMatchObject({ gross: '5', fees: '0.225', net: '4.775' });
    expect(first.coverage).toMatchObject({ bars: 8, expected: 8, gaps: [] });
    expect(first.runKey).toMatch(new RegExp(`^algo:bt:${strategy.id}:v1:[0-9a-f]{12}:[0-9a-f]{12}:[0-9a-f]{12}$`));

    const again = await a.backtest.start(request(strategy.id));
    expect(again).toEqual(first);
    const changed = await a.backtest.start({ ...request(strategy.id), costs: { feeRole: 'maker', slippageBps: '0', delayBars: '0' } });
    expect(changed.runId).not.toBe(first.runId);
    expect(changed.costs.feeBps).toBe(8);
    expect((await runs.list({ from: null, to: null, kind: 'backtest', userId: ACCOUNT_A, limit: 10, cursor: null })).runs).toHaveLength(2);

    expect(await a.backtest.result({ runId: first.runId })).toEqual(first);
    await expect(b.backtest.result({ runId: first.runId })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(b.backtest.start(request(strategy.id))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses an unwired or failing history read and an empty window, storing no row, so the same inputs can run later', async () => {
    const down = setup({
      history: tradeHistoryPort({
        tradeUrl: 'http://trade.test',
        now: () => NOW,
        fetch: fakeFetch({ '/api/v1/ohlcv/BTC%2FUSDT': { status: 503, body: { intafacedCode: 'trade.unavailable' } } }),
      }),
    });
    const strategy = await saved(down.a);
    await expect(down.a.backtest.start(request(strategy.id))).rejects.toThrow(
      /quant\.backtest_lake_missing — the history read answered 503/,
    );
    const empty = setup({
      history: tradeHistoryPort({
        tradeUrl: 'http://trade.test',
        now: () => NOW,
        fetch: fakeFetch({ '/api/v1/ohlcv/BTC%2FUSDT': { status: 200, body: [] } }),
      }),
    });
    const other = await saved(empty.a);
    await expect(empty.a.backtest.start(request(other.id))).rejects.toThrow(/quant\.backtest_fills_missing/);
    const unwired = createQuantRouter({
      wired: true,
      venueVaultSet: false,
      limits,
      strategies: createMemoryStrategyRepository(),
    }).createCaller(signed(ACCOUNT_A));
    const third = await saved(unwired);
    await expect(unwired.backtest.start(request(third.id))).rejects.toThrow(/quant\.cost_unset — fees/);
    for (const { runs } of [down, empty]) {
      expect((await runs.list({ from: null, to: null, kind: null, userId: ACCOUNT_A, limit: 10, cursor: null })).runs).toEqual([]);
    }
  });

  it('reads the published fee for a symbol, and refuses a symbol the schedule leaves out', async () => {
    const { a } = setup();
    expect(await a.backtest.fee({ symbol: 'BTC/USDT' })).toEqual({
      symbol: 'BTC/USDT',
      version: 'local-test:v1',
      makerBps: 8,
      takerBps: 10,
    });
    await expect(a.backtest.fee({ symbol: 'DOGE/USDT' })).rejects.toThrow(
      /quant\.cost_unset — fees — the published schedule has no rate for DOGE\/USDT/,
    );
  });
});

describe('bar backtest disclosures and races', () => {
  it('says the version sets risk limits the backtest does not apply, and lists the modelling choices', async () => {
    const { a } = setup();
    const strategy = await saved(a);
    const result = await a.backtest.start(request(strategy.id));
    expect(result.fillTiming).toBe('next_open');
    expect(result.assumptions).toEqual(['long_only', 'averages_over_traded_bars', 'risk_limits_not_simulated']);
    // The report comes from the run's own trades: one round trip, 115 - 0.115 fee - (110 + 0.11 fee).
    expect(result.metrics.roundTrips.map((trip) => trip.profit)).toEqual(['4.775']);
    expect(result.metrics.trades.winRate).toEqual({ value: '100', reason: null });
    expect(result.metrics.returns.sharpe).toEqual({ value: null, reason: 'quant.risk_free_unset' });
    // A stored run read back carries the same report, derived again from what was stored.
    expect((await a.backtest.result({ runId: result.runId })).metrics).toEqual(result.metrics);
  });

  it('answers two presses under one key with the one stored run', async () => {
    const { a } = setup();
    const strategy = await saved(a);
    const [one, two] = await Promise.all([a.backtest.start(request(strategy.id)), a.backtest.start(request(strategy.id))]);
    expect(two.runId).toBe(one.runId);
    expect(two).toEqual(one);
  });

  it('a run that finishes second under a key answers the first one stored instead of failing', async () => {
    const runs = createMemoryRunRepository(RUN_RESULT_MAX_BYTES);
    const begin = { userId: ACCOUNT_A, idempotencyKey: 'algo:bt:race', kind: 'backtest' as const, strategyId: null, strategyVersion: null };
    const stored = (value: { n: number } | null) => ({ detail: null, response: value });
    const answer = await trackRun(
      runs,
      begin,
      async () => {
        // The other press finishes the same row while this one is still running.
        const row = await runs.replay(ACCOUNT_A, begin.idempotencyKey);
        await runs.finish({ id: row!.id, userId: ACCOUNT_A, outcome: 'ok', stored: stored({ n: 1 }) });
        return { n: 2 };
      },
      (value) => stored(value),
    );
    expect(answer).toEqual({ n: 1 });
  });
});

describe('run history, labels and the log', () => {
  it('lists own runs newest first; a label never changes the stored result; another account cannot see or rename them', async () => {
    const { a, b } = setup();
    const strategy = await saved(a);
    const first = await a.backtest.start(request(strategy.id));
    // Runs are stamped to the millisecond: wait one, so "newest first" is decided by time, not by a tie.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await a.backtest.start({ ...request(strategy.id), costs: { feeRole: 'maker', slippageBps: '2', delayBars: '0' } });
    const page = await a.backtest.history({ limit: 10 });
    expect(page.runs.map((row) => row.runId)).toEqual([second.runId, first.runId]);
    expect(page.runs[0]).toMatchObject({ strategyId: strategy.id, strategyVersion: 1, outcome: 'ok', label: null });

    expect(await a.backtest.rename({ runId: first.runId, label: '  hourly cross  ' })).toEqual({
      runId: first.runId,
      label: 'hourly cross',
    });
    expect((await a.backtest.history({ limit: 10 })).runs[1]!.label).toBe('hourly cross');
    expect(await a.backtest.result({ runId: first.runId })).toEqual(first);

    await expect(a.backtest.rename({ runId: first.runId, label: ' ' })).rejects.toThrow(/quant\.params_invalid — label/);
    await expect(b.backtest.rename({ runId: first.runId, label: 'mine' })).rejects.toThrow(/quant\.run_not_found/);
    expect((await b.backtest.history({ limit: 10 })).runs).toEqual([]);
    // One page at a time, still newest first.
    const one = await a.backtest.history({ limit: 1 });
    expect(one.runs.map((row) => row.runId)).toEqual([second.runId]);
    expect((await a.backtest.history({ limit: 1, cursor: one.nextCursor })).runs.map((row) => row.runId)).toEqual([first.runId]);
    // A strategy's own page lists only its runs.
    const copy = await a.studio.clone({
      strategyId: strategy.id,
      clientStrategyId: 'history-copy',
      idempotencyKey: 'studio.clone:history-copy',
    });
    const third = await a.backtest.start(request(copy.id));
    expect((await a.backtest.history({ limit: 10, strategyId: copy.id })).runs.map((row) => row.runId)).toEqual([third.runId]);
    expect((await a.backtest.history({ limit: 10, strategyId: strategy.id })).runs.map((row) => row.runId)).toEqual([
      second.runId,
      first.runId,
    ]);
    expect((await b.backtest.history({ limit: 10, strategyId: strategy.id })).runs).toEqual([]);
  });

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

  it('logs what was read, each fill and, as warnings, each gap and the choices that shaped the result', async () => {
    const { a } = setup();
    const strategy = await saved(a);
    const result = await a.backtest.start(request(strategy.id));
    expect(result.log[0]).toMatchObject({ level: 'info', code: 'bars_read', values: { bars: '8', expected: '8' } });
    expect(result.log.filter((line) => line.code === 'fill')).toHaveLength(result.trades.length);
    const warnings = result.log.filter((line) => line.level === 'warn');
    expect(warnings).toEqual([{ level: 'warn', code: 'assumption', ts: null, values: { name: 'risk_limits_not_simulated' } }]);
    expect(result.log[result.log.length - 1]).toMatchObject({ code: 'finished', values: { net: result.totals.net } });
  });
});

describe('history read', () => {
  it('asks for closed bars from the window start and keeps only whole bars inside it', async () => {
    const seen: string[] = [];
    const port = tradeHistoryPort({
      tradeUrl: 'http://trade.test/',
      now: () => T0 + 5 * HOUR + 1,
      fetch: fakeFetch({ '/api/v1/ohlcv/BTC%2FUSDT': { status: 200, body: candleRows() } }, seen),
    });
    const bars = await port.bars({ symbol: 'BTC/USDT', barSize: '1h', fromMs: T0 + HOUR, toMs: T0 + 10 * HOUR });
    // Bars 1..4 have closed by now; bar 5 is still open and bar 0 starts before the window.
    expect(bars.map((bar) => (bar.openTimeMs - T0) / HOUR)).toEqual([1, 2, 3, 4]);
    expect(seen).toEqual([`http://trade.test/api/v1/ohlcv/BTC%2FUSDT?timeframe=1h&since=${T0 + HOUR}&limit=${HISTORY_BARS_BACK}`]);
  });

  it('refuses a window that starts before the history read reaches, and rows that are not candles', async () => {
    const port = tradeHistoryPort({ tradeUrl: 'http://trade.test', now: () => NOW, fetch: fakeFetch({}) });
    await expect(port.bars({ symbol: 'BTC/USDT', barSize: '1h', fromMs: NOW - (HISTORY_BARS_BACK + 1) * HOUR, toMs: NOW })).rejects.toThrow(
      /quant\.backtest_history_range/,
    );
    const bad = tradeHistoryPort({
      tradeUrl: 'http://trade.test',
      now: () => NOW,
      fetch: fakeFetch({ '/api/v1/ohlcv/BTC%2FUSDT': { status: 200, body: [[T0, 100, 100, 100, 100, 1]] } }),
    });
    await expect(bad.bars({ symbol: 'BTC/USDT', barSize: '1h', fromMs: T0, toMs: NOW })).rejects.toThrow(/not candles/);
    const notPrices = tradeHistoryPort({
      tradeUrl: 'http://trade.test',
      now: () => NOW,
      fetch: fakeFetch({ '/api/v1/ohlcv/BTC%2FUSDT': { status: 200, body: [[T0, '1e3', '100', '100', '100', '1']] } }),
    });
    await expect(notPrices.bars({ symbol: 'BTC/USDT', barSize: '1h', fromMs: T0, toMs: NOW })).rejects.toThrow(
      /quant\.backtest_lake_missing.*not candles/,
    );
    const twice = tradeHistoryPort({
      tradeUrl: 'http://trade.test',
      now: () => NOW,
      fetch: fakeFetch({ '/api/v1/ohlcv/BTC%2FUSDT': { status: 200, body: [candleRows()[0], candleRows()[0]] } }),
    });
    await expect(twice.bars({ symbol: 'BTC/USDT', barSize: '1h', fromMs: T0, toMs: NOW })).rejects.toThrow(/two candles for one interval/);
    // The oldest start the read accepts is one bar short of the route's cap, so the route never counts one over it.
    await expect(port.bars({ symbol: 'BTC/USDT', barSize: '1h', fromMs: NOW - HISTORY_BARS_BACK * HOUR, toMs: NOW })).rejects.toThrow(
      /quant\.backtest_history_range/,
    );
  });
});

describe('honest results: split, computed verdict, variant count (AL-backtest-04)', () => {
  // The chance maximum is set wide (1): this test is about the out-of-sample criteria, not chance (#8 tests that).
  const CRITERIA = { minTrades: '0', minReturnPercent: '-100', maxDrawdownPercent: '100', maxShortfallPercent: null, maxPValue: '1' };

  it('splits off the latest third, computes the verdict, names the blank criterion, and ignores a typed verdict', async () => {
    const { a } = setup({ judgement: { ...NO_JUDGEMENT, criteria: CRITERIA } });
    const strategy = await saved(a);
    const result = await a.backtest.start({ ...request(strategy.id), split: { preset: '1/3' }, outOfSampleStatus: 'passed' });
    // Eight hours: the latest third starts 2h40m before the end, moved up to the next bar open at 06:00.
    expect(result.split).toEqual({ preset: '1/3', outOfSampleFrom: new Date(T0 + 6 * HOUR).toISOString() });
    expect(result.sections?.inSample).toMatchObject({ from: new Date(T0).toISOString(), to: new Date(T0 + 6 * HOUR).toISOString() });
    expect(result.verdict).toMatchObject({ status: 'inconclusive', reasons: ['criteria_unset'], unset: ['maxShortfallPercent'] });
    expect(result.ignoredInputs).toEqual(['outOfSampleStatus']);
    expect(result.holdout).toEqual({ enforced: false, from: null });

    const judged = setup({ judgement: { ...NO_JUDGEMENT, criteria: { ...CRITERIA, maxShortfallPercent: '100' } } });
    const other = await saved(judged.a);
    const computed = await judged.a.backtest.start({ ...request(other.id), split: { preset: '1/3' }, outOfSampleStatus: 'failed' });
    expect(computed.verdict.status).toBe('passed');
    expect(computed.ignoredInputs).toEqual(['outOfSampleStatus']);
    // Read back later, the stored run carries the verdict the service computed, not anything a request sent.
    expect((await judged.a.backtest.result({ runId: computed.runId })).verdict).toEqual(computed.verdict);
  });

  it('counts each distinct run of the strategy on its symbol and bar size; a replay is the same variant', async () => {
    const { a, b } = setup();
    const strategy = await saved(a);
    const counts: (number | null)[] = [];
    for (const slippageBps of ['0', '1', '2', '3', '4']) {
      counts.push(
        (await a.backtest.start({ ...request(strategy.id), costs: { feeRole: 'taker', slippageBps, delayBars: '0' } })).variantCount,
      );
    }
    expect(counts).toEqual([1, 2, 3, 4, 5]);
    expect((await a.backtest.start({ ...request(strategy.id), strategyVariantCount: 1 })).variantCount).toBe(1);
    const theirs = await saved(b);
    expect((await b.backtest.start(request(theirs.id))).variantCount).toBe(1);
  });

  it('keeps the in-sample part clear of the owner holdout when asked, and refuses when the owner has not set it', async () => {
    const blank = setup();
    const strategy = await saved(blank.a);
    const asked = { ...request(strategy.id), split: { preset: '1/3' }, enforceHoldout: true };
    await expect(blank.a.backtest.start(asked)).rejects.toThrow(/quant\.holdout_date_unset/);
    // The holdout begins 44 hours before now, at 04:00: the in-sample part runs to 06:00 and reaches into it.
    const close = setup({ judgement: { ...NO_JUDGEMENT, holdoutStart: 'PT44H' } });
    const near = await saved(close.a);
    await expect(close.a.backtest.start({ ...asked, strategyId: near.id })).rejects.toThrow(/quant\.holdout_overlap/);
    const clear = setup({ judgement: { ...NO_JUDGEMENT, holdoutStart: 'PT40H' } });
    const far = await saved(clear.a);
    const result = await clear.a.backtest.start({ ...asked, strategyId: far.id });
    expect(result.holdout).toEqual({ enforced: true, from: new Date(T0 + 8 * HOUR).toISOString() });
    // The owner moves the holdout earlier: the stored run reads back as it ran, and nothing new runs into the holdout.
    const moved = setup({ judgement: { ...NO_JUDGEMENT, holdoutStart: 'PT44H' }, stores: clear });
    const replay = await moved.a.backtest.start({ ...asked, strategyId: far.id });
    expect(replay).toEqual(result);
    await expect(moved.a.backtest.start({ ...asked, strategyId: far.id, cash: '2000' })).rejects.toThrow(/quant\.holdout_overlap/);
    await expect(clear.a.backtest.start({ ...asked, strategyId: far.id, split: { preset: 'thirds' } })).rejects.toThrow(
      /quant\.backtest_window_invalid — split/,
    );
  });

  it('carries every check with its evidence, from the owner thresholds as they stood when it ran, the same on every read', async () => {
    const thresholds = { maxSampleGapPercent: '1000', maxVariants: '1', maxOffsetShiftPercent: null };
    const { a } = setup({ judgement: { ...NO_JUDGEMENT, checks: thresholds } });
    const strategy = await saved(a);
    const first = await a.backtest.start({ ...request(strategy.id), split: { preset: '1/3' } });
    // The sensitivity run starts at the window's second bar.
    expect(first.offsetRun).toMatchObject({ from: new Date(T0 + HOUR).toISOString() });
    const checks = Object.fromEntries(first.checks.map((check) => [check.name, check]));
    expect(first.checks).toHaveLength(10);
    expect(checks.sample_gap).toMatchObject({ status: 'clear', threshold: '1000' });
    expect(checks.variant_count).toMatchObject({ status: 'clear', evidence: { variants: '1' } });
    expect(checks.bar_offset).toMatchObject({ status: 'not_set', threshold: null });
    expect(checks.look_ahead!.status).toBe('by_construction');
    const second = await a.backtest.start({
      ...request(strategy.id),
      split: { preset: '1/3' },
      costs: { feeRole: 'taker', slippageBps: '9', delayBars: '0' },
    });
    expect(second.checks.find((check) => check.name === 'variant_count')).toMatchObject({ status: 'warning', evidence: { variants: '2' } });
    expect((await a.backtest.result({ runId: second.runId })).checks).toEqual(second.checks);
  });

  it('starts the one-bar-later run at the second traded bar, also when the window opens in a gap', async () => {
    const fees: FeePort = { wired: true, fee: async () => ({ version: 'TEST-1', makerBps: 5, takerBps: 10 }) };
    const strategy = { id: 'strategy-1', version: 1, modules: RULES, risk: { maxDrawdown: '', maxNotional: '', kill: '' } };
    const prepared = await prepareBacktest(request(strategy.id), strategy, fees, NOW, NO_JUDGEMENT);
    // No trade in the first three hours: the first bar opens at 03:00, the second at 04:00.
    const bars = candleRows()
      .slice(3)
      .map(([openTimeMs, open, high, low, close]) => ({
        openTimeMs,
        open: parseAmount(open),
        high: parseAmount(high),
        low: parseAmount(low),
        close: parseAmount(close),
      }));
    const ran = runOnBars(prepared, bars);
    expect(ran.offsetRun?.from).toBe(new Date(T0 + 4 * HOUR).toISOString());
    expect(runOnBars(prepared, bars.slice(0, 2)).offsetRun).toBeNull();
  });

  it('keeps the run key when the owner changes a criterion or a threshold, so the same inputs stay one variant', async () => {
    const fees: FeePort = { wired: true, fee: async () => ({ version: 'TEST-1', makerBps: 5, takerBps: 10 }) };
    const strategy = { id: 'strategy-1', version: 1, modules: RULES, risk: { maxDrawdown: '', maxNotional: '', kill: '' } };
    const input = { ...request(strategy.id), split: { preset: '1/3' } };
    const before = await prepareBacktest(input, strategy, fees, NOW, NO_JUDGEMENT);
    const after = await prepareBacktest(input, strategy, fees, NOW, {
      ...NO_JUDGEMENT,
      criteria: { minTrades: '1', minReturnPercent: '0', maxDrawdownPercent: '10', maxShortfallPercent: '5', maxPValue: '0.05' },
      checks: { maxSampleGapPercent: '5', maxVariants: '3', maxOffsetShiftPercent: '1' },
    });
    expect(after.key).toBe(before.key);
    expect(after.checks.maxVariants).toBe('3');
  });

  it('refuses a replay whose stored result no longer reads, and runs nothing again', async () => {
    const { a, runs, seen } = setup();
    const strategy = await saved(a);
    await a.backtest.start(request(strategy.id));
    const replay = runs.replay;
    runs.replay = async (userId, key) => {
      const row = await replay(userId, key);
      return row ? { ...row, response: { symbol: 'BTC/USDT' } } : row;
    };
    const bars = () => seen.filter((url) => url.includes('/ohlcv/')).length;
    const reads = bars();
    await expect(a.backtest.start(request(strategy.id))).rejects.toThrow(/quant\.run_immutable — run — its stored result cannot be read/);
    expect(bars()).toBe(reads);
  });
});

describe('simulated margin account (AL-backtest-02, J-algo-dev-02 #5)', () => {
  /** The venue's published rules for BTC (20x, 0.5 %), read through a stub of svc-trade's public route. */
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
      // At 20x the venue's 5 % maintenance closes at a margin level of 100 %: a warning at 80 % would never come first.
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

describe('risk screen (AL-risk-01)', () => {
  const CAPS = { depositPercent: '10', maxPositionNotional: '500', maxDailyLoss: '50', equityFloor: '900' };

  it('starts with every cap blank and trading off; a blank cap refuses the switch by name and it stays off', async () => {
    const { a, b } = setup();
    const strategy = await saved(a);
    const fresh = await a.risk.get({ strategyId: strategy.id });
    expect(fresh).toMatchObject({
      caps: { depositPercent: null, maxPositionNotional: null, maxDailyLoss: null, equityFloor: null },
      floorPolicy: 'reduce_only',
      unset: ['depositPercent', 'maxPositionNotional', 'maxDailyLoss', 'equityFloor'],
      trading: { on: false, version: null, offByNewVersion: false },
      latestVersion: 1,
    });
    await a.risk.set({ strategyId: strategy.id, caps: { ...CAPS, depositPercent: ' ' }, floorPolicy: '' });
    await expect(a.risk.trading({ strategyId: strategy.id, on: true })).rejects.toThrow(
      /^quant\.risk_cap_unset — trading stays off — still blank: Deposit-percentage cap$/,
    );
    expect((await a.risk.get({ strategyId: strategy.id })).trading.on).toBe(false);
    await expect(b.risk.get({ strategyId: strategy.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(b.risk.trading({ strategyId: strategy.id, on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a cap that is not an amount above 0, a deposit share over 100 and an unknown policy, saving nothing', async () => {
    const { a } = setup();
    const strategy = await saved(a);
    for (const caps of [
      { ...CAPS, maxDailyLoss: '0' },
      { ...CAPS, equityFloor: '-1' },
      { ...CAPS, depositPercent: '100.01' },
    ]) {
      await expect(a.risk.set({ strategyId: strategy.id, caps, floorPolicy: '' })).rejects.toThrow(/^quant\.risk_cap_invalid/);
    }
    await expect(a.risk.set({ strategyId: strategy.id, caps: CAPS, floorPolicy: 'liquidate' })).rejects.toThrow(
      /^quant\.risk_cap_invalid — floor policy/,
    );
    expect((await a.risk.get({ strategyId: strategy.id })).updatedAt).toBeNull();
  });

  it('turns on with every cap set, only for that version: a new version, or clearing a cap, turns it off again', async () => {
    const { a } = setup();
    const strategy = await saved(a);
    await a.risk.set({ strategyId: strategy.id, caps: CAPS, floorPolicy: 'close_out' });
    const on = await a.risk.trading({ strategyId: strategy.id, on: true });
    expect(on.trading).toEqual({ on: true, version: 1, offByNewVersion: false });
    expect(on).toMatchObject({ unset: [], floorPolicy: 'close_out', caps: CAPS });

    await a.studio.update({
      name: 'cross',
      blocks: [],
      modules: { ...RULES, signal: { ...RULES.signal, slow: '3' } },
      risk: { maxDrawdown: '500', maxNotional: '10000', kill: '100' },
      cash: '1000',
      environment: 'paper',
      id: strategy.id,
      idempotencyKey: `studio.update:${strategy.id}:v2`,
    });
    const after = await a.risk.get({ strategyId: strategy.id });
    expect(after.latestVersion).toBe(2);
    expect(after.trading).toEqual({ on: false, version: 1, offByNewVersion: true });

    expect((await a.risk.trading({ strategyId: strategy.id, on: true })).trading.on).toBe(true);
    const cleared = await a.risk.set({ strategyId: strategy.id, caps: { ...CAPS, maxDailyLoss: '' }, floorPolicy: 'close_out' });
    expect(cleared.trading.on).toBe(false);
    expect(cleared.unset).toEqual(['maxDailyLoss']);
  });

  it("applies the strategy's equity-stop floor to its bar backtests, as part of the run key", async () => {
    const { a } = setup();
    const strategy = await saved(a);
    const plain = await a.backtest.start(request(strategy.id));
    expect(plain.riskEvents).toEqual([]);
    await a.risk.set({ strategyId: strategy.id, caps: { ...CAPS, equityFloor: '999.99' }, floorPolicy: 'close_out' });
    const floored = await a.backtest.start(request(strategy.id));
    expect(floored.runKey).not.toBe(plain.runKey);
    expect(floored.riskEvents).toHaveLength(1);
    expect(floored.riskEvents[0]).toMatchObject({ kind: 'equity_stop', mode: 'close_out', floor: '999.99' });
    expect(floored.trades.filter((t) => t.reason === 'close_out')).toHaveLength(1);
    expect(floored.totals.openQty).toBe('0');
    expect(floored.assumptions).toContain('equity_stop_at_bar_low');
  });
});

/** Every out-of-sample criterion set wide (TEST), so only the chance tests can keep a verdict from passing. */
const WIDE = { minTrades: '0', minReturnPercent: '-100', maxDrawdownPercent: '100', maxShortfallPercent: '1000' };

describe('J-algo-dev-02 #8 a search of 20 variants, tested against chance', () => {
  const grid = { fast: ['1', '2', '3', '4', '5'], slow: ['2', '3', '4', '5', '6', '7'] };

  // Catches: a search variant counted as one trial (or as only those before it), so its Sharpe is deflated too little and luck reads as skill; the counts and the deflation are runtime figures no type or schema checks.
  it('runs every fast and slow pair as its own stored run, each counting all 20 trials, and deflates the Sharpe for them', async () => {
    const { a, runs } = setup({ judgement: { ...NO_JUDGEMENT, criteria: { ...WIDE, maxPValue: '0.05' } } });
    const strategy = await saved(a);
    const search = await a.backtest.search({ ...request(strategy.id), split: { preset: '1/3' }, grid });
    expect(search.variants).toHaveLength(20);
    expect(search.variants.map((v) => `${v.fast}/${v.slow}`)).toContain('5/7');
    expect(new Set(search.variants.map((v) => v.runId)).size).toBe(20);
    expect(search.variants.every((v) => v.variantCount === 20)).toBe(true);
    expect((await runs.list({ from: null, to: null, kind: 'backtest', userId: ACCOUNT_A, limit: 50, cursor: null })).runs).toHaveLength(20);

    const opened = await a.backtest.result({ runId: search.variants[0]!.runId });
    expect(opened.search).toMatchObject({ fast: '1', slow: '2', searchKey: search.searchKey });
    const named = Object.fromEntries(opened.checks.map((check) => [check.name, check]));
    // The deflated Sharpe sits beside the raw one: the raw less what the best of 20 luck-only trials would show.
    const sharpe = named.deflated_sharpe!;
    expect(sharpe.threshold).toBe('0.05');
    expect(sharpe.evidence.trials).toBe('20');
    const raw = Number(sharpe.evidence.rawSharpe);
    const benchmark = Number(sharpe.evidence.expectedMaxSharpe);
    expect(benchmark).toBeGreaterThan(0);
    expect(Number(sharpe.evidence.deflatedSharpe)).toBeCloseTo(raw - benchmark, 3);
    // The same pair run alone is one trial, which expects no luck at all: only the search's 20 trials deflate it.
    const fresh = setup({ judgement: { ...NO_JUDGEMENT, criteria: { ...WIDE, maxPValue: '0.05' } } });
    const once = await fresh.a.backtest.start({ ...request((await saved(fresh.a)).id), split: { preset: '1/3' } });
    const alone = once.checks.find((check) => check.name === 'deflated_sharpe')!;
    expect(alone.evidence).toMatchObject({ trials: '1', expectedMaxSharpe: '0.0000', rawSharpe: sharpe.evidence.rawSharpe });

    // The random-signal control: 39 controls on the same bars and costs, the run's return against them.
    const control = named.random_control!;
    expect(opened.controls).toMatchObject({ runs: 39 });
    expect(opened.controls!.returnPercents).toHaveLength(39);
    expect(control.evidence).toMatchObject({ controls: '39', returnPercent: opened.metrics.returns.netPercent.value });
    const asGood = Number(control.evidence.controlsAsGood);
    expect(control.evidence.pValue).toBe(((1 + asGood) / 40).toFixed(4));
    // The run again one bar late and at double costs.
    expect(opened.stressRun).toMatchObject({ delayBars: 1, feeBps: 20, slippageBps: '0' });
    expect(named.late_and_costly!.evidence).toMatchObject({
      delayBars: '1',
      feeBps: '20',
      stressedReturnPercent: opened.stressRun!.returnPercent.value,
    });
    // The same controls come back on every read: they are stored with the run, from a seed of its key.
    expect((await a.backtest.result({ runId: opened.runId })).controls).toEqual(opened.controls);
  });

  // Catches: a result that fails a chance test still reading passed, or a blank maximum letting it pass; the verdict is computed at runtime from owner values, so types and schemas cannot see it.
  it('reads not distinguishable from chance, never passed, when any chance test is over the maximum', async () => {
    const strict = setup({ judgement: { ...NO_JUDGEMENT, criteria: { ...WIDE, maxPValue: '0.05' } } });
    const strategy = await saved(strict.a);
    const result = await strict.a.backtest.start({ ...request(strategy.id), split: { preset: '1/3' } });
    const failed = result.checks.filter((check) => ['deflated_sharpe', 'random_control', 'late_and_costly'].includes(check.name));
    expect(failed.some((check) => check.status === 'warning')).toBe(true);
    expect(result.verdict.status).toBe('failed');
    expect(result.verdict.reasons).toEqual(['not_distinguishable_from_chance']);
    // The same run judged with a maximum every p-value meets passes: only the chance tests stood in its way.
    const loose = setup({ judgement: { ...NO_JUDGEMENT, criteria: { ...WIDE, maxPValue: '1' } } });
    const same = await saved(loose.a);
    const passed = await loose.a.backtest.start({ ...request(same.id), split: { preset: '1/3' } });
    expect(passed.verdict).toMatchObject({ status: 'passed', reasons: [] });
    // A blank maximum is named and the verdict is inconclusive, never passed.
    const blank = setup({ judgement: { ...NO_JUDGEMENT, criteria: { ...WIDE, maxPValue: null } } });
    const third = await saved(blank.a);
    const unjudged = await blank.a.backtest.start({ ...request(third.id), split: { preset: '1/3' } });
    expect(unjudged.verdict).toMatchObject({ status: 'inconclusive', unset: ['maxPValue'] });
  });

  // Catches: p-values checked together left uncorrected, corrected in the wrong order, or a blank maximum assumed; the arithmetic and the refusal are runtime behaviour no schema holds.
  it('checks several strategies together, each p-value Holm-corrected, and refuses a blank maximum by name', async () => {
    const { a } = setup({ judgement: { ...NO_JUDGEMENT, criteria: { ...WIDE, maxPValue: '0.05' } } });
    const first = await saved(a);
    const second = await a.studio.save({
      name: 'cross two',
      blocks: [],
      modules: { ...RULES, signal: { ...RULES.signal, slow: '3' } },
      risk: { maxDrawdown: '500', maxNotional: '10000', kill: '100' },
      cash: '1000',
      environment: 'paper',
      clientStrategyId: 'client-rules-two',
      idempotencyKey: 'studio.save:client-rules-two',
    });
    const one = await a.backtest.start(request(first.id));
    const two = await a.backtest.start(request(second.id));
    const together = await a.backtest.chance({ runIds: [one.runId, two.runId] });
    expect(together.maxPValue).toBe('0.05');
    expect(together.rows.map((row) => row.strategyId)).toEqual([first.id, second.id]);
    const ps = together.rows.map((row) => Number(row.pValue));
    // Holm with two: the smaller doubles, the larger stays, and neither falls below the one before it.
    const [low, high] = ps[0]! <= ps[1]! ? [0, 1] : [1, 0];
    expect(Number(together.rows[low]!.holmPValue)).toBeCloseTo(Math.min(1, 2 * ps[low]!), 4);
    expect(Number(together.rows[high]!.holmPValue)).toBeCloseTo(Math.max(Math.min(1, 2 * ps[low]!), ps[high]!), 4);
    for (const row of together.rows) expect(row.distinguishable).toBe(Number(row.holmPValue) <= 0.05);

    const blank = setup({ judgement: { ...NO_JUDGEMENT, criteria: { ...WIDE, maxPValue: null } } });
    const s = await saved(blank.a);
    const r = await blank.a.backtest.start(request(s.id));
    await expect(blank.a.backtest.chance({ runIds: [r.runId, r.runId] })).rejects.toThrow(/quant\.chance_p_value_unset/);
  });

  // Catches: a search that runs and stores nothing useful, repeats a variant, or runs past its cap; the grid schema allows each of these lists.
  it('refuses a search with no pair, a repeated input, or more pairs than one search may try, running nothing', async () => {
    const { a, runs } = setup();
    const strategy = await saved(a);
    await expect(a.backtest.search({ ...request(strategy.id), grid: { fast: ['5'], slow: ['3'] } })).rejects.toThrow(
      /quant\.search_invalid/,
    );
    await expect(a.backtest.search({ ...request(strategy.id), grid: { fast: ['1', '1'], slow: ['3'] } })).rejects.toThrow(/repeats/);
    const many = Array.from({ length: 7 }, (_, i) => String(i + 1));
    const more = Array.from({ length: 7 }, (_, i) => String(i + 20));
    await expect(a.backtest.search({ ...request(strategy.id), grid: { fast: many, slow: more } })).rejects.toThrow(/more than the 25/);
    expect((await runs.list({ from: null, to: null, kind: 'backtest', userId: ACCOUNT_A, limit: 10, cursor: null })).runs).toEqual([]);
  });
});

describe('J-algo-dev-02 #9 a scalping exit filled inside a bar', () => {
  // Catches: an exit filled inside a bar going unnamed, or the next-open run made from the wrong fills; the simulator's fill prices are runtime figures no type checks.
  it('names each fill assumed inside a bar and shows the same run with those fills at the next bar open beside it', async () => {
    const { a } = setup();
    // A tight take profit: the bar after the entry reaches it, and the run assumes a fill at that level inside the bar.
    const strategy = await saved(a, { ...RULES, exit: { stopLossPercent: '', takeProfitPercent: '5' } });
    const result = await a.backtest.start(request(strategy.id));
    const exit = result.trades.find((trade) => trade.reason === 'take_profit');
    expect(exit).toMatchObject({ barPrice: '115.5' });
    expect(result.nextOpenRun).toMatchObject({ insideBarFills: 1 });
    const check = result.checks.find((c) => c.name === 'inside_bar_fills')!;
    expect(check.status).toBe('warning');
    expect(check.evidence).toMatchObject({
      insideBarFills: '1',
      returnPercent: result.metrics.returns.netPercent.value,
      nextOpenReturnPercent: result.nextOpenRun!.returnPercent.value,
    });
    expect(check.evidence.nextOpenReturnPercent).not.toBe(check.evidence.returnPercent);
    // A strategy with no exit inside a bar raises no notice, and its next-open run is the run itself.
    const other = setup();
    const plain = await other.a.backtest.start(request((await saved(other.a)).id));
    expect(plain.checks.find((c) => c.name === 'inside_bar_fills')).toMatchObject({ status: 'clear', evidence: { insideBarFills: '0' } });
  });
});
