import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_CERT_VERIFY = defineProcedure({
  ...base,
  name: 'academy.certVerify',
  kind: 'query',
  path: 'certVerify',
  access: { caller: 'public' },
  refusals: {
    'academy.cert_not_found': 'NOT_FOUND',
    'academy.certificate_unpublished': 'PRECONDITION_FAILED',
    'academy.verify_address_unset': 'PRECONDITION_FAILED',
    'academy.verify_rate_limited': 'TOO_MANY_REQUESTS',
    'academy.verify_rate_unset': 'PRECONDITION_FAILED',
  },
  input: z.object({ publicId: z.string().max(200) }),
  output: z.object({
    certId: z.string(),
    title: z.string(),
    grantedAt: z.iso.datetime({ offset: true }),
    status: z.enum(['valid', 'revoked']),
    holderName: z.string().optional(),
  }),
  samples: [
    { verdict: 'accept', input: { publicId: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
