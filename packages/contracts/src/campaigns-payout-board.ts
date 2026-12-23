import { z } from 'zod';
import { asset, campaignDecimal, id, iso } from './campaigns-base.js';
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
