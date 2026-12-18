import { z } from 'zod';
import { memberRoleSchema } from './pay-merchant-ops-procedures.js';

export const membershipSchema = z.object({
  merchantId: z.string(),
  role: memberRoleSchema,
  status: z.enum(['pending', 'active', 'suspended', 'closed']),
  kybStatus: z.enum(['none', 'pending', 'approved', 'rejected']),
  verified: z.boolean(),
  identityChangePending: z.boolean().optional(),
  sessionInteractive: z.boolean(),
  mode: z.enum(['gateway', 'psp', 'payfac']),
  displayName: z.string().nullable(),
  legalName: z.string().nullable(),
  capabilities: z.record(z.string(), z.boolean()),
  pricingVisibility: z.enum(['full', 'fee_only']),
});
export const myAccessSchema = z.object({ memberships: z.array(membershipSchema) });
