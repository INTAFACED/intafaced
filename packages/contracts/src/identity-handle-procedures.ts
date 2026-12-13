import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { settingsOutput } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_HANDLE_GET = defineProcedure({
  ...base,
  name: 'identity.handle.get',
  kind: 'query',
  path: 'handle.get',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: settingsOutput,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_HANDLE_CHANGE = defineProcedure({
  ...base,
  name: 'identity.handle.change',
  kind: 'mutation',
  path: 'handle.change',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({ handle: z.string().max(64), fromHandle: z.string().max(64) }).strict(),
  output: settingsOutput,
  samples: [
    { verdict: 'accept', input: { handle: 'USDC', fromHandle: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_HANDLE_SET_DISCOVERABLE = defineProcedure({
  ...base,
  name: 'identity.handle.setDiscoverable',
  kind: 'mutation',
  path: 'handle.setDiscoverable',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({ discoverable: z.boolean() }).strict(),
  output: settingsOutput,
  samples: [
    { verdict: 'accept', input: { discoverable: true } },
    { verdict: 'refuse', input: 42 },
  ],
});
