import { defineProcedure } from './procedure.js';
import { rateTiersOutputSchema } from './api-rate-limits.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_API_RATE_TIERS = defineProcedure({
  ...base,
  name: 'identity.apiRateTiers',
  kind: 'query',
  path: 'apiRateTiers',
  access: { caller: 'public' },
  output: rateTiersOutputSchema,
  outputChecks: { iso_instant_holds: { at: 'output.asOf', says: 'ISO instant' } },
});
