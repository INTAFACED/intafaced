import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { actionLogCountSchema, actionLogExportPageSchema } from './agents-review.js';
import { actionOutput, outcome } from './agents-call-schemas.js';

const base = { service: 'svc-agents', module: 'agents', transport: 'trpc' } as const;

export const AGENTS_LOG_MINE = defineProcedure({
  ...base,
  name: 'agents.log.mine',
  kind: 'query',
  path: 'log.mine',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: z
    .object({ limit: z.number().int().min(1).max(500).optional(), outcome: z.enum(['executed', 'refused', 'failed']).optional() })
    .optional(),
  output: z.array(actionOutput),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_LOG_COUNT = defineProcedure({
  ...base,
  name: 'agents.log.count',
  kind: 'query',
  path: 'log.count',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: z.object({ outcome: outcome.optional() }).strict(),
  output: actionLogCountSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_LOG_EXPORT = defineProcedure({
  ...base,
  name: 'agents.log.export',
  kind: 'query',
  path: 'log.export',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: z
    .object({
      outcome: outcome.optional(),
      cursor: z.string().min(1).max(512).optional(),
      limit: z.number().int().min(1).max(500).optional(),
      requestId: z.string().min(8).max(200).optional(),
      format: z.enum(['csv', 'json']).optional(),
    })
    .strict(),
  output: actionLogExportPageSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
