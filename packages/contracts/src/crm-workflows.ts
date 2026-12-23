import { z } from 'zod';
import { outreachAudienceSchema, crmOpportunityStageSchema } from './outreach-crm.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const id = z.string().guid();
const timestamp = z.string().datetime({ offset: true });
const revision = z.number().int().positive().safe();
const count = z.number().int().nonnegative().safe();
const text = z.string().trim().min(1).max(160);
const reason = z.string().trim().min(1).max(2000);
const sourceKey = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);
const evidenceRef = z.string().trim().min(1).max(128);

export const crmCampaignSchema = z
  .object({
    id,
    revision,
    name: text,
    channel: text,
    status: z.enum(['active', 'disabled']),
    documentRef: evidenceRef.nullable(),
    providerLinkId: evidenceRef.nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .strict();
export const crmCampaignWriteInputSchema = z
  .object({
    requestId: id,
    id,
    expectedRevision: count,
    name: text,
    channel: text,
    status: z.enum(['active', 'disabled']),
    documentRef: evidenceRef.nullable(),
    providerLinkId: evidenceRef.nullable(),
    reason,
  })
  .strict();
export const crmSourceMappingSchema = z
  .object({
    id,
    revision,
    sourceKey,
    campaignId: id,
    status: z.enum(['active', 'disabled']),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .strict();
export const crmSourceMappingWriteInputSchema = z
  .object({
    requestId: id,
    id,
    expectedRevision: count,
    sourceKey,
    campaignId: id,
    status: z.enum(['active', 'disabled']),
    reason,
  })
  .strict();

export const crmAttributionSchema = z
  .object({
    sourceHint: sourceKey.nullable(),
    sourceMappingId: id.nullable(),
    sourceMappingRevision: revision.nullable(),
    campaign: z
      .object({
        id,
        revision,
        name: text,
        channel: text,
        documentRef: evidenceRef.nullable(),
        providerLinkId: evidenceRef.nullable(),
      })
      .strict()
      .nullable(),
    recipientLinkage: z.literal('unknown'),
    capturedAt: timestamp,
  })
  .strict()
  .superRefine((value, ctx) => {
    const empty = value.campaign === null && value.sourceMappingId === null && value.sourceMappingRevision === null;
    const resolved =
      value.campaign !== null && value.sourceMappingId !== null && value.sourceMappingRevision !== null && value.sourceHint !== null;
    if (!empty && !resolved)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Campaign attribution requires a resolved source mapping snapshot',
      });
  });
const filters = {
  audience: outreachAudienceSchema.optional(),
  stage: crmOpportunityStageSchema.optional(),
  ownerUserId: id.optional(),
  campaignId: id.optional(),
  sourceKey: sourceKey.optional(),
  capturedFrom: timestamp.optional(),
  capturedBefore: timestamp.optional(),
};
function validateCaptureInterval(value: { capturedFrom?: string; capturedBefore?: string }, ctx: z.RefinementCtx) {
  if (value.capturedFrom && value.capturedBefore && Date.parse(value.capturedFrom) >= Date.parse(value.capturedBefore))
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Capture interval must be increasing' });
}
export const crmMetricsInputSchema = z.object(filters).strict().superRefine(validateCaptureInterval);
export const crmMetricsSchema = z
  .object({
    observedAt: timestamp,
    totals: z
      .object({
        opportunities: count,
        submissions: count,
        canonicalContacts: count,
        incompleteSubmissions: count,
        overdueTasks: count,
        manualCallInvitations: count,
        manualCallBookings: count,
      })
      .strict(),
    byAudience: z.array(z.object({ audience: outreachAudienceSchema, count }).strict()).max(5),
    byStage: z
      .array(
        z
          .object({
            audience: outreachAudienceSchema,
            stage: crmOpportunityStageSchema,
            count,
          })
          .strict(),
      )
      .max(25),
    bySource: z
      .array(
        z
          .object({
            sourceKey: sourceKey.nullable(),
            campaignId: id.nullable(),
            count,
          })
          .strict(),
      )
      .max(200),
    sourceGroupsTruncated: z.boolean(),
  })
  .strict();
export const crmWorkflowAuditSchema = z
  .object({
    id,
    requestId: id,
    actorUserId: id,
    subjectType: z.enum(['campaign', 'source_mapping', 'contact', 'opportunity', 'task', 'export']),
    subjectId: id,
    kind: z.enum([
      'campaign_written',
      'source_mapping_written',
      'contacts_merged',
      'stage_changed',
      'task_created',
      'task_transitioned',
      'interaction_recorded',
      'message_queued',
      'export_generated',
    ]),
    reason,
    occurredAt: timestamp,
    facts: z.record(z.string(), jsonValueSchema),
  })
  .strict();
