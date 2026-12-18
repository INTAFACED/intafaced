import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', module: 'trade' } as const;
const WRITE = { caller: 'scope', scope: 'trade:write', module: 'trade' } as const;

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const typed = z.string().max(64);
const agentId = z.string().uuid();

export const OWN_AGENT_PLAN_KINDS = ['grid', 'dca', 'rebalance', 'stop'] as const;
export const OWN_AGENT_PLAN_EVERY = ['hourly', 'daily', 'weekly'] as const;

export const ownAgentRulesSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('grid'),
    base: typed,
    lower: typed,
    upper: typed,
    grids: z.number().int().min(2).max(50),
    perGrid: typed,
  }),
  z.object({ kind: z.literal('dca'), base: typed, amount: typed, every: z.enum(OWN_AGENT_PLAN_EVERY) }),
  z.object({
    kind: z.literal('rebalance'),
    targets: z
      .array(z.object({ asset: typed, percent: typed }))
      .min(1)
      .max(10),
    every: z.enum(OWN_AGENT_PLAN_EVERY),
  }),
  z.object({ kind: z.literal('stop'), owner: typed, distancePct: typed }),
]);
export type OwnAgentRules = z.infer<typeof ownAgentRulesSchema>;

export const ownAgentPlanSchema = z.object({
  agentId: z.string(),
  planId: z.string(),
  rules: ownAgentRulesSchema,
  status: z.enum(['ready', 'running', 'stopped']),
  lastCode: z.string().nullable(),
  nextAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  stoppedAt: z.string().nullable(),
});
export type OwnAgentPlanView = z.infer<typeof ownAgentPlanSchema>;

export const ownAgentEventSchema = z.object({
  id: z.string(),
  at: z.string(),
  kind: z.enum(['order', 'refused', 'stop_set', 'started', 'stopped']),
  side: z.enum(['buy', 'sell']).nullable(),
  symbol: z.string().nullable(),
  size: decimal.nullable(),
  price: decimal.nullable(),
  state: z.enum(['filled', 'resting', 'unfilled']).nullable(),
  made: decimal.nullable(),
  code: z.string().nullable(),
  asked: decimal.nullable(),
  left: decimal.nullable(),
});

const figures = z.object({
  made: decimal.nullable(),
  orders: z.number().int(),
  refused: z.number().int(),
});

export const ownAgentResultSchema = z.object({
  agentId: z.string(),
  asset: z.string().nullable(),
  today: figures,
  week: figures,
  markets: z.array(z.string()),
  plan: ownAgentPlanSchema.nullable(),
  recent: z.array(ownAgentEventSchema),
});
export type OwnAgentResult = z.infer<typeof ownAgentResultSchema>;

const refuse = (map: Refusals): Refusals => Object.freeze(map);
const COMMON = {
  'agents.allowance_request_invalid': 'BAD_REQUEST',
  'trade.user_venue_off': 'NOT_FOUND',
} as const;
const AGENT = '7b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d';

export const OWN_AGENTS_RESULTS = defineProcedure({
  ...base,
  name: 'trade.ownAgents.results',
  kind: 'query',
  path: 'ownAgents.results',
  access: READ,
  refusals: refuse(COMMON),
  input: z.object({ agentIds: z.array(agentId).min(1).max(50) }),
  output: z.object({ asOf: z.string(), dayStart: z.string(), test: z.boolean(), agents: z.array(ownAgentResultSchema) }),
  samples: [
    { verdict: 'accept', input: { agentIds: [AGENT] } },
    { verdict: 'refuse', input: { agentIds: [] } },
  ],
});

export const OWN_AGENTS_PLAN_SAVE = defineProcedure({
  ...base,
  name: 'trade.ownAgents.plan.save',
  kind: 'mutation',
  path: 'ownAgents.plan.save',
  access: WRITE,
  refusals: refuse({ ...COMMON, 'agents.plan_field_invalid': 'BAD_REQUEST', 'agents.plan_running': 'CONFLICT' }),
  input: z.object({ agentId, planId: z.string().uuid(), rules: ownAgentRulesSchema }),
  output: ownAgentPlanSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        agentId: AGENT,
        planId: AGENT,
        rules: { kind: 'grid', base: 'BTC', lower: '40000', upper: '50000', grids: 10, perGrid: '10' },
      },
    },
    { verdict: 'accept', input: { agentId: AGENT, planId: AGENT, rules: { kind: 'dca', base: 'ETH', amount: '10', every: 'daily' } } },
    { verdict: 'refuse', input: { agentId: AGENT, planId: AGENT, rules: { kind: 'dca', base: 'ETH', amount: 10, every: 'daily' } } },
  ],
});

export const OWN_AGENTS_PLAN_START = defineProcedure({
  ...base,
  name: 'trade.ownAgents.plan.start',
  kind: 'mutation',
  path: 'ownAgents.plan.start',
  access: WRITE,
  refusals: refuse({
    ...COMMON,
    'agents.plan_unset': 'NOT_FOUND',
    'agents.plan_not_permitted': 'FORBIDDEN',
    'agents.plan_order_too_small': 'BAD_REQUEST',
    'agents.allowance_unset': 'CONFLICT',
    'agents.allowance_not_signed': 'CONFLICT',
    'agents.allowance_ended': 'CONFLICT',
    'agents.allowance_revoked': 'CONFLICT',
    'agents.order_market_unknown': 'BAD_REQUEST',
    'agents.policy_unavailable': 'SERVICE_UNAVAILABLE',
    'agents.agent.paused': 'FORBIDDEN',
    'trade.protection_agent_unapproved': 'CONFLICT',
  }),
  input: z.object({ agentId }),
  output: ownAgentPlanSchema,
  samples: [
    { verdict: 'accept', input: { agentId: AGENT } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const OWN_AGENTS_PLAN_STOP = defineProcedure({
  ...base,
  name: 'trade.ownAgents.plan.stop',
  kind: 'mutation',
  path: 'ownAgents.plan.stop',
  access: WRITE,
  refusals: refuse({ ...COMMON, 'agents.plan_unset': 'NOT_FOUND' }),
  input: z.object({ agentId }),
  output: ownAgentPlanSchema,
  samples: [
    { verdict: 'accept', input: { agentId: AGENT } },
    { verdict: 'refuse', input: 42 },
  ],
});
