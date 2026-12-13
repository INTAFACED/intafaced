import { z } from 'zod';
import { unsignedAmountSchema } from './wire-amount.js';

export const TRADE_PRINT_KINDS = ['aggressor', 'liquidation', 'block', 'bust', 'correction', 'unknown'] as const;

export const tradePrintSchema = z.object({
  type: z.literal('trade'),
  marketId: z.string(),
  sequence: z.number().int().nonnegative().safe(),
  price: unsignedAmountSchema,
  quantity: unsignedAmountSchema,
  ts: z.string().datetime({ offset: true }),
  kind: z.enum(TRADE_PRINT_KINDS),
});
export type TradePrintWire = z.infer<typeof tradePrintSchema>;
