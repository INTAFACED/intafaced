/**
 * What the customer app's `features/public/invitation-guards.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const invitationInstant = z
  .string()
  .datetime({ offset: true })
  .refine((value) => {
    const parts = /^([0-9]{4})-([0-9]{2})-([0-9]{2})/.exec(value);
    if (!parts || !Number.isFinite(Date.parse(value))) return false;
    const date = new Date(0);
    date.setUTCFullYear(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
    return (
      date.getUTCFullYear() === Number(parts[1]) && date.getUTCMonth() === Number(parts[2]) - 1 && date.getUTCDate() === Number(parts[3])
    );
  });
export const invitationReply = z.object({ hits: z.number().int().nonnegative().safe(), attributed: z.boolean() });
export const attachWindowSchema = z.object({
  state: z.enum(['unset', 'open', 'closed']),
  accountCreatedAt: invitationInstant,
  windowSeconds: z.number().int().positive().nullable(),
  closesAt: invitationInstant.nullable(),
  /** Set when an earlier relationship lapsed: the window runs from then, not from sign-up. */
  reopenedAt: invitationInstant.nullable().optional(),
});
export const currentReferrerSchema = z.object({
  userId: z.string().guid(),
  referrerId: z.string().guid(),
  attributedAt: invitationInstant,
});
