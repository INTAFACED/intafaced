/**
 * A trading group, as somebody meets it inside the app: its leader's link opens it, one signature joins it. svc-trade answers these, because it knows
 * what one of our orders really costs; who is in which group, and on which terms, is svc-partner-desk's.
 */
import { z } from 'zod';
import { ledGroupSchema } from './trade-group-page.js';

const bps = z.string().regex(/^[0-9]+(\.[0-9]+)?$/);
export const groupCodeSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

/** What one trade costs in basis points of its value. The three together are all of it, and `leader` and `app` are never more than without a group. */
export const groupCostSchema = z.strictObject({
  /** The exchange's own fee for an order that fills at once. */
  exchangeBps: bps,
  leaderBps: bps,
  appBps: bps,
  /** Our fee on the same trade for somebody in no group. */
  aloneBps: bps,
  /** What the wallet signs: no order may ever carry more than this beside the exchange's own fee. Selling a coin can cost more than a trade. */
  mostBps: bps,
});

export const groupInviteSchema = z.strictObject({
  code: groupCodeSchema,
  name: z.string().min(1).max(80),
  /** What the leader calls themselves. Nobody checked it. */
  ledBy: z.string().min(1).max(80).nullable(),
  /** The leader's wallet, which nobody else can have: what a name can't prove, this does. */
  leader: z.string().regex(/^0x[0-9a-f]{40}$/),
  /** Of the split. Whoever joins says which one they read, and another one is refused. */
  version: z.number().int().positive(),
  cost: groupCostSchema,
});
export type GroupInvite = z.infer<typeof groupInviteSchema>;

/** `GET /api/v1/groups/invites/:code`, for anybody. Null: the link leads to no group. */
export const groupInviteAnswerSchema = z.object({ invite: groupInviteSchema.nullable() });

/** `GET /api/v1/groups/leaders-part`, for anybody: the part of our fee that a leader gets where nothing else was agreed, as a share of one. Some have another one. Null: it isn't set. */
export const leadersPartSchema = z.strictObject({
  usual: z
    .string()
    .regex(/^(0|1|0\.[0-9]{1,5})$/)
    .nullable(),
});

/** `GET /api/v1/groups/mine`: the group this wallet trades in. Null: none. `led`: the groups it leads, on the answer to a question and not to a change. */
export const groupMembershipSchema = z.object({ group: groupInviteSchema.nullable(), led: z.array(ledGroupSchema).optional() });

/** `POST /api/v1/groups/mine`. The same words again change nothing, and get the same answer. */
export const groupJoinSchema = z.strictObject({
  owner: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  code: groupCodeSchema,
  version: z.number().int().positive(),
  cost: groupCostSchema,
});

/** `POST /api/v1/groups/leave`: from this answer on no order carries a part for that leader. The same words again change nothing. */
export const groupLeaveSchema = z.strictObject({
  owner: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  /** The group they mean, so that a late press never ends another one. */
  code: groupCodeSchema,
});
