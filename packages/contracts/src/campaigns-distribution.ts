import { z } from 'zod';
import { asset, campaignDecimal, id, iso, signedDecimal } from './campaigns-base.js';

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

export const DISTRIBUTION_STANDINGS = ['counted', 'excluded_negative', 'held_out', 'waiting'] as const;

export const distributionRecordSchema = z
  .object({
    campaignId: id,
    campaignName: z.string(),
    kind: z.literal('airdrop'),
    snapshotAt: iso,
    asset,
    pool: campaignDecimal,
    standing: z.enum(DISTRIBUTION_STANDINGS),
    equity: signedDecimal.nullable(),
    equityAsset: asset,
    equityAsOf: iso.nullable(),
    heldOut: z.string().nullable(),
    share: campaignDecimal.nullable(),
    rewardKey: z.string().nullable(),
    state: z.string().nullable(),
    chainTx: z.string().nullable(),
    toWallet: z.string().nullable(),
  })
  .strict();
export type DistributionRecord = z.infer<typeof distributionRecordSchema>;
export const distributionsMineInputSchema = z.object({ kind: z.enum(DISTRIBUTION_KINDS) }).strict();
export const distributionsMineSchema = z.object({ records: z.array(distributionRecordSchema) }).strict();
export type DistributionsMine = z.infer<typeof distributionsMineSchema>;

export const distributionRunInputSchema = z.object({ campaignId: id, reason: z.string().trim().min(3).max(500) }).strict();
export const distributionRunSchema = z
  .object({
    campaignId: id,
    snapshotAt: iso,
    state: z.enum(['reading', 'owed']),
    pool: campaignDecimal,
    totalEquity: campaignDecimal.nullable(),
    counted: z.number().int().min(0),
    excludedNegative: z.number().int().min(0),
    heldOut: z.number().int().min(0),
    sharesTotal: campaignDecimal.nullable(),
  })
  .strict();
export type DistributionRun = z.infer<typeof distributionRunSchema>;
