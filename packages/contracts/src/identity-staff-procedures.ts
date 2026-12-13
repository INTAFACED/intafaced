import { defineProcedure } from './procedure.js';
import {
  staffAcceptInputSchema,
  staffAcceptResultSchema,
  staffInvitationInputSchema,
  staffInvitationSchema,
  staffListSchema,
  staffInviteResultSchema,
} from './identity-staff.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_STAFF_ACCEPT_INVITE = defineProcedure({
  ...base,
  name: 'identity.staff.acceptInvite',
  kind: 'mutation',
  path: 'staff.acceptInvite',
  access: { caller: 'public' },
  input: staffAcceptInputSchema,
  output: staffAcceptResultSchema,
  samples: [
    { verdict: 'accept', input: { token: 'placeholder-invite-token-0000000000000000', password: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_STAFF_INVITATION = defineProcedure({
  ...base,
  name: 'identity.staff.invitation',
  kind: 'query',
  path: 'staff.invitation',
  access: { caller: 'public' },
  input: staffInvitationInputSchema,
  output: staffInvitationSchema,
  samples: [
    { verdict: 'accept', input: { token: 'placeholder-invite-token-0000000000000000' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_STAFF_LIST = defineProcedure({
  ...base,
  name: 'identity.staff.list',
  kind: 'query',
  path: 'staff.list',
  access: { caller: 'founder' },
  output: staffListSchema,
});

export const IDENTITY_STAFF_INVITE = defineProcedure({
  ...base,
  name: 'identity.staff.invite',
  kind: 'mutation',
  path: 'staff.invite',
  access: { caller: 'founder' },
  input: jsonValueSchema,
  output: staffInviteResultSchema,
  samples: [{ verdict: 'accept', input: 'USDC' }, { verdict: 'refuse' }],
});
