import { z } from 'zod';
import { defineProcedure, NO_INPUT, type Refusals } from './procedure.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import { tokenAccessViewSchema, tokenStakeViewSchema } from './token-governance.js';

const base = { service: 'svc-token', module: 'token', transport: 'trpc' } as const;
const READER = { caller: 'scope', scope: 'token:read', module: 'token' } as const;
const MEMBER_OR_OPERATOR = { caller: 'anyScope', scopes: ['token:read', 'admin:read'] } as const;

const freeze = (r: Refusals): Refusals => Object.freeze(r);

export const TOKEN_ACCESS_OF = defineProcedure({
  ...base,
  name: 'token.accessOf',
  kind: 'query',
  path: 'accessOf',
  access: READER,
  refusals: freeze({
    'token.params_unset': 'PRECONDITION_FAILED',
    'token.params_invalid': 'BAD_REQUEST',
    'token.fee_discount_invalid': 'BAD_REQUEST',
    'token.stake_ledger_mismatch': 'PRECONDITION_FAILED',
  }),
  input: z.object({}).optional(),
  output: tokenAccessViewSchema,
  samples: [{ verdict: 'accept' }, { verdict: 'accept', input: {} }, { verdict: 'refuse', input: 7 }],
});

export const TOKEN_LIST_STAKES = defineProcedure({
  ...base,
  name: 'token.listStakes',
  kind: 'query',
  path: 'listStakes',
  access: READER,
  refusals: freeze({ 'token.stakes_list_limit_unset': 'PRECONDITION_FAILED' }),
  input: z
    .object({
      status: z.enum(['active', 'closed', 'pending', 'all']).default('active'),
      limit: z.number().int().min(1).max(200).optional(),
    })
    .default({ status: 'active' }),
  output: z.array(tokenStakeViewSchema),
  samples: [
    { verdict: 'accept', input: { status: 'all', limit: 50 } },
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { status: 'gone' } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const TOKEN_FEE_DISCOUNT_GET = defineProcedure({
  ...base,
  name: 'token.feeDiscount.get',
  kind: 'query',
  path: 'feeDiscount.get',
  access: MEMBER_OR_OPERATOR,
  refusals: freeze({}),
  input: NO_INPUT,
  output: z.object({ schedule: jsonValueSchema, version: z.string() }),
  samples: [{ verdict: 'accept' }],
});

export const TOKEN_PROCEDURES = [TOKEN_ACCESS_OF, TOKEN_LIST_STAKES, TOKEN_FEE_DISCOUNT_GET] as const;
