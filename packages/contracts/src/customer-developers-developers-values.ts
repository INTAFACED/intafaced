/**
 * What the customer app's `features/developers/developers-values.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { PROTOCOLS, ENVIRONMENTS, DATA_PRODUCTS, DATA_TERMS } from './customer-developers-developers-model.js';

export const hostsSchema = z.object({
  hosts: z.array(z.object({ protocol: z.enum(PROTOCOLS), environment: z.enum(ENVIRONMENTS), host: z.string().min(1).nullable() })),
});
export const termsSchema = z.object({
  products: z.array(
    z.object({
      product: z.enum(DATA_PRODUCTS),
      terms: z
        .object({
          entitlement: z.string().min(1),
          redistribution: z.string().min(1),
          retention: z.string().min(1),
          privacy: z.string().min(1),
          commercial: z.string().min(1),
        } satisfies Record<Term, z.ZodString>)
        .nullable(),
    }),
  ),
});
export const regionalRuleSchema = z.object({ rule: z.string().min(1) });
export const botPolicySchema = z.object({ policy: z.string().min(1) });
export type Term = (typeof DATA_TERMS)[number];
