import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', module: 'trade' } as const;
const WRITE = { caller: 'scope', scope: 'trade:write', keys: 'any', module: 'trade' } as const;
/** It buys by itself, with a permission the wallet gave once: only the person starts it, starts it again or lets it buy more. */
const OWN_HAND = { ...WRITE, keys: 'never' } as const;

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const typed = z.string().max(64).optional().nullable();

export const RECURRING_FREQUENCIES = ['hourly', 'daily', 'weekly'] as const;
export const RECURRING_STATUSES = ['signing', 'active', 'suspended_insufficient_funds', 'paused', 'completed', 'terminated'] as const;

export const recurringRuleSchema = z.object({
  ruleId: z.string(),
  clientRequestId: z.string(),
  status: z.enum(RECURRING_STATUSES),
  statusReason: z.string().nullable(),
  quoteAsset: z.string(),
  amount: decimal,
  frequency: z.enum(RECURRING_FREQUENCIES),
  maxInvestment: decimal.nullable(),
  funding: z.literal('venue'),
  basket: z.array(
    z.object({
      symbol: z.string(),
      baseAsset: z.string(),
      weightPct: decimal,
      lowestPrice: decimal.nullable(),
      highestPrice: decimal.nullable(),
    }),
  ),
  nextRunAt: z.string().nullable(),
  createdAt: z.string(),
  slots: z.array(
    z.object({
      slot: z.number().int(),
      at: z.string(),
      amount: decimal,
      outcome: z.enum(['pending', 'bought', 'skipped_insufficient_funds', 'skipped_not_permitted']),
      spent: decimal,
      orders: z.array(
        z.object({
          orderKey: z.string(),
          symbol: z.string(),
          status: z.enum(['open', 'filled', 'partial', 'cancelled', 'refused', 'skipped_price_range']),
          qty: decimal,
          filled: decimal,
          spent: decimal,
        }),
      ),
    }),
  ),
  conversions: z.array(
    z.object({
      orderKey: z.string(),
      symbol: z.string(),
      status: z.enum(['open', 'filled', 'partial', 'cancelled', 'refused']),
      qty: decimal,
      filled: decimal,
      received: decimal,
    }),
  ),
  result: z.object({ cost: decimal, value: decimal.nullable(), profitPct: decimal.nullable() }),
  venue: z.object({
    id: z.string(),
    name: z.string(),
    test: z.boolean(),
    owner: z.string(),
    agentAddress: z.string(),
    agentName: z.string(),
    validUntil: z.string().nullable().optional(),
    renewBefore: z.string().nullable().optional(),
    needsRenewal: z.boolean().optional(),
  }),
  next: z
    .object({
      step: z.enum(['approve_agent', 'revoke_agent']).optional(),
      actionKey: z.string(),
      digest: z.string(),
      typedData: z.object({
        domain: z.record(z.string(), z.union([z.string(), z.number()])),
        types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
        primaryType: z.string(),
        message: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
      }),
    })
    .nullable(),
});

const refuse = (map: Record<string, 'NOT_FOUND' | 'CONFLICT' | 'BAD_REQUEST' | 'FORBIDDEN' | 'SERVICE_UNAVAILABLE'>): Refusals =>
  Object.freeze(map);

const COMMON = {
  'trade.recurring_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.bots_verification_insufficient': 'FORBIDDEN',
  'trade.bots_verification_level_not_set': 'FORBIDDEN',
} as const;

const RULE = '7b1e4c2a-9d3f-5a6b-8c7d-1e2f3a4b5c6d';

export const RECURRING_CREATE = defineProcedure({
  ...base,
  name: 'trade.bots.recurring.create',
  kind: 'mutation',
  path: 'bots.recurring.create',
  access: OWN_HAND,
  refusals: refuse({
    ...COMMON,
    'trade.recurring_field_invalid': 'BAD_REQUEST',
    'trade.recurring_weights_not_100': 'BAD_REQUEST',
    'trade.recurring_price_range_inverted': 'BAD_REQUEST',
    'trade.recurring_card_funding_off': 'BAD_REQUEST',
    'trade.recurring_market_not_found': 'BAD_REQUEST',
    'trade.recurring_wallet_required': 'BAD_REQUEST',
    'trade.recurring_builder_fee_unapproved': 'BAD_REQUEST',
    'trade.recurring_agent_key_unset': 'BAD_REQUEST',
    'trade.recurring_request_conflict': 'CONFLICT',
    'trade.bots_paused_by_platform': 'BAD_REQUEST',
  }),
  input: z.object({
    clientRequestId: z.string().min(8).max(120),
    owner: z.string().max(64).optional().nullable(),
    funding: z.enum(['venue', 'card']),
    basket: z
      .array(
        z.object({
          symbol: z.string().min(3).max(64),
          weightPct: typed,
          lowestPrice: typed,
          highestPrice: typed,
        }),
      )
      .min(1)
      .max(10),
    amount: typed,
    frequency: z.enum(RECURRING_FREQUENCIES),
    maxInvestment: typed,
  }),
  output: recurringRuleSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        clientRequestId: 'recurring-sample-0001',
        owner: '0x1111111111111111111111111111111111111111',
        funding: 'venue',
        basket: [
          { symbol: 'BTC-USDC', weightPct: '50' },
          { symbol: 'ETH-USDC', weightPct: '30' },
          { symbol: 'SOL-USDC', weightPct: '20', lowestPrice: '100', highestPrice: '200' },
        ],
        amount: '10',
        frequency: 'daily',
        maxInvestment: null,
      },
    },
    { verdict: 'refuse', input: { clientRequestId: 'short', funding: 'venue', basket: [], frequency: 'daily' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RECURRING_SUBMIT_PERMISSION = defineProcedure({
  ...base,
  name: 'trade.bots.recurring.submitPermission',
  kind: 'mutation',
  path: 'bots.recurring.submitPermission',
  access: WRITE,
  refusals: refuse({
    'trade.recurring_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.recurring_not_found': 'NOT_FOUND',
    'trade.recurring_not_signing': 'CONFLICT',
    'trade.recurring_agent_key_unset': 'BAD_REQUEST',
  }),
  input: z.object({
    ruleId: z.string().min(1).max(64),
    actionKey: z.string().min(3).max(200),
    signature: z.object({
      digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
      signedBy: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    }),
  }),
  output: recurringRuleSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        ruleId: RULE,
        actionKey: 'recurring-agent:0x1111111111111111111111111111111111111111:0x2222222222222222222222222222222222222222',
        signature: {
          digest: `0x${'ab'.repeat(32)}`,
          signature: `0x${'cd'.repeat(65)}`,
          signedBy: '0x1111111111111111111111111111111111111111',
        },
      },
    },
    { verdict: 'refuse', input: { ruleId: 'x', actionKey: 'r', signature: { digest: '0x1', signature: '0x', signedBy: 'me' } } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RECURRING_GET = defineProcedure({
  ...base,
  name: 'trade.bots.recurring.get',
  kind: 'query',
  path: 'bots.recurring.get',
  access: READ,
  refusals: refuse({ 'trade.recurring_unavailable': 'SERVICE_UNAVAILABLE', 'trade.recurring_not_found': 'NOT_FOUND' }),
  input: z.object({ ruleId: z.string().min(1).max(64), prepare: z.boolean().optional() }),
  output: recurringRuleSchema,
  samples: [
    { verdict: 'accept', input: { ruleId: RULE } },
    { verdict: 'accept', input: { ruleId: RULE, prepare: true } },
    { verdict: 'refuse', input: { ruleId: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RECURRING_LIST = defineProcedure({
  ...base,
  name: 'trade.bots.recurring.list',
  kind: 'query',
  path: 'bots.recurring.list',
  access: READ,
  refusals: refuse({ 'trade.recurring_unavailable': 'SERVICE_UNAVAILABLE' }),
  input: z.object({}).strict().optional(),
  output: z.array(recurringRuleSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { limit: 'all' } },
  ],
});

export const RECURRING_UPDATE = defineProcedure({
  ...base,
  name: 'trade.bots.recurring.update',
  kind: 'mutation',
  path: 'bots.recurring.update',
  access: { ...WRITE, keys: 'only_tighter' },
  refusals: refuse({
    ...COMMON,
    'trade.recurring_not_found': 'NOT_FOUND',
    'trade.recurring_ended': 'CONFLICT',
    'trade.recurring_field_invalid': 'BAD_REQUEST',
  }),
  input: z.object({ ruleId: z.string().min(1).max(64), amount: typed, maxInvestment: typed }),
  output: recurringRuleSchema,
  samples: [
    { verdict: 'accept', input: { ruleId: RULE, amount: '20', maxInvestment: null } },
    { verdict: 'refuse', input: { ruleId: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RECURRING_TERMINATE = defineProcedure({
  ...base,
  name: 'trade.bots.recurring.terminate',
  kind: 'mutation',
  path: 'bots.recurring.terminate',
  access: WRITE,
  refusals: refuse({ ...COMMON, 'trade.recurring_not_found': 'NOT_FOUND' }),
  input: z.object({ ruleId: z.string().min(1).max(64) }),
  output: recurringRuleSchema,
  samples: [
    { verdict: 'accept', input: { ruleId: RULE } },
    { verdict: 'refuse', input: { ruleId: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RECURRING_PAUSE = defineProcedure({
  ...base,
  name: 'trade.bots.recurring.pause',
  kind: 'mutation',
  path: 'bots.recurring.pause',
  access: WRITE,
  refusals: refuse({
    ...COMMON,
    'trade.recurring_not_found': 'NOT_FOUND',
    'trade.recurring_ended': 'CONFLICT',
    'trade.recurring_not_running': 'CONFLICT',
    'trade.recurring_buy_running': 'CONFLICT',
  }),
  input: z.object({ ruleId: z.string().min(1).max(64) }),
  output: recurringRuleSchema,
  samples: [
    { verdict: 'accept', input: { ruleId: RULE } },
    { verdict: 'refuse', input: { ruleId: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RECURRING_RESUME = defineProcedure({
  ...base,
  name: 'trade.bots.recurring.resume',
  kind: 'mutation',
  path: 'bots.recurring.resume',
  access: OWN_HAND,
  refusals: refuse({
    ...COMMON,
    'trade.recurring_not_found': 'NOT_FOUND',
    'trade.recurring_ended': 'CONFLICT',
    'trade.recurring_not_paused': 'CONFLICT',
  }),
  input: z.object({ ruleId: z.string().min(1).max(64) }),
  output: recurringRuleSchema,
  samples: [
    { verdict: 'accept', input: { ruleId: RULE } },
    { verdict: 'refuse', input: { ruleId: '' } },
    { verdict: 'refuse', input: {} },
  ],
});
