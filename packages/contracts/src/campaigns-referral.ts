import { z } from 'zod';
import { asset, campaignDecimal, campaignRewardSchema, id, iso } from './campaigns-base.js';

export const REFERRAL_REFUSAL_CODES = ['campaigns.referral_invalid', 'campaigns.criteria_unset'] as const;

export const referralCriteriaSchema = z
  .object({
    verification: z.enum(['basic', 'full']).nullable(),
    asset: asset.nullable(),
    depositMin: campaignDecimal.nullable(),
    tradeVolumeMin: campaignDecimal.nullable(),
    windowSeconds: z.number().int().min(60).max(31_536_000).nullable(),
  })
  .strict();
export type ReferralCriteria = z.infer<typeof referralCriteriaSchema>;

// CM-referral-04: the referrer's reward by how many of their invitees have qualified in this programme. The referrer's
// nth qualified invitee earns the reward of the last tier whose `qualified` is at most n; before the first tier, the
// programme's flat referrer reward. Absent or empty: the flat reward for every invitee.
export const REFERRAL_TIER_LIMIT = 10;
export const referralTierSchema = z.object({ qualified: z.number().int().min(2).max(1_000_000), reward: campaignRewardSchema }).strict();
export type ReferralTier = z.infer<typeof referralTierSchema>;

export const campaignReferralSchema = z
  .object({
    sides: z.enum(['single', 'double']),
    criteria: referralCriteriaSchema,
    rewards: z.object({ referrer: campaignRewardSchema.nullable(), referee: campaignRewardSchema.nullable() }).strict(),
    tiers: z.array(referralTierSchema).max(REFERRAL_TIER_LIMIT).optional(),
  })
  .strict();
export type CampaignReferral = z.infer<typeof campaignReferralSchema>;

export const REFERRAL_STEPS = ['verified', 'deposited', 'traded'] as const;
export type ReferralStep = (typeof REFERRAL_STEPS)[number];

export const INVITEE_STATES = ['in_progress', 'qualified', 'window_closed', 'no_programme'] as const;
export const myInviteeSchema = z
  .object({
    place: z.number().int().positive(),
    attachedAt: iso,
    state: z.enum(INVITEE_STATES),
    steps: z.object({ verified: z.boolean(), deposited: z.boolean(), traded: z.boolean() }).strict(),
    qualifiedAt: iso.nullable(),
    windowClosesAt: iso.nullable(),
    programme: z.object({ id, name: z.string() }).nullable(),
  })
  .strict();
export type MyInvitee = z.infer<typeof myInviteeSchema>;
export const INVITEE_LIST_LIMIT = 200;
export const myInviteesSchema = z.object({ invitees: z.array(myInviteeSchema).max(INVITEE_LIST_LIMIT), total: z.number().int().min(0) });
export type MyInvitees = z.infer<typeof myInviteesSchema>;
export const myInviteesInputSchema = z.object({}).strict();
