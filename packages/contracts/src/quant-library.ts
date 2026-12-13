import { z } from 'zod';

export const QUANT_LISTING_VISIBILITIES = ['open', 'protected', 'invite'] as const;
export type QuantListingVisibility = (typeof QUANT_LISTING_VISIBILITIES)[number];

export const QUANT_LIBRARY_TAGS = ['trend', 'mean-reversion', 'momentum', 'breakout', 'swing', 'scalping'] as const;
export type QuantLibraryTag = (typeof QUANT_LIBRARY_TAGS)[number];

export const QUANT_LISTING_CHECKS = ['version', 'backtest', 'costs', 'claim', 'licence'] as const;
export type QuantListingCheckId = (typeof QUANT_LISTING_CHECKS)[number];

export const QUANT_LISTING_TITLE_MAX = 120;
export const QUANT_LISTING_DESCRIPTION_MAX = 4000;
export const QUANT_LISTING_TAGS_MAX = 3;
export const QUANT_REVIEW_TEXT_MAX = 2000;

export const QUANT_LIBRARY_RESULT_LABEL = 'Historical simulation — not a forecast' as const;

export const quantLibraryOptionsSchema = z.object({
  licences: z.array(z.string()).nullable(),
  checklist: z.object({ version: z.string(), items: z.array(z.string()) }).nullable(),
  tags: z.array(z.enum(QUANT_LIBRARY_TAGS)),
  visibilities: z.array(z.enum(QUANT_LISTING_VISIBILITIES)),
});
export type QuantLibraryOptions = z.infer<typeof quantLibraryOptionsSchema>;

export const quantListingCheckSchema = z.object({
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  passed: z.boolean(),
  checks: z.array(z.object({ id: z.enum(QUANT_LISTING_CHECKS), passed: z.boolean(), detail: z.string() })),
});
export type QuantListingCheck = z.infer<typeof quantListingCheckSchema>;

export const quantListingAccessSchema = z.object({
  userId: z.string().guid(),
  state: z.enum(['requested', 'granted', 'revoked']),
  at: z.string(),
  rows: z.number().int().nonnegative(),
});
export type QuantListingAccess = z.infer<typeof quantListingAccessSchema>;

export const quantListingSchema = z.object({
  listingId: z.string(),
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  headVersion: z.number().int().positive().nullable(),
  stale: z.boolean(),
  title: z.string(),
  description: z.string(),
  tags: z.array(z.enum(QUANT_LIBRARY_TAGS)),
  visibility: z.enum(QUANT_LISTING_VISIBILITIES),
  licence: z.string(),
  checklistVersion: z.string(),
  listedAt: z.string(),
  access: z.array(quantListingAccessSchema),
});
export type QuantListing = z.infer<typeof quantListingSchema>;

export const quantMyListingsSchema = z.object({ listings: z.array(quantListingSchema) });
export type QuantMyListings = z.infer<typeof quantMyListingsSchema>;

export const quantLibraryEntrySchema = z.object({
  listingId: z.string(),
  title: z.string(),
  tags: z.array(z.enum(QUANT_LIBRARY_TAGS)),
  visibility: z.enum(['open', 'protected']),
  licence: z.string(),
  strategyVersion: z.number().int().positive(),
  ownerId: z.string().guid(),
  listedAt: z.string(),
});
export type QuantLibraryEntry = z.infer<typeof quantLibraryEntrySchema>;

export const quantLibraryPageSchema = z.object({ entries: z.array(quantLibraryEntrySchema), nextCursor: z.string().nullable() });
export type QuantLibraryPage = z.infer<typeof quantLibraryPageSchema>;

export const quantListingPreviewSchema = z.object({
  listingId: z.string(),
  title: z.string(),
  visibility: z.enum(QUANT_LISTING_VISIBILITIES),
  access: z.enum(['owner', 'open', 'granted', 'requested', 'revoked', 'none']),
  rows: z.number().int().nonnegative(),
});
export type QuantListingPreview = z.infer<typeof quantListingPreviewSchema>;

export const quantListingReviewSchema = z.object({ reviewerId: z.string().guid(), text: z.string(), createdAt: z.string() });
export type QuantListingReview = z.infer<typeof quantListingReviewSchema>;

export const quantListingPageSchema = z.object({
  listingId: z.string(),
  title: z.string(),
  description: z.string(),
  tags: z.array(z.enum(QUANT_LIBRARY_TAGS)),
  visibility: z.enum(QUANT_LISTING_VISIBILITIES),
  licence: z.string(),
  strategyVersion: z.number().int().positive(),
  stale: z.boolean(),
  ownerId: z.string().guid(),
  listedAt: z.string(),
  mine: z.boolean(),
  source: z.string().nullable(),
  result: z
    .object({
      runId: z.string(),
      label: z.literal(QUANT_LIBRARY_RESULT_LABEL),
      symbol: z.string(),
      from: z.string(),
      to: z.string(),
      startCash: z.string(),
      net: z.string(),
      endEquity: z.string(),
      trades: z.number().int().nonnegative(),
    })
    .nullable(),
  reviews: z.array(quantListingReviewSchema),
  clone: z.object({ strategyId: z.string() }).nullable(),
});
export type QuantListingPage = z.infer<typeof quantListingPageSchema>;

export const quantLineageSchema = z.object({
  strategyId: z.string(),
  listingId: z.string(),
  listingTitle: z.string(),
  sourceVersion: z.number().int().positive(),
  clonedAt: z.string(),
});
export type QuantLineage = z.infer<typeof quantLineageSchema>;
export const quantLineageReadSchema = z.object({ lineage: quantLineageSchema.nullable() });

export const QUANT_MODERATION_ACTIONS = ['hide', 'unhide', 'remove'] as const;
export type QuantModerationAction = (typeof QUANT_MODERATION_ACTIONS)[number];
export const QUANT_MODERATION_STATES = ['listed', 'hidden', 'removed'] as const;
export type QuantModerationState = (typeof QUANT_MODERATION_STATES)[number];
export const QUANT_MODERATION_REASON_MAX = 500;
export const QUANT_DISPUTE_TICKET_MAX = 120;

export const quantModerationAuditSchema = z.object({
  seq: z.number().int().nonnegative(),
  action: z.enum(QUANT_MODERATION_ACTIONS),
  actor: z.string(),
  reason: z.string(),
  at: z.string(),
});
export type QuantModerationAudit = z.infer<typeof quantModerationAuditSchema>;

export const quantDisputeSchema = z.object({
  disputeId: z.string(),
  listingId: z.string(),
  openedBy: z.string(),
  reason: z.string(),
  ticketRef: z.string(),
  openedAt: z.string(),
  state: z.enum(['open', 'resolved']),
  resolution: z.object({ actor: z.string(), reason: z.string(), at: z.string() }).nullable(),
});
export type QuantDispute = z.infer<typeof quantDisputeSchema>;

export const quantModerationEntrySchema = z.object({
  listingId: z.string(),
  title: z.string(),
  description: z.string(),
  tags: z.array(z.enum(QUANT_LIBRARY_TAGS)),
  visibility: z.enum(QUANT_LISTING_VISIBILITIES),
  licence: z.string(),
  ownerId: z.string(),
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  listedAt: z.string(),
  facts: z.object({ runId: z.string(), checklistVersion: z.string(), stale: z.boolean() }),
  state: z.enum(QUANT_MODERATION_STATES),
  audit: z.array(quantModerationAuditSchema),
  disputes: z.array(quantDisputeSchema),
});
export type QuantModerationEntry = z.infer<typeof quantModerationEntrySchema>;

export const quantModerationQueueInputSchema = z.object({ cursor: z.string().max(40).nullish() }).optional();
export const quantModerationQueueSchema = z.object({
  pageSize: z.number().int().positive(),
  entries: z.array(quantModerationEntrySchema),
  nextCursor: z.string().nullable(),
});
export type QuantModerationQueue = z.infer<typeof quantModerationQueueSchema>;

export const quantModerationInputSchema = z.object({
  listingId: z.string().min(1).max(64),
  reason: z.string().max(QUANT_MODERATION_REASON_MAX),
  seq: z.number().int().nonnegative(),
});
export const quantDisputeOpenInputSchema = z.object({
  listingId: z.string().min(1).max(64),
  reason: z.string().max(QUANT_MODERATION_REASON_MAX),
  ticketRef: z.string().max(QUANT_DISPUTE_TICKET_MAX),
  seq: z.number().int().nonnegative(),
});
export const quantDisputeResolveInputSchema = z.object({
  disputeId: z.string().min(1).max(64),
  reason: z.string().max(QUANT_MODERATION_REASON_MAX),
});
