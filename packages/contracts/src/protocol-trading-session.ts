import { z } from 'zod';

export const tradingDoorStatusSchema = z.union([
  z.object({ enabled: z.literal(false) }),
  z.object({
    enabled: z.literal(true),
    available: z.literal(false),
    refusal: z.object({ code: z.string(), detail: z.string() }).passthrough(),
  }),
  z.object({
    enabled: z.literal(true),
    available: z.literal(true),
    venue: z.object({ id: z.string(), displayName: z.string(), proofLevel: z.string() }),
    test: z.boolean(),
    builder: z.object({ address: z.string(), feeBps: z.string() }).nullable(),
  }),
]);
export type TradingDoorStatus = z.infer<typeof tradingDoorStatusSchema>;

export const TRADING_SESSION_HOURS = 8;

export const tradingSessionStateSchema = z.enum(['awaiting_signature', 'approving', 'live', 'expired', 'ended', 'replaced', 'refused']);
export type TradingSessionState = z.infer<typeof tradingSessionStateSchema>;
export const tradingSessionViewSchema = z
  .object({
    sessionId: z.string(),
    actionKey: z.string(),
    agentAddress: z.string(),
    agentName: z.string().optional(),
    validUntil: z.string().nullable(),
    state: tradingSessionStateSchema,
    replacedBy: z.enum(['this_sign_in', 'another_sign_in']).nullable(),
    refusal: z.object({ code: z.string(), detail: z.string() }).passthrough().nullable(),
  })
  .passthrough();
export type TradingSessionView = z.infer<typeof tradingSessionViewSchema>;
/** The device that makes room when another one is allowed and every place is taken: the one used longest ago. */
export const tradingSessionReplacedSchema = z.object({
  sessionId: z.string(),
  startedAt: z.string(),
  /** Its last order or last visit, whichever came later. */
  lastUsedAt: z.string().optional(),
  validUntil: z.string().nullable(),
  startedIn: z.enum(['this_sign_in', 'another_sign_in']),
});
export type TradingSessionReplaced = z.infer<typeof tradingSessionReplacedSchema>;
/** Another device of the same person that may still trade from this wallet. The part of `sessionId` before its last dot is that sign-in's id. */
export const tradingSessionElsewhereSchema = z.object({
  sessionId: z.string(),
  startedAt: z.string(),
  validUntil: z.string().nullable(),
  /** Its key as the venue lists it, so that nobody takes the person's own device for somebody else's program. */
  agentAddress: z.string().optional(),
  /** False: that sign-in has ended, so we take no order from its key any more. Null: nobody could say. */
  signedIn: z.boolean().nullable(),
});
export type TradingSessionElsewhere = z.infer<typeof tradingSessionElsewhereSchema>;
export const tradingSessionStatusSchema = z.object({
  venueId: z.string(),
  owner: z.string(),
  current: tradingSessionViewSchema.nullable(),
  /** Absent: nobody looked, because this wallet isn't connected yet. */
  elsewhere: z.array(tradingSessionElsewhereSchema).optional(),
  /** Programs that are not ours and that this account allowed to trade. Each takes one of the places. */
  others: z.array(z.object({ agentAddress: z.string(), name: z.string(), validUntil: z.string().nullable() })).optional(),
  next: z.object({ replaces: tradingSessionReplacedSchema.nullable() }).optional(),
  places: z.object({ limit: z.number().int().nullable(), heldBy: z.array(z.string()), full: z.boolean() }).optional(),
  /** How long a new session lasts, and whether this browser may keep its key between visits. Only the beta says true. */
  lastsSeconds: z.number().int().positive().optional(),
  keptInBrowser: z.boolean().optional(),
  asOf: z.string(),
});
export type TradingSessionStatus = z.infer<typeof tradingSessionStatusSchema>;

export const tradingPreparedSchema = z
  .object({
    actionKey: z.string(),
    reused: z.boolean(),
    signed: z.boolean(),
    prepared: z.object({ digest: z.string(), typedData: z.unknown(), venueClientOrderId: z.string().nullable() }).passthrough(),
  })
  .passthrough();
export type TradingPrepared = z.infer<typeof tradingPreparedSchema>;
export const tradingSessionPreparedSchema = tradingPreparedSchema.and(z.object({ sessionId: z.string() }));
const tradingOutcomeSchema = z.union([
  z
    .object({ definite: z.literal(true), accepted: z.literal(true), order: z.object({ status: z.string() }).passthrough().nullable() })
    .passthrough(),
  z
    .object({
      definite: z.literal(true),
      accepted: z.literal(false),
      refusal: z.object({ code: z.string(), detail: z.string() }).passthrough(),
    })
    .passthrough(),
  z.object({ definite: z.literal(false), reason: z.string() }).passthrough(),
]);
export const tradingSubmitSchema = z.object({ actionKey: z.string(), outcome: tradingOutcomeSchema }).passthrough();
export type TradingSubmitAnswer = z.infer<typeof tradingSubmitSchema>;
export const builderFeeApprovalSchema = z.object({ value: z.string() }).passthrough();

export const tradingMarketsSchema = z
  .object({ value: z.array(z.object({ symbol: z.string(), kind: z.string(), orderTypes: z.array(z.string()) }).passthrough()) })
  .passthrough();

export const tradingOrderByKeySchema = z
  .object({
    actionKey: z.string(),
    venueClientOrderId: z.string().nullable().optional(),
    state: z.enum(['accepted', 'unknown', 'refused', 'not_sent']),
    reason: z.enum(['venue_down', 'not_on_venue_yet']).optional(),
    order: z.object({ status: z.string() }).passthrough().nullable(),
    refusal: z.object({ code: z.string(), detail: z.string() }).passthrough().optional(),
    asOf: z.string().nullable().optional(),
  })
  .passthrough();
export type TradingOrderByKey = z.infer<typeof tradingOrderByKeySchema>;
