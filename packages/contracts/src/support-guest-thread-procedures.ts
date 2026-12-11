import { defineProcedure } from './procedure.js';
import { supportGuestThreadInputSchema, supportGuestThreadSchema } from './support-guest.js';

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
