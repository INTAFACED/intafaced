import { z } from 'zod';

export const SUPPORT_ATTACHMENT_ERROR_CODES = [
  'support.attachments_unconfigured',
  'support.attachment_settings_invalid',
  'support.attachment_revision_stale',
  'support.attachment_count_unset',
  'support.attachment_count_reached',
  'support.attachment_too_large',
  'support.attachment_type_refused',
  'support.attachment_scan_unknown',
  'support.attachment_scan_refused',
] as const;
export type SupportAttachmentErrorCode = (typeof SUPPORT_ATTACHMENT_ERROR_CODES)[number];

export const SUPPORT_ATTACHMENT_SETTINGS = ['maxBytes', 'allowedTypes', 'maxCount'] as const;
export type SupportAttachmentSetting = (typeof SUPPORT_ATTACHMENT_SETTINGS)[number];

export const SUPPORT_ATTACHMENT_KEYS = [
  'support.attachment_store',
  'support.malware_scanner',
  'support.attachment_max_bytes',
  'support.attachment_allowed_types',
  'support.attachment_max_count',
] as const;
export type SupportAttachmentKey = (typeof SUPPORT_ATTACHMENT_KEYS)[number];

export const SUPPORT_ATTACHMENT_REASON_MAX = 500;
const INT_MAX = 2_147_483_646;
export const SUPPORT_ATTACHMENT_TYPES_MAX = 50;
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

export const SUPPORT_ATTACHMENT_DOWNLOAD_TYPE = 'application/octet-stream' as const;

export function supportAttachmentTypeProblem(value: string): string | null {
  return MEDIA_TYPE.test(value) ? null : 'not_a_media_type';
}

const mediaType = z.string().refine((value) => supportAttachmentTypeProblem(value) === null, {
  message: 'support.attachment_settings_invalid',
});

const positiveInt = z.number().int().min(1).max(INT_MAX);

const typeList = z
  .array(mediaType)
  .min(1)
  .max(SUPPORT_ATTACHMENT_TYPES_MAX)
  .refine((list) => new Set(list).size === list.length, { message: 'support.attachment_settings_invalid' });

const storedTypeList = z.array(z.string().regex(MEDIA_TYPE)).min(1).max(SUPPORT_ATTACHMENT_TYPES_MAX);

export function supportAttachmentTypesDistinct(reply: unknown): boolean {
  const limits = reply && typeof reply === 'object' && 'limits' in reply ? reply.limits : reply;
  const types = limits && typeof limits === 'object' && 'allowedTypes' in limits ? limits.allowedTypes : null;
  return !Array.isArray(types) || new Set(types).size === types.length;
}

export const supportAttachmentLimitsSchema = z
  .object({
    maxBytes: positiveInt.nullable(),
    allowedTypes: storedTypeList.nullable(),
    maxCount: positiveInt.nullable(),
    missing: z.enum(SUPPORT_ATTACHMENT_KEYS).nullable(),
    revision: z.number().int().min(0),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();
export type SupportAttachmentLimits = z.infer<typeof supportAttachmentLimitsSchema>;

export const supportAttachmentSettingsSetInputSchema = z
  .object({
    maxBytes: positiveInt.nullable().optional(),
    allowedTypes: typeList.nullable().optional(),
    maxCount: positiveInt.nullable().optional(),
    expectedRevision: z.number().int().min(0).max(INT_MAX),
    reason: z.string().trim().min(1).max(SUPPORT_ATTACHMENT_REASON_MAX),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  })
  .strict()
  .refine((input) => SUPPORT_ATTACHMENT_SETTINGS.some((setting) => input[setting] !== undefined), {
    message: 'support.attachment_settings_invalid',
  });
export type SupportAttachmentSettingsSetInput = z.infer<typeof supportAttachmentSettingsSetInputSchema>;

export function supportAttachmentSetKey(expectedRevision: number): string {
  return `support.attachment_settings:r${expectedRevision}`;
}

export const supportAttachmentPieceSchema = z.object({ key: z.enum(SUPPORT_ATTACHMENT_KEYS), set: z.boolean() }).strict();
export type SupportAttachmentPiece = z.infer<typeof supportAttachmentPieceSchema>;

export const supportAttachmentStatusSchema = z
  .object({ pieces: z.array(supportAttachmentPieceSchema).length(SUPPORT_ATTACHMENT_KEYS.length), limits: supportAttachmentLimitsSchema })
  .strict();
export type SupportAttachmentStatus = z.infer<typeof supportAttachmentStatusSchema>;

export const SUPPORT_ATTACHMENT_SCAN_STATES = ['scanning', 'clean', 'blocked'] as const;
export const supportAttachmentScanStateSchema = z.enum(SUPPORT_ATTACHMENT_SCAN_STATES);
export type SupportAttachmentScanState = z.infer<typeof supportAttachmentScanStateSchema>;

export const SUPPORT_ATTACHMENT_NAME_MAX = 200;
const ATTACHMENT_NAME = /^[^\p{C}/\\]+$/u;
export const supportAttachmentNameSchema = z.string().min(1).max(SUPPORT_ATTACHMENT_NAME_MAX).regex(ATTACHMENT_NAME);

export const supportAttachmentSchema = z
  .object({
    id: z.string().guid(),
    ticketId: z.string().guid(),
    ownerId: z.string().guid(),
    name: z.string().min(1).max(SUPPORT_ATTACHMENT_NAME_MAX).nullable().default(null),
    contentType: z.string().min(1),
    byteLength: z.number().int().nonnegative(),
    scanState: supportAttachmentScanStateSchema,
    uploadedBy: z.string().guid().nullable().default(null),
    createdAt: z.string().datetime(),
  })
  .strict();
export type SupportAttachment = z.infer<typeof supportAttachmentSchema>;

export const supportAttachmentDownloadSchema = z
  .object({
    id: z.string().guid(),
    contentType: z.literal(SUPPORT_ATTACHMENT_DOWNLOAD_TYPE),
    disposition: z.literal('attachment'),
    byteLength: z.number().int().nonnegative(),
    bodyBase64: z.string(),
  })
  .strict();
export type SupportAttachmentDownload = z.infer<typeof supportAttachmentDownloadSchema>;

export const supportAttachmentIdInputSchema = z.object({ attachmentId: z.string().guid() }).strict();
export type SupportAttachmentIdInput = z.infer<typeof supportAttachmentIdInputSchema>;
