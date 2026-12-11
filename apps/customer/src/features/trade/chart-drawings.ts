import { z } from 'zod';
import { decimalSchema, parseAmount } from '../../shared/money';

export const drawingsSchema = z.array(
  z.object({
    kind: z.enum(['level', 'trend', 'rectangle']),
    points: z
      .array(z.tuple([z.number().int().nonnegative().safe(), decimalSchema.refine((value) => parseAmount(value) > 0n)]))
      .min(1)
      .max(2),
  }),
);
