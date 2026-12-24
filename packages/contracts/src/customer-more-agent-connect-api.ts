import { z } from 'zod';
import { venueAgentLimitsSchema, venueAgentKeyExpirySchema } from './trade-venue-door.js';

export const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
export const agentPermissionSchema = z.object({ venue: z.string(), reach: z.enum(['own_account_only', 'owner_accounts']) }).passthrough();
export const agentTermsSchema = z
  .object({
    ceiling: decimal.nullable(),
    asset: z.string().nullable(),
    agentPermission: agentPermissionSchema.nullable().optional(),
    /** What the venue wants a wallet to have traded there, in US dollars, before it opens an account for it. Null: it asks for none. */
    subAccountVolume: decimal.nullable().optional(),
    /** The venue has one account for each person, so an assistant can't get one there. */
    onlyOwnAccount: z.boolean().optional(),
  })
  .passthrough();
/** That rule for one wallet, with what the venue counts for it. Null: nothing stands in the way of a new account. */
export const agentOpeningSchema = z.object({
  volumeRule: z.object({ needed: decimal, traded: decimal, met: z.boolean() }).nullable(),
});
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
    prepared: z.object({ digest: z.string(), nonce: z.string().optional(), typedData: typedDataSchema }).passthrough(),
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
    /** The asset the venue lists the account's money under, where that isn't `asset`. */
    balanceAsset: z.string().optional(),
    moves: z
      .array(
        z
          .object({
            actionKey: z.string(),
            direction: z.enum(['into_sub_account', 'out_of_sub_account']),
            amount: decimal,
            state: z.string(),
          })
          .passthrough(),
      )
      .optional(),
    next: agentNextSchema.nullable(),
    /** Why the signature it waits for can't be prepared now. */
    held: z.object({ code: z.string(), message: z.string() }).nullable().optional(),
    /** The venue's own words, when it refused what the wallet signed. */
    refusal: z.object({ code: z.string(), detail: z.string() }).passthrough().nullable().optional(),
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
