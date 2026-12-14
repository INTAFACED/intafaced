import { z } from 'zod';

const kind = z.enum(['payout', 'withdrawal']);
const status = z.enum(['clear', 'review', 'refuse', 'unavailable']);
const key = z.string().regex(/^[a-f0-9]{64}$/);
const reason = z.string().trim().min(3).max(500);
const decimal = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const caseListInputSchema = z
  .object({
    limit: z.number().int().min(1).max(200),
    status: status.optional(),
    subjectKind: kind.optional(),
    cursor: z.string().max(200).optional(),
  })
  .strict();

export const caseKeyInputSchema = z.object({ subjectKind: kind, caseId: key }).strict();

export const caseDecideInputSchema = z
  .object({
    subjectKind: kind,
    caseId: key,
    decision: z.enum(['release', 'uphold']),
    reason,
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  })
  .strict();

export const caseRescreenInputSchema = z.object({ subjectKind: kind, caseId: key, reason }).strict();

export const caseViewSchema = z
  .object({
    subjectKind: kind,
    caseId: key,
    status,
    factors: z.array(z.string()),
    provider: z.string().nullable(),
    partyRef: z.string().nullable(),
    amount: decimal.nullable(),
    assetId: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    decision: z.enum(['released', 'upheld']).nullable(),
    decidedBy: z.string().nullable(),
    approverId: z.string().nullable(),
    decisionReason: z.string().nullable(),
    decidedAt: z.string().nullable(),
    releaseExpiresAt: z.string().nullable(),
    releaseSpentAt: z.string().nullable(),
  })
  .strict();
export type CaseView = z.infer<typeof caseViewSchema>;

const caseEventViewSchema = z
  .object({
    id: z.string(),
    seq: z.string(),
    action: z.enum(['release', 'uphold', 'rescreen', 'release_spent']),
    actorId: z.string(),
    approverId: z.string().nullable(),
    fromStatus: status,
    toStatus: status,
    reason: z.string(),
    createdAt: z.string(),
  })
  .strict();

export const caseDetailSchema = z.object({ case: caseViewSchema, events: z.array(caseEventViewSchema) }).strict();
export const caseListSchema = z.object({ rows: z.array(caseViewSchema), nextCursor: z.string().nullable() }).strict();

export const listStatusSchema = z
  .object({
    posture: z.enum(['blank', 'named']),
    grade: z.enum(['unconfigured', 'fixture', 'counsel']),
    regionCount: z.number().int().min(0),
    supplier: z.enum(['none', 'connected']),
    releaseTtlSeconds: z.number().int().positive().nullable(),
  })
  .strict();
export type ListStatus = z.infer<typeof listStatusSchema>;
