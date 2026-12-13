import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { freezeLinkRedeemSchema } from './identity.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_FREEZE_LINK_REDEEM = defineProcedure({
  ...base,
  name: 'identity.freezeLink.redeem',
  kind: 'mutation',
  path: 'freezeLink.redeem',
  access: { caller: 'public' },
  input: z.object({ token: z.string().max(200) }).strict(),
  output: freezeLinkRedeemSchema,
  samples: [
    { verdict: 'accept', input: { token: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});
