import { z } from 'zod';

export const PROTOCOL_DEX_ORDERS_CONTRACT_VERSION = 1 as const;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const decimal = z.string().regex(/^\d+(\.\d+)?$/);

export const dexOrderCapSchema = z.object({ token: address, symbol: z.string().min(1), max: decimal });
export type DexOrderCap = z.infer<typeof dexOrderCapSchema>;

export const dexTypedDataSchema = z.object({
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  domain: z.object({ name: z.string(), version: z.string(), chainId: z.number().int() }),
  message: z.object({
    wallet: address,
    scope: z.string(),
    cap: z.string(),
    expiresAt: z.string().regex(/^\d+$/),
    nonce: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  }),
});
export type DexTypedData = z.infer<typeof dexTypedDataSchema>;

export const dexAuthChallengeInputSchema = z.object({ address, chainId: z.number().int().positive() });
export const dexAuthChallengeOutputSchema = z.object({
  challenge: z.string(),
  typedData: dexTypedDataSchema,
  scope: z.string(),
  sessionExpiresAt: z.string(),
  cap: z.array(dexOrderCapSchema),
  challengeExpiresAt: z.string(),
});
export type DexAuthChallenge = z.infer<typeof dexAuthChallengeOutputSchema>;

export const dexAuthVerifyInputSchema = z.object({
  challenge: z.string().min(1).max(4096),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
});
export const dexAuthSessionOutputSchema = z.object({
  wallet: address,
  accessToken: z.string(),
  accessExpiresAt: z.string(),
  refreshToken: z.string(),
  refreshExpiresAt: z.string(),
  scope: z.string(),
  cap: z.array(dexOrderCapSchema),
});
export type DexAuthSession = z.infer<typeof dexAuthSessionOutputSchema>;

export const dexAuthRefreshInputSchema = z.object({ refreshToken: z.string().min(1).max(4096) });
export const dexAuthLogoutInputSchema = z.object({ accessToken: z.string().min(1).max(4096) });
export const dexAuthLogoutOutputSchema = z.object({ revoked: z.literal(true), wallet: address });

export const dexOrdersCountInputSchema = z.object({ wallet: address });
export const dexOrdersCountOutputSchema = z.object({ wallet: address, count: z.number().int().nonnegative() });
