import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

const pricedSchema = z.object({
  asset: z.string(),
  amount: z.string(),
  priceUsd: z.string(),
  valueUsd: z.string(),
  change24hUsd: z.string().nullable(),
  pair: z.string().nullable(),
});
const unpricedSchema = z.object({ asset: z.string(), amount: z.string(), reason: z.string() });
export const summarySchema = z.object({
  totalUsd: z.string().nullable(),
  change24hUsd: z.string().nullable(),
  cashUsd: z.string().nullable(),
  cryptoUsd: z.string().nullable(),
  priced: z.array(pricedSchema),
  unpriced: z.array(unpricedSchema),
  asOf: z.number(),
  windowStart: z.number().nullable(),
  btc: z.object({ total: z.string().nullable(), priceUsd: z.string().nullable(), reason: z.string().nullable() }).optional(),
});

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
