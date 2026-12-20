import { z } from 'zod';
import { asset, campaignDecimal, campaignRewardSchema, id, iso } from './campaigns-base.js';
import { REWARD_STATES, REWARD_STATUSES } from './campaigns-rewards.js';

// J-campaigns-06, CM-referral-03 and CM-referral-04: what a person earned from referrals, on either side. A referrer sees
// one line per qualified invitee (by its place in their invitee list, never the invitee's account); an invitee sees the
// reward their own qualifying earned them. Each line carries its reward's payout state, or the refusal that kept a side
// from being written (the programme's budget or per-customer limit), never a made-up amount.

export const REFERRAL_SIDES = ['referrer', 'referee'] as const;
export type ReferralSide = (typeof REFERRAL_SIDES)[number];

export const REFERRAL_REWARD_SKIPS = [
  'campaigns.reward_unset',
  'campaigns.budget_unset',
  'campaigns.budget_asset_mismatch',
  'campaigns.budget_exhausted',
  'campaigns.per_customer_limit_unset',
  'campaigns.customer_limit_reached',
  'campaigns.redemption_limit_reached',
] as const;
export type ReferralRewardSkip = (typeof REFERRAL_REWARD_SKIPS)[number];

export const REFERRAL_EARNINGS_LIMIT = 200;
export const REFERRAL_PROGRAMMES_LIMIT = 20;

export const referralEarningSchema = z
  .object({
    side: z.enum(REFERRAL_SIDES),
    place: z.number().int().positive().nullable(),
    programme: z.object({ id, name: z.string() }).strict().nullable(),
    qualifiedAt: iso,
    qualifiedCount: z.number().int().positive().nullable(),
    tier: z.number().int().positive().nullable(),
    reward: z
      .object({
        rewardKey: z.string(),
        asset,
        amount: campaignDecimal,
        state: z.enum(REWARD_STATES),
        status: z.enum(REWARD_STATUSES),
        reason: z.string().nullable(),
        tries: z.number().int().min(0),
      })
      .strict()
      .nullable(),
    skipped: z.enum(REFERRAL_REWARD_SKIPS).nullable(),
  })
  .strict();
export type ReferralEarning = z.infer<typeof referralEarningSchema>;

export const referralStandingSchema = z
  .object({
    programme: z.object({ id, name: z.string() }).strict(),
    qualified: z.number().int().min(0),
    tier: z.number().int().positive().nullable(),
    next: z
      .object({ tier: z.number().int().positive(), qualified: z.number().int().positive(), reward: campaignRewardSchema })
      .strict()
      .nullable(),
    cycle: z
      .object({ count: z.number().int().positive(), periodSeconds: z.number().int().positive(), used: z.number().int().min(0) })
      .strict()
      .nullable(),
  })
  .strict();
export type ReferralStanding = z.infer<typeof referralStandingSchema>;

export const referralEarningsSchema = z
  .object({
    earnings: z.array(referralEarningSchema).max(REFERRAL_EARNINGS_LIMIT),
    totals: z.array(
      z.object({ status: z.enum(REWARD_STATUSES), asset, amount: campaignDecimal, count: z.number().int().positive() }).strict(),
    ),
    programmes: z.array(referralStandingSchema).max(REFERRAL_PROGRAMMES_LIMIT),
    more: z.boolean(),
  })
  .strict();
export type ReferralEarnings = z.infer<typeof referralEarningsSchema>;
export const referralEarningsInputSchema = z.object({}).strict();
