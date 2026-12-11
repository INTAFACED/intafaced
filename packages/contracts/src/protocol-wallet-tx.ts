import { z } from 'zod';

export const CLAIM_ESCROW_UNSET = 'protocol.claim_escrow_unset' as const;
export const CLAIM_LINK_NOT_FOUND = 'protocol.claim_link_not_found' as const;
export const TX_FINAL = 'protocol.tx_final' as const;
export const TX_NOT_FOUND = 'protocol.tx_not_found' as const;
export const TX_NOT_YOURS = 'protocol.tx_not_yours' as const;
export const FEE_BUMP_UNSET = 'protocol.fee_bump_unset' as const;
export const FEE_CEILING_UNSET = 'protocol.fee_ceiling_unset' as const;
export const FEE_ABOVE_CEILING = 'protocol.fee_above_ceiling' as const;
export const TX_SPEEDUP_CREATE = 'protocol.tx_speedup_create' as const;

const units = z.string().regex(/^(0|[1-9][0-9]*)$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hex = z.string().regex(/^0x([0-9a-fA-F]{2})*$/);
const txHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);

export const protocolClaimLinkConfigOutputSchema = z
  .object({
    escrow: address,
    chainId: z.number().int().positive(),
    minExpirySeconds: z.number().int().positive(),
    maxExpirySeconds: z.number().int().positive(),
  })
  .strict();
export type ProtocolClaimLinkConfig = z.infer<typeof protocolClaimLinkConfigOutputSchema>;

export const protocolClaimLinkStateSchema = z.enum(['open', 'claimed', 'expired', 'clawed_back']);
export type ProtocolClaimLinkState = z.infer<typeof protocolClaimLinkStateSchema>;

export const protocolClaimLinkSchema = z
  .object({
    id: address,
    sender: address,
    token: z
      .object({ address, name: z.string().nullable(), symbol: z.string().nullable(), decimals: z.number().int().min(0).max(36).nullable() })
      .strict(),
    amount: units,
    expiresAt: z.number().int().nonnegative(),
    state: protocolClaimLinkStateSchema,
    claimedBy: address.nullable(),
  })
  .strict();
export type ProtocolClaimLink = z.infer<typeof protocolClaimLinkSchema>;

export const protocolClaimLinkGetInputSchema = z.object({ id: address }).strict();
export const protocolClaimLinkGetOutputSchema = z
  .object({ link: protocolClaimLinkSchema, chainTime: z.number().int().nonnegative() })
  .strict();

export const protocolClaimLinkListInputSchema = z.object({ sender: address }).strict();
export const protocolClaimLinkListOutputSchema = z
  .object({ links: z.array(protocolClaimLinkSchema), chainTime: z.number().int().nonnegative() })
  .strict();

export const protocolReplacementModeSchema = z.enum(['speedUp', 'cancel']);
export const protocolReplacementInputSchema = z
  .object({
    txHash,
    from: address,
    mode: protocolReplacementModeSchema,
  })
  .strict();
export type ProtocolReplacementInput = z.infer<typeof protocolReplacementInputSchema>;

const fees = z.object({ maxFeePerGas: units, maxPriorityFeePerGas: units }).strict();

export const protocolReplacementOutputSchema = z
  .object({
    mode: protocolReplacementModeSchema,
    chainId: z.number().int().positive(),
    from: address,
    nonce: z.number().int().nonnegative(),
    gas: units,
    to: address,
    value: units,
    data: hex,
    original: fees,
    replacement: fees,
    bumpBps: z.number().int().positive(),
    ceilingWei: units,
  })
  .strict();
export type ProtocolReplacement = z.infer<typeof protocolReplacementOutputSchema>;
