import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_REVOKE_SESSION_FAMILY = defineProcedure({
  ...base,
  name: 'identity.revokeSessionFamily',
  kind: 'mutation',
  path: 'revokeSessionFamily',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ familyId: z.string().guid() }).strict(),
  output: z.object({ familyId: z.string().guid(), revoked: z.boolean() }).strict(),
  samples: [
    { verdict: 'accept', input: { familyId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
