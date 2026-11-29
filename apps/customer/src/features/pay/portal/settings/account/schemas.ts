import { z } from 'zod';
import {
  addressSchema,
  profileSchema,
  profileChangeSchema,
  progressSchema,
  activityItemSchema,
  subMerchantSchema,
  subSummarySchema,
  grantSchema,
  permissionEventSchema,
} from '@intafaced/contracts/customer-pay-portal-settings-account-schemas';
export { profileSubmitResultSchema } from '@intafaced/contracts/customer-pay-portal-settings-account-schemas';

// Everything here is parsed tolerantly: unknown keys are ignored, so a newer service never breaks a page.
// mirrors feat/pay-portal-be-profile-analytics:packages/contracts/src/merchant-portal.ts (business profile, onboarding progress)
// and feat/pay-portal-be-profile-analytics:services/svc-pay/src/submerchant-router.ts (summary); import from
// @intafaced/contracts after merge.
// mirrors origin/main:services/svc-pay/src/merchant-ops/{activity,router}.ts (activity feed, team filters).

// ---- business profile ----------------------------------------------------------------------------------
export type Address = z.infer<typeof addressSchema>;

export type BusinessProfile = z.infer<typeof profileSchema>;
export type ProfileFields = Omit<BusinessProfile, 'merchantId' | 'version' | 'secondApprovalEnabled'>;

export const SENSITIVE_KEYS = ['legalName', 'address', 'statementDescriptor', 'industry'] as const;
export type SensitiveKey = (typeof SENSITIVE_KEYS)[number];

export const profileChangeStatuses = ['applied', 'applied_pre_kyb', 'pending', 'pending_review', 'rejected', 'conflict'] as const;
export type ProfileChange = z.infer<typeof profileChangeSchema>;

// ---- onboarding progress ---------------------------------------------------------------------------------
export type Progress = z.infer<typeof progressSchema>;
export type TermsState = Progress['terms'];

// ---- activity ----------------------------------------------------------------------------------------------
export const ACTIVITY_TYPES = ['payment', 'team', 'kyb', 'dispute', 'export', 'approval', 'webhook'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type ActivityItem = z.infer<typeof activityItemSchema>;

// ---- network (sub-merchants) -------------------------------------------------------------------------------
export type SubMerchant = z.infer<typeof subMerchantSchema>;

export type SubSummary = z.infer<typeof subSummarySchema>;

export type Grant = z.infer<typeof grantSchema>;
export type PermissionEvent = z.infer<typeof permissionEventSchema>;
