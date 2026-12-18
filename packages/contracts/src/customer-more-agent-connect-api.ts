import { z } from 'zod';
import { venueAgentLimitsSchema, venueAgentKeyExpirySchema } from './trade-venue-door.js';

export const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
export const agentPermissionSchema = z.object({ venue: z.string(), reach: z.enum(['own_account_only', 'owner_accounts']) }).passthrough();
export const agentTermsSchema = z
  .object({
    ceiling: decimal.nullable(),
    asset: z.string().nullable(),
    agentPermission: agentPermissionSchema.nullable().optional(),
  })
  .passthrough();
export const typedDataSchema = z.object({
  domain: z.record(z.string(), z.unknown()),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  message: z.record(z.string(), z.unknown()),
});
export const agentNextSchema = z
  .object({
    actionKey: z.string(),
    step: z.string(),
    signed: z.boolean(),
    prepared: z.object({ digest: z.string(), typedData: typedDataSchema }).passthrough(),
  })
  .passthrough();
export const agentAccountSchema = z
  .object({
    accountId: z.string(),
    status: z.string(),
    owner: z.string(),
    subAccount: z.string().nullable(),
    name: z.string(),
    asset: z.string(),
    cap: decimal,
    room: decimal,
    limits: venueAgentLimitsSchema.optional(),
    balances: z
      .object({ value: z.array(z.object({ asset: z.string(), total: decimal }).passthrough()) })
      .passthrough()
      .nullable(),
    next: agentNextSchema.nullable(),
    test: z.boolean().optional(),
    agentPermission: agentPermissionSchema.optional(),
  })
  .passthrough();
export const agentConnectionSchema = z
  .object({
    keyId: z.string(),
    accountId: z.string(),
    subAccount: z.string().nullable(),
    expiry: venueAgentKeyExpirySchema.optional(),
  })
  .passthrough();
export const walletDomain = z
  .object({
    name: z.string().optional(),
    version: z.string().optional(),
    chainId: z.union([z.number(), z.string()]).optional(),
    verifyingContract: z.string().optional(),
  })
  .passthrough();
export const agentAccountsSchema = z.object({ accounts: z.array(agentAccountSchema) });
export const agentConnectionsSchema = z.object({
  connections: z.array(agentConnectionSchema),
  revokesWaiting: z.array(z.object({ keyId: z.string(), accountId: z.string() })).default([]),
});
