import { z } from 'zod';

export const COMPLIANCE_INBOX_FORBIDDEN = 'compliance.inbox_forbidden' as const;
export const COMPLIANCE_CASE_NOT_FOUND = 'compliance.case_not_found' as const;
export const COMPLIANCE_QUEUE_ENTITY_UNKNOWN = 'compliance.queue_entity_unknown' as const;
export const COMPLIANCE_CASES_LIST_LIMIT_UNSET = 'compliance.cases_list_limit_unset' as const;
export const COMPLIANCE_QUEUE_NAME_TAKEN = 'compliance.queue_name_taken' as const;

export const COMPLIANCE_CASE_REFUSAL_CODES = [
  COMPLIANCE_INBOX_FORBIDDEN,
  COMPLIANCE_CASE_NOT_FOUND,
  COMPLIANCE_QUEUE_ENTITY_UNKNOWN,
  COMPLIANCE_CASES_LIST_LIMIT_UNSET,
  COMPLIANCE_QUEUE_NAME_TAKEN,
] as const;
export type ComplianceCaseRefusalCode = (typeof COMPLIANCE_CASE_REFUSAL_CODES)[number];

export const COMPLIANCE_CASE_KINDS = ['screening_hit', 'kyc_review', 'network_flag', 'manual'] as const;
export type ComplianceCaseKind = (typeof COMPLIANCE_CASE_KINDS)[number];

export const COMPLIANCE_ENTITY_TYPES = ['user', 'business', 'account', 'transfer'] as const;
export type ComplianceEntityType = (typeof COMPLIANCE_ENTITY_TYPES)[number];

export const COMPLIANCE_CASE_STATUSES = ['pending', 'cleared', 'rejected', 'partner_cleared'] as const;
export type ComplianceCaseStatus = (typeof COMPLIANCE_CASE_STATUSES)[number];

export const COMPLIANCE_REVIEW_LEVELS = ['green', 'yellow', 'red'] as const;
export type ComplianceReviewLevel = (typeof COMPLIANCE_REVIEW_LEVELS)[number];

export const COMPLIANCE_CASE_TYPES = ['alert', 'monitoring'] as const;
export type ComplianceCaseType = (typeof COMPLIANCE_CASE_TYPES)[number];

const isoTime = z.string().datetime({ offset: true });
const tag = z.string().trim().min(1).max(40);

export const complianceCaseSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(200),
  kind: z.enum(COMPLIANCE_CASE_KINDS),
  type: z.enum(COMPLIANCE_CASE_TYPES),
  subjectId: z.string().min(1).max(128),
  entityType: z.enum(COMPLIANCE_ENTITY_TYPES),
  inboxId: z.string().min(1).max(128),
  status: z.enum(COMPLIANCE_CASE_STATUSES),
  reviewLevel: z.enum(COMPLIANCE_REVIEW_LEVELS).nullable(),
  assignee: z.string().min(1).max(128).nullable(),
  tags: z.array(tag).max(20),
  snoozedUntil: isoTime.nullable(),
  dueAt: isoTime.nullable(),
  createdAt: isoTime,
  updatedAt: isoTime,
});
export type ComplianceCase = z.infer<typeof complianceCaseSchema>;

export const complianceInboxFilterSchema = z.object({
  assignee: z.string().min(1).max(128).optional(),
  closedOnly: z.boolean().optional(),
  unassignedOnly: z.boolean().optional(),
  includeSnoozed: z.boolean().optional(),
  reviewLevels: z.array(z.enum(COMPLIANCE_REVIEW_LEVELS)).max(3).optional(),
  tags: z.array(tag).max(20).optional(),
  createdFrom: isoTime.optional(),
  createdTo: isoTime.optional(),
});
export type ComplianceInboxFilter = z.infer<typeof complianceInboxFilterSchema>;

export const complianceInboxSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(80),
  version: z.number().int().min(1),
  entityType: z.enum(COMPLIANCE_ENTITY_TYPES),
  workflow: z.string().min(1).max(80),
  filter: complianceInboxFilterSchema,
  owner: z.string().min(1).max(128),
  members: z.array(z.string().min(1).max(128)).max(200),
  createdAt: isoTime,
});
export type ComplianceInbox = z.infer<typeof complianceInboxSchema>;

export const complianceInboxEntrySchema = z.object({
  inbox: complianceInboxSchema.omit({ members: true }),
  member: z.boolean(),
  favourite: z.boolean(),
  openCount: z.number().int().min(0).nullable(),
});
export type ComplianceInboxEntry = z.infer<typeof complianceInboxEntrySchema>;

export function complianceQueueBusinessKey(name: string, version: number): string {
  return `compliance:queue:${name}:${version}`;
}

export const complianceQueueDefineInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  version: z.number().int().min(1),
  entityType: z.string().trim().min(1).max(40),
  workflow: z.string().trim().min(1).max(80),
  filter: complianceInboxFilterSchema.default({}),
  members: z.array(z.string().min(1).max(128)).max(200).default([]),
});
export type ComplianceQueueDefineInput = z.infer<typeof complianceQueueDefineInputSchema>;

export const complianceCasesListInputSchema = z.object({
  inboxId: z.string().min(1).max(128),
  filter: complianceInboxFilterSchema.default({}),
  groupByReviewLevel: z.boolean().default(false),
  limit: z.number().int().min(1).max(500).optional(),
  cursor: z.string().min(1).max(600).optional(),
});
export type ComplianceCasesListInput = z.infer<typeof complianceCasesListInputSchema>;

export const complianceCasesListOutputSchema = z.object({
  rows: z.array(complianceCaseSchema),
  total: z.number().int().min(0),
  nextCursor: z.string().nullable(),
  groups: z
    .object({
      green: z.number().int().min(0),
      yellow: z.number().int().min(0),
      red: z.number().int().min(0),
      unset: z.number().int().min(0),
    })
    .nullable(),
});
export type ComplianceCasesListOutput = z.infer<typeof complianceCasesListOutputSchema>;
