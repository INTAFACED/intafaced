import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_REVOKE_ALL_API_KEYS = defineProcedure({
  ...base,
  name: 'identity.revokeAllApiKeys',
  kind: 'mutation',
  path: 'revokeAllApiKeys',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ userId: z.string().guid() }),
  output: z.object({ userId: z.string().guid(), revoked: z.number().int() }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
