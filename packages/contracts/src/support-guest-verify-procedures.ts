import { defineProcedure } from './procedure.js';
import { supportGuestVerifyInputSchema, supportGuestVerifyResultSchema } from './support-guest.js';

/** svc-support's guest link check: svc-support mounts it (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_GUEST_VERIFY = defineProcedure({
  ...base,
  name: 'support.guestVerify',
  kind: 'mutation',
  path: 'guestVerify',
  access: { caller: 'public' },
  refusals: {},
  input: supportGuestVerifyInputSchema,
  output: supportGuestVerifyResultSchema,
  samples: [
    { verdict: 'accept', input: { token: 'placeholder-guest-link.placeholder-signature-for-tests-only' } },
    { verdict: 'refuse', input: { token: 'placeholder' } },
  ],
});
