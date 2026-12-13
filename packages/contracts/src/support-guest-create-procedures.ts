import { defineProcedure } from './procedure.js';
import { supportGuestCreateInputSchema, supportGuestCreateResultSchema } from './support-guest.js';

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
