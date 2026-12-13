import { z } from 'zod';

export const PROTOCOL_OPS_TARGET_SERVICE = 'svc-ops' as const;
export const PROTOCOL_OPS_ACTIONS = [
  'protocol.pool.hide',
  'protocol.pool.restore',
  'protocol.market.delist',
  'protocol.market.restore',
] as const;
export type ProtocolOpsAction = (typeof PROTOCOL_OPS_ACTIONS)[number];
export const protocolOpsActionSchema = z.enum(PROTOCOL_OPS_ACTIONS);

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const chainId = z.number().int().positive();
const symbol = z.string().min(1).max(64);

export function poolTargetId(chain: number, poolAddress: string): string {
  return `${chain}:${poolAddress.toLowerCase()}`;
}
export function marketTargetId(marketSymbol: string): string {
  return marketSymbol.trim().toUpperCase();
}
export function protocolOpsIdempotencyKey(action: ProtocolOpsAction, targetId: string, approvalId: string): string {
  return `${action}:${targetId}:${approvalId}`;
}

export const PROTOCOL_OPS_REFUSALS = [
  'owner.decision',
  'protocol.ops_reason_code_unknown',
  'protocol.ops_target_unknown',
  'protocol.ops_approval_required',
  'action_approval.names_are_not_authority',
] as const;
export const protocolOpsRefusalSchema = z.enum(PROTOCOL_OPS_REFUSALS);

export const listingStateSchema = z.enum(['visible', 'hidden', 'applying']);
export type ListingState = z.infer<typeof listingStateSchema>;
const hidden = z.object({
  reasonCode: z.string().min(1),
  reason: z.string().min(1),
  approvalId: z.string().min(1),
  policyVersion: z.string().min(1),
  at: z.string().datetime(),
});

export const protocolOpsPoolRowSchema = z.object({
  chainId,
  poolAddress: address,
  state: listingStateSchema,
  hidden: hidden.nullable(),
});
export const protocolOpsMarketRowSchema = z.object({ symbol, state: listingStateSchema, hidden: hidden.nullable() });
export const protocolOpsPoolsListOutputSchema = z
  .object({ asOf: z.string().datetime(), pools: z.array(protocolOpsPoolRowSchema) })
  .strict();
export const protocolOpsMarketsListOutputSchema = z
  .object({ asOf: z.string().datetime(), markets: z.array(protocolOpsMarketRowSchema) })
  .strict();

const decisionFields = {
  reasonCode: z.string().min(1).max(64),
  reason: z.string().min(1).max(500),
  approvalId: z.string().min(1).max(128),
};
const operationId = z.string().min(1).max(128);
export const protocolOpsPoolHideInputSchema = z.object({ chainId, poolAddress: address, ...decisionFields, operationId }).strict();
export const protocolOpsPoolRestoreInputSchema = z
  .object({ chainId, poolAddress: address, approvalId: decisionFields.approvalId, operationId })
  .strict();
export const protocolOpsMarketDelistInputSchema = z.object({ symbol, ...decisionFields, operationId }).strict();
export const protocolOpsMarketRestoreInputSchema = z.object({ symbol, approvalId: decisionFields.approvalId, operationId }).strict();

export const PROTOCOL_OPS_REASON_CODE_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
const reasonCode = z.string().regex(PROTOCOL_OPS_REASON_CODE_PATTERN);

export const protocolOpsReasonCodesOutputSchema = z
  .object({
    asOf: z.string().datetime(),
    source: z.enum(['default', 'env', 'admin']),
    codes: z.array(reasonCode).min(1),
    updatedAt: z.string().datetime().nullable(),
    updatedBy: z.string().min(1).nullable(),
  })
  .strict();
export type ProtocolOpsReasonCodesOutput = z.infer<typeof protocolOpsReasonCodesOutputSchema>;

export const protocolOpsReasonCodesSetInputSchema = z
  .object({
    codes: z
      .array(reasonCode)
      .min(1)
      .max(50)
      .refine((codes) => new Set(codes).size === codes.length, 'reason codes must be unique'),
  })
  .strict();

export const protocolOpsHiddenOutputSchema = z
  .object({
    asOf: z.string().datetime(),
    pools: z.array(z.object({ chainId, poolAddress: address }).strict()),
    markets: z.array(z.object({ symbol }).strict()),
  })
  .strict();
export type ProtocolOpsHiddenOutput = z.infer<typeof protocolOpsHiddenOutputSchema>;

export const protocolOpsActionResultSchema = z
  .object({
    action: protocolOpsActionSchema,
    targetId: z.string().min(1),
    state: listingStateSchema,
    outcome: z.enum(['applied', 'noop']),
    note: z.string().nullable(),
    idempotencyKey: z.string().min(1),
  })
  .strict();
export type ProtocolOpsActionResult = z.infer<typeof protocolOpsActionResultSchema>;
