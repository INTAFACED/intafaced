import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { rankPerksSchema, rankStateSchema } from './identity.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_RANK_GET = defineProcedure({
  ...base,
  name: 'identity.rank.get',
  kind: 'query',
  path: 'rank.get',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({}).optional(),
  output: rankStateSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_RANK_PERKS = defineProcedure({
  ...base,
  name: 'identity.rank.perks',
  kind: 'query',
  path: 'rank.perks',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({}).optional(),
  output: rankPerksSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
