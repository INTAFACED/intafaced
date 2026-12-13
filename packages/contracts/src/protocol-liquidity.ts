import { z } from 'zod';
import { protocolUnsignedCallSchema } from './protocol-swap.js';

export const AMM_FEE_TIERS_UNSET = 'amm.fee_tiers_unset' as const;
export const AMM_FEE_OUT_OF_RANGE = 'amm.fee_out_of_range' as const;
export const LIQUIDITY_ROUTER_UNSET = 'protocol.liquidity_router_unset' as const;
export const LIQUIDITY_BOUNDS_UNSET = 'protocol.bounds_unset' as const;
export const LIQUIDITY_POOL_EXISTS = 'amm.pool_exists' as const;
export const LIQUIDITY_NOT_A_POOL = 'protocol.not_factory_pool' as const;
export const LIQUIDITY_FEES_COMPOUND = 'protocol.fees_compound' as const;
export const POOL_FEE_CAP_BPS = 1000 as const;

const units = z.string().regex(/^(0|[1-9][0-9]*)$/);
const signedUnits = z.string().regex(/^(0|-?[1-9][0-9]*)$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const feeBps = z.number().int().min(0).max(POOL_FEE_CAP_BPS);

export const liquidityTokenSchema = z.object({ address, name: z.string(), symbol: z.string(), decimals: z.number().int() }).strict();
export type LiquidityToken = z.infer<typeof liquidityTokenSchema>;

export const liquidityFeeTiersOutputSchema = z.object({ tiers: z.array(feeBps), capBps: z.literal(POOL_FEE_CAP_BPS) }).strict();

export const liquidityPoolExistsInputSchema = z.object({ tokenA: address, tokenB: address, feeBps });
export const liquidityPoolExistsOutputSchema = z.object({ exists: z.boolean(), pool: address, blockNumber: units }).strict();

export const liquidityCreateInputSchema = z.object({
  owner: address,
  tokenA: address,
  tokenB: address,
  feeBps: z.number().int(),
  amountA: units,
  amountB: units,
});
export const liquidityCreateOutputSchema = z
  .object({
    call: protocolUnsignedCallSchema,
    router: address,
    pool: address,
    minShares: units,
    deadline: z.number().int(),
  })
  .strict();

export const liquidityQuoteAddInputSchema = z.object({ pool: address, amount0Desired: units, amount1Desired: units });
export const liquidityQuoteAddOutputSchema = z
  .object({
    pool: address,
    token0: liquidityTokenSchema,
    token1: liquidityTokenSchema,
    reserve0: units,
    reserve1: units,
    amount0: units,
    amount1: units,
    shares: units,
    totalSupply: units,
    shareOfPoolBps: z.number().int(),
    blockNumber: units,
    quoteTtlSeconds: z.number().int().positive(),
    router: address,
  })
  .strict();

export const liquidityBuildAddInputSchema = liquidityQuoteAddInputSchema.extend({ owner: address, minShares: units });
export const liquidityBuildAddOutputSchema = z
  .object({ call: protocolUnsignedCallSchema, router: address, amount0Min: units, amount1Min: units, deadline: z.number().int() })
  .strict();

export const liquidityQuoteSwapAddInputSchema = z.object({ pool: address, tokenIn: address, amountIn: units });
export const liquidityQuoteSwapAddOutputSchema = z
  .object({
    swapped: units,
    received: units,
    shares: units,
    blockNumber: units,
    quoteTtlSeconds: z.number().int().positive(),
    router: address,
  })
  .strict();
export const liquidityBuildSwapAddInputSchema = liquidityQuoteSwapAddInputSchema.extend({ owner: address, minShares: units });
export const liquidityBuildSwapAddOutputSchema = z
  .object({ call: protocolUnsignedCallSchema, router: address, deadline: z.number().int() })
  .strict();

export const liquidityBuildRemoveInputSchema = z.object({ owner: address, pool: address, shares: units });
export const liquidityBuildRemoveOutputSchema = z
  .object({
    call: protocolUnsignedCallSchema,
    router: address,
    amount0: units,
    amount1: units,
    amount0Min: units,
    amount1Min: units,
    deadline: z.number().int(),
  })
  .strict();

export const liquiditySendSharesInputSchema = z.object({ owner: address, pool: address, to: address, shares: units });
export const liquiditySendSharesOutputSchema = z.object({ call: protocolUnsignedCallSchema }).strict();

export const liquidityPositionsInputSchema = z.object({ account: address });
export const liquidityPositionRowSchema = z
  .object({
    pool: address,
    token0: liquidityTokenSchema,
    token1: liquidityTokenSchema,
    feeBps,
    shares: units,
    totalSupply: units,
  })
  .strict();
export const liquidityPositionsOutputSchema = z
  .object({ account: address, blockNumber: units, positions: z.array(liquidityPositionRowSchema) })
  .strict();

export const liquidityPositionInputSchema = z.object({ pool: address, account: address });
export const liquidityPositionOutputSchema = z
  .object({
    pool: address,
    account: address,
    token0: liquidityTokenSchema,
    token1: liquidityTokenSchema,
    feeBps,
    shares: units,
    totalSupply: units,
    shareOfPoolBps: z.number().int(),
    reserve0: units,
    reserve1: units,
    amount0: units,
    amount1: units,
    entry: z.object({ amount0: units, amount1: units, shares: units }).strict().nullable(),
    feesEarned: z.object({ amount0: units, amount1: units }).strict().nullable(),
    impermanentLoss: z
      .object({
        held0: units,
        held1: units,
        now0: units,
        now1: units,
        diff0: signedUnits,
        diff1: signedUnits,
        valueHeld1: units,
        valueNow1: units,
        diffBps: z.number().int(),
        closedFormBps: z.number().int(),
      })
      .strict()
      .nullable(),
    feeModel: z.literal('compounding'),
    blockNumber: units,
  })
  .strict();

export const liquidityExplainInputSchema = z.object({ from: address, to: address, data: z.string().regex(/^0x([0-9a-fA-F]{2})*$/) });
export const liquidityExplainOutputSchema = z.object({ reverts: z.boolean(), error: z.string().nullable(), blockNumber: units }).strict();

export type LiquidityFeeTiers = z.infer<typeof liquidityFeeTiersOutputSchema>;
export type LiquidityPoolExists = z.infer<typeof liquidityPoolExistsOutputSchema>;
export type LiquidityCreate = z.infer<typeof liquidityCreateOutputSchema>;
export type LiquidityQuoteAdd = z.infer<typeof liquidityQuoteAddOutputSchema>;
export type LiquidityBuildAdd = z.infer<typeof liquidityBuildAddOutputSchema>;
export type LiquidityQuoteSwapAdd = z.infer<typeof liquidityQuoteSwapAddOutputSchema>;
export type LiquidityBuildSwapAdd = z.infer<typeof liquidityBuildSwapAddOutputSchema>;
export type LiquidityBuildRemove = z.infer<typeof liquidityBuildRemoveOutputSchema>;
export type LiquiditySendShares = z.infer<typeof liquiditySendSharesOutputSchema>;
export type LiquidityPositions = z.infer<typeof liquidityPositionsOutputSchema>;
export type LiquidityPositionRow = z.infer<typeof liquidityPositionRowSchema>;
export type LiquidityPosition = z.infer<typeof liquidityPositionOutputSchema>;
export type LiquidityExplain = z.infer<typeof liquidityExplainOutputSchema>;
