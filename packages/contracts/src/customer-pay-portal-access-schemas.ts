/**
 * What the customer app's `features/pay/portal/access/schemas.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { memberRoleSchema } from './pay-merchant-ops-procedures.js';

export const membershipSchema = z.object({
  merchantId: z.string(),
  role: memberRoleSchema,
  status: z.enum(['pending', 'active', 'suspended', 'closed']),
  kybStatus: z.enum(['none', 'pending', 'approved', 'rejected']),
  verified: z.boolean(),
  identityChangePending: z.boolean().optional(),
  /** False for an API key or a session without MFA. */
  sessionInteractive: z.boolean(),
  mode: z.enum(['gateway', 'psp', 'payfac']),
  displayName: z.string().nullable(),
  legalName: z.string().nullable(),
  capabilities: z.record(z.string(), z.boolean()),
  pricingVisibility: z.enum(['full', 'fee_only']),
});
/** Owner first, as the service orders them. Empty means the person has no business here. */
export const myAccessSchema = z.object({ memberships: z.array(membershipSchema) });
