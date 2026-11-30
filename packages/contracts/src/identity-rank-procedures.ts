import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { rankPerksSchema, rankStateSchema } from './identity.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-identity `rank.*`, one record per call: svc-identity mounts each (`mountRecord`) and every app caller calls it by its record. */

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

/** Interactive self-only. Cross-user hot path is S2S HMAC, not this. */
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
