import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { card, invite, member, person, pot, role, SHARED_POT_ACTIVITY_KINDS } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_SHARED_POTS_LIST = defineProcedure({
  ...base,
  name: 'bank.sharedPots.list',
  kind: 'query',
  path: 'sharedPots.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(200).optional() }),
  output: z.object({
    terms: z.object({ inviteMinutes: z.number().int().nullable(), peopleCap: z.number().int().nullable() }),
    owned: z.array(
      z.object({ pot, card: card.nullable(), members: z.array(member), invites: z.array(invite.extend({ invitee: person })) }),
    ),
    shared: z.array(
      z.object({
        pot: pot.extend({ balance: z.string() }),
        card: card.nullable(),
        owner: person,
        role,
        members: z.array(member),
      }),
    ),
    invites: z.array(invite.extend({ pot: pot.omit({ id: true }), owner: person })),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_ACTIVITY = defineProcedure({
  ...base,
  name: 'bank.sharedPots.activity',
  kind: 'query',
  path: 'sharedPots.activity',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({
    spaceId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
    before: z
      .string()
      .regex(/^[1-9][0-9]{0,17}$/)
      .optional(),
  }),
  output: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(SHARED_POT_ACTIVITY_KINDS),
      actor: person,
      subject: person.nullable(),
      role: role.nullable(),
      card: z.object({ cardId: z.string(), panTail: z.string() }).nullable(),
      at: z.string(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_INVITE = defineProcedure({
  ...base,
  name: 'bank.sharedPots.invite',
  kind: 'mutation',
  path: 'sharedPots.invite',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    inviteId: z.string().guid(),
    spaceId: z.string().guid(),
    handle: z.string().max(64).optional(),
    email: z.string().max(320).optional(),
    role,
  }),
  output: invite.extend({ invitee: person }),
  samples: [
    {
      verdict: 'accept',
      input: { inviteId: '11111111-1111-4111-8111-111111111111', spaceId: '11111111-1111-4111-8111-111111111111', role: 'contributor' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_FREEZE_CARD = defineProcedure({
  ...base,
  name: 'bank.sharedPots.freezeCard',
  kind: 'mutation',
  path: 'sharedPots.freezeCard',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid() }),
  output: card,
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_ACCEPT = defineProcedure({
  ...base,
  name: 'bank.sharedPots.accept',
  kind: 'mutation',
  path: 'sharedPots.accept',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ inviteId: z.string().guid() }),
  output: z.object({ spaceId: z.string(), role }),
  samples: [
    { verdict: 'accept', input: { inviteId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_DECLINE = defineProcedure({
  ...base,
  name: 'bank.sharedPots.decline',
  kind: 'mutation',
  path: 'sharedPots.decline',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ inviteId: z.string().guid() }),
  output: z.object({ declined: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { inviteId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_LEAVE = defineProcedure({
  ...base,
  name: 'bank.sharedPots.leave',
  kind: 'mutation',
  path: 'sharedPots.leave',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid() }),
  output: z.object({ left: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_REMOVE = defineProcedure({
  ...base,
  name: 'bank.sharedPots.remove',
  kind: 'mutation',
  path: 'sharedPots.remove',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid(), userId: z.string().min(1).max(64) }),
  output: z.object({ removed: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111', userId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_CANCEL_INVITE = defineProcedure({
  ...base,
  name: 'bank.sharedPots.cancelInvite',
  kind: 'mutation',
  path: 'sharedPots.cancelInvite',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ inviteId: z.string().guid() }),
  output: z.object({ cancelled: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { inviteId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_UNLINK_CARD = defineProcedure({
  ...base,
  name: 'bank.sharedPots.unlinkCard',
  kind: 'mutation',
  path: 'sharedPots.unlinkCard',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid() }),
  output: z.object({ unlinked: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_SHARED_POTS_LINK_CARD = defineProcedure({
  ...base,
  name: 'bank.sharedPots.linkCard',
  kind: 'mutation',
  path: 'sharedPots.linkCard',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ spaceId: z.string().guid(), cardId: z.string().guid() }),
  output: card,
  samples: [
    { verdict: 'accept', input: { spaceId: '11111111-1111-4111-8111-111111111111', cardId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
