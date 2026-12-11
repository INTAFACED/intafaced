import { z } from 'zod';
import {
  CAMPAIGN_ACTIONS,
  CAMPAIGN_STATES,
  CAMPAIGN_TYPES,
  CUSTOMER_CAMPAIGN_STATES,
  campaignBudgetSchema,
  campaignRewardSchema,
  campaignWindowsSchema,
  hhmm,
  hhmmEnd,
  id,
  iso,
  weekday,
} from './campaigns-base.js';
import { earningRuleSchema } from './campaigns-earning.js';
import { CAMPAIGN_KIND_REFUSAL_CODES, campaignKindTerms, customerKindTerms } from './campaigns-kinds.js';
import { participationRulesSchema } from './campaigns-rules.js';
import { RISK_REFUSAL_CODES } from './campaigns-risk.js';
import { campaignTasksSchema } from './campaigns-tasks.js';
import { campaignLimitsSchema, feeRebateTermsSchema, feeSaverTermsSchema, voucherWindowSchema } from './campaigns-vouchers.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

export {
  CAMPAIGN_ACTIONS,
  CAMPAIGN_STATES,
  CAMPAIGN_TYPES,
  CATALOGUE_CAMPAIGN_STATES,
  CUSTOMER_CAMPAIGN_STATES,
  PARKED_CAMPAIGN_TYPES,
  campaignBudgetSchema,
  campaignDecimal,
  campaignRewardSchema,
  campaignWindowsSchema,
  type CampaignAction,
  type CampaignState,
  type CampaignType,
} from './campaigns-base.js';
export * from './campaigns-earning.js';
export * from './campaigns-fee-saver.js';
export * from './campaigns-kinds.js';
export * from './campaigns-points.js';
export * from './campaigns-rewards.js';
export * from './campaigns-rules.js';
export * from './campaigns-tasks.js';
export * from './campaigns-vouchers.js';

export const CAMPAIGN_REFUSAL_CODES = [
  'campaign.unknown',
  'campaign.name_taken',
  'campaign.type_unknown',
  'campaign.invalid_transition',
  'campaign.revision_conflict',
  'campaign.not_draft',
  'campaign.not_active',
  'campaign.outside_window',
  'campaign.archive_active',
  'campaign.type_locked',
  'campaigns.rule_depth_unset',
  'campaigns.rule_size_unset',
  'campaigns.rule_too_deep',
  'campaigns.rule_too_large',
  'campaigns.rule_empty_group',
  'campaigns.rule_unknown',
  'campaigns.formula_invalid',
  'campaigns.trigger_unknown',
  'campaigns.earning_rule_name_taken',
  'campaigns.budget_below_drawn',
  'campaigns.budget_unset',
  'campaigns.number_on_wire',
  'campaigns.rules_unset',
  'campaigns.time_frame_unset',
  'campaigns.timezone_unset',
  'campaigns.timezone_not_platform',
  'campaigns.reward_unset',
  'campaigns.approval_required',
  'campaigns.second_person_required',
  'campaigns.eligibility_unwired',
  'campaigns.region_list_unset',
  'campaigns.not_eligible',
  'campaigns.region_blocked',
  'campaigns.participant_unread',
  'campaigns.review_not_needed',
  'campaigns.tasks_invalid',
  'campaigns.claim_window_unset',
  'campaigns.hold_period_unset',
  'campaigns.lock_period_unset',
  'campaigns.bonus_expiry_unset',
  'campaigns.bonus_scope_unset',
  'campaigns.no_tasks',
  'campaigns.not_joined',
  'campaigns.tasks_incomplete',
  'campaigns.kyc_required',
  'campaigns.claim_expired',
  'campaigns.budget_exhausted',
  'campaigns.budget_asset_mismatch',
  'campaigns.reward_saga_unwired',
  'campaigns.funding_unknown',
  'campaigns.funding_reference_taken',
  'campaigns.not_voucher',
  'campaigns.voucher_invalid',
  'campaigns.voucher_window_unset',
  'campaigns.voucher_window_invalid',
  'campaigns.voucher_code_taken',
  'campaigns.voucher_expired',
  'campaigns.voucher_amount_invalid',
  'campaigns.voucher_exceeds_remaining',
  'campaigns.voucher_sequence_invalid',
  'campaigns.voucher_not_cash',
  'campaigns.attempt_limit_unset',
  'campaigns.per_customer_limit_unset',
  'campaigns.customer_limit_reached',
  'campaigns.redemption_limit_reached',
  'campaigns.attempt_limit_reached',
  'campaigns.window_unset',
  'campaigns.welcome_none',
  'campaigns.alert_threshold_unset',
  'campaigns.code_batch_limit_unset',
  'campaigns.code_batch_limit_exceeded',
  'campaigns.code_import_duplicate',
  'campaigns.code_batch_unknown',
  'campaigns.code_batch_reference_taken',
  'campaigns.voucher_unknown',
  'campaigns.voucher_deactivated',
  'campaigns.export_validity_unset',
  'campaigns.export_unknown',
  'campaigns.export_not_ready',
  'campaigns.export_expired',
  ...RISK_REFUSAL_CODES,
  ...CAMPAIGN_KIND_REFUSAL_CODES,
  'owner.decision',
] as const;
export type CampaignRefusalCode = (typeof CAMPAIGN_REFUSAL_CODES)[number];

export const campaignSchema = z.object({
  id,
  name: z.string(),
  type: z.enum(CAMPAIGN_TYPES),
  state: z.enum(CAMPAIGN_STATES),
  revision: z.number().int().positive(),
  rules: z.string(),
  startsAt: iso.nullable(),
  endsAt: iso.nullable(),
  timeZone: z.string().nullable(),
  timeZoneBlank: z.boolean().default(false),
  windows: campaignWindowsSchema,
  participation: participationRulesSchema.nullable(),
  budget: campaignBudgetSchema.nullable(),
  reward: campaignRewardSchema.nullable(),
  tasks: campaignTasksSchema.nullable(),
  limits: z.lazy(() => campaignLimitsSchema).nullish(),
  ...campaignKindTerms,
  vouchers: z.lazy(() => voucherWindowSchema).nullish(),
  earning: z.array(earningRuleSchema).default([]),
  createdBy: z.string(),
  submittedBy: z.string().nullable(),
  approvedBy: z.string().nullable(),
  createdAt: iso,
  updatedAt: iso,
  pendingChange: z
    .lazy(() => campaignChangeSchema)
    .nullable()
    .default(null),
});
export type Campaign = z.infer<typeof campaignSchema>;

export const campaignEligibilitySchema = z.object({
  state: z.enum(['eligible', 'not_eligible', 'region_blocked', 'unread']),
  review: z.object({ requestedAt: iso }).nullable(),
});
export type CampaignEligibility = z.infer<typeof campaignEligibilitySchema>;

export const campaignReviewResultSchema = z.object({
  review: z.object({ campaignId: id, requestedAt: iso }),
  created: z.boolean(),
});
export type CampaignReviewResult = z.infer<typeof campaignReviewResultSchema>;

export const participationSchema = z.object({
  campaignId: id,
  participationKey: z.string(),
  revision: z.number().int().positive(),
  joinedAt: iso,
});
export type Participation = z.infer<typeof participationSchema>;

export const campaignViewSchema = z.object({
  id,
  name: z.string(),
  type: z.enum(CAMPAIGN_TYPES),
  state: z.enum(CUSTOMER_CAMPAIGN_STATES),
  rules: z.string(),
  startsAt: iso,
  endsAt: iso,
  timeZone: z.string(),
  windows: campaignWindowsSchema,
  participation: participationRulesSchema,
  budget: campaignBudgetSchema.nullable(),
  reward: campaignRewardSchema.nullable(),
  tasks: campaignTasksSchema.nullable(),
  ...customerKindTerms,
  mine: participationSchema.nullable(),
  eligibility: campaignEligibilitySchema.nullable(),
});
export type CampaignView = z.infer<typeof campaignViewSchema>;

export const campaignTypeViewSchema = z.object({
  type: z.enum(CAMPAIGN_TYPES),
  blocker: z.literal('owner.decision').nullable(),
});

export const campaignCatalogueSchema = z.object({
  types: z.array(campaignTypeViewSchema),
  campaigns: z.array(campaignViewSchema),
});
export type CampaignCatalogue = z.infer<typeof campaignCatalogueSchema>;

export const campaignGetInputSchema = z.object({ id }).strict();
export const campaignJoinInputSchema = z.object({ campaignId: id }).strict();
export const campaignReviewInputSchema = z.object({ campaignId: id }).strict();
export const campaignJoinResultSchema = z.object({
  participation: participationSchema,
  created: z.boolean(),
});
export type CampaignJoinResult = z.infer<typeof campaignJoinResultSchema>;

export const myCampaignSchema = z.object({ campaign: campaignViewSchema, participation: participationSchema });
export const myCampaignsSchema = z.object({ campaigns: z.array(myCampaignSchema) });
export type MyCampaigns = z.infer<typeof myCampaignsSchema>;

export const campaignDefinitionInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    type: z.string().max(32),
    rules: z.string().max(4000).optional(),
    startsAt: z.string().max(64).nullish(),
    endsAt: z.string().max(64).nullish(),
    weekdays: z.array(weekday).min(1).max(7).nullish(),
    hours: z.object({ from: hhmm, to: hhmmEnd }).nullish(),
    participation: participationRulesSchema.nullish(),
    budget: z.object({ asset: z.string().max(16), limit: jsonValueSchema }).nullish(),
    reward: z.object({ asset: z.string().max(16), amount: jsonValueSchema }).nullish(),
    tasks: campaignTasksSchema.nullish(),
    timeZone: z.string().max(64).nullish(),
    earning: z.array(earningRuleSchema).max(20).nullish(),
    vouchers: z
      .object({
        claimBy: z.string().max(64).nullish(),
        useBy: z.string().max(64).nullish(),
        feeSaver: z.lazy(() => feeSaverTermsSchema).nullish(),
        feeRebate: z.lazy(() => feeRebateTermsSchema).nullish(),
      })
      .strict()
      .nullish(),
    limits: z.lazy(() => campaignLimitsSchema).nullish(),
    ...campaignKindTerms,
  })
  .strict();
export type CampaignDefinitionInput = z.infer<typeof campaignDefinitionInputSchema>;

export const campaignChangeSchema = z.object({
  revision: z.number().int().positive(),
  state: z.enum(['draft', 'pending_approval']),
  createdBy: z.string(),
  submittedBy: z.string().nullable(),
  definition: campaignDefinitionInputSchema,
  updatedAt: iso,
});
export type CampaignChange = z.infer<typeof campaignChangeSchema>;

export const campaignUpdateInputSchema = z
  .object({ id, revision: z.number().int().positive(), definition: campaignDefinitionInputSchema })
  .strict();

export const campaignTransitionInputSchema = z
  .object({ id, action: z.enum(CAMPAIGN_ACTIONS), revision: z.number().int().positive() })
  .strict();

export const campaignGateSchema = z.object({
  missing: z.array(z.object({ code: z.enum(CAMPAIGN_REFUSAL_CODES), field: z.string() })),
});
export type CampaignGate = z.infer<typeof campaignGateSchema>;

export const campaignCalendarSchema = z.object({
  timeZone: z.string().nullable(),
  entries: z.array(
    z.object({ id, name: z.string(), type: z.enum(CAMPAIGN_TYPES), state: z.enum(CAMPAIGN_STATES), startsAt: iso, endsAt: iso }),
  ),
});
export type CampaignCalendar = z.infer<typeof campaignCalendarSchema>;
