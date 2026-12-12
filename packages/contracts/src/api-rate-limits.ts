import { z } from 'zod';

export const RATE_TIER_IDS = ['base', 'sandbox', 'user'] as const;
export type RateTierId = (typeof RATE_TIER_IDS)[number];

export const RATE_PER_MINUTE_MAX = 1_000_000_000;

const count = z.number().int().positive().max(RATE_PER_MINUTE_MAX);

const isoInstant = z.string().refine((value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}, 'ISO instant');
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const rateTierSchema = z.object({ id: z.enum(RATE_TIER_IDS), burst: count, refillPerMinute: count }).strict();
export type RateTier = z.infer<typeof rateTierSchema>;

export const rateTiersOutputSchema = z
  .object({
    asOf: isoInstant,
    tiers: z.array(rateTierSchema),
    grantCeilingPerMinute: count.nullable(),
  })
  .strict();
export type RateTiersOutput = z.infer<typeof rateTiersOutputSchema>;

export const keyRateLimitSchema = z
  .object({
    tier: z.enum(['base', 'sandbox', 'granted']),
    burst: count,
    refillPerMinute: count,
    user: z.object({ burst: count, refillPerMinute: count }).strict(),
  })
  .strict();
export type KeyRateLimit = z.infer<typeof keyRateLimitSchema>;

export const routeCostSchema = z.object({ route: z.string().regex(/^(\*|GET|POST|PUT|PATCH|DELETE) \/\S*$/), cost: count }).strict();
export type RouteCost = z.infer<typeof routeCostSchema>;

export const edgeLimitSchema = z.object({ max: z.number().int().positive(), windowMs: z.number().int().positive() }).strict().nullable();
export type EdgeLimit = z.infer<typeof edgeLimitSchema>;

export const rateCostsOutputSchema = z
  .object({ asOf: isoInstant, costs: z.array(routeCostSchema), edgeLimit: edgeLimitSchema.optional() })
  .strict();
export type RateCostsOutput = z.infer<typeof rateCostsOutputSchema>;

export const RATE_LIMIT_REASONS = ['global', 'endpoint', 'concurrency', 'user'] as const;
export type RateLimitReason = (typeof RATE_LIMIT_REASONS)[number];

export const keyUsageOutputSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('counted'),
      asOf: isoInstant,
      keyId: z.string().guid(),
      since: isoInstant,
      used: z.number().int().min(0),
      refused: z.number().int().min(0),
      remaining: z.number().int().min(0),
      burst: count,
      refillPerMinute: count,
    })
    .strict(),
  z.object({ state: z.literal('none'), asOf: isoInstant, keyId: z.string().guid() }).strict(),
]);
export type KeyUsageOutput = z.infer<typeof keyUsageOutputSchema>;

export const accountUsageOutputSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('counted'),
      asOf: isoInstant,
      day: isoDay,
      callsToday: z.number().int().min(0),
      remaining: z.number().int().min(0),
      burst: count,
      refillPerMinute: count,
    })
    .strict(),
  z.object({ state: z.literal('none'), asOf: isoInstant }).strict(),
]);
export type AccountUsageOutput = z.infer<typeof accountUsageOutputSchema>;

export const LIMIT_REQUEST_STATUSES = ['waiting', 'granted', 'granted_in_part', 'refused'] as const;
export type LimitRequestStatus = (typeof LIMIT_REQUEST_STATUSES)[number];

export const LIMIT_REQUEST_NOTE_MAX = 500;

export const limitRequestCreateInputSchema = z
  .object({
    keyId: z.string().guid(),
    askedPerMinute: count,
    spikeStartsOn: isoDay.nullable(),
    spikeEndsOn: isoDay.nullable(),
    note: z.string().max(LIMIT_REQUEST_NOTE_MAX),
    requestId: z.string().min(8).max(128),
  })
  .strict();
export type LimitRequestCreateInput = z.infer<typeof limitRequestCreateInputSchema>;

export const limitRequestSchema = z
  .object({
    id: z.string().guid(),
    keyId: z.string().guid(),
    keyName: z.string(),
    askedPerMinute: count,
    currentPerMinute: count,
    spikeStartsOn: isoDay.nullable(),
    spikeEndsOn: isoDay.nullable(),
    note: z.string(),
    status: z.enum(LIMIT_REQUEST_STATUSES),
    grantedPerMinute: count.nullable(),
    createdAt: isoInstant,
    reviewedAt: isoInstant.nullable(),
  })
  .strict();
export type LimitRequest = z.infer<typeof limitRequestSchema>;

export const limitRequestListOutputSchema = z.object({ asOf: isoInstant, requests: z.array(limitRequestSchema) }).strict();
export type LimitRequestListOutput = z.infer<typeof limitRequestListOutputSchema>;

export const LIMIT_REQUEST_REFUSALS = [
  'identity.rate_limits_unset',
  'identity.key_not_found',
  'identity.key_not_live',
  'identity.limit_not_higher',
  'identity.limit_key_sandbox',
  'identity.limit_spike_invalid',
  'identity.limit_request_open',
  'identity.delegated_refused',
] as const;
export type LimitRequestRefusal = (typeof LIMIT_REQUEST_REFUSALS)[number];

export const limitRequestQueueRowSchema = limitRequestSchema.extend({ userId: z.string().guid(), keyPrefix: z.string() }).strict();
export type LimitRequestQueueRow = z.infer<typeof limitRequestQueueRowSchema>;

export const LIMIT_REVIEW_REASON_MIN = 4;
export const LIMIT_REVIEW_REASON_MAX = 500;

export const limitReviewInputSchema = z.discriminatedUnion('decision', [
  z
    .object({
      decision: z.literal('grant'),
      id: z.string().guid(),
      grantedPerMinute: count,
      reason: z.string().trim().min(LIMIT_REVIEW_REASON_MIN).max(LIMIT_REVIEW_REASON_MAX),
    })
    .strict(),
  z
    .object({
      decision: z.literal('refuse'),
      id: z.string().guid(),
      reason: z.string().trim().min(LIMIT_REVIEW_REASON_MIN).max(LIMIT_REVIEW_REASON_MAX),
    })
    .strict(),
]);
export type LimitReviewInput = z.infer<typeof limitReviewInputSchema>;

export const LIMIT_REVIEW_REFUSALS = [
  'identity.rate_limits_unset',
  'identity.rate_grant_ceiling_unset',
  'identity.rate_grant_above_ceiling',
  'identity.limit_grant_invalid',
  'identity.limit_request_decided',
  'identity.limit_request_not_found',
  'identity.limit_review_own',
  'identity.key_not_live',
] as const;
export type LimitReviewRefusal = (typeof LIMIT_REVIEW_REFUSALS)[number];

export const limitAuditEntrySchema = z
  .object({
    id: z.string().guid(),
    requestId: z.string().guid(),
    keyId: z.string().guid(),
    keyName: z.string(),
    actorId: z.string().guid(),
    decision: z.enum(['granted', 'granted_in_part', 'refused']),
    askedPerMinute: count,
    previousPerMinute: count,
    grantedPerMinute: count.nullable(),
    reason: z.string(),
    at: isoInstant,
  })
  .strict();
export type LimitAuditEntry = z.infer<typeof limitAuditEntrySchema>;

export const limitDeskOutputSchema = z
  .object({
    asOf: isoInstant,
    requests: z.array(limitRequestQueueRowSchema),
    audit: z.array(limitAuditEntrySchema),
    grantCeilingPerMinute: count.nullable(),
  })
  .strict();
export type LimitDeskOutput = z.infer<typeof limitDeskOutputSchema>;

export function grantStatus(asked: number, granted: number): 'granted' | 'granted_in_part' {
  return granted >= asked ? 'granted' : 'granted_in_part';
}
