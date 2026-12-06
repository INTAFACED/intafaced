import { defineProcedure } from './procedure.js';
import { supportGuestThreadInputSchema, supportGuestThreadSchema } from './support-guest.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_GUEST_THREAD = defineProcedure({
  ...base,
  name: 'support.guestThread',
  kind: 'mutation',
  path: 'guestThread',
  access: { caller: 'public' },
  refusals: {},
  input: supportGuestThreadInputSchema,
  output: supportGuestThreadSchema,
  samples: [
    { verdict: 'accept', input: { access: 'AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});
