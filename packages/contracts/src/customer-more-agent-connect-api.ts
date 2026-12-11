/**
 * What the customer app's `features/more/agent-connect-api.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { venueAgentLimitsSchema, venueAgentKeyExpirySchema } from './trade-venue-door.js';

export const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
export const agentPermissionSchema = z.object({ venue: z.string(), reach: z.enum(['own_account_only', 'owner_accounts']) }).passthrough();
export const agentTermsSchema = z
  .object({
    /** The owner's ceiling for any agent account's cap; null is blank and refuses every create. */
    ceiling: decimal.nullable(),
    asset: z.string().nullable(),
    /** How far the agent permission the wallet signs reaches on the venue (J-agents-21 #3); null when not read. */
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
    /** The person's own per-order size, leverage and daily-loss caps (J-agents-21 #16); null is not set. */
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
    /** The key's end date as identity holds it (J-agents-21 #19): null is none; not known when identity could not be asked. */
    expiry: venueAgentKeyExpirySchema.optional(),
  })
  .passthrough();
/** The EIP-712 domain the wallet reads, every field the venue sent kept as sent (a salt included). */
export const walletDomain = z
  .object({
    name: z.string().optional(),
    version: z.string().optional(),
    chainId: z.union([z.number(), z.string()]).optional(),
    verifyingContract: z.string().optional(),
  })
  .passthrough();
export const agentAccountsSchema = z.object({ accounts: z.array(agentAccountSchema) });
/**
 * The person's connected assistants, and each revoked one whose venue revoke still waits on their wallet (J-agents-21
 * #12): its connection has ended, so it is listed here, by the key it was revoked under, until the venue takes the revoke.
 */
export const agentConnectionsSchema = z.object({
  connections: z.array(agentConnectionSchema),
  revokesWaiting: z.array(z.object({ keyId: z.string(), accountId: z.string() })).default([]),
});
