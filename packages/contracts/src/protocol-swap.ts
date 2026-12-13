import { z } from 'zod';

export const SWAP_SETTINGS_UNSET = 'protocol.swap_settings_unset' as const;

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

export const protocolSwapSettingsOutputSchema = z
  .object({
    slippageCeilingBps: z.number().int().min(0).max(5000),
    quoteTtlSeconds: z.number().int().positive(),
    confirmations: z.number().int().min(0),
  })
  .strict();
export type ProtocolSwapSettings = z.infer<typeof protocolSwapSettingsOutputSchema>;

export const protocolPoolQuoteOutputSchema = z.object({
  amountOut: units,
  priceImpactBps: z.number().int(),
  reserveIn: units,
  reserveOut: units,
  feeBps: z.number().int(),
  reservesFromChain: z.literal(true),
  blockTimestampLast: z.number().int(),
});
export type ProtocolPoolQuote = z.infer<typeof protocolPoolQuoteOutputSchema>;

export const protocolUnsignedCallSchema = z.object({
  to: address,
  data: z.string().regex(/^0x([0-9a-fA-F]{2})*$/),
  value: z.string(),
  summary: z.string(),
});
export type ProtocolUnsignedCall = z.infer<typeof protocolUnsignedCallSchema>;

export const protocolApprovalCheckOutputSchema = z.object({
  needsApproval: z.boolean(),
  resetFirst: z.boolean(),
  current: units,
  blockNumber: units,
  unlimited: z.boolean(),
  calls: z.array(protocolUnsignedCallSchema),
});
export type ProtocolApprovalCheck = z.infer<typeof protocolApprovalCheckOutputSchema>;

export const SWAP_FEE_CAP_UNSET = 'protocol.swap_fee_cap_unset' as const;
export const FEE_MARKET_UNREAD = 'protocol.fee_market_unread' as const;

export const protocolSwapFeeLevelSchema = z
  .object({
    maxFeePerGasWei: units,
    maxPriorityFeePerGasWei: units,
    overCap: z.boolean(),
  })
  .strict();
export type ProtocolSwapFeeLevel = z.infer<typeof protocolSwapFeeLevelSchema>;

const percentile = z.number().int().min(0).max(100);

export const protocolSwapFeesOutputSchema = z
  .object({
    asOf: z.string().datetime(),
    chainId: z.number().int().positive(),
    blocks: z.number().int().positive(),
    percentiles: z.tuple([percentile, percentile, percentile]),
    baseFeePerGasWei: units,
    feeCapWei: units,
    levels: z.object({ slow: protocolSwapFeeLevelSchema, normal: protocolSwapFeeLevelSchema, fast: protocolSwapFeeLevelSchema }).strict(),
    sponsored: z.boolean(),
  })
  .strict();
export type ProtocolSwapFees = z.infer<typeof protocolSwapFeesOutputSchema>;

export const protocolAllowanceRowSchema = z
  .object({
    token: address,
    spender: address,
    allowance: units,
    unlimited: z.boolean(),
    pool: z.object({ token0: address, token1: address }).strict().nullable(),
  })
  .strict();
export type ProtocolAllowanceRow = z.infer<typeof protocolAllowanceRowSchema>;

export const protocolAllowancesOutputSchema = z
  .object({
    owner: address,
    blockNumber: units,
    logsFromBlock: units,
    approvalLogsUnread: z.boolean(),
    tokens: z.array(protocolSwapTokenSchema),
    rows: z.array(protocolAllowanceRowSchema),
    unread: z.number().int().nonnegative(),
    truncated: z.boolean(),
  })
  .strict();
export type ProtocolAllowances = z.infer<typeof protocolAllowancesOutputSchema>;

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

export const protocolTokenPricesOutputSchema = z
  .object({
    blockNumber: units,
    asOf: z.string().datetime(),
    prices: z.array(protocolTokenPriceSchema),
  })
  .strict();
export type ProtocolTokenPrices = z.infer<typeof protocolTokenPricesOutputSchema>;

export const protocolRouteLegSchema = z
  .object({
    pool: address,
    feeBps: z.number().int().nonnegative(),
    quote: protocolPoolQuoteOutputSchema.nullable(),
    status: z.enum(['best', 'lost', 'excluded', 'unavailable']),
    shortfall: units.nullable(),
    reason: z.enum(['stale', 'no_liquidity', 'unreadable']).nullable(),
  })
  .strict();
export type ProtocolRouteLeg = z.infer<typeof protocolRouteLegSchema>;

export const protocolRouteOptionsOutputSchema = z
  .object({
    venue: z.literal('pool'),
    blockNumber: units,
    tokenIn: address,
    tokenOut: address,
    amountIn: units,
    legs: z.array(protocolRouteLegSchema),
  })
  .strict();
export type ProtocolRouteOptions = z.infer<typeof protocolRouteOptionsOutputSchema>;

export const FEE_RELAY_UNSET = 'protocol.fee_relay_unset' as const;
export const FEE_TOKEN_NOT_ALLOWLISTED = 'protocol.fee_token_not_allowlisted' as const;
export const FEE_TOKEN_ORACLE_STALE = 'protocol.fee_token_oracle_stale' as const;
export const FEE_TOKEN_ORACLE_UNREAD = 'protocol.fee_token_oracle_unread' as const;
export const FEE_TOKEN_PERMIT_UNREAD = 'protocol.fee_token_permit_unread' as const;
export const FEE_CHARGE_ABOVE_SIGNED = 'protocol.fee_charge_above_signed' as const;
export const FEE_SWAP_SIGNATURE_INVALID = 'protocol.fee_swap_signature_invalid' as const;
export const FEE_RELAY_REFUSED = 'protocol.fee_relay_refused' as const;

export const protocolFeeTokenSchema = z
  .object({ address, name: z.string(), symbol: z.string(), decimals: z.number().int().min(0).max(36), allowlisted: z.boolean() })
  .strict();
export type ProtocolFeeToken = z.infer<typeof protocolFeeTokenSchema>;

export const protocolFeeTokensOutputSchema = z
  .object({
    relay: address,
    markupBps: z.number().int().min(0).max(10_000),
    gasLimit: units,
    tokens: z.array(protocolFeeTokenSchema),
  })
  .strict();
export type ProtocolFeeTokens = z.infer<typeof protocolFeeTokensOutputSchema>;

export const protocolFeeQuoteOutputSchema = z
  .object({
    relay: address,
    feeToken: address,
    gasLimit: units,
    maxFeePerGasWei: units,
    gasWei: units,
    markWad: units,
    markAsOf: z.string().datetime(),
    markupBps: z.number().int().min(0).max(10_000),
    charge: units,
    blockNumber: units,
  })
  .strict();
export type ProtocolFeeQuote = z.infer<typeof protocolFeeQuoteOutputSchema>;

export const protocolTypedDataSchema = z
  .object({
    types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }).strict())),
    primaryType: z.string(),
    domain: z.object({ name: z.string(), version: z.string(), chainId: z.number().int().positive(), verifyingContract: address }).strict(),
    message: z.record(z.string(), z.string()),
  })
  .strict();
export type ProtocolTypedData = z.infer<typeof protocolTypedDataSchema>;

export const protocolFeeSwapPlanOutputSchema = z
  .object({
    quote: protocolFeeQuoteOutputSchema,
    permits: z.array(protocolTypedDataSchema),
    order: protocolTypedDataSchema,
  })
  .strict();
export type ProtocolFeeSwapPlan = z.infer<typeof protocolFeeSwapPlanOutputSchema>;

const signature = z.string().regex(/^0x[0-9a-fA-F]{130}$/);

export const protocolFeeSwapOrderSchema = z
  .object({
    owner: address,
    pool: address,
    tokenIn: address,
    amountIn: units,
    minAmountOut: units,
    feeToken: address,
    gasWei: units,
    maxCharge: units,
    nonce: units,
    deadline: units,
  })
  .strict();
export type ProtocolFeeSwapOrder = z.infer<typeof protocolFeeSwapOrderSchema>;

export const protocolFeeSwapSubmitInputSchema = z
  .object({
    order: protocolFeeSwapOrderSchema,
    signature,
    permits: z.array(z.object({ token: address, value: units, deadline: units, signature }).strict()).max(2),
    maxFeePerGasWei: units,
    maxPriorityFeePerGasWei: units,
  })
  .strict();
export type ProtocolFeeSwapSubmitInput = z.infer<typeof protocolFeeSwapSubmitInputSchema>;

export const protocolFeeSwapSubmitOutputSchema = z.object({ hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/), relayer: address }).strict();
export type ProtocolFeeSwapSubmit = z.infer<typeof protocolFeeSwapSubmitOutputSchema>;
