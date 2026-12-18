import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { settingsOut } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_SESSION_SETTINGS = defineProcedure({
  ...base,
  name: 'identity.sessionSettings',
  kind: 'query',
  path: 'sessionSettings',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({}).strict().optional(),
  output: settingsOut,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
