import { z } from 'zod';
import { jsonValueSchema } from './procedure-strict-schema.js';

export const TOKEN_VOTING_TYPES = ['basic', 'single_choice', 'approval', 'weighted', 'quadratic', 'ranked_choice'] as const;
export type TokenVotingType = (typeof TOKEN_VOTING_TYPES)[number];
export const TOKEN_BALLOT_BPS = 10_000;
export const TOKEN_MAX_CHOICES = 20;

export const tokenAmountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be an unsigned decimal string (max 18dp)');

export const tokenStakeTierSchema = z.enum(['flex', 'm3', 'm12']);

export const tokenStakeViewSchema = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  amount: tokenAmountSchema,
  tier: tokenStakeTierSchema,
  startedAt: z.string(),
  unlocksAt: z.string().nullable(),
  status: z.enum(['pending', 'active', 'unstaking', 'closed']),
});

export const tokenAccessViewSchema = z.object({
  staked: z.string(),
  tier: z.string(),
  feeDiscountBps: z.number().int(),
});

export const tokenBurnedSupplySchema = z.object({ burned: tokenAmountSchema });

export const tokenProposalKindSchema = z.enum(['listing', 'fee_param', 'curriculum', 'grant']);
export const tokenProposalStatusSchema = z.enum(['draft', 'open', 'passed', 'rejected', 'executed', 'cancelled', 'closed_ranked']);
export const tokenVoteChoiceSchema = z.enum(['for', 'against', 'abstain']);
export const tokenVotingTypeSchema = z.enum(TOKEN_VOTING_TYPES);
const choiceIndex = z
  .number()
  .int()
  .min(0)
  .max(TOKEN_MAX_CHOICES - 1);
export const tokenBallotSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('abstain') }).strict(),
  z.object({ kind: z.literal('pick'), choices: z.array(choiceIndex).min(1).max(TOKEN_MAX_CHOICES) }).strict(),
  z
    .object({
      kind: z.literal('split'),
      parts: z
        .array(z.object({ choice: choiceIndex, bps: z.number().int().min(1).max(TOKEN_BALLOT_BPS) }).strict())
        .min(1)
        .max(TOKEN_MAX_CHOICES),
    })
    .strict(),
]);
export type TokenBallot = z.infer<typeof tokenBallotSchema>;
export const tokenSnapshotSchema = z.object({ count: z.number().int().nonnegative(), total: z.string(), hash: z.string() });
export const tokenChoiceTallySchema = z.object({
  totals: z.array(z.string()),
  abstainWeight: z.string(),
  participatingWeight: z.string(),
  voterCount: z.number().int().nonnegative(),
  ranking: z.array(z.number().int().nonnegative()),
  rounds: z.array(z.array(z.string())).nullable(),
});

export const tokenProposalIdSchema = z.string().min(1).max(512);

export const tokenProposalCountsSchema = z.object({
  votes: z.number().int().nonnegative(),
  for: z.number().int().nonnegative(),
  against: z.number().int().nonnegative(),
  abstain: z.number().int().nonnegative(),
});

export const tokenProposalViewSchema = z.object({
  id: tokenProposalIdSchema,
  kind: tokenProposalKindSchema,
  body: z.record(z.string(), jsonValueSchema),
  status: tokenProposalStatusSchema,
  opensAt: z.string(),
  closesAt: z.string(),
  createdAt: z.string(),
  title: z.string().nullable(),
  bodyMd: z.string().nullable(),
  discussionLink: z.string().nullable(),
  businessKey: z.string().nullable(),
  authorId: z.string().nullable(),
  revision: z.number().int().nonnegative(),
  votingType: tokenVotingTypeSchema,
  choices: z.array(z.string()).nullable(),
  snapshot: tokenSnapshotSchema.nullable(),
  ranking: z.array(z.number().int().nonnegative()).nullable(),
  cancel: z.object({ reason: z.string(), at: z.string() }).nullable(),
  counts: tokenProposalCountsSchema,
});

export const tokenTallySchema = z.object({
  forWeight: z.string(),
  againstWeight: z.string(),
  abstainWeight: z.string(),
  totalWeight: z.string(),
  voterCount: z.number().int().nonnegative(),
});

export const tokenProposalDetailSchema = tokenProposalViewSchema.extend({
  tally: tokenTallySchema,
  choiceTally: tokenChoiceTallySchema.nullable(),
});

export const tokenProposalClosedSchema = tokenProposalDetailSchema.extend({
  execute: z.literal('token.governance_execute_unwired').nullable(),
});

export const tokenVoteSchema = z.object({
  id: z.string().guid(),
  proposalId: tokenProposalIdSchema,
  userId: z.string().guid(),
  weight: z.string(),
  choice: tokenVoteChoiceSchema.nullable(),
  ballot: tokenBallotSchema.nullable(),
  castAt: z.string(),
  signedBy: z.string(),
});

export const tokenVoteMessageSchema = z.object({ message: z.string() });

export const tokenProposalPowerSchema = z.object({
  proposalId: tokenProposalIdSchema,
  power: z.string(),
  reason: z.enum(['no_stake_at_creation', 'not_measured']).nullable(),
  takenAt: z.string().nullable(),
  rule: z.object({ minPower: z.string().nullable(), code: z.string().nullable() }),
  signing: z.object({
    required: z.literal(true),
    available: z.boolean(),
    code: z.literal('token.signed_vote_unavailable').nullable(),
  }),
});

export const tokenPowerHistorySchema = z.array(
  z.object({ proposalId: tokenProposalIdSchema, title: z.string().nullable(), takenAt: z.string(), power: z.string() }),
);
