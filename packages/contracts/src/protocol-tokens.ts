import { z } from 'zod';

export const TOKENS_QUOTE_UNSET = 'protocol.tokens_quote_unset' as const;
export const TRUST_CRITERIA_UNSET = 'protocol.trust_criteria_unset' as const;
export const ORGANIC_SCORE_UNSET = 'protocol.organic_score_unset' as const;
export const TOKENS_READ_TOO_LARGE = 'protocol.tokens_read_too_large' as const;
export const TOKENS_HOLDERS_INCONSISTENT = 'protocol.tokens_holders_inconsistent' as const;
export const TOKENS_BLOCK_AHEAD = 'protocol.tokens_block_ahead' as const;
export const TOKENS_BLOCK_TOO_OLD = 'protocol.tokens_block_too_old' as const;
export const TOKENS_PAST_BLOCKS_KEPT = 128n;
export const TOKEN_NOT_LISTED = 'protocol.token_not_listed' as const;
export const TOKEN_UNSUPPORTED = 'protocol.token_unsupported' as const;

const units = z.string().regex(/^(0|[1-9][0-9]*)$/);
const decimal = z.string().regex(/^-?(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);

export const TOKEN_WINDOWS = ['5m', '1h', '6h', '24h'] as const;
export const tokenWindowSchema = z.enum(TOKEN_WINDOWS);
export type TokenWindowId = z.infer<typeof tokenWindowSchema>;
export const TOKEN_WINDOW_SECONDS: Record<TokenWindowId, number> = { '5m': 300, '1h': 3600, '6h': 21_600, '24h': 86_400 };

export const tokenBasicsSchema = z
  .object({ address, name: z.string(), symbol: z.string(), decimals: z.number().int().min(0).max(36) })
  .strict();
export type TokenBasics = z.infer<typeof tokenBasicsSchema>;

export const tokenLookalikeSchema = z.object({ address, name: z.string(), symbol: z.string() }).strict();

export const tokenListRowSchema = z
  .object({
    token: tokenBasicsSchema,
    price: decimal.nullable(),
    growthBps: z.number().int().nullable(),
    volume: decimal,
    trades: z.number().int().nonnegative(),
    listedAt: z.number().int().nonnegative(),
    lookalikeOf: tokenLookalikeSchema.nullable(),
  })
  .strict();
export type TokenListRow = z.infer<typeof tokenListRowSchema>;

export const tokensListInputSchema = z.object({ window: tokenWindowSchema, blockNumber: units.optional() }).strict();
export const tokensListOutputSchema = z
  .object({
    blockNumber: units,
    asOf: z.number().int().nonnegative(),
    quote: tokenBasicsSchema,
    window: tokenWindowSchema,
    tokens: z.array(tokenListRowSchema),
  })
  .strict();
export type TokensList = z.infer<typeof tokensListOutputSchema>;

export const tokenCandleSchema = z.object({ time: z.number().int(), open: decimal, high: decimal, low: decimal, close: decimal }).strict();
export const tokenPairSchema = z
  .object({
    pool: address,
    other: tokenBasicsSchema,
    feeBps: z.number().int(),
    reserve: units,
    reserveOther: units,
    volume: units,
    candles: z.array(tokenCandleSchema),
  })
  .strict();
export const tokenTradeSchema = z
  .object({
    tx: hash,
    logIndex: z.number().int(),
    time: z.number().int(),
    pool: address,
    wallet: address,
    side: z.enum(['buy', 'sell']),
    amount: units,
    other: tokenBasicsSchema,
    amountOther: units,
  })
  .strict();
export const tokenHolderSchema = z.object({ address, amount: units }).strict();

export const tokenPageInputSchema = z.object({ address }).strict();
export const tokenPageOutputSchema = z
  .object({
    blockNumber: units,
    asOf: z.number().int().nonnegative(),
    token: tokenBasicsSchema,
    quote: tokenBasicsSchema,
    listed: z.boolean(),
    price: decimal.nullable(),
    growthBps24h: z.number().int().nullable(),
    feesPaid: decimal,
    trust: z
      .object({
        tier: z.literal('unknown').nullable(),
        tierRefusal: z.literal(TRUST_CRITERIA_UNSET).nullable(),
        organicScore: z.null(),
        organicRefusal: z.literal(ORGANIC_SCORE_UNSET),
        flags: z.array(z.enum(['no_lp_lock', 'no_vesting', 'lookalike', 'no_history'])),
        lookalikeOf: tokenLookalikeSchema.nullable(),
      })
      .strict(),
    pairs: z.array(tokenPairSchema),
    trades: z.array(tokenTradeSchema),
    holders: z
      .object({
        totalSupply: units,
        burned: units,
        supplyLessBurned: units,
        list: z.array(tokenHolderSchema),
      })
      .strict(),
  })
  .strict();
export type TokenPageData = z.infer<typeof tokenPageOutputSchema>;

export const leaderboardTradeSchema = z
  .object({
    tx: hash,
    logIndex: z.number().int(),
    time: z.number().int(),
    token: tokenBasicsSchema,
    side: z.enum(['buy', 'sell']),
    amount: units,
    quoteAmount: units,
    realised: decimal.nullable(),
  })
  .strict();
export const leaderboardRowSchema = z.object({ wallet: address, realised: decimal, trades: z.array(leaderboardTradeSchema) }).strict();
export const tokensLeaderboardOutputSchema = z
  .object({ blockNumber: units, asOf: z.number().int(), quote: tokenBasicsSchema, rows: z.array(leaderboardRowSchema) })
  .strict();
export type TokensLeaderboard = z.infer<typeof tokensLeaderboardOutputSchema>;

const briefMoverSchema = z
  .object({ token: tokenBasicsSchema, lookalikeOf: tokenLookalikeSchema.nullable(), growthBps: z.number().int() })
  .strict();
const briefTradedSchema = z
  .object({ token: tokenBasicsSchema, lookalikeOf: tokenLookalikeSchema.nullable(), volume: decimal, trades: z.number().int().positive() })
  .strict();

export const tokensBriefOutputSchema = z
  .object({
    blockNumber: units,
    asOf: z.number().int().nonnegative(),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    since: z.number().int(),
    quote: tokenBasicsSchema,
    brief: z
      .object({
        trades: z.number().int().positive(),
        pools: z.number().int().positive(),
        topGainer: briefMoverSchema.nullable(),
        topLoser: briefMoverSchema.nullable(),
        mostTraded: briefTradedSchema.nullable(),
        newListings: z.array(tokenBasicsSchema),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type TokensBrief = z.infer<typeof tokensBriefOutputSchema>;
