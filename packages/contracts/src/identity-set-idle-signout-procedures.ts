import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { settingsOut } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_SET_IDLE_SIGNOUT = defineProcedure({
  ...base,
  name: 'identity.setIdleSignout',
  kind: 'mutation',
  path: 'setIdleSignout',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ seconds: z.number().int().nullable() }).strict(),
  output: settingsOut,
  samples: [
    { verdict: 'accept', input: { seconds: -9007199254740991 } },
    { verdict: 'refuse', input: 42 },
  ],
});
