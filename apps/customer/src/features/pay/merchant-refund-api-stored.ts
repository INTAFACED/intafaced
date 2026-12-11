/**
 * What `features/pay/merchant-refund-api.ts` keeps in this browser (never a service's answer), apart from its calls: the
 * journal's original refund, written before the request is sent.
 */
import { z } from 'zod';

export const refundOriginalSchema = z.object({ status: z.literal('uncertain'), reference: z.string().min(1).max(200).optional() }).strict();
