import { z } from 'zod';

const units = z.string().regex(/^(0|[1-9][0-9]*)$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const protocolSwapTokenSchema = z
  .object({
    address,
    name: z.string(),
    symbol: z.string(),
    decimals: z.number().int().min(0).max(36),
  })
  .strict();
export type ProtocolSwapToken = z.infer<typeof protocolSwapTokenSchema>;

export const protocolSwapPoolSchema = z
  .object({
    pool: address,
    token0: address,
    token1: address,
    feeBps: z.number().int().min(0).max(1000),
    reserve0: units,
    reserve1: units,
    blockTimestampLast: z.number().int().nonnegative(),
  })
  .strict();
export type ProtocolSwapPool = z.infer<typeof protocolSwapPoolSchema>;

export const protocolSwapPairsOutputSchema = z
  .object({
    factory: address,
    blockNumber: units,
    tokens: z.array(protocolSwapTokenSchema),
    pools: z.array(protocolSwapPoolSchema),
    skipped: z.number().int().nonnegative(),
  })
  .strict();
export type ProtocolSwapPairs = z.infer<typeof protocolSwapPairsOutputSchema>;

export const PRICE_SETTINGS_UNSET = 'protocol.price_settings_unset' as const;

export const protocolTokenPriceSchema = z
  .object({
    address,
    usd: z
      .string()
      .regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/)
      .nullable(),
    basis: z.enum(['reference', 'pool', 'one_hop']).nullable(),
    reason: z.enum(['thin_reserve', 'no_route']).nullable(),
  })
  .strict();
export type ProtocolTokenPrice = z.infer<typeof protocolTokenPriceSchema>;

export const protocolTypedDataSchema = z
  .object({
    types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }).strict())),
    primaryType: z.string(),
    domain: z.object({ name: z.string(), version: z.string(), chainId: z.number().int().positive(), verifyingContract: address }).strict(),
    message: z.record(z.string(), z.string()),
  })
  .strict();
export type ProtocolTypedData = z.infer<typeof protocolTypedDataSchema>;
