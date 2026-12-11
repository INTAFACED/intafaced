import { z } from 'zod';

export const requestedSchema = z.object({ accepted: z.literal(true) });
export const limitsSchema = z.object({ requestMax: z.number().int().positive(), windowSeconds: z.number().int().positive() }).nullable();
export const completedSchema = z.object({ ok: z.literal(true) });
