import 'server-only';
import type { ActionApproval } from '@intafaced/contracts';
import { parseApproval } from './approvals-parse';
import {
  parseInsuranceHistory,
  parseLiquidationDesk,
  parsePosition,
  parsePositionsPage,
  parsePriceBandView,
  parseRiskCurrent,
  parseRiskHistory,
  type AdminPositionRow,
  type InsuranceHistory,
  type LiquidationDesk,
  type PositionsPage,
  type PriceBandView,
  type RiskCurrent,
  type RiskVersionRow,
} from './desk-parse';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import type { Outcome } from './outcome';
import type { RiskLimitsWrite, RiskSetBody } from './risk-limits-model';
import { RISK_SET_ACTION_TYPE, RISK_SET_POLICY_VERSION, RISK_SET_TARGET_SERVICE, riskSetPayloadHash } from './risk-set-hash';
import { BUST_ACTION_TYPE, BUST_POLICY_VERSION, BUST_TARGET_SERVICE, bustPayloadHash, type BustBody } from './bust-hash';
import {
  parseOrderRead,
  parseReconcileStatus,
  parseVenueOrderRead,
  parseSweepResult,
  parseTradeAudit,
  type OrderRead,
  type ReconcileStatus,
  type SweepResult,
  type TradeAuditRow,
  type VenueOrderRead,
} from './order-read';

const POSITIONS_PAGE_SIZE = 100;
const DESK_PAGE_SIZE = 100;

export function readPositions(
  ctx: TradeCtx,
  filter: { accountId?: string; market?: string; cursor?: string },
): Promise<Outcome<PositionsPage>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.positions.list', 'query', { ...filter, limit: POSITIONS_PAGE_SIZE }, parsePositionsPage));
}

export function readPosition(ctx: TradeCtx, positionId: string): Promise<Outcome<AdminPositionRow>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.positions.get', 'query', { positionId }, parsePosition));
}

export function readRisk(ctx: TradeCtx, market: string): Promise<Outcome<RiskCurrent>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.risk.get', 'query', { market }, parseRiskCurrent));
}

export function readRiskHistory(ctx: TradeCtx, market: string): Promise<Outcome<readonly RiskVersionRow[]>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.risk.history', 'query', { market }, parseRiskHistory));
}

export function readPriceBand(ctx: TradeCtx, market: string): Promise<Outcome<PriceBandView>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.risk.priceBand', 'query', { market }, parsePriceBandView));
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

export function readLiquidations(ctx: TradeCtx, market?: string): Promise<Outcome<LiquidationDesk>> {
  return edgeCall(
    ctx,
    trpcSpec(
      'trade',
      'admin.futures.liquidations',
      'query',
      { ...(market ? { market } : {}), limit: DESK_PAGE_SIZE },
      parseLiquidationDesk,
    ),
  );
}

export function readInsuranceHistory(ctx: TradeCtx, asset: string): Promise<Outcome<InsuranceHistory>> {
  return edgeCall(
    ctx,
    trpcSpec('trade', 'admin.futures.insuranceHistory', 'query', { asset, limit: DESK_PAGE_SIZE }, parseInsuranceHistory),
  );
}

export function readOrder(ctx: TradeCtx, orderId: string): Promise<Outcome<OrderRead>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.orders.get', 'query', { orderId }, parseOrderRead));
}

export function startReconcileSweep(ctx: TradeCtx, input: { clientRequestId: string; reason: string }): Promise<Outcome<SweepResult>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.orders.startReconcileSweep', 'mutation', input, parseSweepResult));
}

export function readReconcileStatus(ctx: TradeCtx): Promise<Outcome<ReconcileStatus>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.orders.reconcileStatus', 'query', undefined, parseReconcileStatus));
}

export function proposeBust(ctx: TradeCtx, body: BustBody): Promise<Outcome<ActionApproval>> {
  return edgeCall(
    ctx,
    trpcSpec(
      'identity',
      'actionApproval.propose',
      'mutation',
      {
        actionType: BUST_ACTION_TYPE,
        targetService: BUST_TARGET_SERVICE,
        targetId: body.orderId,
        expectedVersion: body.expectedVersion,
        payloadHash: bustPayloadHash(body),
        policyVersion: BUST_POLICY_VERSION,
      },
      parseApproval,
    ),
  );
}

export function carryOutBust(
  ctx: TradeCtx,
  input: { orderId: string; approvalId: string; operationId: string; reason: string },
): Promise<Outcome<unknown>> {
  return edgeCall(
    ctx,
    trpcSpec(
      'trade',
      'admin.orders.bust',
      'mutation',
      { orderId: input.orderId, approvalId: input.approvalId, clientRequestId: input.operationId, reason: input.reason },
      (raw) => raw ?? null,
    ),
  );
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
