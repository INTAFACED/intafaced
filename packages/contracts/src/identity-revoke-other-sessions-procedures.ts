import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_REVOKE_OTHER_SESSIONS = defineProcedure({
  ...base,
  name: 'identity.revokeOtherSessions',
  kind: 'mutation',
  path: 'revokeOtherSessions',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({}).strict(),
  output: z.object({ revokedFamilies: z.number().int() }).strict(),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
