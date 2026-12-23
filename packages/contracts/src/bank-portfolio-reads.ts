import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const breakdownSchema = z.object({
  assets: z.array(
    z.object({
      assetId: assetIdSchema,
      total: z.string(),
      available: z.string(),
      locked: z.array(
        z.object({
          kind: z.string(),
          amount: z.string(),
          claims: z.array(z.object({ purpose: z.string(), amount: z.string() })),
        }),
      ),
    }),
  ),
});
