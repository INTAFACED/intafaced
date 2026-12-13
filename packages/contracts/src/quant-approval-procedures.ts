import { z } from 'zod';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';
import { quantApprovalPolicySchema, quantApprovalStateSchema } from './quant-research.js';

const ACCESS = { caller: 'jurisdiction', module: 'quant', plane: 'fiat' } as const;

const STATUS = {
  'quant.studio_not_found': 'NOT_FOUND',
  'quant.database_url_unset': 'PRECONDITION_FAILED',
  'quant.database_pool_max_unset': 'PRECONDITION_FAILED',
  'quant.approval_policy_unset': 'PRECONDITION_FAILED',
  'quant.approval_self_review': 'FORBIDDEN',
  'quant.approval_not_reviewer': 'FORBIDDEN',
  'quant.approval_decided': 'CONFLICT',
  'quant.approval_hash_stale': 'CONFLICT',
  'quant.approval_not_found': 'BAD_REQUEST',
  'quant.params_invalid': 'BAD_REQUEST',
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

const base = { service: 'svc-quant', module: 'quant', transport: 'trpc', access: ACCESS } as const;

const strategyId = z.string().min(1).max(128);
const accountField = { accountId: z.string().guid().optional() };
const ACCOUNT = '11111111-1111-4111-8111-111111111111';

export const QUANT_APPROVAL_GET = defineProcedure({
  ...base,
  name: 'quant.approval.get',
  kind: 'query',
  path: 'approval.get',
  refusals: refuse('quant.studio_not_found', 'quant.params_invalid'),
  input: z.object({ strategyId, ...accountField }),
  output: quantApprovalStateSchema,
  samples: [
    { verdict: 'accept', input: { strategyId: 's-1' } },
    { verdict: 'accept', input: { strategyId: 's-1', accountId: ACCOUNT } },
    { verdict: 'refuse', input: { strategyId: '' } },
    { verdict: 'refuse', input: { strategyId: 's-1', accountId: 'not-a-uuid' } },
  ],
});

export const QUANT_APPROVAL_POLICY_SET = defineProcedure({
  ...base,
  name: 'quant.approval.policy.set',
  kind: 'mutation',
  path: 'approval.policy.set',
  refusals: refuse(),
  input: z.object({ required: z.boolean(), idempotencyKey: z.string().min(1).max(200), ...accountField }),
  output: quantApprovalPolicySchema,
  samples: [
    { verdict: 'accept', input: { required: true, idempotencyKey: 'from:unset:to:true' } },
    { verdict: 'accept', input: { required: false, idempotencyKey: 'from:x:to:false', accountId: ACCOUNT } },
    { verdict: 'refuse', input: { required: 'yes', idempotencyKey: 'k' } },
    { verdict: 'refuse', input: { required: true, idempotencyKey: '' } },
  ],
});

export const QUANT_APPROVAL_REQUEST = defineProcedure({
  ...base,
  name: 'quant.approval.request',
  kind: 'mutation',
  path: 'approval.request',
  refusals: refuse('quant.studio_not_found', 'quant.approval_policy_unset'),
  input: z.object({ strategyId, strategyVersion: z.number().int().positive(), ...accountField }),
  output: quantApprovalStateSchema,
  samples: [
    { verdict: 'accept', input: { strategyId: 's-1', strategyVersion: 1 } },
    { verdict: 'refuse', input: { strategyId: 's-1', strategyVersion: 0 } },
    { verdict: 'refuse', input: { strategyId: 's-1' } },
  ],
});

export const QUANT_APPROVAL_DECIDE = defineProcedure({
  ...base,
  name: 'quant.approval.decide',
  kind: 'mutation',
  path: 'approval.decide',
  refusals: refuse(
    'quant.studio_not_found',
    'quant.params_invalid',
    'quant.approval_not_found',
    'quant.approval_self_review',
    'quant.approval_not_reviewer',
    'quant.approval_decided',
    'quant.approval_hash_stale',
  ),
  input: z.object({
    strategyId,
    approvalId: z.string().min(1).max(64),
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().trim().max(500),
    ...accountField,
  }),
  output: quantApprovalStateSchema,
  samples: [
    { verdict: 'accept', input: { strategyId: 's-1', approvalId: 'a-1', decision: 'approved', reason: '' } },
    { verdict: 'accept', input: { strategyId: 's-1', approvalId: 'a-1', decision: 'rejected', reason: 'TEST too risky' } },
    { verdict: 'refuse', input: { strategyId: 's-1', approvalId: 'a-1', decision: 'pending', reason: '' } },
    { verdict: 'refuse', input: { strategyId: 's-1', approvalId: 'a-1', decision: 'approved' } },
  ],
});

export const QUANT_APPROVAL_PROCEDURES = [
  QUANT_APPROVAL_GET,
  QUANT_APPROVAL_POLICY_SET,
  QUANT_APPROVAL_REQUEST,
  QUANT_APPROVAL_DECIDE,
] as const;
