import { z } from 'zod';
import { asset, campaignDecimal } from './campaigns-base.js';

export const COMPETITION_REFUSAL_CODES = [
  'campaigns.competition_invalid',
  'campaigns.competition_unset',
  'campaigns.prize_pool_short',
  'campaigns.seats_full',
  'campaigns.not_competition',
  'campaigns.fills_unread',
] as const;

export const COMPETITION_BASES = ['volume', 'returns'] as const;
export type CompetitionBasis = (typeof COMPETITION_BASES)[number];

export const competitionPrizeSchema = z.object({ rank: z.number().int().min(1).max(100), amount: campaignDecimal }).strict();
export const competitionMilestoneSchema = z.object({ volume: campaignDecimal, amount: campaignDecimal }).strict();

export const campaignCompetitionSchema = z
  .object({
    basis: z.enum(COMPETITION_BASES),
    volumeAsset: asset.nullable(),
    threshold: campaignDecimal.nullable(),
    seats: z.number().int().min(1).max(100_000).nullable(),
    prizes: z.array(competitionPrizeSchema).max(100),
    milestones: z.array(competitionMilestoneSchema).max(10),
  })
  .strict();
export type CampaignCompetition = z.infer<typeof campaignCompetitionSchema>;
