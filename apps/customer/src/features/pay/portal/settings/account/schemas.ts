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

export type Address = z.infer<typeof addressSchema>;

export type BusinessProfile = z.infer<typeof profileSchema>;
export type ProfileFields = Omit<BusinessProfile, 'merchantId' | 'version' | 'secondApprovalEnabled'>;

export const SENSITIVE_KEYS = ['legalName', 'address', 'statementDescriptor', 'industry'] as const;
export type SensitiveKey = (typeof SENSITIVE_KEYS)[number];

export type ProfileChange = z.infer<typeof profileChangeSchema>;

export type Progress = z.infer<typeof progressSchema>;
export type TermsState = Progress['terms'];

export const ACTIVITY_TYPES = ['payment', 'team', 'kyb', 'dispute', 'export', 'approval', 'webhook'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type ActivityItem = z.infer<typeof activityItemSchema>;

export type SubMerchant = z.infer<typeof subMerchantSchema>;

export type SubSummary = z.infer<typeof subSummarySchema>;

export type Grant = z.infer<typeof grantSchema>;
export type PermissionEvent = z.infer<typeof permissionEventSchema>;
