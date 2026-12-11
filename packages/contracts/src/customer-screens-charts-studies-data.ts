import { z } from 'zod';

export const fundingSchema = z.object({
  symbol: z.string(),
  intervalSeconds: z.number().nullable(),
  test: z.boolean(),
  value: z.array(
    z.object({
      fundingAt: z.string(),
      rate: z.string().regex(/^-?\d+(\.\d+)?$/),
      premium: z
        .string()
        .regex(/^-?\d+(\.\d+)?$/)
        .nullable()
        .optional(),
      annualisedRate: z
        .string()
        .regex(/^-?\d+(\.\d+)?$/)
        .nullable()
        .optional(),
    }),
  ),
});
