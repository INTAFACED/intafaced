import { z } from 'zod';

export const uuid = z.string().guid(),
  residency = z.object({
    id: uuid,
    userId: uuid,
    cohortSlug: z.string(),
    statement: z.string(),
    status: z.enum(['applied', 'accepted', 'rejected', 'withdrawn']),
    appliedAt: z.string(),
    decidedAt: z.string().nullable(),
    decidedBy: uuid.nullable(),
    decisionNote: z.string().nullable(),
  });
