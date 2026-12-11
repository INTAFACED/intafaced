import { defineProcedure } from './procedure.js';
import { supportGuestReplyInputSchema } from './support-guest.js';
import { supportCommentSchema } from './support.js';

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
