import { z } from 'zod';
import { asset, campaignDecimal, id, iso } from './campaigns-base.js';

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

export const competitionStandingSchema = z
  .object({
    rank: z.number().int().positive(),
    seat: z.number().int().positive(),
    you: z.boolean(),
    volume: campaignDecimal,
    fills: z.number().int().min(0),
    qualifies: z.boolean(),
  })
  .strict();

export const competitionMilestoneViewSchema = z
  .object({
    tier: z.number().int().positive(),
    volume: campaignDecimal,
    amount: campaignDecimal,
    reached: z.boolean(),
    reachedAt: iso.nullable(),
    rewardKey: z.string().nullable(),
  })
  .strict();

export const competitionBoardSchema = z
  .object({
    campaignId: id,
    period: z.string(),
    basis: z.enum(COMPETITION_BASES),
    volumeAsset: asset,
    threshold: campaignDecimal,
    prizeAsset: asset,
    pool: campaignDecimal,
    prizes: z.array(competitionPrizeSchema),
    seats: z.number().int().positive(),
    seatsLeft: z.number().int().min(0),
    closesAt: iso,
    closed: z.boolean(),
    standings: z.array(competitionStandingSchema).max(500),
    mine: z
      .object({ seat: z.number().int().positive(), joinedAt: iso, volume: campaignDecimal, rank: z.number().int().positive() })
      .strict()
      .nullable(),
    milestones: z.array(competitionMilestoneViewSchema),
    settlement: z
      .object({
        settledAt: iso,
        winners: z.array(
          z
            .object({ rank: z.number().int().positive(), seat: z.number().int().positive(), you: z.boolean(), amount: campaignDecimal })
            .strict(),
        ),
        prizesTotal: campaignDecimal,
        remainder: campaignDecimal,
      })
      .strict()
      .nullable(),
    asOf: iso.nullable(),
    unread: z.string().nullable(),
  })
  .strict();
export type CompetitionBoard = z.infer<typeof competitionBoardSchema>;
export const competitionBoardInputSchema = z.object({ campaignId: id }).strict();
