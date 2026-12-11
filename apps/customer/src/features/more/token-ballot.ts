import { z } from 'zod';
import { tokenVoteChoiceSchema, tokenVoteSchema } from '@intafaced/contracts/token-governance';
import { decimalSchema, parseAmount } from '../../shared/money';

const uuid = z.string().guid();
export const proposalIdSchema = z.union([
  uuid,
  z
    .string()
    .max(512)
    .regex(/^gov:proposal:[^:\s]+:[^:\s]+:[1-9]\d*$/),
]);
export const iso = z
  .string()
  .datetime({ offset: true })
  .refine((value) => Number.isFinite(Date.parse(value)));
export const choiceSchema = tokenVoteChoiceSchema;
export type VoteChoice = z.infer<typeof choiceSchema>;
export const voteSchema = tokenVoteSchema.pick({ id: true, userId: true }).extend({
  proposalId: proposalIdSchema,
  weight: decimalSchema.refine((value) => {
    try {
      return parseAmount(value) > 0n;
    } catch {
      return false;
    }
  }),
  choice: choiceSchema,
  castAt: iso,
});
export const ballotSchema = z
  .object({
    markerId: uuid,
    actor: uuid,
    proposalId: proposalIdSchema,
    choice: choiceSchema,
    status: z.enum(['unknown', 'recorded', 'refused']),
    receipt: voteSchema.optional(),
  })
  .refine((b) =>
    b.status === 'recorded'
      ? Boolean(b.receipt && b.receipt.proposalId === b.proposalId && b.receipt.userId === b.actor && b.receipt.choice === b.choice)
      : b.receipt === undefined,
  );
export type Ballot = z.infer<typeof ballotSchema>;
export type SavedBallot = { status: 'empty' } | { status: 'unreadable' } | { status: 'ready'; data: Ballot };
export const pendingActionSchema = (reference: string) => z.object({ id: uuid, reference: z.literal(reference) });
