import { z } from 'zod';
import type { ServiceName } from './service-keys.js';

export const SUPPORT_TRADE_SUMMARY_PROCEDURE = 'support.tradeSummary' as const;

export const SUPPORT_TRADE_SUMMARY_CALLERS: readonly ServiceName[] = ['svc-support'];

export const SUPPORT_TRADE_SUMMARY_ERROR_CODES = [
  'scope.denied',
  'trade.support_summary_limit_unset',
  'trade.support_summary_unavailable',
  'trade.support_summary_audit_unavailable',
] as const;
export type SupportTradeSummaryErrorCode = (typeof SUPPORT_TRADE_SUMMARY_ERROR_CODES)[number];
export const supportTradeSummaryErrorCodeSchema = z.enum(SUPPORT_TRADE_SUMMARY_ERROR_CODES);

export const SUPPORT_TRADE_SUMMARY_LIMIT_MAX = 500;

const amount = z
  .string({ error: (issue) => (issue.input === undefined ? undefined : 'JS number refused — amounts are decimal strings') })
  .regex(/^\d+(\.\d{1,18})?$/, 'amounts are decimal strings with at most 18 decimal places');

const timestamp = z.string().datetime();
const symbol = z.string().min(1).max(64);

export const supportTradeSummaryInputSchema = z
  .object({
    userId: z.string().guid(),
    caseId: z.string().guid(),
    agentId: z.string().guid(),
    limit: z.number().int().positive().max(SUPPORT_TRADE_SUMMARY_LIMIT_MAX).optional(),
  })
  .strict();
export type SupportTradeSummaryInput = z.infer<typeof supportTradeSummaryInputSchema>;

export const supportTradePositionSchema = z
  .object({
    positionId: z.string().min(1),
    symbol,
    side: z.enum(['long', 'short']),
    status: z.enum(['open', 'closing', 'closed', 'liquidated']),
    closingReason: z.string().min(1).nullable(),
    contracts: amount,
    entryPrice: amount,
    liquidationPrice: amount.nullable(),
    marginMode: z.enum(['cross', 'isolated']).nullable(),
    marginAsset: z.string().regex(/^[A-Z0-9]{1,16}$/),
    collateral: amount.nullable(),
    initialMargin: amount.nullable(),
    maintenanceMargin: amount.nullable(),
    leverage: amount.nullable(),
    openedAt: timestamp,
    closedAt: timestamp.nullable(),
    fieldReasons: z.record(z.string(), z.string()).optional(),
  })
  .strict();
export type SupportTradePosition = z.infer<typeof supportTradePositionSchema>;

export const SUPPORT_TRADE_RUNG_STATES = ['planned', 'posted', 'applied', 'abandoned', 'resolved'] as const;
export const supportTradeLiquidationSchema = z
  .object({
    rungId: z.string().guid(),
    positionId: z.string().min(1),
    kind: z.enum(['partial', 'closing']),
    state: z.enum(SUPPORT_TRADE_RUNG_STATES),
    startedAt: timestamp,
    updatedAt: timestamp,
  })
  .strict();
export type SupportTradeLiquidation = z.infer<typeof supportTradeLiquidationSchema>;

export const supportTradeOrderSchema = z
  .object({
    orderId: z.string().min(1),
    symbol,
    side: z.enum(['buy', 'sell']),
    type: z.enum(['market', 'limit', 'stop', 'stop_limit', 'take_profit']),
    status: z.enum(['open', 'closed', 'canceled', 'expired', 'rejected']),
    qty: amount,
    filledQty: amount,
    limitPrice: amount.nullable(),
    rejectCode: z.string().min(1).nullable(),
    recoveryRequired: z.boolean(),
    createdAt: timestamp,
  })
  .strict();
export type SupportTradeOrder = z.infer<typeof supportTradeOrderSchema>;

function section<T extends z.ZodTypeAny>(item: T) {
  return z.object({ items: z.array(item), truncated: z.boolean() }).strict();
}

export const supportTradeSummarySchema = z
  .object({
    userId: z.string().guid(),
    caseId: z.string().guid(),
    agentId: z.string().guid(),
    auditId: z.string().guid(),
    readAt: timestamp,
    limit: z.number().int().positive().max(SUPPORT_TRADE_SUMMARY_LIMIT_MAX),
    positions: section(supportTradePositionSchema),
    liquidations: section(supportTradeLiquidationSchema),
    orders: section(supportTradeOrderSchema),
  })
  .strict();
export type SupportTradeSummary = z.infer<typeof supportTradeSummarySchema>;

export function supportTradeSummaryMatches(
  input: Pick<SupportTradeSummaryInput, 'userId' | 'caseId' | 'agentId'>,
  summary: Pick<SupportTradeSummary, 'userId' | 'caseId' | 'agentId'>,
): boolean {
  return summary.userId === input.userId && summary.caseId === input.caseId && summary.agentId === input.agentId;
}
