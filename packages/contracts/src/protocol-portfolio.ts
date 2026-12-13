import { z } from 'zod';

const units = z.string().regex(/^(0|[1-9][0-9]*)$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const usd = z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/);
const signedUsd = z.string().regex(/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/);

export const protocolPortfolioInputSchema = z.object({ address }).strict();
export type ProtocolPortfolioInput = z.infer<typeof protocolPortfolioInputSchema>;

export const protocolPortfolioHoldingSchema = z
  .object({
    token: address,
    name: z.string(),
    symbol: z.string(),
    decimals: z.number().int().min(0).max(36),
    balance: units,
    usd: usd.nullable(),
    reason: z.enum(['thin_reserve', 'no_route']).nullable(),
    valueUsd: usd.nullable(),
    entry: z
      .object({
        usd,
        arrivals: z.number().int().nonnegative(),
        unpriced: z.number().int().nonnegative(),
        firstBlock: units,
        lastBlock: units,
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ProtocolPortfolioHolding = z.infer<typeof protocolPortfolioHoldingSchema>;

export const protocolPortfolioTransferSchema = z
  .object({
    block: units,
    time: z.number().int().nonnegative(),
    tx: hash,
    token: address,
    symbol: z.string(),
    decimals: z.number().int().min(0).max(36),
    direction: z.enum(['in', 'out']),
    amount: units,
    counterparty: address,
    pool: z.boolean(),
  })
  .strict();
export type ProtocolPortfolioTransfer = z.infer<typeof protocolPortfolioTransferSchema>;

export const protocolPortfolioOutputSchema = z
  .object({
    address,
    blockNumber: units,
    asOf: z.string().datetime(),
    totalUsd: usd,
    unpriced: z.number().int().nonnegative(),
    holdings: z.array(protocolPortfolioHoldingSchema),
    pnl: z
      .object({
        usd: signedUsd,
        depositsUsd: usd,
        withdrawalsUsd: usd,
        sinceBlock: units,
      })
      .strict()
      .nullable(),
    drawdown: z
      .object({
        pct: usd,
        peakUsd: usd,
        peakBlock: units,
        troughUsd: usd,
        troughBlock: units,
      })
      .strict()
      .nullable(),
    transfers: z.array(protocolPortfolioTransferSchema),
    transferCount: z.number().int().nonnegative(),
  })
  .strict();
export type ProtocolPortfolio = z.infer<typeof protocolPortfolioOutputSchema>;

export const PORTFOLIO_TRANSFERS_SHOWN = 100;
