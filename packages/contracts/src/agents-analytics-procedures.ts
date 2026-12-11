import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { analyticsSummarySchema } from './agents-review.js';

const base = { service: 'svc-agents', module: 'agents', transport: 'trpc' } as const;

export const AGENTS_ANALYTICS_SUMMARY = defineProcedure({
  ...base,
  name: 'agents.analytics.summary',
  kind: 'query',
  path: 'analytics.summary',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: z
    .object({
      from: z.string().max(32).optional(),
      to: z.string().max(32).optional(),
      includeTest: z.boolean().optional(),
    })
    .strict(),
  output: analyticsSummarySchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
