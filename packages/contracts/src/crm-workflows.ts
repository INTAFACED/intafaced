import { z } from 'zod';

const id = z.string().guid();
const timestamp = z.string().datetime({ offset: true });
const revision = z.number().int().positive().safe();
const text = z.string().trim().min(1).max(160);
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
