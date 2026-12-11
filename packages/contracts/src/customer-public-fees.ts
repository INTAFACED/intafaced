/**
 * What the customer app's `features/public/fees.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const bpsSchema = z.number().int().min(0).max(9999);
export const publicFeeRowSchema = z.object({
  tierId: z.string().min(1),
  zeroFee: z.boolean(),
  makerBps: bpsSchema,
  takerBps: bpsSchema,
  makerRebateBps: bpsSchema.nullable(),
  minFee: z.string().nullable().optional(),
  /** Published, but an order on it is refused (a rebate or minimum fee the ledger cannot post): never shown as a rate. */
  refusal: z.string().optional(),
});
export const publicFeeScheduleSchema = z.object({
  version: z.string().min(1),
  groups: z.array(
    z.object({
      pairGroup: z.string().min(1),
      isDefault: z.boolean(),
      symbols: z.array(z.string()),
      rows: z.array(publicFeeRowSchema),
    }),
  ),
  tiers: z.array(z.string().min(1)).min(1),
  /**
   * Whether our own spot order book runs. `false`: every order is placed on the venue and pays the venue's rates, so this
   * schedule is not what a fill pays and the pages say so instead of showing it as a second rate. Absent (a
   * service from before the field) reads as on, as the pages always did.
   */
  ownBook: z.boolean().optional(),
});
