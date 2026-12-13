import { z } from 'zod';
import { REWARD_STATES } from './campaigns-rewards.js';

export const CAMPAIGNS_REFUSAL_CODES = [
  'campaigns.window_unset',
  'campaigns.timezone_unset',
  'campaigns.window_invalid',
  'campaigns.second_person_required',
  'campaigns.already_published',
  'campaigns.reward_saga_unwired',
  'campaigns.store_unwired',
  'season.unknown',
  'season.not_published',
  'drop.unknown',
  'drop.count_unset',
  'drop.count_invalid',
  'drop.not_open',
  'drop.sold_out',
  'drop.campaign_invalid',
  'campaign.not_active',
  'campaigns.budget_unset',
  'campaigns.budget_exhausted',
  'campaigns.budget_asset_mismatch',
  'campaigns.per_customer_limit_unset',
  'campaigns.customer_limit_reached',
  'campaigns.redemption_limit_reached',
  'launch.schedule_unset',
  'audit.external',
  'chain.go',
] as const;
export type CampaignsRefusalCode = (typeof CAMPAIGNS_REFUSAL_CODES)[number];

const id = z.string().min(1).max(128);
const iso = z.string().datetime({ offset: true });

export const SEASON_STATES = ['upcoming', 'live'] as const;
export const DROP_STATES = ['not_open', 'open', 'sold_out', 'closed'] as const;
export const PUBLISH_STATES = ['draft', 'published'] as const;
export const DROP_KINDS = ['entitlement', 'value'] as const;

const decimal = z.string().regex(/^(0|[1-9]\d*)(\.\d+)?$/);

export const dropValueSchema = z.object({ campaignId: id, asset: z.string(), amount: decimal });
export type DropValue = z.infer<typeof dropValueSchema>;

export const dropRewardSchema = z.object({
  rewardKey: z.string(),
  asset: z.string(),
  amount: decimal,
  state: z.enum(REWARD_STATES),
  payTo: z.string().nullable(),
  chainTx: z.string().nullable(),
});
export type DropReward = z.infer<typeof dropRewardSchema>;

export const seasonSchema = z.object({
  id,
  name: z.string(),
  startsAt: iso,
  endsAt: iso,
  status: z.enum(PUBLISH_STATES),
  createdBy: z.string(),
  publishedBy: z.string().nullable(),
  createdAt: iso,
  publishedAt: iso.nullable(),
});
export type Season = z.infer<typeof seasonSchema>;

export const dropSchema = z.object({
  id,
  title: z.string(),
  seasonId: id.nullable(),
  count: z.number().int().positive(),
  remaining: z.number().int().min(0),
  opensAt: iso,
  closesAt: iso.nullable(),
  kind: z.enum(DROP_KINDS),
  value: dropValueSchema.nullable(),
  status: z.enum(PUBLISH_STATES),
  createdBy: z.string(),
  publishedBy: z.string().nullable(),
  createdAt: iso,
  publishedAt: iso.nullable(),
});
export type Drop = z.infer<typeof dropSchema>;

export const dropClaimSchema = z.object({
  dropId: id,
  claimKey: z.string(),
  kind: z.enum(DROP_KINDS),
  claimedAt: iso,
  reward: dropRewardSchema.nullable(),
});
export type DropClaim = z.infer<typeof dropClaimSchema>;

export const seasonViewSchema = z.object({
  id,
  name: z.string(),
  startsAt: iso,
  endsAt: iso,
  state: z.enum(SEASON_STATES),
  points: z.string().regex(/^(0|[1-9]\d*)(\.\d+)?$/),
  taskCampaigns: z.number().int().min(0),
  pointsBlocker: z.literal('owner.decision').nullable(),
});
export type SeasonView = z.infer<typeof seasonViewSchema>;

export const dropViewSchema = z.object({
  id,
  title: z.string(),
  seasonId: id.nullable(),
  count: z.number().int().positive(),
  remaining: z.number().int().min(0),
  opensAt: iso,
  closesAt: iso.nullable(),
  kind: z.enum(DROP_KINDS),
  value: dropValueSchema.nullable(),
  state: z.enum(DROP_STATES),
  mine: dropClaimSchema.nullable(),
});
export type DropView = z.infer<typeof dropViewSchema>;

export const TGE_NETWORKS = ['testnet', 'mainnet'] as const;
export type TgeNetwork = (typeof TGE_NETWORKS)[number];

export const tgeScheduleSchema = z.object({ claimOpensAt: iso });
export type TgeSchedule = z.infer<typeof tgeScheduleSchema>;

export const tgeViewSchema = z.object({
  schedule: tgeScheduleSchema.nullable(),
  networks: z.array(
    z.object({
      network: z.enum(TGE_NETWORKS),
      label: z.enum(['Testnet', 'Mainnet']),
      blocker: z.enum(['launch.schedule_unset', 'audit.external', 'chain.go']),
    }),
  ),
});
export type TgeView = z.infer<typeof tgeViewSchema>;

export const dropRoomSchema = z.object({
  season: seasonViewSchema.nullable(),
  drops: z.array(dropViewSchema),
  tge: tgeViewSchema,
});
export type DropRoom = z.infer<typeof dropRoomSchema>;

export const dropClaimInputSchema = z.object({ dropId: id }).strict();
export const dropClaimResultSchema = z.object({
  claim: dropClaimSchema,
  created: z.boolean(),
  remaining: z.number().int().min(0),
});
export type DropClaimResult = z.infer<typeof dropClaimResultSchema>;

export const tgeClaimInputSchema = z.object({ network: z.enum(TGE_NETWORKS) }).strict();

export const seasonCreateInputSchema = z
  .object({ name: z.string().trim().min(1).max(120), startsAt: z.string().max(64), endsAt: z.string().max(64) })
  .strict();
export const dropCreateInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    seasonId: id.nullish(),
    count: z.string().max(16),
    opensAt: z.string().max(64),
    closesAt: z.string().max(64).nullish(),
    campaignId: id.nullish(),
  })
  .strict();
export const publishInputSchema = z.object({ id }).strict();
