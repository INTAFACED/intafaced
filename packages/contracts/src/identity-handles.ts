import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;
const USER = '11111111-1111-4111-8111-111111111111';

export const HANDLE_LOOKUP_RATE_LIMITED = 'identity.handle_lookup_rate_limited';

export const IDENTITY_ME = defineProcedure({
  ...base,
  name: 'identity.me',
  kind: 'query',
  path: 'me',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ userId: z.string().guid(), handle: z.string(), emailVerified: z.boolean().optional() }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_USERS_RESOLVE_HANDLE = defineProcedure({
  ...base,
  name: 'identity.users.resolveHandle',
  kind: 'query',
  path: 'users.resolveHandle',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: { [HANDLE_LOOKUP_RATE_LIMITED]: 'TOO_MANY_REQUESTS' },
  input: z.object({ handle: z.string().max(64) }),
  output: z.discriminatedUnion('found', [
    z.object({ found: z.literal(false) }),
    z.object({ found: z.literal(true), userId: z.string().guid(), handle: z.string(), self: z.boolean() }),
  ]),
  samples: [
    { verdict: 'accept', input: { handle: 'luffy2' } },
    { verdict: 'refuse', input: { handle: 'x'.repeat(65) } },
  ],
});

export const IDENTITY_USERS_PAYEE_CARD = defineProcedure({
  ...base,
  name: 'identity.users.payeeCard',
  kind: 'query',
  path: 'users.payeeCard',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({ userId: z.string().guid() }),
  output: z.discriminatedUnion('found', [
    z.object({ found: z.literal(false) }),
    z.object({ found: z.literal(true), name: z.string().nullable(), memberSince: z.string().regex(/^\d{4}-\d{2}$/) }),
  ]),
  samples: [
    { verdict: 'accept', input: { userId: USER } },
    { verdict: 'refuse', input: { userId: 'not-a-guid' } },
  ],
});

export const IDENTITY_HANDLES_PROCEDURES = [IDENTITY_ME, IDENTITY_USERS_RESOLVE_HANDLE, IDENTITY_USERS_PAYEE_CARD] as const;
