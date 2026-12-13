import { z } from 'zod';

export const mintedSchema = z.object({
  accessToken: z.string().min(1),
  expiresAt: z.string().min(1),
  scopes: z.array(z.string()),
  refreshable: z.literal(false),
});
