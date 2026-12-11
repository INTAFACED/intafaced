import { z } from 'zod';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';
import { quantLiveCheckSchema } from './quant-algo.js';

const ACCESS = { caller: 'jurisdiction', module: 'quant', plane: 'fiat' } as const;

const STATUS = {
  'quant.studio_not_found': 'NOT_FOUND',
  'quant.database_url_unset': 'PRECONDITION_FAILED',
  'quant.database_pool_max_unset': 'PRECONDITION_FAILED',
  'quant.live_disabled': 'PRECONDITION_FAILED',
  'quant.approval_required': 'PRECONDITION_FAILED',
  'quant.live_deploy_unavailable': 'PRECONDITION_FAILED',
  'quant.live_plan_unsupported': 'BAD_REQUEST',
  'trade.order_type_unsupported': 'BAD_REQUEST',
} as const satisfies Refusals;
type QuantRefusalCode = keyof typeof STATUS;
const refuse = (...more: QuantRefusalCode[]): Refusals =>
  Object.freeze(
    Object.fromEntries(
      (['quant.studio_not_found', 'quant.database_url_unset', 'quant.database_pool_max_unset', ...more] as const).map(
        (code): [string, RefusalStatus] => [code, STATUS[code]],
      ),
    ),
  );

const base = { service: 'svc-quant', module: 'quant', transport: 'trpc', access: ACCESS } as const;

const strategyId = z.string().min(1).max(128);
const strategyVersion = z.number().int().positive();
const accountField = { accountId: z.string().guid().optional() };
const ACCOUNT = '11111111-1111-4111-8111-111111111111';

export const QUANT_LIVE_CHECK = defineProcedure({
  ...base,
  name: 'quant.live.check',
  kind: 'query',
  path: 'live.check',
  refusals: refuse(),
  input: z.object({ strategyId, strategyVersion, ...accountField }),
  output: quantLiveCheckSchema,
  samples: [
    { verdict: 'accept', input: { strategyId: 's-1', strategyVersion: 1 } },
    { verdict: 'accept', input: { strategyId: 's-1', strategyVersion: 2, accountId: ACCOUNT } },
    { verdict: 'refuse', input: { strategyId: 's-1', strategyVersion: 0 } },
    { verdict: 'refuse', input: { strategyId: '', strategyVersion: 1 } },
  ],
});

export const QUANT_LIVE_DEPLOY = defineProcedure({
  ...base,
  name: 'quant.live.deploy',
  kind: 'mutation',
  path: 'live.deploy',
  refusals: refuse(
    'quant.approval_required',
    'quant.live_disabled',
    'quant.live_plan_unsupported',
    'trade.order_type_unsupported',
    'quant.live_deploy_unavailable',
  ),
  input: z.object({ strategyId, strategyVersion, amount: z.string().max(40), ...accountField }),
  output: z.never(),
  samples: [
    { verdict: 'accept', input: { strategyId: 's-1', strategyVersion: 1, amount: '100' } },
    { verdict: 'accept', input: { strategyId: 's-1', strategyVersion: 1, amount: '' } },
    { verdict: 'refuse', input: { strategyId: 's-1', strategyVersion: 1 } },
    { verdict: 'refuse', input: { strategyId: 's-1', strategyVersion: 1, amount: 100 } },
  ],
});

export const QUANT_LIVE_PROCEDURES = [QUANT_LIVE_CHECK, QUANT_LIVE_DEPLOY] as const;
