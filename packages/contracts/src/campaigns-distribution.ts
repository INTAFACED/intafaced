import { z } from 'zod';
import { asset, iso } from './campaigns-base.js';

export const DISTRIBUTION_REFUSAL_CODES = [
  'campaigns.distribution_invalid',
  'campaigns.distribution_unset',
  'campaigns.not_distribution',
  'campaigns.snapshot_not_due',
  'campaigns.equity_unread',
] as const;

export const DISTRIBUTION_KINDS = ['airdrop', 'dividend'] as const;
export type DistributionKind = (typeof DISTRIBUTION_KINDS)[number];

export const campaignDistributionSchema = z
  .object({
    kind: z.enum(DISTRIBUTION_KINDS),
    snapshotAt: iso.nullable(),
    equityAsset: asset.nullable(),
  })
  .strict();
export type CampaignDistribution = z.infer<typeof campaignDistributionSchema>;

export const DIVIDEND_OWNER_QUESTION =
  'Does INTAFACED pay dividends to holders of its token, from which revenue, and under what legal form?';
