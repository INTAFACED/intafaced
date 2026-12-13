import { z } from 'zod';

export const STAFF_ACCESS_LIMIT_MAX = 200;

export const staffAccessMineInputSchema = z.object({ limit: z.number().int().min(1).max(STAFF_ACCESS_LIMIT_MAX) }).strict();

export const staffAccessRowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  operatorId: z.string(),
  objectId: z.string(),
  occurredAt: z.string(),
});

export const staffAccessMineOutputSchema = z.object({ rows: z.array(staffAccessRowSchema) });

export type StaffAccessRow = z.infer<typeof staffAccessRowSchema>;
export type StaffAccessMineOutput = z.infer<typeof staffAccessMineOutputSchema>;
