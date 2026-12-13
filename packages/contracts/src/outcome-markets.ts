import { z } from 'zod';
import { decimalString } from './instruments.js';

export const OUTCOME_MARKETS_CONTRACT_VERSION = 1 as const;

export const OUTCOME_MARKET_STATUSES = ['draft', 'open', 'halted', 'closed', 'determined', 'settling', 'settled', 'voided'] as const;
export type OutcomeMarketStatus = (typeof OUTCOME_MARKET_STATUSES)[number];

export const OUTCOME_MARKET_MOVES = ['created', 'published', 'halted', 'resumed', 'closed', 'determined', 'settled', 'voided'] as const;
export type OutcomeMarketMove = (typeof OUTCOME_MARKET_MOVES)[number];

export const OUTCOME_CLOSE_MODES = ['at_time', 'on_outcome'] as const;
export type OutcomeCloseMode = (typeof OUTCOME_CLOSE_MODES)[number];

export const OUTCOME_MARKET_SORTS = ['closing_soon', 'newest', 'trending'] as const;
export type OutcomeMarketSort = (typeof OUTCOME_MARKET_SORTS)[number];

export const OUTCOME_MARKET_REFUSALS = [
  'trade.outcome_id_invalid',
  'trade.outcome_question_invalid',
  'trade.outcome_close_at_invalid',
  'trade.outcome_settlement_asset_unset',
  'trade.outcome_settlement_source_unset',
  'trade.outcome_market_closed',
  'trade.outcome_order_invalid',
  'trade.outcome_markets_list_limit_unset',
  'trade.outcome_markets_list_limit_exceeded',
  'trade.outcome_market_not_found',
  'trade.outcome_rules_unset',
  'trade.outcome_instrument_unregistered',
  'trade.outcome_move_invalid',
  'trade.outcome_move_stale',
  'trade.outcome_list_cursor_invalid',
  'owner.decision',
] as const;
export type OutcomeMarketRefusal = (typeof OUTCOME_MARKET_REFUSALS)[number];

export const OUTCOME_QUESTION_MAX = 300;
export const OUTCOME_RULES_MAX = 20_000;
export const OUTCOME_CLARIFICATION_MAX = 4_000;
export const OUTCOME_TAG_MAX = 40;
export const OUTCOME_TAGS_MAX = 8;
export const OUTCOME_SEARCH_MAX = 120;

const marketId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'a market id is lower-case letters, digits and dashes')
  .refine((id) => id !== 'positions' && id !== 'settings', 'that id is reserved');
export const outcomeMarketIdSchema = marketId;

const tag = z.string().trim().min(1).max(OUTCOME_TAG_MAX);
const iso = z.string().datetime({ offset: true });

const closeMatchesMode = (m: { closeMode: OutcomeCloseMode; closeAt: string | null }) =>
  (m.closeMode === 'at_time') === (m.closeAt !== null);
const CLOSE_MODE_MESSAGE = 'an at_time market has a close time and an on_outcome market has none';

export const outcomeInstrumentsSchema = z.tuple([
  z.object({ outcome: z.literal('yes'), symbol: z.string() }),
  z.object({ outcome: z.literal('no'), symbol: z.string() }),
]);

export const outcomeMarketSummarySchema = z
  .object({
    id: marketId,
    kind: z.literal('outcome'),
    question: z.string().min(1).max(OUTCOME_QUESTION_MAX),
    category: tag.nullable(),
    tags: z.array(tag).max(OUTCOME_TAGS_MAX),
    closeMode: z.enum(OUTCOME_CLOSE_MODES),
    closeAt: iso.nullable(),
    settlementAssetId: z.string().min(1),
    settlementSource: z.string().min(1).nullable(),
    status: z.enum(OUTCOME_MARKET_STATUSES),
    collateralization: z.literal('full'),
    instruments: outcomeInstrumentsSchema,
    lastPrice: decimalString.nullable(),
    tradeCount: z.number().int().nonnegative(),
    publishedAt: iso.nullable(),
  })
  .refine(closeMatchesMode, { message: CLOSE_MODE_MESSAGE })
  .refine((m) => m.status === 'draft' || (m.settlementSource !== null && m.publishedAt !== null), {
    message: 'a published market has its settlement source and publish time',
  })
  .refine((m) => m.instruments[0].symbol === `${m.id}:YES` && m.instruments[1].symbol === `${m.id}:NO`, {
    message: "a market's instruments are <id>:YES and <id>:NO",
  });
export type OutcomeMarketSummary = z.infer<typeof outcomeMarketSummarySchema>;

export const outcomeTimelineEntrySchema = z.object({
  ordinal: z.number().int().positive(),
  move: z.enum(OUTCOME_MARKET_MOVES),
  at: iso,
  actorId: z.string().min(1).nullable(),
});
export type OutcomeTimelineEntry = z.infer<typeof outcomeTimelineEntrySchema>;

export const outcomeClarificationSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1).max(OUTCOME_CLARIFICATION_MAX),
  at: iso,
});
export type OutcomeClarification = z.infer<typeof outcomeClarificationSchema>;

export const outcomeMarketDetailSchema = z
  .object({
    market: outcomeMarketSummarySchema,
    rulesText: z.string().min(1).max(OUTCOME_RULES_MAX).nullable(),
    rulesVersion: z.number().int().nonnegative(),
    timeline: z.array(outcomeTimelineEntrySchema),
    clarifications: z.array(outcomeClarificationSchema),
  })
  .refine((d) => d.market.status === 'draft' || d.rulesText !== null, { message: 'a published market has its rules text' });
export type OutcomeMarketDetail = z.infer<typeof outcomeMarketDetailSchema>;

export const outcomeMarketListQuerySchema = z
  .object({
    category: tag.optional(),
    tag: tag.optional(),
    q: z.string().trim().min(1).max(OUTCOME_SEARCH_MAX).optional(),
    status: z.enum(OUTCOME_MARKET_STATUSES).exclude(['draft']).optional(),
    sort: z.enum(OUTCOME_MARKET_SORTS).optional(),
    limit: z.union([
      z.number().int().positive(),
      z
        .string()
        .regex(/^[1-9]\d{0,5}$/)
        .transform(Number),
    ]),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();
export type OutcomeMarketListQuery = z.infer<typeof outcomeMarketListQuerySchema>;

export const outcomeMarketListSchema = z.object({
  markets: z.array(outcomeMarketSummarySchema),
  nextCursor: z.string().min(1).max(200).nullable(),
});
export type OutcomeMarketList = z.infer<typeof outcomeMarketListSchema>;

export const outcomeMarketDraftInputSchema = z
  .object({
    id: marketId,
    question: z.string().trim().min(1).max(OUTCOME_QUESTION_MAX),
    category: tag.nullable(),
    tags: z.array(tag).max(OUTCOME_TAGS_MAX),
    closeMode: z.enum(OUTCOME_CLOSE_MODES),
    closeAt: iso.nullable(),
    settlementAssetId: z.string().trim().min(1),
    settlementSource: z.string().trim().min(1).nullable(),
    rulesText: z.string().trim().min(1).max(OUTCOME_RULES_MAX).nullable(),
  })
  .strict()
  .refine(closeMatchesMode, { message: CLOSE_MODE_MESSAGE });
export type OutcomeMarketDraftInput = z.infer<typeof outcomeMarketDraftInputSchema>;

export const outcomeMarketMoveInputSchema = z
  .object({
    marketId: marketId,
    move: z.enum(['published', 'halted', 'resumed', 'closed']),
    expectedOrdinal: z.number().int().positive(),
  })
  .strict();
export type OutcomeMarketMoveInput = z.infer<typeof outcomeMarketMoveInputSchema>;

export const outcomeClarificationInputSchema = z
  .object({
    marketId: marketId,
    text: z.string().trim().min(1).max(OUTCOME_CLARIFICATION_MAX),
    clarificationId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  })
  .strict();
export type OutcomeClarificationInput = z.infer<typeof outcomeClarificationInputSchema>;
