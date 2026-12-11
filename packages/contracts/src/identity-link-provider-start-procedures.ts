import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_LINK_PROVIDER_START = defineProcedure({
  ...base,
  name: 'identity.linkProviderStart',
  kind: 'mutation',
  path: 'linkProviderStart',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ provider: z.string().regex(/^[a-z0-9-]{1,32}$/) }).strict(),
  output: z.object({ provider: z.string(), authorizationUrl: z.string(), expiresAt: z.string() }).strict(),
  samples: [
    { verdict: 'accept', input: { provider: 'x' } },
    { verdict: 'refuse', input: 42 },
  ],
});
