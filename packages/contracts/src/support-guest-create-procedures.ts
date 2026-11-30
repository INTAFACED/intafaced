import { defineProcedure } from './procedure.js';
import { supportGuestCreateInputSchema, supportGuestCreateResultSchema } from './support-guest.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_GUEST_CREATE = defineProcedure({
  ...base,
  name: 'support.guestCreate',
  kind: 'mutation',
  path: 'guestCreate',
  access: { caller: 'public' },
  refusals: {},
  input: supportGuestCreateInputSchema,
  output: supportGuestCreateResultSchema,
  samples: [
    { verdict: 'accept', input: { email: 'a@example.com', category: 'USDC', subject: 'USDC', body: 'USDC', clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
