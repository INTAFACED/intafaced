import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';
import {
  quantAccountRulesSchema,
  quantBacktestFeeSchema,
  quantBacktestHistorySchema,
  quantBacktestInputSchema,
  quantBacktestResultSchema,
  quantChanceTogetherSchema,
  quantSearchGridSchema,
  quantSearchResultSchema,
} from './quant-algo.js';
import { quantMonteCarloSchema } from './quant-research.js';
import {
  quantAccountField,
  quantCostEvidenceSchema,
  quantEnvironmentInputSchema,
  quantWalkForwardRunOutputSchema,
  quantWriteKeyField,
} from './quant-wire.js';

const ACCESS = { caller: 'jurisdiction', module: 'quant', plane: 'fiat' } as const;
const base = { service: 'svc-quant', module: 'quant', transport: 'trpc', access: ACCESS } as const;

const RUN_REFUSALS = {
  'quant.database_url_unset': 'PRECONDITION_FAILED',
  'quant.database_pool_max_unset': 'PRECONDITION_FAILED',
  'quant.studio_not_found': 'NOT_FOUND',
  'quant.params_invalid': 'BAD_REQUEST',
  'quant.quota_unset': 'PRECONDITION_FAILED',
  'quant.quota_exceeded': 'PRECONDITION_FAILED',
  'quant.quota_profile_unset': 'PRECONDITION_FAILED',
  'quant.run_result_cap_unset': 'PRECONDITION_FAILED',
  'quant.run_result_too_large': 'PRECONDITION_FAILED',
  'quant.run_immutable': 'BAD_REQUEST',
} as const satisfies Refusals;

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T04:00:00.000Z';
const T2 = '2026-01-01T08:00:00.000Z';

export const QUANT_BACKTEST_RUN = defineProcedure({
  ...base,
  name: 'quant.backtest.run',
  kind: 'mutation',
  path: 'backtest.run',
  refusals: {
    ...RUN_REFUSALS,
    'quant.idempotency_key_unset': 'BAD_REQUEST',
    'quant.idempotency_conflict': 'BAD_REQUEST',
    'quant.environment_required': 'BAD_REQUEST',
    'quant.environment_unknown': 'BAD_REQUEST',
    'quant.simulated_as_live': 'BAD_REQUEST',
    'quant.strategy_version_unset': 'BAD_REQUEST',
    'quant.backtest_walk_forward_required': 'BAD_REQUEST',
    'quant.backtest_surface_refused': 'BAD_REQUEST',
    'quant.backtest_lake_missing': 'PRECONDITION_FAILED',
    'quant.backtest_fills_missing': 'PRECONDITION_FAILED',
  },
  input: z
    .object({
      strategyId: z.string(),
      strategyVersion: z.number().int().positive().optional().nullable(),
      symbol: z.string(),
      walkForward: z
        .object({
          inSampleFrom: z.string().optional(),
          inSampleTo: z.string().optional(),
          outOfSampleFrom: z.string().optional(),
          outOfSampleTo: z.string().optional(),
        })
        .optional()
        .nullable(),
      outOfSampleStatus: z.enum(['passed', 'failed', 'inconclusive']).optional().nullable(),
      costModel: z
        .object({
          fees: quantCostEvidenceSchema.optional().nullable(),
          slippage: quantCostEvidenceSchema.optional().nullable(),
          latency: quantCostEvidenceSchema.optional().nullable(),
        })
        .optional()
        .nullable(),
      strategyVariantCount: z.number().int().optional(),
      ...quantAccountField,
      ...quantWriteKeyField,
    })
    .merge(quantEnvironmentInputSchema),
  output: quantWalkForwardRunOutputSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        strategyId: 's-1',
        symbol: 'BTC/USDT',
        walkForward: { inSampleFrom: T0, inSampleTo: T1, outOfSampleFrom: T1, outOfSampleTo: T2 },
        environment: 'backtest',
        idempotencyKey: 'bt-1',
      },
    },
    { verdict: 'accept', input: { strategyId: 's-1', symbol: 'BTC/USDT', walkForward: null, environment: 'backtest' } },
    { verdict: 'refuse', input: { symbol: 'BTC/USDT', environment: 'backtest' } },
    { verdict: 'refuse', input: { strategyId: 's-1', symbol: 'BTC/USDT', outOfSampleStatus: 'great' } },
    { verdict: 'refuse', input: { strategyId: 's-1', symbol: 'BTC/USDT', strategyVersion: 0 } },
  ],
});

export const QUANT_BACKTEST_FEE = defineProcedure({
  ...base,
  name: 'quant.backtest.fee',
  kind: 'query',
  path: 'backtest.fee',
  refusals: { 'quant.cost_unset': 'BAD_REQUEST' },
  input: z.object({ symbol: z.string().min(1).max(32) }),
  output: quantBacktestFeeSchema,
  samples: [
    { verdict: 'accept', input: { symbol: 'BTC/USDT' } },
    { verdict: 'refuse', input: { symbol: '' } },
    { verdict: 'refuse', input: { symbol: 'X'.repeat(33) } },
  ],
});

export const QUANT_BACKTEST_ACCOUNT_RULES = defineProcedure({
  ...base,
  name: 'quant.backtest.accountRules',
  kind: 'query',
  path: 'backtest.accountRules',
  refusals: { 'quant.account_rule_unset': 'BAD_REQUEST' },
  input: z.object({ symbol: z.string().min(1).max(32) }),
  output: quantAccountRulesSchema,
  samples: [
    { verdict: 'accept', input: { symbol: 'BTC/USDT' } },
    { verdict: 'refuse', input: { symbol: '' } },
  ],
});

export const QUANT_BACKTEST_START = defineProcedure({
  ...base,
  name: 'quant.backtest.start',
  kind: 'mutation',
  path: 'backtest.start',
  refusals: {
    ...RUN_REFUSALS,
    'quant.idempotency_key_required': 'BAD_REQUEST',
    'quant.idempotency_key_invalid': 'BAD_REQUEST',
    'quant.idempotency_key_reused': 'CONFLICT',
    'quant.backtest_rules_required': 'BAD_REQUEST',
    'quant.param_unset': 'BAD_REQUEST',
    'quant.param_out_of_range': 'BAD_REQUEST',
    'quant.sizing_rule_unset': 'BAD_REQUEST',
    'quant.cash_unset': 'BAD_REQUEST',
    'quant.backtest_window_invalid': 'BAD_REQUEST',
    'quant.backtest_window_open': 'BAD_REQUEST',
    'quant.fill_timing_unset': 'BAD_REQUEST',
    'quant.cost_unset': 'BAD_REQUEST',
    'quant.holdout_date_unset': 'BAD_REQUEST',
    'quant.holdout_overlap': 'BAD_REQUEST',
    'quant.account_rule_unset': 'BAD_REQUEST',
    'quant.backtest_history_range': 'BAD_REQUEST',
    'quant.backtest_lake_missing': 'PRECONDITION_FAILED',
    'quant.backtest_fills_missing': 'PRECONDITION_FAILED',
  },
  input: quantBacktestInputSchema.extend(quantAccountField),
  output: quantBacktestResultSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        strategyId: 's-1',
        strategyVersion: 1,
        cash: '10000',
        from: T0,
        to: T2,
        fillTiming: 'next_open',
        costs: { feeRole: 'taker', slippageBps: '5', delayBars: '0' },
      },
    },
    {
      verdict: 'accept',
      input: {
        strategyId: 's-1',
        strategyVersion: 1,
        cash: '',
        from: '',
        to: '',
        fillTiming: '',
        costs: { feeRole: '', slippageBps: '', delayBars: '' },
        split: { preset: '1/2' },
        enforceHoldout: true,
        simulatedAccount: { leverage: '2' },
        accountId: ACCOUNT,
      },
    },
    { verdict: 'refuse', input: { strategyId: '', strategyVersion: 1, cash: '1', from: T0, to: T2, fillTiming: '', costs: {} } },
    {
      verdict: 'refuse',
      input: {
        strategyId: 's-1',
        strategyVersion: 0,
        cash: '1',
        from: T0,
        to: T2,
        fillTiming: '',
        costs: { feeRole: '', slippageBps: '', delayBars: '' },
      },
    },
  ],
});

export const QUANT_BACKTEST_HISTORY_PAGE_MAX = 50;

const STORED_RUN = { 'quant.run_not_found': 'NOT_FOUND', 'quant.params_invalid': 'BAD_REQUEST' } as const satisfies Refusals;

export const QUANT_BACKTEST_RESULT = defineProcedure({
  ...base,
  name: 'quant.backtest.result',
  kind: 'query',
  path: 'backtest.result',
  refusals: STORED_RUN,
  input: z.object({ runId: z.string().min(1), ...quantAccountField }),
  output: quantBacktestResultSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'r-1' } },
    { verdict: 'refuse', input: { runId: '' } },
  ],
});

export const QUANT_BACKTEST_MONTE_CARLO = defineProcedure({
  ...base,
  name: 'quant.backtest.monteCarlo',
  kind: 'query',
  path: 'backtest.monteCarlo',
  refusals: {
    ...STORED_RUN,
    'quant.montecarlo_runs_unset': 'PRECONDITION_FAILED',
    'quant.montecarlo_min_trades_unset': 'PRECONDITION_FAILED',
    'quant.montecarlo_trades_insufficient': 'PRECONDITION_FAILED',
  },
  input: z.object({
    runId: z.string().min(1).max(128),
    seed: z.number().int().min(0).max(2_147_483_647),
    ...quantAccountField,
  }),
  output: quantMonteCarloSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'r-1', seed: 7 } },
    { verdict: 'refuse', input: { runId: 'r-1', seed: -1 } },
    { verdict: 'refuse', input: { runId: '', seed: 7 } },
  ],
});

/** The most variants one search may try (J-algo-dev-02 #8): a search runs each one in full, controls included. */
export const QUANT_SEARCH_VARIANTS_MAX = 25;

/**
 * A search over the signal's fast and slow averages (J-algo-dev-02 #8): every pair from the two lists that keeps fast
 * under slow, each run in full on the same window and costs and stored as its own run. Every variant of one search is
 * counted against all the trials the search made, so the result's checks deflate for them.
 */
export const QUANT_BACKTEST_SEARCH = defineProcedure({
  ...base,
  name: 'quant.backtest.search',
  kind: 'mutation',
  path: 'backtest.search',
  refusals: {
    ...QUANT_BACKTEST_START.refusals,
    'quant.search_invalid': 'BAD_REQUEST',
  },
  input: quantBacktestInputSchema.extend({ grid: quantSearchGridSchema, ...quantAccountField }),
  output: quantSearchResultSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        strategyId: 's-1',
        strategyVersion: 1,
        cash: '10000',
        from: T0,
        to: T2,
        fillTiming: 'next_open',
        costs: { feeRole: 'taker', slippageBps: '5', delayBars: '0' },
        grid: { fast: ['1', '2'], slow: ['3', '4'] },
      },
    },
    {
      verdict: 'refuse',
      input: {
        strategyId: 's-1',
        strategyVersion: 1,
        cash: '10000',
        from: T0,
        to: T2,
        fillTiming: 'next_open',
        costs: { feeRole: 'taker', slippageBps: '5', delayBars: '0' },
        grid: { fast: [], slow: ['3'] },
      },
    },
  ],
});

/**
 * Several stored runs checked against chance together (J-algo-dev-02 #8): each run's p-value, the largest of its chance
 * tests, and that p-value Holm-corrected for the number of runs checked. A run whose corrected p-value is over the
 * owner's maximum is not distinguishable from chance. A blank maximum refuses by name; nothing is assumed.
 */
export const QUANT_BACKTEST_CHANCE = defineProcedure({
  ...base,
  name: 'quant.backtest.chance',
  kind: 'query',
  path: 'backtest.chance',
  refusals: { ...STORED_RUN, 'quant.chance_p_value_unset': 'PRECONDITION_FAILED' },
  input: z.object({ runIds: z.array(z.string().min(1).max(128)).min(2).max(QUANT_SEARCH_VARIANTS_MAX), ...quantAccountField }),
  output: quantChanceTogetherSchema,
  samples: [
    { verdict: 'accept', input: { runIds: ['r-1', 'r-2'] } },
    { verdict: 'refuse', input: { runIds: ['r-1'] } },
  ],
});

/** The caller's own bar backtests, newest first, with label, version and outcome (AL-backtest-03). */
export const QUANT_BACKTEST_HISTORY = defineProcedure({
  ...base,
  name: 'quant.backtest.history',
  kind: 'query',
  path: 'backtest.history',
  refusals: { 'quant.list_cursor_invalid': 'BAD_REQUEST', 'quant.params_invalid': 'BAD_REQUEST' },
  input: z.object({
    limit: z.number().int().min(1).max(QUANT_BACKTEST_HISTORY_PAGE_MAX),
    cursor: z.string().optional().nullable(),
    strategyId: z.string().min(1).max(128).optional(),
    ...quantAccountField,
  }),
  output: quantBacktestHistorySchema,
  samples: [
    { verdict: 'accept', input: { limit: 20 } },
    { verdict: 'accept', input: { limit: 20, cursor: null, strategyId: 's-1' } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { limit: QUANT_BACKTEST_HISTORY_PAGE_MAX + 1 } },
  ],
});

export const QUANT_BACKTEST_RENAME = defineProcedure({
  ...base,
  name: 'quant.backtest.rename',
  kind: 'mutation',
  path: 'backtest.rename',
  refusals: STORED_RUN,
  input: z.object({ runId: z.string().min(1), label: z.string(), ...quantAccountField }),
  output: z.object({ runId: z.string(), label: z.string() }),
  samples: [
    { verdict: 'accept', input: { runId: 'r-1', label: 'TEST run' } },
    { verdict: 'accept', input: { runId: 'r-1', label: '' } },
    { verdict: 'refuse', input: { runId: 'r-1' } },
  ],
});

export const QUANT_BACKTEST_PROCEDURES = [
  QUANT_BACKTEST_RUN,
  QUANT_BACKTEST_START,
  QUANT_BACKTEST_ACCOUNT_RULES,
  QUANT_BACKTEST_FEE,
  QUANT_BACKTEST_RESULT,
  QUANT_BACKTEST_MONTE_CARLO,
  QUANT_BACKTEST_HISTORY,
  QUANT_BACKTEST_RENAME,
] as const;
