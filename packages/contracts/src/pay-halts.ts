import { z } from 'zod';
import { payMerchantIdSchema, payReasonSchema, payRequestIdSchema, payTimestampSchema, payVersionSchema } from './merchant-control.js';

export const PAY_HALT_SCOPES = ['intake', 'conversion', 'payout', 'settlement'] as const;
export type PayHaltScope = (typeof PAY_HALT_SCOPES)[number];
export const payHaltScopeSchema = z.enum(PAY_HALT_SCOPES);

export const payHaltRailIdSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);

export const PAY_HALT_ERROR_CODES = [
  'pay.halt_store_unavailable',
  'pay.halt_target_not_found',
  'pay.halt_target_unsupported',
  'pay.halt_target_unknown_rail',
] as const;
export type PayHaltErrorCode = (typeof PAY_HALT_ERROR_CODES)[number];

export const payHaltTargetSchema = z.discriminatedUnion('level', [
  z.object({ level: z.literal('global') }).strict(),
  z.object({ level: z.literal('merchant'), merchantId: payMerchantIdSchema }).strict(),
  z.object({ level: z.literal('user'), userId: payMerchantIdSchema }).strict(),
  z.object({ level: z.literal('rail'), railId: payHaltRailIdSchema }).strict(),
]);
export type PayHaltTarget = z.infer<typeof payHaltTargetSchema>;

export const payHaltStateSchema = z
  .object({
    scope: payHaltScopeSchema,
    target: payHaltTargetSchema,
    halted: z.boolean(),
    reason: z.string().nullable(),
    source: z.enum(['operator', 'auto_trip']).nullable(),
    actorUserId: z.string().guid().nullable(),
    version: payVersionSchema,
    changedAt: payTimestampSchema.nullable(),
  })
  .strict();
export type PayHaltState = z.infer<typeof payHaltStateSchema>;

export const payHaltMerchantStateSchema = payHaltStateSchema.pick({ scope: true, target: true, halted: true, changedAt: true }).strict();

export const payHaltStatusInputSchema = z.object({ merchantId: payMerchantIdSchema.optional() }).strict();
export const payHaltStatusSchema = z
  .object({
    readable: z.boolean(),
    states: z.array(payHaltMerchantStateSchema),
  })
  .strict();
export type PayHaltStatus = z.infer<typeof payHaltStatusSchema>;

export const payHaltAutoTripSchema = z.object({ enabled: z.boolean(), consecutiveFailures: z.number().int().min(1).nullable() }).strict();
export type PayHaltAutoTrip = z.infer<typeof payHaltAutoTripSchema>;

export const payHaltOperatorStatusSchema = z
  .object({ readable: z.boolean(), autoTrip: payHaltAutoTripSchema, states: z.array(payHaltStateSchema) })
  .strict();
export type PayHaltOperatorStatus = z.infer<typeof payHaltOperatorStatusSchema>;

export const payHaltSetInputSchema = z
  .object({
    requestId: payRequestIdSchema,
    scope: payHaltScopeSchema,
    target: payHaltTargetSchema,
    halted: z.boolean(),
    reason: payReasonSchema,
    expectedVersion: payVersionSchema,
  })
  .strict();
export type PayHaltSetInput = z.infer<typeof payHaltSetInputSchema>;

export const payHaltSetResultSchema = z
  .object({
    requestId: payRequestIdSchema,
    outcome: z.enum(['changed', 'noop', 'conflict', 'pending_confirmation']),
    state: payHaltStateSchema,
  })
  .strict();

export const payHaltEventSchema = payHaltStateSchema.extend({ confirmedByUserId: z.string().guid().nullable() }).strict();
export type PayHaltEvent = z.infer<typeof payHaltEventSchema>;

export const payHaltHistoryInputSchema = z
  .object({ scope: payHaltScopeSchema.optional(), target: payHaltTargetSchema.optional(), limit: z.number().int().min(1).max(200) })
  .strict();

export const payHaltPendingClearSchema = z
  .object({
    requestId: payRequestIdSchema,
    scope: payHaltScopeSchema,
    target: payHaltTargetSchema,
    expectedVersion: payVersionSchema,
    reason: z.string().min(1).max(4000),
    requestedByUserId: z.string().guid(),
    requestedAt: payTimestampSchema,
  })
  .strict();
export type PayHaltPendingClear = z.infer<typeof payHaltPendingClearSchema>;
export const payHaltPendingClearListInputSchema = z
  .object({ limit: z.number().int().min(1).max(200), cursor: payRequestIdSchema.optional() })
  .strict();
export type PayHaltPendingClearListInput = z.infer<typeof payHaltPendingClearListInputSchema>;
export const payHaltPendingClearListSchema = z
  .object({ proposals: z.array(payHaltPendingClearSchema), nextCursor: z.string().nullable() })
  .strict();
