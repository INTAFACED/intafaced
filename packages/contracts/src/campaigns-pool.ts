import { z } from 'zod';
import { asset, campaignDecimal } from './campaigns-base.js';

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
