import { campaignCompetitionSchema, COMPETITION_REFUSAL_CODES } from './campaigns-competition.js';
import { campaignDistributionSchema, DISTRIBUTION_REFUSAL_CODES } from './campaigns-distribution.js';
import { campaignDrawSchema, DRAW_REFUSAL_CODES } from './campaigns-draw.js';
import { campaignPoolSchema, POOL_REFUSAL_CODES } from './campaigns-pool.js';
import { campaignReferralSchema, REFERRAL_REFUSAL_CODES } from './campaigns-referral.js';
import { campaignTrialPassSchema, TRIAL_PASS_REFUSAL_CODES } from './campaigns-trial-pass.js';

export * from './campaigns-competition.js';
export * from './campaigns-distribution.js';
export * from './campaigns-draw.js';
export * from './campaigns-pool.js';
export * from './campaigns-referral.js';
export * from './campaigns-trial-pass.js';

export const campaignKindTerms = {
  referral: campaignReferralSchema.nullish(),
  competition: campaignCompetitionSchema.nullish(),
  draw: campaignDrawSchema.nullish(),
  distribution: campaignDistributionSchema.nullish(),
  pool: campaignPoolSchema.nullish(),
  trialPass: campaignTrialPassSchema.nullish(),
};

const { referral: _referral, ...customerTerms } = campaignKindTerms;
export const customerKindTerms = customerTerms;

export const CAMPAIGN_KIND_REFUSAL_CODES = [
  ...REFERRAL_REFUSAL_CODES,
  ...COMPETITION_REFUSAL_CODES,
  ...DRAW_REFUSAL_CODES,
  ...DISTRIBUTION_REFUSAL_CODES,
  ...POOL_REFUSAL_CODES,
  ...TRIAL_PASS_REFUSAL_CODES,
] as const;
