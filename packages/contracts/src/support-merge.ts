import { z } from 'zod';

export const SUPPORT_MERGE_ERROR_CODES = ['support.merge_not_allowed', 'support.merge_same_ticket'] as const;
export type SupportMergeErrorCode = (typeof SUPPORT_MERGE_ERROR_CODES)[number];

export const SUPPORT_MERGE_REASON_MAX = 400;

const reasonSchema = z.string().trim().min(1).max(SUPPORT_MERGE_REASON_MAX);

export const supportMergeInputSchema = z
  .object({
    sourceId: z.string().guid(),
    survivorId: z.string().guid(),
    reason: reasonSchema,
  })
  .strict();
export type SupportMergeInput = z.infer<typeof supportMergeInputSchema>;

export const supportMergeResultSchema = z
  .object({
    sourceId: z.string().guid(),
    survivorId: z.string().guid(),
    commentsMoved: z.number().int().nonnegative(),
    attachmentsMoved: z.number().int().nonnegative(),
    mergedAt: z.string().datetime(),
  })
  .strict();
export type SupportMergeResult = z.infer<typeof supportMergeResultSchema>;

export const supportMergePreviewInputSchema = z.object({ sourceId: z.string().guid(), survivorId: z.string().guid() }).strict();
export type SupportMergePreviewInput = z.infer<typeof supportMergePreviewInputSchema>;

export const supportMergePreviewSchema = z
  .object({
    sourceId: z.string().guid(),
    survivorId: z.string().guid(),
    refusal: z.enum(SUPPORT_MERGE_ERROR_CODES).nullable(),
    commentsToMove: z.number().int().nonnegative(),
    attachmentsToMove: z.number().int().nonnegative(),
    staysOnSource: z.object({ rating: z.boolean(), caseFile: z.boolean() }).strict(),
    alreadyMerged: z.boolean(),
  })
  .strict();
export type SupportMergePreview = z.infer<typeof supportMergePreviewSchema>;
