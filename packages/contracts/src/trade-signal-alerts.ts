import { z } from 'zod';
import { decimalString } from './instruments.js';

const trimmed = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), schema);

export const signalAlertOrderSchema = z.object({
  side: z.enum(['buy', 'sell']),
  amount: trimmed(decimalString),
  price: trimmed(decimalString),
});
export type SignalAlertOrder = z.infer<typeof signalAlertOrderSchema>;

export const SIGNAL_ALERT_ORDER_FIELDS = ['side', 'amount', 'price'] as const;
