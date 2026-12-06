import { defineProcedure, NO_INPUT } from './procedure.js';
import { rateTierDeskOutputSchema, rateTierSetInputSchema } from './api-rate-limits.js';

/** svc-identity `apiRateTierDesk.*` (DV-limits-01, J-developer-18 #1 #2): the founders read and set the rate-limit tiers. */

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_API_RATE_TIER_DESK_READ = defineProcedure({
  ...base,
  name: 'identity.apiRateTierDesk.read',
  kind: 'query',
  path: 'apiRateTierDesk.read',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: NO_INPUT,
  output: rateTierDeskOutputSchema,
  outputChecks: { iso_instant_holds: { at: ['output.asOf', 'output.audit[].at'], says: 'ISO instant' } },
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_API_RATE_TIER_DESK_SET = defineProcedure({
  ...base,
  name: 'identity.apiRateTierDesk.set',
  kind: 'mutation',
  path: 'apiRateTierDesk.set',
  access: { caller: 'scope', scope: 'admin:write' },
  refusals: {},
  input: rateTierSetInputSchema,
  output: rateTierDeskOutputSchema,
  outputChecks: { iso_instant_holds: { at: ['output.asOf', 'output.audit[].at'], says: 'ISO instant' } },
  samples: [
    { verdict: 'accept', input: { tierId: 'base', burst: 60, refillPerMinute: 600, reason: 'TEST tier' } },
    { verdict: 'refuse', input: { tierId: 'base', burst: 0, refillPerMinute: 600, reason: 'TEST tier' } },
  ],
});
