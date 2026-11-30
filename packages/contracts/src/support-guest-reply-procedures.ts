import { defineProcedure } from './procedure.js';
import { supportGuestReplyInputSchema } from './support-guest.js';
import { supportCommentSchema } from './support.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_GUEST_REPLY = defineProcedure({
  ...base,
  name: 'support.guestReply',
  kind: 'mutation',
  path: 'guestReply',
  access: { caller: 'public' },
  refusals: {},
  input: supportGuestReplyInputSchema,
  output: supportCommentSchema,
  samples: [
    { verdict: 'accept', input: { access: 'AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', body: 'USDC', clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
