import { z } from 'zod';
import { asset, campaignDecimal, campaignRewardSchema, id, iso } from './campaigns-base.js';
import { REWARD_STATES, REWARD_STATUSES } from './campaigns-rewards.js';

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

export const campaignReferralSchema = z
  .object({
    sides: z.enum(['single', 'double']),
    criteria: referralCriteriaSchema,
    rewards: z.object({ referrer: campaignRewardSchema.nullable(), referee: campaignRewardSchema.nullable() }).strict(),
  })
  .strict();
export type CampaignReferral = z.infer<typeof campaignReferralSchema>;

export const REFERRAL_STEPS = ['verified', 'deposited', 'traded'] as const;
export type ReferralStep = (typeof REFERRAL_STEPS)[number];

export const INVITEE_STATES = ['in_progress', 'qualified', 'window_closed', 'no_programme'] as const;

/** The two sides of a referral: the person who invited (`referrer`) and the person invited (`referee`). */
export const REFERRAL_SIDES = ['referrer', 'referee'] as const;
export type ReferralSide = (typeof REFERRAL_SIDES)[number];

/**
 * One side's reward for one qualified invitee (CM-referral-03), as the referrer sees it: its state and plain status, and
 * what it is worth. Only on the referrer's own side: why it waits, and the chain transaction that paid it to their
 * connected wallet. The invitee's side never names where it was paid (that transaction names the invitee's wallet).
 */
export const inviteeRewardSchema = z
  .object({
    state: z.enum(REWARD_STATES),
    status: z.enum(REWARD_STATUSES),
    asset,
    amount: campaignDecimal,
    reason: z.string().nullable(),
    chainTx: z
      .string()
      .regex(/^0x[0-9a-f]{64}$/)
      .nullable(),
  })
  .strict();
export type InviteeReward = z.infer<typeof inviteeRewardSchema>;
export const myInviteeSchema = z
  .object({
    place: z.number().int().positive(),
    attachedAt: iso,
    state: z.enum(INVITEE_STATES),
    steps: z.object({ verified: z.boolean(), deposited: z.boolean(), traded: z.boolean() }).strict(),
    qualifiedAt: iso.nullable(),
    windowClosesAt: iso.nullable(),
    programme: z.object({ id, name: z.string() }).nullable(),
    /** Each side's reward once the invitee qualified (`mine` the referrer's, `theirs` the invitee's); null before. */
    rewards: z.object({ mine: inviteeRewardSchema.nullable(), theirs: inviteeRewardSchema.nullable() }).strict(),
  })
  .strict();
export type MyInvitee = z.infer<typeof myInviteeSchema>;
export const INVITEE_LIST_LIMIT = 200;
export const myInviteesSchema = z.object({ invitees: z.array(myInviteeSchema).max(INVITEE_LIST_LIMIT), total: z.number().int().min(0) });
export type MyInvitees = z.infer<typeof myInviteesSchema>;
export const myInviteesInputSchema = z.object({}).strict();
