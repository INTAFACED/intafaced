import { z } from 'zod';
import { asset, campaignDecimal, id, iso, signedDecimal } from './campaigns-base.js';
import { DISTRIBUTION_STANDINGS } from './campaigns-distribution.js';
import { REWARD_STATES, redemptionAttemptSchema } from './campaigns-rewards.js';

export const PAYOUT_BOARD_STATES = ['owed', 'pending_funding', 'sending', 'paid', 'failed', 'other'] as const;
export type PayoutBoardState = (typeof PAYOUT_BOARD_STATES)[number];

export const PAYOUT_PAYMENT_STATES = ['sending', 'sent', 'booked', 'failed'] as const;

export const payoutBoardRowSchema = z
  .object({
    rewardKey: z.string(),
    campaignId: id,
    accountId: z.string(),
    asset,
    amount: campaignDecimal,
    board: z.enum(PAYOUT_BOARD_STATES),
    state: z.enum(REWARD_STATES),
    reason: z.string().nullable(),
    owedTxId: z.string().nullable(),
    paidTxId: z.string().nullable(),
    payment: z
      .object({
        state: z.enum(PAYOUT_PAYMENT_STATES),
        toWallet: z.string(),
        chainTx: z.string().nullable(),
        sentAt: iso,
        reason: z.string().nullable(),
      })
      .strict()
      .nullable(),
    attempts: z.array(redemptionAttemptSchema),
    updatedAt: iso,
  })
  .strict();
export type PayoutBoardRow = z.infer<typeof payoutBoardRowSchema>;

export const payoutBoardInputSchema = z.object({ campaignId: id.optional() }).strict();
export const payoutBoardSchema = z
  .object({
    counts: z.record(z.enum(PAYOUT_BOARD_STATES), z.number().int().min(0)),
    rows: z.array(payoutBoardRowSchema),
    asOf: iso,
  })
  .strict();
export type PayoutBoard = z.infer<typeof payoutBoardSchema>;

export const distributionPlanAccountSchema = z
  .object({
    accountId: z.string(),
    standing: z.enum(DISTRIBUTION_STANDINGS),
    equity: signedDecimal.nullable(),
    equityAsOf: iso.nullable(),
    reason: z.string().nullable(),
    share: campaignDecimal.nullable(),
    rewardKey: z.string().nullable(),
    rewardState: z.enum(REWARD_STATES).nullable(),
    chainTx: z.string().nullable(),
    toWallet: z.string().nullable(),
  })
  .strict();
export type DistributionPlanAccount = z.infer<typeof distributionPlanAccountSchema>;

export const distributionPlanInputSchema = z.object({ campaignId: id }).strict();
export const distributionPlanSchema = z
  .object({
    campaignId: id,
    campaignName: z.string(),
    snapshotAt: iso.nullable(),
    state: z.enum(['not_started', 'reading', 'owed']),
    asset: asset.nullable(),
    pool: campaignDecimal.nullable(),
    totalEquity: campaignDecimal.nullable(),
    sharesTotal: campaignDecimal.nullable(),
    accounts: z.array(distributionPlanAccountSchema),
  })
  .strict();
export type DistributionPlan = z.infer<typeof distributionPlanSchema>;
