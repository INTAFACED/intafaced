import { z } from 'zod';

export const refundOriginalSchema = z.object({ status: z.literal('uncertain'), reference: z.string().min(1).max(200).optional() }).strict();
