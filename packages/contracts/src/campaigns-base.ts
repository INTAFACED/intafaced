import { z } from 'zod';

export const CAMPAIGN_TYPES = [
  'referral',
  'task',
  'voucher',
  'competition',
  'milestone',
  'draw',
  'pool',
  'distribution',
  'trial_pass',
  'gift_card',
  'points',
  'welcome',
  'drop',
] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];
export const PARKED_CAMPAIGN_TYPES = [
  'gift_card',
  'points',
  'milestone',
  'competition',
  'draw',
  'pool',
  'distribution',
  'drop',
] as const satisfies readonly CampaignType[];

export const CAMPAIGN_STATES = [
  'draft',
  'pending_approval',
  'approved',
  'scheduled',
  'active',
  'paused',
  'ended',
  'closed',
  'archived',
] as const;
export type CampaignState = (typeof CAMPAIGN_STATES)[number];

export const CUSTOMER_CAMPAIGN_STATES = ['scheduled', 'active', 'paused', 'ended', 'closed'] as const satisfies readonly CampaignState[];
export const CATALOGUE_CAMPAIGN_STATES = ['scheduled', 'active', 'paused'] as const satisfies readonly CampaignState[];

export const CAMPAIGN_ACTIONS = ['submit', 'approve', 'activate', 'pause', 'resume', 'end', 'close', 'archive'] as const;
export type CampaignAction = (typeof CAMPAIGN_ACTIONS)[number];

export const id = z.string().min(1).max(128);
export const iso = z.string().datetime({ offset: true });
export const campaignDecimal = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,18})?$/);
export const asset = z.string().regex(/^[A-Z0-9]{2,12}$/);

export const weekday = z.number().int().min(1).max(7);
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const hhmmEnd = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/);

export const campaignBudgetSchema = z.object({
  asset,
  limit: campaignDecimal,
  left: campaignDecimal,
});

export const campaignRewardSchema = z.object({ asset, amount: campaignDecimal });

export const campaignWindowsSchema = z.object({
  weekdays: z.array(weekday).min(1).max(7).nullable(),
  hours: z.object({ from: hhmm, to: hhmmEnd }).nullable(),
});
