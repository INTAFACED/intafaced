import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { unsignedAmountSchema as money } from './wire-amount.js';

export const businessSchema = z.object({
  id: z.string(),
  name: z.string(),
  assetId: assetIdSchema,
  spendThreshold: money,
  status: z.enum(['active', 'closed']),
  createdAt: z.string(),
});
