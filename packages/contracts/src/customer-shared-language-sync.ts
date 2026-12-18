import { z } from 'zod';

export const ACCOUNT_DISPLAY_NAMESPACE = 'account.display' as const;
export const displaySchema = z
  .object({
    namespace: z.literal(ACCOUNT_DISPLAY_NAMESPACE),
    version: z.number().int(),
    value: z.object({ locale: z.string().nullable(), displayCurrency: z.string().nullable() }).strict().nullable(),
  })
  .strict();
