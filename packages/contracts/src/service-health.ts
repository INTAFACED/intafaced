import { z } from 'zod';

export const serviceHealthSchema = z.object({ ok: z.literal(true), service: z.string().min(1) });
export type ServiceHealth = z.infer<typeof serviceHealthSchema>;
