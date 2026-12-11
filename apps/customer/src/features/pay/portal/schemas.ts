import { z } from 'zod';
import { paymentListPrivacySchema } from '@intafaced/contracts/pay-payment-views';
import {
  PAY_CAP_KINDS,
  type MerchantControlProfile,
  type PayCapKind,
  type PayControlUsage,
  type PayPricingQuote,
  type PayPricingRule,
  type PayoutApproval,
} from '@intafaced/contracts/merchant-control';
import {
  PAY_METRIC_PRESETS,
  PAY_PAYMENT_STATUSES,
  type MerchantMetricsSeries,
  type MerchantMetricsSnapshot,
  type MetricsFreshness,
  type PayAssetAmount,
} from '@intafaced/contracts/merchant-metrics';
import { type PayHaltScope, type PayHaltStatus } from '@intafaced/contracts/pay-halts';
import {
  payMerchantFailureSchema,
  payPaymentConfirmationsSchema,
  payPricingSnapshotViewSchema,
} from '@intafaced/contracts/pay-merchant-reads';
import { type PayExportJob, type PayExportKind } from '@intafaced/contracts/pay-portal-reads';
import { paymentEventSchema, paymentSchema as basePaymentSchema, settlementSchema as baseSettlementSchema } from '../schemas';
import {
  teamRoles,
  memberRoleSchema,
  evidenceKinds,
  timestamp,
  evidenceSchema,
  customerSummarySchema,
  kybCurrentSchema,
  invitationSchema,
  memberSchema,
  notificationKinds,
  preferenceSchema,
  kybEventSchema,
  teamEventSchema,
  notificationSchema,
  preferenceChangeSchema,
  disputeSummarySchema,
  disputeStatuses,
  disputeSchema,
  disputeDetailSchema,
  customerSchema,
  customerDetailSchema,
  permissionCatalogueSchema,
} from '@intafaced/contracts/pay-merchant-ops-procedures';
import { onboardingDraftFieldsSchema, merchantRecordSchema } from '@intafaced/contracts/customer-pay-portal-schemas';
export { page } from '@intafaced/contracts/customer-pay-portal-schemas';

export { paymentEventSchema };

export type Page<T> = { items: T[]; nextCursor: string | null };

export const paymentSchema = basePaymentSchema.extend({
  customerEmail: paymentListPrivacySchema.shape.customerEmail.optional(),
  pricingSnapshot: payPricingSnapshotViewSchema.nullable().optional(),
  failure: payMerchantFailureSchema.nullable().optional(),
  confirmations: payPaymentConfirmationsSchema.nullable().optional(),
});
const settlementSchema = baseSettlementSchema.extend({
  createdAt: timestamp.nullable().optional(),
  sentAt: timestamp.nullable().optional(),
  settledAt: timestamp.nullable().optional(),
  failedAt: timestamp.nullable().optional(),
  failure: payMerchantFailureSchema.nullable().optional(),
  pricingSnapshot: payPricingSnapshotViewSchema.nullable().optional(),
});
export type AssetAmount = PayAssetAmount;

const metricPresets = PAY_METRIC_PRESETS;
export type MetricPreset = (typeof metricPresets)[number];
export const paymentStatuses = PAY_PAYMENT_STATUSES;

export type Freshness = MetricsFreshness;
export type Snapshot = MerchantMetricsSnapshot;
export type Series = MerchantMetricsSeries;

export type KybEvent = z.infer<typeof kybEventSchema>;

export type OnboardingDraftFields = z.infer<typeof onboardingDraftFieldsSchema>;

export type TeamRole = (typeof teamRoles)[number];
export type MemberRole = z.infer<typeof memberRoleSchema>;
export type Member = z.infer<typeof memberSchema>;
export type TeamEvent = z.infer<typeof teamEventSchema>;
export type Invitation = z.infer<typeof invitationSchema>[number];

export type PermissionCatalogue = z.infer<typeof permissionCatalogueSchema>;

export type DisputeStatus = (typeof disputeStatuses)[number];
export type Dispute = z.infer<typeof disputeSchema>;
export type EvidenceKind = (typeof evidenceKinds)[number];
export type Evidence = z.infer<typeof evidenceSchema>;
export type DisputeDetail = z.infer<typeof disputeDetailSchema>;

export type Customer = z.infer<typeof customerSchema>;
export type CustomerDetail = z.infer<typeof customerDetailSchema>;

export type ExportKind = PayExportKind;
export type ExportJob = PayExportJob;

export type NotificationKind = (typeof notificationKinds)[number];
export type Notification = z.infer<typeof notificationSchema>;
export type Preference = z.infer<typeof preferenceSchema>;
export type PreferenceChange = z.infer<typeof preferenceChangeSchema>;

export type MerchantRecord = NonNullable<z.infer<typeof merchantRecordSchema>>;
export type StarterFee = { bps: number; source: 'local_test' };

export type Payment = z.infer<typeof paymentSchema>;
export type PaymentEvent = z.infer<typeof paymentEventSchema>;
export type Settlement = z.infer<typeof settlementSchema>;
export type SettlementStatus = Settlement['status'];
export const settlementStatuses = ['pending', 'posted', 'paid_out', 'failed'] as const;

export const capKinds = PAY_CAP_KINDS;
export type CapKind = PayCapKind;
export type PricingRule = PayPricingRule;
export type ControlProfile = MerchantControlProfile;
export type Usage = PayControlUsage;
export type UsageRow = Usage['rows'][number];
export type Quote = PayPricingQuote;

export const approvalStatuses = ['pending', 'approved', 'rejected', 'voided', 'expired', 'consumed'] as const;
export type ApprovalStatus = (typeof approvalStatuses)[number];
export type Approval = PayoutApproval;

export type HaltScope = PayHaltScope;
export type HaltStatus = PayHaltStatus;
export { teamRoles, evidenceKinds, customerSummarySchema, kybCurrentSchema, notificationKinds, preferenceSchema };
export { preferenceChangeSchema };
export { disputeSummarySchema, disputeStatuses };
