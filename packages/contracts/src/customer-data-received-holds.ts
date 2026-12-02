/**
 * What the customer app's `data/received-holds.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const receiveRuleSchema = z.object({
  strangers: z.enum(['pay_in', 'hold']),
  holdDays: z.number().int().positive().nullable(),
});
export const receivedHoldSchema = z.object({
  transferId: z.string(),
  state: z.enum(['placing', 'held', 'releasing', 'released', 'returning', 'returned', 'lapsed']),
  reasonClass: z.literal('stranger'),
  amount: z.string(),
  assetId: assetIdSchema,
  fromHandle: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  releaseAt: z.string(),
  decidedAt: z.string().nullable(),
});
