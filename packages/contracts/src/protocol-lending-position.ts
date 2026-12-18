import { z } from 'zod';

export const LENDING_MARKET_UNSET = 'protocol.lending_market_unset' as const;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const decimal = z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/);
const token = z.object({ address, symbol: z.string().nullable(), decimals: z.number().int().min(0).max(36) }).strict();

export const protocolLendingPositionInputSchema = z.object({ account: address }).strict();

export const protocolLendingPositionOutputSchema = z
  .object({
    market: address,
    chainId: z.number().int().positive(),
    account: address,
    blockNumber: z.string().regex(/^(0|[1-9][0-9]*)$/),
    collateralToken: token,
    borrowToken: token,
    collateral: decimal,
    debt: decimal,
    maxLtvBps: z.number().int().min(0).max(10_000),
  })
  .strict();
export type ProtocolLendingPosition = z.infer<typeof protocolLendingPositionOutputSchema>;
