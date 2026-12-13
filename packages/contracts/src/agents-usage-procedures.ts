import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { defineProcedure } from './procedure.js';
import { usageSummarySchema } from './agents-review.js';

const base = { service: 'svc-agents', module: 'agents', transport: 'trpc' } as const;

export const AGENTS_USAGE_CURRENT = defineProcedure({
  ...base,
  name: 'agents.usage.current',
  kind: 'query',
  path: 'usage.current',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: z.object({ sessionId: z.string().guid() }),
  output: z.object({ windowId: z.string(), pending: z.string(), sessionTotal: z.string(), assetId: assetIdSchema }),
  samples: [
    { verdict: 'accept', input: { sessionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_USAGE_SUMMARY = defineProcedure({
  ...base,
  name: 'agents.usage.summary',
  kind: 'query',
  path: 'usage.summary',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(500) }).strict(),
  output: usageSummarySchema,
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});
