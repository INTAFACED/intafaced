import { z } from 'zod';

export const PROTOCOL_ADDRESS_RISK_CONTRACT_VERSION = 1 as const;

export const ADDRESS_LABEL_KINDS = ['name', 'exchange', 'risk', 'sanctioned', 'phishing', 'contract_type'] as const;
export const ADDRESS_LABEL_SOURCES = ['curator', 'user_report', 'vendor', 'owner_proof'] as const;
export const ADDRESS_REPUTATIONS = ['UNKNOWN', 'OK', 'CAUTION', 'UNSAFE'] as const;
export const ADDRESS_REPORT_KINDS = ['scam', 'phishing', 'impersonation', 'other'] as const;
export type AddressReputation = (typeof ADDRESS_REPUTATIONS)[number];
export type AddressReportKind = (typeof ADDRESS_REPORT_KINDS)[number];

export const PROTOCOL_ADDRESS_REPORT_REFUSALS = [
  'protocol.reports.duplicate',
  'protocol.reports.address_invalid',
  'protocol.reports.evidence_invalid',
] as const;
export type ProtocolAddressReportRefusal = (typeof PROTOCOL_ADDRESS_REPORT_REFUSALS)[number];

export const ADDRESS_REPORT_NOTE_MAX = 1000;
export const ADDRESS_REPORT_EVIDENCE_MAX = 500;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const protocolAddressRiskInputSchema = z.object({ address });
export const protocolAddressLabelSchema = z.object({
  kind: z.enum(ADDRESS_LABEL_KINDS),
  value: z.string(),
  source: z.enum(ADDRESS_LABEL_SOURCES),
  reputation: z.enum(ADDRESS_REPUTATIONS),
  reason: z.string(),
  evidenceUrl: z
    .string()
    .regex(/^https?:\/\//)
    .nullable(),
  setAt: z.string(),
  version: z.number().int().positive(),
});
export const protocolAddressRiskSchema = z.object({
  chainId: z.number().int(),
  address: z.string(),
  reputation: z.enum(ADDRESS_REPUTATIONS),
  labels: z.array(protocolAddressLabelSchema),
  openReports: z.number().int().nonnegative(),
  screening: z.object({ status: z.enum(['not_loaded', 'loaded']), code: z.literal('vendor.aml').nullable() }),
  blocked: z.object({ reason: z.string(), since: z.string() }).nullable(),
  permissioned: z.object({ pool: z.string(), checkerAddress: z.string(), approvedAt: z.string() }).nullable(),
});
export type ProtocolAddressLabel = z.infer<typeof protocolAddressLabelSchema>;
export type ProtocolAddressRisk = z.infer<typeof protocolAddressRiskSchema>;

export const protocolAddressReportInputSchema = z.object({
  address,
  kind: z.enum(ADDRESS_REPORT_KINDS),
  evidenceUrl: z.string().max(ADDRESS_REPORT_EVIDENCE_MAX).optional(),
  note: z.string().max(ADDRESS_REPORT_NOTE_MAX).optional(),
});
export const protocolAddressReportReceiptSchema = z.object({
  id: z.string(),
  chainId: z.number().int(),
  address: z.string(),
  kind: z.enum(ADDRESS_REPORT_KINDS),
  createdAt: z.string(),
});
export type ProtocolAddressReportInput = z.infer<typeof protocolAddressReportInputSchema>;
export type ProtocolAddressReportReceipt = z.infer<typeof protocolAddressReportReceiptSchema>;

export const PROTOCOL_COMPLIANCE_REFUSALS = [
  'protocol.compliance.report_unknown',
  'protocol.compliance.review_unknown',
  'protocol.compliance.same_reviewer',
  'protocol.compliance.review_pending',
] as const;
export type ProtocolComplianceRefusal = (typeof PROTOCOL_COMPLIANCE_REFUSALS)[number];

export const ADDRESS_LABEL_REASON_MAX = 500;

export const protocolComplianceReviewSchema = z.object({
  id: z.string(),
  kind: z.enum(ADDRESS_LABEL_KINDS),
  reason: z.string(),
  status: z.enum(['pending', 'published']),
  requesterId: z.string(),
  approverId: z.string().nullable(),
  askedAt: z.string(),
  decidedAt: z.string().nullable(),
});
export const protocolComplianceReportSchema = z.object({
  id: z.string(),
  chainId: z.number().int(),
  address: z.string(),
  kind: z.enum(ADDRESS_REPORT_KINDS),
  reporterId: z.string(),
  note: z.string().nullable(),
  evidenceUrl: z.string().nullable(),
  status: z.enum(['open', 'published', 'dismissed']),
  duplicatesRefused: z.number().int().nonnegative(),
  createdAt: z.string(),
  reviews: z.array(protocolComplianceReviewSchema),
});
export const protocolComplianceReportsOutputSchema = z.object({
  asOf: z.string(),
  chainId: z.number().int(),
  reports: z.array(protocolComplianceReportSchema),
});
export const protocolComplianceLabelAskInputSchema = z.object({
  reportId: z.string().uuid(),
  kind: z.enum(ADDRESS_LABEL_KINDS),
  reason: z.string().trim().min(1).max(ADDRESS_LABEL_REASON_MAX),
});
export const protocolComplianceLabelApproveInputSchema = z.object({ reviewId: z.string().uuid() });
export type ProtocolComplianceReview = z.infer<typeof protocolComplianceReviewSchema>;
export type ProtocolComplianceReport = z.infer<typeof protocolComplianceReportSchema>;
export type ProtocolComplianceReportsOutput = z.infer<typeof protocolComplianceReportsOutputSchema>;

export const HUMAN_TOKEN_TIERS = ['verified', 'unverified', 'banned'] as const;
export type HumanTokenTier = (typeof HUMAN_TOKEN_TIERS)[number];
export const AUTOMATED_TOKEN_TIER = 'unknown' as const;

export const PROTOCOL_TIER_REFUSALS = [
  'protocol.tiers.same_approver',
  'protocol.tiers.request_pending',
  'protocol.tiers.request_unknown',
  'protocol.tiers.none_set',
] as const;
export type ProtocolTierRefusal = (typeof PROTOCOL_TIER_REFUSALS)[number];

export const protocolTokenTierSchema = z.object({
  token: z.string(),
  tier: z.enum(HUMAN_TOKEN_TIERS).nullable(),
  priorTier: z.enum(HUMAN_TOKEN_TIERS).nullable(),
  reason: z.string().nullable(),
  since: z.string().nullable(),
  requesterId: z.string().nullable(),
  approverId: z.string().nullable(),
  pending: z
    .object({ id: z.string(), tier: z.enum(HUMAN_TOKEN_TIERS), reason: z.string(), requesterId: z.string(), askedAt: z.string() })
    .nullable(),
});
export const protocolTierAuditSchema = z.object({
  id: z.string(),
  token: z.string(),
  action: z.enum(['asked', 'approved', 'removed']),
  tier: z.enum(HUMAN_TOKEN_TIERS),
  returnedTo: z.enum(HUMAN_TOKEN_TIERS).nullable(),
  reason: z.string(),
  actorId: z.string(),
  at: z.string(),
});
export const protocolTokenTiersOutputSchema = z.object({
  asOf: z.string(),
  chainId: z.number().int(),
  tiers: z.array(protocolTokenTierSchema),
  audit: z.array(protocolTierAuditSchema),
});
export const protocolTierAskInputSchema = z.object({
  token: address,
  tier: z.enum(HUMAN_TOKEN_TIERS),
  reason: z.string().trim().min(1).max(ADDRESS_LABEL_REASON_MAX),
});
export const protocolTierApproveInputSchema = z.object({ requestId: z.string().uuid() });
export const protocolTierRemoveInputSchema = z.object({ token: address, reason: z.string().trim().min(1).max(ADDRESS_LABEL_REASON_MAX) });
export type ProtocolTokenTier = z.infer<typeof protocolTokenTierSchema>;
export type ProtocolTierAudit = z.infer<typeof protocolTierAuditSchema>;
export type ProtocolTokenTiersOutput = z.infer<typeof protocolTokenTiersOutputSchema>;

export const ONBOARDING_ITEMS = ['legalEntity', 'tokenContract', 'checkerAddress', 'wrapperAddress', 'routingRegistration'] as const;
export type OnboardingItem = (typeof ONBOARDING_ITEMS)[number];

export const PROTOCOL_ONBOARDING_REFUSALS = [
  'protocol.onboarding.incomplete',
  'protocol.onboarding.same_approver',
  'protocol.onboarding.unknown',
  'protocol.onboarding.duplicate',
] as const;
export type ProtocolOnboardingRefusal = (typeof PROTOCOL_ONBOARDING_REFUSALS)[number];

const optionalAddress = address.nullable();
export const protocolOnboardingChecklistSchema = z.object({
  id: z.string(),
  pool: z.string(),
  legalEntity: z.string().nullable(),
  tokenContract: optionalAddress,
  checkerAddress: optionalAddress,
  wrapperAddress: optionalAddress,
  routingRegistration: z.string().nullable(),
  missing: z.array(z.enum(ONBOARDING_ITEMS)),
  status: z.enum(['open', 'approved']),
  openedBy: z.string(),
  approvedBy: z.string().nullable(),
  approvalReason: z.string().nullable(),
  openedAt: z.string(),
  approvedAt: z.string().nullable(),
});
export const protocolOnboardingOutputSchema = z.object({
  asOf: z.string(),
  chainId: z.number().int(),
  checklists: z.array(protocolOnboardingChecklistSchema),
});
export const POOL_NAME_MAX = 120;
export const protocolOnboardingOpenInputSchema = z.object({
  pool: z.string().trim().min(1).max(POOL_NAME_MAX),
  legalEntity: z.string().trim().max(200).nullable(),
  tokenContract: optionalAddress,
  checkerAddress: optionalAddress,
  wrapperAddress: optionalAddress,
  routingRegistration: z.string().trim().max(200).nullable(),
});
export const protocolOnboardingApproveInputSchema = z.object({
  checklistId: z.string().uuid(),
  reason: z.string().trim().min(1).max(ADDRESS_LABEL_REASON_MAX),
});
export type ProtocolOnboardingChecklist = z.infer<typeof protocolOnboardingChecklistSchema>;
export type ProtocolOnboardingOpenInput = z.infer<typeof protocolOnboardingOpenInputSchema>;

export const PROTOCOL_NAME_TAG_REFUSALS = [
  'protocol.nametags.no_proof',
  'protocol.nametags.same_approver',
  'protocol.nametags.request_unknown',
  'protocol.nametags.request_pending',
] as const;
export type ProtocolNameTagRefusal = (typeof PROTOCOL_NAME_TAG_REFUSALS)[number];

export const NAME_TAG_MAX = 60;

export const protocolNameTagRequestSchema = z.object({
  id: z.string(),
  address: z.string(),
  tag: z.string(),
  reason: z.string(),
  status: z.enum(['pending', 'public']),
  requesterId: z.string(),
  proof: z.object({ signer: z.string(), blockNumber: z.string(), verifiedAt: z.string() }).nullable(),
  approvals: z.array(z.object({ approverId: z.string(), at: z.string() })),
  askedAt: z.string(),
  publishedAt: z.string().nullable(),
});
export const protocolNameTagsOutputSchema = z.object({
  asOf: z.string(),
  chainId: z.number().int(),
  requests: z.array(protocolNameTagRequestSchema),
});
export const protocolNameTagRequestInputSchema = z.object({
  address,
  tag: z.string().trim().min(1).max(NAME_TAG_MAX),
  reason: z.string().trim().min(1).max(ADDRESS_LABEL_REASON_MAX),
});
export const protocolNameTagApproveInputSchema = z.object({ requestId: z.string().uuid() });
export type ProtocolNameTagRequest = z.infer<typeof protocolNameTagRequestSchema>;
export type ProtocolNameTagsOutput = z.infer<typeof protocolNameTagsOutputSchema>;

export const PROTOCOL_BLOCKLIST_REFUSALS = [
  'protocol.blocklist.already_blocked',
] as const;
export type ProtocolBlocklistRefusal = (typeof PROTOCOL_BLOCKLIST_REFUSALS)[number];
export const TOKEN_BLOCKED = 'protocol.token_blocked' as const;

export const protocolBlockedTokenSchema = z.object({
  token: z.string(),
  reason: z.string(),
  addedBy: z.string(),
  addedAt: z.string(),
});
export const protocolPermissionedTokenSchema = z.object({
  token: z.string(),
  pool: z.string(),
  checkerAddress: z.string(),
  approvedAt: z.string(),
});
export const protocolBlocklistOutputSchema = z.object({
  asOf: z.string(),
  chainId: z.number().int(),
  blocked: z.array(protocolBlockedTokenSchema),
  permissioned: z.array(protocolPermissionedTokenSchema),
});
export const protocolBlocklistAddInputSchema = z.object({
  token: address,
  reason: z.string().trim().min(1).max(ADDRESS_LABEL_REASON_MAX),
});
export type ProtocolBlockedToken = z.infer<typeof protocolBlockedTokenSchema>;
export type ProtocolPermissionedToken = z.infer<typeof protocolPermissionedTokenSchema>;
export type ProtocolBlocklistOutput = z.infer<typeof protocolBlocklistOutputSchema>;
