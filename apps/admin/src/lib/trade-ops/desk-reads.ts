import 'server-only';
import type { ActionApproval } from '@intafaced/contracts';
import { parseApproval } from './approvals-parse';
import { parseRiskCurrent, parseRiskHistory, type RiskCurrent, type RiskVersionRow } from './desk-parse';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import type { Outcome } from './outcome';
import type { RiskLimitsWrite, RiskSetBody } from './risk-limits-model';
import { RISK_SET_ACTION_TYPE, RISK_SET_POLICY_VERSION, RISK_SET_TARGET_SERVICE, riskSetPayloadHash } from './risk-set-hash';
import {
  parseOrderRead,
  parseVenueOrderRead,
  parseTradeAudit,
  type OrderRead,
  type TradeAuditRow,
  type VenueOrderRead,
} from './order-read';

export function readRisk(ctx: TradeCtx, market: string): Promise<Outcome<RiskCurrent>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.risk.get', 'query', { market }, parseRiskCurrent));
}

export function readRiskHistory(ctx: TradeCtx, market: string): Promise<Outcome<readonly RiskVersionRow[]>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.risk.history', 'query', { market }, parseRiskHistory));
}

export function proposeRiskSet(ctx: TradeCtx, body: RiskSetBody): Promise<Outcome<ActionApproval>> {
  return edgeCall(
    ctx,
    trpcSpec(
      'identity',
      'actionApproval.propose',
      'mutation',
      {
        actionType: RISK_SET_ACTION_TYPE,
        targetService: RISK_SET_TARGET_SERVICE,
        targetId: body.market,
        expectedVersion: body.expectedVersion,
        payloadHash: riskSetPayloadHash(body),
        policyVersion: RISK_SET_POLICY_VERSION,
      },
      parseApproval,
    ),
  );
}

export interface RiskSetInput {
  readonly market: string;
  readonly limits: RiskLimitsWrite;
  readonly expectedVersion: string;
  readonly reason: string;
  readonly approvalId: string;
  readonly operationId: string;
}

export function writeRisk(ctx: TradeCtx, input: RiskSetInput): Promise<Outcome<RiskVersionRow>> {
  return edgeCall(
    ctx,
    trpcSpec('trade', 'admin.risk.set', 'mutation', input, (raw) => {
      const rows = parseRiskHistory([raw]);
      return rows?.[0] ?? null;
    }),
  );
}

export function readOrder(ctx: TradeCtx, orderId: string): Promise<Outcome<OrderRead>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.orders.get', 'query', { orderId }, parseOrderRead));
}

const TRADE_AUDIT_PAGE_SIZE = 200;

export function readTradeAudit(
  ctx: TradeCtx,
  filter: { kind?: string; accountId?: string; cursor?: string },
): Promise<Outcome<{ rows: TradeAuditRow[]; nextCursor: string | null }>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.audit.feed', 'query', { ...filter, limit: TRADE_AUDIT_PAGE_SIZE }, parseTradeAudit));
}

export function readVenueOrder(ctx: TradeCtx, accountId: string, venueClientOrderId: string): Promise<Outcome<VenueOrderRead>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.orders.venueGet', 'query', { accountId, venueClientOrderId }, parseVenueOrderRead));
}
