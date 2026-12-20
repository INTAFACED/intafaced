import { z } from 'zod';
import { CAMPAIGN_STATES, asset, campaignDecimal, campaignRewardSchema, id, iso } from './campaigns-base.js';
import { BONUS_APPLIES_TO, KYC_GATES, TASK_EVENTS } from './campaigns-tasks.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

export const REWARD_STATES = [
  'held',
  'review',
  'reclaiming',
  'cancelled',
  'qualified',
  'posting',
  'owed',
  'paid',
  'locked',
  'settling',
  'posted',
  'pending_funding',
  'pending_retry',
  'unknown',
  'withheld',
  'failed',
  'forfeited',
] as const;
export type RewardState = (typeof REWARD_STATES)[number];

export const redemptionAttemptSchema = z.object({
  at: iso,
  outcome: z.enum([
    'held',
    'released',
    'qualified',
    'owed',
    'paid',
    'posted',
    'locked',
    'unlocked',
    'refused',
    'unknown',
    'withheld',
    'forfeited',
    'cancelled',
  ]),
  reason: z.string().nullable(),
});
export type RedemptionAttempt = z.infer<typeof redemptionAttemptSchema>;

export const rewardRecordSchema = z.object({
  rewardKey: z.string(),
  campaignId: id,
  asset,
  amount: campaignDecimal,
  state: z.enum(REWARD_STATES),
  reason: z.string().nullable(),
  ledgerTxId: z.string().nullable(),
  owed: z.object({ txId: z.string(), at: iso }).nullable().default(null),
  payout: z
    .object({
      chainTx: z.string(),
      toWallet: z.string(),
      at: iso,
      networkFee: z
        .object({ asset: z.string(), amount: campaignDecimal, paidBy: z.literal('intafaced') })
        .nullable()
        .default(null),
    })
    .nullable()
    .default(null),
  createdAt: iso,
  postedAt: iso.nullable(),
  holdUntil: iso.nullable(),
  form: z.enum(['paid', 'locked', 'bonus']),
  lock: z
    .object({
      txId: z.string(),
      until: iso,
      condition: z.object({ title: z.string(), done: z.number().int().min(0), target: z.number().int().positive() }).nullable(),
      appliesTo: z.array(z.enum(BONUS_APPLIES_TO)),
      outcome: z.enum(['unlock', 'forfeit']).nullable(),
    })
    .nullable(),
  rollback: z.object({
    windowSeconds: z.number().int().positive().nullable(),
    closesAt: iso.nullable(),
    closesOn: z.enum(['posting', 'payment']).default('posting'),
    blocker: z.literal('campaigns.reclaim_unavailable'),
  }),
  attempts: z.array(redemptionAttemptSchema),
});
export type RewardRecord = z.infer<typeof rewardRecordSchema>;

export const taskProgressSchema = z.object({
  campaignId: id,
  joined: z.boolean(),
  steps: z.array(
    z.object({
      index: z.number().int().min(0),
      title: z.string(),
      done: z.number().int().min(0),
      target: z.number().int().positive(),
      complete: z.boolean(),
      streak: z
        .object({
          days: z.number().int().min(0),
          best: z.number().int().min(0),
          lastRun: z.number().int().min(0),
          lastDay: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable(),
          resetsAt: iso.nullable(),
          reset: z.boolean(),
        })
        .nullable(),
    }),
  ),
  completed: z.number().int().min(0),
  total: z.number().int().min(0),
  completedAt: iso.nullable(),
  claimClosesAt: iso.nullable(),
  kycGate: z.enum(KYC_GATES),
  reward: rewardRecordSchema.nullable(),
  deposit: z
    .object({ source: z.enum(['read', 'unread', 'no_wallet']), asOf: iso.nullable() })
    .nullable()
    .default(null),
  budget: z
    .object({ asset, limit: campaignDecimal, reserved: campaignDecimal, spent: campaignDecimal, left: campaignDecimal })
    .nullable()
    .default(null),
});
export type TaskProgress = z.infer<typeof taskProgressSchema>;

export const taskProgressInputSchema = z.object({ campaignId: id }).strict();
export const taskClaimInputSchema = z.object({ campaignId: id }).strict();
export const taskClaimResultSchema = z.object({
  reward: rewardRecordSchema,
  created: z.boolean(),
});
export type TaskClaimResult = z.infer<typeof taskClaimResultSchema>;

export const REWARD_STATUSES = ['on_hold', 'still_open', 'owed', 'paid', 'locked', 'posted', 'closed'] as const;
export type RewardStatus = (typeof REWARD_STATUSES)[number];
export const REWARD_STATUS_OF = {
  held: 'on_hold',
  review: 'on_hold',
  reclaiming: 'owed',
  cancelled: 'closed',
  withheld: 'on_hold',
  qualified: 'still_open',
  posting: 'still_open',
  owed: 'owed',
  paid: 'paid',
  locked: 'locked',
  settling: 'locked',
  pending_funding: 'still_open',
  pending_retry: 'still_open',
  unknown: 'still_open',
  posted: 'posted',
  failed: 'closed',
  forfeited: 'closed',
} as const satisfies Record<RewardState, RewardStatus>;

export const myRewardSchema = rewardRecordSchema.extend({ campaignName: z.string(), status: z.enum(REWARD_STATUSES) });
export type MyReward = z.infer<typeof myRewardSchema>;
export const myRewardsSchema = z.object({
  rewards: z.array(myRewardSchema),
  totals: z.array(z.object({ status: z.enum(REWARD_STATUSES), asset, amount: campaignDecimal, count: z.number().int().positive() })),
  more: z.boolean(),
});
export type MyRewards = z.infer<typeof myRewardsSchema>;
export const myRewardsInputSchema = z.object({}).strict();

export const WELCOME_TASK_STATES = ['open', 'done', 'claimed', 'expired'] as const;
export const welcomeChecklistSchema = z.object({
  campaign: z.object({ id, name: z.string(), rules: z.string(), state: z.enum(CAMPAIGN_STATES) }).nullable(),
  signedUpAt: iso.nullable(),
  window: z.object({ opensAt: iso, closesAt: iso.nullable(), state: z.enum(['open', 'expired', 'unset']) }).nullable(),
  tasks: z.array(
    z.object({
      event: z.enum(TASK_EVENTS),
      title: z.string(),
      state: z.enum(WELCOME_TASK_STATES),
      doneAt: iso.nullable(),
      reward: campaignRewardSchema.nullable(),
      record: rewardRecordSchema.nullable(),
    }),
  ),
  deposit: z.object({ source: z.enum(['read', 'unread', 'no_wallet']), asOf: iso.nullable() }).nullable(),
});
export type WelcomeChecklist = z.infer<typeof welcomeChecklistSchema>;
export const welcomeListInputSchema = z.object({}).strict();
export const welcomeClaimInputSchema = z.object({ event: z.enum(TASK_EVENTS) }).strict();
export const welcomeClaimResultSchema = taskClaimResultSchema;
export type WelcomeClaimResult = TaskClaimResult;

export const payoutRecordSchema = rewardRecordSchema.extend({ accountId: z.string() });
export const payoutRecordListSchema = z.object({ records: z.array(payoutRecordSchema) });
export type PayoutRecordList = z.infer<typeof payoutRecordListSchema>;

export const POT_SOURCE_MODULES = ['trade', 'builder'] as const;
const reference = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,63}$/);
export const potFundingSchema = z.object({
  reference,
  sourceModule: z.enum(POT_SOURCE_MODULES),
  asset,
  amount: campaignDecimal,
  state: z.enum(['requested', 'posting', 'posted', 'refused', 'unknown']),
  reason: z.string().nullable(),
  requestedBy: z.string(),
  approvedBy: z.string().nullable(),
  ledgerTxId: z.string().nullable(),
  createdAt: iso,
  updatedAt: iso,
});
export type PotFunding = z.infer<typeof potFundingSchema>;
// The amount is any JSON value on the wire so svc-campaigns answers a number or a blank with its own typed refusal
// (`campaigns.number_on_wire`, `campaigns.budget_unset`) rather than a schema error; money is never kept in a number.
// A missing amount stays the schema's "expected nonoptional" refusal, as it was before the call had a record.
export const potFundingRequestInputSchema = z
  .object({
    reference,
    sourceModule: z.enum(POT_SOURCE_MODULES),
    asset: z.string().max(16),
    amount: jsonValueSchema.optional().nonoptional(),
  })
  .strict();
export const potFundingApproveInputSchema = z.object({ reference }).strict();
