import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { SESSION_KEY_PATTERN, SHARE_SURFACES } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_AFFILIATES_REVOKE_SHARE = defineProcedure({
  ...base,
  name: 'identity.affiliates.revokeShare',
  kind: 'mutation',
  path: 'affiliates.revokeShare',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    token: z.string().guid(),
    referrerId: z.string().guid(),
    hits: z.number().int(),
    revokedAt: z.string(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_AFFILIATES_SHARE_TAG_HIT = defineProcedure({
  ...base,
  name: 'identity.affiliates.shareTagHit',
  kind: 'mutation',
  path: 'affiliates.shareTagHit',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ tag: z.string().min(1).max(200), sessionKey: z.string().regex(SESSION_KEY_PATTERN) }),
  output: z.object({
    token: z.string().guid(),
    surface: z.enum(SHARE_SURFACES),
    counted: z.boolean(),
  }),
  samples: [
    { verdict: 'accept', input: { tag: 'USDC', sessionKey: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
