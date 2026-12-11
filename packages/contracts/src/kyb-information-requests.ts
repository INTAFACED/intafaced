import { z } from 'zod';
import { kybUploadRulesSchema } from './kyb-documents.js';

export const KYB_REQUEST_STATES = ['open', 'answered', 'closed'] as const;
export const kybRequestStateSchema = z.enum(KYB_REQUEST_STATES);
export type KybRequestState = z.infer<typeof kybRequestStateSchema>;

const charCount = (text: string): number => [...text].length;
const words = (min: number, max: number) =>
  z
    .string()
    .trim()
    .refine((text) => charCount(text) >= min && charCount(text) <= max, `${min} to ${max} characters`);

const requestIdSchema = z.string().guid();

export const kybRequestFileSchema = z
  .object({
    id: z.string().guid(),
    contentType: z.string().min(1).max(128),
    byteLength: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type KybRequestFile = z.infer<typeof kybRequestFileSchema>;

export const kybRequestAnswerSchema = z
  .object({
    note: z.string().nullable(),
    file: kybRequestFileSchema.nullable(),
    answeredAt: z.string(),
  })
  .strict();

export const kybInformationRequestSchema = z
  .object({
    id: requestIdSchema,
    merchantId: z.string().guid(),
    text: z.string(),
    dueAt: z.string(),
    state: kybRequestStateSchema,
    pastDue: z.boolean(),
    createdAt: z.string(),
    createdBy: z.string(),
    answer: kybRequestAnswerSchema.nullable(),
    closedBy: z.string().nullable(),
    closedAt: z.string().nullable(),
    closeNote: z.string().nullable(),
  })
  .strict();
export type KybInformationRequest = z.infer<typeof kybInformationRequestSchema>;

export const kybRequestScannerSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('connected') }).strict(),
  z.object({ status: z.literal('not_connected'), notConnected: z.literal('vendor.malware_scan') }).strict(),
]);

export const kybRequestsViewSchema = z
  .object({
    merchantId: z.string().guid(),
    requests: z.array(kybInformationRequestSchema),
    uploadRules: kybUploadRulesSchema.nullable(),
    scanner: kybRequestScannerSchema,
  })
  .strict();
export type KybRequestsView = z.infer<typeof kybRequestsViewSchema>;

export const kybRequestsListInputSchema = z.object({ merchantId: z.string().guid() }).strict();

export const kybRequestCreateInputSchema = z
  .object({
    merchantId: z.string().guid(),
    requestKey: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9:._-]{8,128}$/),
    text: words(3, 2000),
    dueAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type KybRequestCreateInput = z.infer<typeof kybRequestCreateInputSchema>;

export const kybRequestAnswerInputSchema = z
  .object({
    requestId: requestIdSchema,
    note: words(1, 2000).nullish(),
    file: z
      .object({
        contentType: z.string().trim().min(1).max(128),
        bytesBase64: z.string().min(1).max(40_000_000),
      })
      .strict()
      .nullish(),
  })
  .strict()
  .refine((input) => Boolean(input.note) || Boolean(input.file), { message: 'an answer needs a note or a file', path: ['note'] });
export type KybRequestAnswerInput = z.infer<typeof kybRequestAnswerInputSchema>;

export const kybRequestCloseInputSchema = z.object({ requestId: requestIdSchema, note: words(3, 1000) }).strict();

export const kybRequestResultSchema = z.object({ request: kybInformationRequestSchema }).strict();

export const kybRequestFileInputSchema = z.object({ requestId: requestIdSchema }).strict();
export const kybRequestFileBytesSchema = z
  .object({
    requestId: requestIdSchema,
    contentType: z.string().min(1).max(128),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytesBase64: z.string().min(1),
  })
  .strict();
export type KybRequestFileBytes = z.infer<typeof kybRequestFileBytesSchema>;
