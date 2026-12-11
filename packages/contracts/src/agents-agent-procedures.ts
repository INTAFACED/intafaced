import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { REFUSAL_CODES } from './agents-call-schemas.js';

const base = { service: 'svc-agents', module: 'agents', transport: 'trpc' } as const;

export const AGENTS_AGENT_GET = defineProcedure({
  ...base,
  name: 'agents.agent.get',
  kind: 'query',
  path: 'agent.get',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: z.object({ agentId: z.string().min(1) }),
  output: z
    .object({
      agentId: z.string(),
      version: z.number().int(),
      enabled: z.boolean(),
      tools: z.array(
        z.object({
          name: z.string(),
          module: z.string(),
          mode: z.enum(['read', 'write']),
          requiresApproval: z.boolean(),
          maxCallsPerSession: z.number().int().nullable(),
          refusals: z.array(z.enum(REFUSAL_CODES)),
          shape: z.object({ input: z.record(z.string(), z.string()), output: z.record(z.string(), z.string()) }).nullable(),
        }),
      ),
      capacityMode: z.string().nullable(),
      limits: z.object({
        maxActionsPerSession: z.number().int(),
        maxOutputTokensPerCall: z.number().int(),
        maxSpendPerSession: z.string().nullable(),
        allowedModules: z.array(z.string()),
        allowedTasks: z.array(z.string()),
      }),
      engine: z.enum(['sandbox', 'live', 'unknown']),
      metered: z.boolean(),
      eligibility: z.discriminatedUnion('rule', [
        z.object({
          rule: z.literal('none'),
          eligible: z.literal(true),
          reason: z.null(),
          code: z.null(),
          yourPlan: z.string(),
        }),
        z.object({
          rule: z.literal('plan'),
          published: z.boolean(),
          plans: z.array(z.string()),
          yourPlan: z.string(),
          eligible: z.boolean(),
          reason: z.literal('plan').nullable(),
          code: z.string().nullable(),
        }),
      ]),
    })
    .nullable(),
  samples: [
    { verdict: 'accept', input: { agentId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_AGENT_CATALOGUE = defineProcedure({
  ...base,
  name: 'agents.agent.catalogue',
  kind: 'query',
  path: 'agent.catalogue',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(
    z.object({
      agentId: z.string(),
      name: z.string().nullable(),
      purpose: z.string().nullable(),
      enabled: z.boolean(),
      version: z.number().int(),
    }),
  ),
  samples: [{ verdict: 'accept' }],
});
