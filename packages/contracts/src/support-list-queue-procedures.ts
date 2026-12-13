import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { queueResultSchema } from './support-call-schemas.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import { supportTicketSchema } from './support.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_LIST_QUEUE = defineProcedure({
  ...base,
  name: 'support.listQueue',
  kind: 'query',
  path: 'listQueue',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().positive().max(500).optional(),
      label: z.string().max(200).optional(),
      filter: jsonValueSchema.optional(),
      sort: jsonValueSchema.nullable().optional(),
      q: z.string().max(200).optional(),
    })
    .optional(),
  output: queueResultSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const SUPPORT_LIST_ALL = defineProcedure({
  ...base,
  name: 'support.listAll',
  kind: 'query',
  path: 'listAll',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().positive().max(500).optional(),
      filter: jsonValueSchema.optional(),
      sort: jsonValueSchema.nullable().optional(),
      q: z.string().max(200).optional(),
    })
    .optional(),
  output: z.array(supportTicketSchema),
  samples: [
    { verdict: 'accept', input: { limit: 200, q: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
