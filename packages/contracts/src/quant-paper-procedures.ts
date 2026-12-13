import { z } from 'zod';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';
import { QUANT_PAPER_LIST_MAX, quantPaperListSchema, quantPaperRunSchema } from './quant-algo.js';

const ACCESS = { caller: 'jurisdiction', module: 'quant', plane: 'fiat' } as const;

const STATUS = {
  'quant.studio_not_found': 'NOT_FOUND',
  'quant.run_not_found': 'NOT_FOUND',
  'quant.database_url_unset': 'PRECONDITION_FAILED',
  'quant.database_pool_max_unset': 'PRECONDITION_FAILED',
  'quant.quota_unset': 'PRECONDITION_FAILED',
  'quant.quota_exceeded': 'PRECONDITION_FAILED',
  'quant.quota_profile_unset': 'PRECONDITION_FAILED',
  'quant.params_invalid': 'BAD_REQUEST',
  'quant.backtest_rules_required': 'BAD_REQUEST',
  'quant.paper_cash_unset': 'BAD_REQUEST',
  'quant.paper_list_limit_unset': 'BAD_REQUEST',
  'quant.cost_unset': 'BAD_REQUEST',
  'quant.backtest_history_range': 'BAD_REQUEST',
  'quant.param_unset': 'BAD_REQUEST',
  'quant.param_out_of_range': 'BAD_REQUEST',
  'quant.sizing_rule_unset': 'BAD_REQUEST',
} as const satisfies Refusals;
type QuantRefusalCode = keyof typeof STATUS;
const refuse = (...more: QuantRefusalCode[]): Refusals =>
  Object.freeze(
    Object.fromEntries(
      (['quant.database_url_unset', 'quant.database_pool_max_unset', ...more] as const).map((code): [string, RefusalStatus] => [
        code,
        STATUS[code],
      ]),
    ),
  );
const PRESENTED = [
  'quant.run_not_found',
  'quant.param_unset',
  'quant.param_out_of_range',
  'quant.params_invalid',
  'quant.sizing_rule_unset',
  'quant.backtest_history_range',
  'quant.cost_unset',
] as const;

const base = { service: 'svc-quant', module: 'quant', transport: 'trpc', access: ACCESS } as const;

const runId = z.string().min(1).max(128);
const accountField = { accountId: z.string().guid().optional() };
const ACCOUNT = '11111111-1111-4111-8111-111111111111';

const START = {
  strategyId: 's-1',
  strategyVersion: 1,
  cash: '1000',
  holdings: [],
  feed: 'own_venue',
  costs: { feeRole: 'taker', slippageBps: '5', delayBars: '0' },
  ordinal: 0,
};

export const QUANT_PAPER_START = defineProcedure({
  ...base,
  name: 'quant.paper.start',
  kind: 'mutation',
  path: 'paper.start',
  refusals: refuse(
    'quant.studio_not_found',
    'quant.backtest_rules_required',
    'quant.paper_cash_unset',
    'quant.quota_unset',
    'quant.quota_exceeded',
    'quant.quota_profile_unset',
    ...PRESENTED,
  ),
  input: z.object({
    strategyId: z.string().min(1).max(128),
    strategyVersion: z.number().int().positive(),
    cash: z.string().max(40),
    holdings: z.array(z.object({ symbol: z.string().max(32), qty: z.string().max(40) })).max(20),
    feed: z.string().max(40),
    costs: z.object({ feeRole: z.string().max(10), slippageBps: z.string().max(20), delayBars: z.string().max(5) }),
    ordinal: z.number().int().nonnegative(),
    ...accountField,
  }),
  output: quantPaperRunSchema,
  samples: [
    { verdict: 'accept', input: START },
    { verdict: 'accept', input: { ...START, cash: '', feed: 'outside_market', accountId: ACCOUNT } },
    { verdict: 'refuse', input: { ...START, ordinal: -1 } },
    { verdict: 'refuse', input: { ...START, costs: { feeRole: 'taker', slippageBps: '5' } } },
  ],
});

export const QUANT_PAPER_STOP = defineProcedure({
  ...base,
  name: 'quant.paper.stop',
  kind: 'mutation',
  path: 'paper.stop',
  refusals: refuse(...PRESENTED),
  input: z.object({ runId, ...accountField }),
  output: quantPaperRunSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'run_1' } },
    { verdict: 'refuse', input: { runId: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const QUANT_PAPER_LIST = defineProcedure({
  ...base,
  name: 'quant.paper.list',
  kind: 'query',
  path: 'paper.list',
  refusals: refuse('quant.paper_list_limit_unset'),
  input: z.object({
    strategyId: z.string().min(1).max(128),
    limit: z.number().int().min(1).max(QUANT_PAPER_LIST_MAX).optional(),
    ...accountField,
  }),
  output: quantPaperListSchema,
  samples: [
    { verdict: 'accept', input: { strategyId: 's-1', limit: QUANT_PAPER_LIST_MAX } },
    { verdict: 'accept', input: { strategyId: 's-1', limit: 1, accountId: ACCOUNT } },
    { verdict: 'refuse', input: { strategyId: 's-1', limit: 0 } },
    { verdict: 'refuse', input: { strategyId: 's-1', limit: QUANT_PAPER_LIST_MAX + 1 } },
  ],
});

export const QUANT_PAPER_GET = defineProcedure({
  ...base,
  name: 'quant.paper.get',
  kind: 'query',
  path: 'paper.get',
  refusals: refuse(...PRESENTED),
  input: z.object({ runId, ...accountField }),
  output: quantPaperRunSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'run_1' } },
    { verdict: 'accept', input: { runId: 'run_1', accountId: ACCOUNT } },
    { verdict: 'refuse', input: { runId: 'x'.repeat(129) } },
  ],
});

export const QUANT_PAPER_PROCEDURES = [QUANT_PAPER_START, QUANT_PAPER_STOP, QUANT_PAPER_LIST, QUANT_PAPER_GET] as const;
