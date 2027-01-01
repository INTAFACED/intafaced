import { z } from 'zod';

const amount = z
  .string({ error: (issue) => (issue.input === undefined ? undefined : 'JS number refused — amounts are decimal strings') })
  .regex(/^\d+(\.\d{1,18})?$/, 'amounts are decimal strings with at most 18 decimal places');

const timestamp = z.string().datetime();
const symbol = z.string().min(1).max(64);

export const supportTradeOrderSchema = z
  .object({
    orderId: z.string().min(1),
    symbol,
    side: z.enum(['buy', 'sell']),
    type: z.enum(['market', 'limit', 'stop', 'stop_limit', 'take_profit']),
    status: z.enum(['open', 'closed', 'canceled', 'expired', 'rejected']),
    qty: amount,
    filledQty: amount,
    limitPrice: amount.nullable(),
    rejectCode: z.string().min(1).nullable(),
    recoveryRequired: z.boolean(),
    createdAt: timestamp,
  })
  .strict();
export type SupportTradeOrder = z.infer<typeof supportTradeOrderSchema>;

function section<T extends z.ZodTypeAny>(item: T) {
  return z.object({ items: z.array(item), truncated: z.boolean() }).strict();
}
