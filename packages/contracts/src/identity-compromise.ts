import { z } from 'zod';
import { withOwnerProofOrMail } from './identity-call-schemas.js';

export const COMPROMISE_CHECKLIST_ITEMS = ['password', 'second_factor', 'devices', 'api_keys', 'addresses'] as const;
export type CompromiseChecklistItem = (typeof COMPROMISE_CHECKLIST_ITEMS)[number];

export const COMPROMISE_REVIEW_ITEMS = ['devices', 'addresses'] as const;
export type CompromiseReviewItem = (typeof COMPROMISE_REVIEW_ITEMS)[number];

export const COMPROMISE_NOTE_KINDS = ['stolen_funds'] as const;

export const COMPROMISE_NOTE_MAX = 4_000;

export const compromiseStartInputSchema = withOwnerProofOrMail({});
export const compromiseStartOutputSchema = z.object({
  caseId: z.string().uuid(),
  openedAt: z.string(),
  changed: z.boolean(),
});

export const compromiseChecklistEntrySchema = z.object({
  item: z.enum(COMPROMISE_CHECKLIST_ITEMS),
  doneAt: z.string().nullable(),
});

export const compromiseNoteSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(COMPROMISE_NOTE_KINDS),
  body: z.string(),
  createdAt: z.string(),
});

export const compromiseCaseSchema = z.object({
  id: z.string().uuid(),
  openedAt: z.string(),
  sessionsEnded: z.number().int().nonnegative(),
  keysEnded: z.number().int().nonnegative(),
  checklist: z.array(compromiseChecklistEntrySchema),
  notes: z.array(compromiseNoteSchema),
});
export type CompromiseCase = z.infer<typeof compromiseCaseSchema>;

export const compromiseMineOutputSchema = z.object({ case: compromiseCaseSchema.nullable() });

export const compromiseReportInputSchema = z
  .object({
    body: z.string().trim().min(1).max(COMPROMISE_NOTE_MAX),
    clientRequestId: z.string().min(8).max(100),
  })
  .strict();
export const compromiseReportOutputSchema = z.object({ noteId: z.string().uuid(), changed: z.boolean() });

export const compromiseReviewInputSchema = z.object({ item: z.enum(COMPROMISE_REVIEW_ITEMS) }).strict();
export const compromiseReviewOutputSchema = z.object({ item: z.enum(COMPROMISE_REVIEW_ITEMS), reviewedAt: z.string() });
