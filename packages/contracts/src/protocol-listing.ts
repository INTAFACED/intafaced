import { z } from 'zod';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 20-byte hex address');

export const protocolListingChallengeInputSchema = z.object({ token: address }).strict();
export const protocolListingChallengeOutputSchema = z
  .object({
    nonce: z.string(),
    token: z.string(),
    chainId: z.number().int(),
    message: z.string(),
    issuedAt: z.string(),
    expiresAt: z.string(),
  })
  .strict();

export const protocolListingVerifyInputSchema = z
  .object({
    nonce: z.string().regex(/^[0-9a-f]{32}$/),
    signature: z.string().regex(/^0x(?:[0-9a-fA-F]{2}){65,2048}$/),
  })
  .strict();
export const protocolListingVerifyOutputSchema = z
  .object({
    token: z.string(),
    signer: z.string(),
    blockNumber: z.string(),
    verifiedAt: z.string(),
  })
  .strict();

export type ProtocolListingChallenge = z.infer<typeof protocolListingChallengeOutputSchema>;
export type ProtocolListingProof = z.infer<typeof protocolListingVerifyOutputSchema>;
