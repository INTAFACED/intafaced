import { z } from 'zod';
import { decimalSchema as money } from '../../shared/money';

const sharedPotRoleSchema = z.enum(['contributor', 'viewer']);
const sharedPotPersonSchema = z.object({ userId: z.string(), handle: z.string().nullable() });
const sharedPotMemberSchema = sharedPotPersonSchema.extend({ role: sharedPotRoleSchema, joinedAt: z.string() });
const sharedPotInviteSchema = z.object({
  inviteId: z.string(),
  spaceId: z.string(),
  role: sharedPotRoleSchema,
  createdAt: z.string(),
  expiresAt: z.string(),
  expired: z.boolean(),
});
const sharedPotSchema = z.object({ id: z.string(), name: z.string(), assetId: z.string() });
export const sharedPotCardSchema = z.object({
  cardId: z.string(),
  panTail: z.string(),
  status: z.enum(['active', 'frozen', 'closed']),
  frozenBy: z.enum(['owner', 'holder', 'operator']).nullable(),
});
export const sharedPotsSchema = z.object({
  terms: z.object({ inviteMinutes: z.number().int().nullable(), peopleCap: z.number().int().nullable() }),
  owned: z.array(
    z.object({
      pot: sharedPotSchema,
      card: sharedPotCardSchema.nullable(),
      members: z.array(sharedPotMemberSchema),
      invites: z.array(sharedPotInviteSchema.extend({ invitee: sharedPotPersonSchema })),
    }),
  ),
  shared: z.array(
    z.object({
      pot: sharedPotSchema.extend({ balance: money }),
      card: sharedPotCardSchema.nullable(),
      owner: sharedPotPersonSchema,
      role: sharedPotRoleSchema,
      members: z.array(sharedPotMemberSchema),
    }),
  ),
  invites: z.array(sharedPotInviteSchema.extend({ pot: sharedPotSchema.omit({ id: true }), owner: sharedPotPersonSchema })),
});
export const sharedPotActivitySchema = z.object({
  id: z.string(),
  kind: z.enum([
    'invited',
    'cancelled',
    'joined',
    'declined',
    'left',
    'removed',
    'card_linked',
    'card_unlinked',
    'card_frozen',
    'card_unfrozen',
  ]),
  actor: sharedPotPersonSchema,
  subject: sharedPotPersonSchema.nullable(),
  role: sharedPotRoleSchema.nullable(),
  card: z.object({ cardId: z.string(), panTail: z.string() }).nullable(),
  at: z.string(),
});

export const sorterSchema = z.object({
  id: z.string(),
  assetId: z.string(),
  status: z.enum(['active', 'cancelled']),
  legs: z.array(z.object({ spaceId: z.string(), shareBp: z.number().int() })),
  createdAt: z.string(),
  cancelledAt: z.string().nullable(),
});
export const sorterListSchema = z.object({
  terms: z.discriminatedUnion('state', [
    z.object({ state: z.literal('set'), minCredit: money }),
    z.object({ state: z.literal('not_set'), code: z.literal('bank.sorter_terms_unset') }),
  ]),
  sorters: z.array(
    sorterSchema.extend({
      legs: z.array(z.object({ spaceId: z.string(), shareBp: z.number().int(), spaceName: z.string(), archived: z.boolean() })),
    }),
  ),
});
export const sorterRunSchema = z.object({
  id: z.string(),
  creditTransferId: z.string(),
  creditTxId: z.string(),
  creditAmount: money,
  creditPostedAt: z.string(),
  skippedReason: z.enum(['below_minimum', 'terms_unset']).nullable(),
  createdAt: z.string(),
  legs: z.array(
    z.object({
      position: z.number().int(),
      spaceId: z.string(),
      amount: money,
      status: z.enum(['pending', 'settled', 'rejected']),
      ledgerTxId: z.string().nullable(),
      rejectionCode: z.string().nullable(),
    }),
  ),
});

export const spaceLockStateSchema = z.object({
  id: z.string(),
  goalTarget: money.nullable(),
  lockedUntil: z.string().datetime({ offset: true }).nullable(),
  unlocksAt: z.string().datetime({ offset: true }).nullable(),
  unlockRequestedAt: z.string().datetime({ offset: true }).nullable(),
});

