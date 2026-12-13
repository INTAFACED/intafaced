import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { antiPhishingCodeSchema, antiPhishingSetResultSchema } from './identity.js';
import { profileOutput } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_PROFILE_GET = defineProcedure({
  ...base,
  name: 'identity.profile.get',
  kind: 'query',
  path: 'profile.get',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: profileOutput,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_PROFILE_ANTI_PHISHING_GET = defineProcedure({
  ...base,
  name: 'identity.profile.antiPhishing.get',
  kind: 'query',
  path: 'profile.antiPhishing.get',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: antiPhishingCodeSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_PROFILE_ANTI_PHISHING_SET = defineProcedure({
  ...base,
  name: 'identity.profile.antiPhishing.set',
  kind: 'mutation',
  path: 'profile.antiPhishing.set',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z
    .object({
      code: z.string().max(256),
      stepUpApprovalId: z.string().guid(),
      clientRequestId: z.string().max(256),
    })
    .strict(),
  output: antiPhishingSetResultSchema,
  samples: [
    { verdict: 'accept', input: { code: 'USDC', stepUpApprovalId: '11111111-1111-4111-8111-111111111111', clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
