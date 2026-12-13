import { z } from 'zod';
import { campaignRewardSchema } from './campaigns-base.js';

export const TASK_EVENTS = ['trade.fill', 'identity.verified', 'pay.deposit'] as const;
export type TaskEvent = (typeof TASK_EVENTS)[number];

export const KYC_GATES = ['none', 'basic', 'full'] as const;
export type KycGate = (typeof KYC_GATES)[number];

export const taskStepSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    event: z.enum(TASK_EVENTS),
    market: z
      .string()
      .regex(/^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/)
      .nullable()
      .default(null),
    side: z.enum(['buy', 'sell']).nullable().default(null),
    count: z.number().int().min(1).max(1000),
    streakDays: z.number().int().min(2).max(365).nullable().default(null),
    reward: campaignRewardSchema.nullish(),
  })
  .strict();
export type TaskStep = z.infer<typeof taskStepSchema>;

export const BONUS_APPLIES_TO = ['derivatives', 'copy_trading', 'bots', 'fiat', 'other'] as const;
export type BonusAppliesTo = (typeof BONUS_APPLIES_TO)[number];

export const rewardLockSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('locked'),
      seconds: z.number().int().min(60).max(31_536_000).nullable(),
      step: taskStepSchema.extend({ streakDays: z.null().default(null) }),
    })
    .strict(),
  z
    .object({
      kind: z.literal('bonus'),
      expirySeconds: z.number().int().min(60).max(31_536_000).nullable(),
      appliesTo: z.array(z.enum(BONUS_APPLIES_TO)).max(BONUS_APPLIES_TO.length),
    })
    .strict(),
]);
export type RewardLock = z.infer<typeof rewardLockSchema>;

export const campaignTasksSchema = z
  .object({
    steps: z.array(taskStepSchema).min(1).max(10),
    claimWindowSeconds: z.number().int().min(1).max(31_536_000).nullable(),
    holdSeconds: z.number().int().min(0).max(31_536_000).nullable().default(null),
    lock: rewardLockSchema.nullable().default(null),
    kycGate: z.enum(KYC_GATES),
    welcomeWindowSeconds: z.number().int().min(1).max(31_536_000).nullish(),
  })
  .strict();
export type CampaignTasks = z.infer<typeof campaignTasksSchema>;
