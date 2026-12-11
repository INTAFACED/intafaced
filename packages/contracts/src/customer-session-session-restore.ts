import { z } from 'zod';

export const sessionSchema = z.object({
  accessToken: z.string().min(1),
  expiresAt: z.string().datetime({ offset: true }),
  userId: z.string().guid(),
  subAccountId: z.string().guid().optional(),
  subAccountLabel: z.string().optional(),
});
