import { defineProcedure } from './procedure.js';
import { myInviteesInputSchema, myInviteesSchema } from './campaigns-referral.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc' } as const;

export const CAMPAIGNS_REFERRAL_INVITEES = defineProcedure({
  ...base,
  name: 'campaigns.referral.invitees',
  kind: 'query',
  path: 'referral.invitees',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  refusals: {},
  input: myInviteesInputSchema,
  output: myInviteesSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
