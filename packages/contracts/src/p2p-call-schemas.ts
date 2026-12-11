import { z } from 'zod';
import { jsonValueSchema } from './procedure-strict-schema.js';

export const evidenceOutput = z.object({
  seq: z.number().int(),
  submittedBy: z.string().nullable(),
  submittedAt: z.string().nullable(),
  item: jsonValueSchema,
});

export const disputeOutput = z.object({
  id: z.string().guid(),
  tradeId: z.string().guid(),
  openedBy: z.string(),
  openedVia: z.enum(['party', 'timeout']),
  reason: z.string(),
  chatThreadId: z.string().guid().nullable(),
  status: z.enum(['open', 'resolved']),
  moderatorId: z.string().nullable(),
  resolution: z.enum(['release', 'refund']).nullable(),
  resolutionNotes: z.string().nullable(),
  deadlineAt: z.string(),
  openedAt: z.string(),
  resolvedAt: z.string().nullable(),
  evidence: z.array(evidenceOutput),
  overdue: z.boolean(),
  escalatedAt: z.string().nullable(),
  escalations: z.number().int(),
  escalatedBy: z.string().nullable(),
  escalationReason: z.string().nullable(),
  fourEyes: z.boolean().nullable(),
  lastSeenByModeratorAt: z.string().nullable(),
});

export const MAX_EVIDENCE_PER_CALL = 10;
