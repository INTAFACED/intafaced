import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { approvalId, requestId } from './identity-call-schemas.js';

// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.
/** svc-identity `totp.*`, one record per call: svc-identity mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_TOTP_ENROL = defineProcedure({
  ...base,
  name: 'identity.totp.enrol',
  kind: 'mutation',
  path: 'totp.enrol',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z
    .object({
      clientRequestId: requestId.optional(),
      stepUpApprovalId: approvalId,
    })
    .optional(),
  output: z.object({ secret: z.string(), uri: z.string(), recoveryCodes: z.array(z.string()) }),
  samples: [{ verdict: 'accept' }, { verdict: 'refuse', input: 42 }],
});

export const IDENTITY_TOTP_CONFIRM = defineProcedure({
  ...base,
  name: 'identity.totp.confirm',
  kind: 'mutation',
  path: 'totp.confirm',
  access: { caller: 'signedIn' },
  refusals: {},
  input: z.object({
    secret: z.string().min(16),
    code: z.string().regex(/^\d{6}$/),
    clientRequestId: requestId.optional(),
    stepUpApprovalId: approvalId,
  }),
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { secret: 'placeholderxxxxx', code: '000000' } },
    { verdict: 'refuse', input: 42 },
  ],
});
