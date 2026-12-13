import { z } from 'zod';
import { asset, campaignDecimal, id, iso, signedDecimal } from './campaigns-base.js';

export const POOL_REFUSAL_CODES = [
  'campaigns.pool_invalid',
  'campaigns.pool_unset',
  'campaigns.not_pool',
  'campaigns.pool_day_open',
  'campaigns.pool_day_unknown',
] as const;

export const campaignPoolSchema = z
  .object({
    activityAsset: asset.nullable(),
    dailySlice: campaignDecimal.nullable(),
    perUserCap: campaignDecimal.nullable(),
    minBalance: campaignDecimal.nullable(),
    daySeconds: z
      .number()
      .int()
      .min(60)
      .max(31 * 86_400)
      .nullable(),
  })
  .strict();
export type CampaignPool = z.infer<typeof campaignPoolSchema>;

export const poolDayMineSchema = z
  .object({
    activity: campaignDecimal,
    balance: signedDecimal,
    balanceAsOf: iso,
    eligible: z.boolean(),
    share: campaignDecimal,
    capped: z.boolean(),
    rewardKey: z.string().nullable(),
    state: z.string().nullable(),
    chainTx: z.string().nullable(),
  })
  .strict();

export const poolDaySchema = z
  .object({
    day: z.number().int().positive(),
    startsAt: iso,
    endsAt: iso,
    settledAt: iso.nullable(),
    slice: campaignDecimal,
    totalActivity: campaignDecimal.nullable(),
    sharesTotal: campaignDecimal.nullable(),
    remainder: campaignDecimal.nullable(),
    mine: poolDayMineSchema.nullable(),
  })
  .strict();
export type PoolDay = z.infer<typeof poolDaySchema>;

export const poolBoardSchema = z
  .object({
    campaignId: id,
    asset,
    pool: campaignDecimal,
    activityAsset: asset,
    dailySlice: campaignDecimal,
    perUserCap: campaignDecimal,
    minBalance: campaignDecimal,
    daySeconds: z.number().int().positive(),
    joined: z.boolean(),
    days: z.array(poolDaySchema),
    today: z
      .object({
        day: z.number().int().positive(),
        endsAt: iso,
        balance: signedDecimal.nullable(),
        balanceAsOf: iso.nullable(),
        belowMinimum: z.boolean().nullable(),
        unread: z.string().nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type PoolBoard = z.infer<typeof poolBoardSchema>;
export const poolBoardInputSchema = z.object({ campaignId: id }).strict();
export const poolSettleInputSchema = z
  .object({ campaignId: id, day: z.number().int().positive(), reason: z.string().trim().min(3).max(500) })
  .strict();
export const poolSettleSchema = z.object({ settled: z.boolean(), day: poolDaySchema.omit({ mine: true }) }).strict();
