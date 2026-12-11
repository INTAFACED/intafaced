import type { Queryable } from '@intafaced/db';
import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import { marketTransitionRecordSchema, type MarketLifecycleState, type MarketTransitionRecord } from '@intafaced/exchange-contract';
import { SqlMarketLifecycleEvidenceStore, lifecycleTransitionId } from '../market-lifecycle.js';
import {
  consumeApproval,
  payloadHash,
  requireOperator,
  requireOperatorWrite,
  requireReason,
  TradeOpsError,
  writeOperatorAudit,
  type ApprovalBook,
} from './common.js';

export const MARKET_MODE_SET_ACTION = 'trade.market_mode_set' as const;

export const SETTABLE_MARKET_MODES = ['OPEN', 'POST_ONLY', 'LIMIT_ONLY', 'CANCEL_ONLY'] as const;
export type SettableMarketMode = (typeof SETTABLE_MARKET_MODES)[number];

const MODE_REASON: Readonly<Record<SettableMarketMode, string>> = {
  OPEN: 'trade.lifecycle.ready',
  POST_ONLY: 'trade.mode_post_only',
  LIMIT_ONLY: 'trade.mode_limit_only',
  CANCEL_ONLY: 'trade.mode_cancel_only',
};

export interface MarketModeView {
  readonly symbol: string;
  readonly marketId: string;
  readonly listingStatus: string;
  readonly mode: MarketLifecycleState;
  readonly transitionId: string | null;
  readonly effectiveAt: string | null;
}

export interface MarketModeSetInput {
  readonly symbol: string;
  readonly mode: SettableMarketMode;
  readonly expectedMode: string;
  readonly reason: string;
  readonly approvalId: string;
  readonly operationId: string;
}

export interface MarketModeDeps {
  readonly sql: Sql;
  readonly approvals: ApprovalBook;
  readonly now: () => Date;
}

export function marketModePayloadHash(input: { symbol: string; mode: string; expectedMode: string; reason: string }): string {
  return payloadHash({
    actionType: MARKET_MODE_SET_ACTION,
    symbol: input.symbol,
    mode: input.mode,
    expectedMode: input.expectedMode,
    reason: input.reason,
  });
}

function auditIdFor(transitionId: string): string {
  const hex = createHash('sha256').update(`trade.market_mode.audit|${transitionId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

type Row = { id: string; symbol: string; kind: string; status: string };

export class MarketModeAdmin {
  constructor(private readonly deps: MarketModeDeps) {}

  private async market(sql: Queryable, symbol: string, lock = false): Promise<Row> {
    const [row] = lock
      ? await sql<
          Row[]
        >`SELECT id, symbol, kind::text AS kind, status::text AS status FROM trade.markets WHERE symbol = ${symbol} FOR UPDATE`
      : await sql<Row[]>`SELECT id, symbol, kind::text AS kind, status::text AS status FROM trade.markets WHERE symbol = ${symbol} LIMIT 1`;
    if (!row) throw new TradeOpsError('trade.market_not_found', `market ${symbol} not found`);
    return row;
  }

  private async latest(sql: Queryable, marketId: string): Promise<MarketTransitionRecord | null> {
    const [row] = await sql<Array<{ transition: unknown }>>`
      SELECT transition FROM trade.market_lifecycle_evidence
       WHERE market_id = ${marketId} AND evidence_kind = 'TRANSITION'
       ORDER BY observed_at DESC LIMIT 1`;
    if (!row) return null;
    const parsed = marketTransitionRecordSchema.safeParse(row.transition);
    if (!parsed.success) throw new TradeOpsError('trade.market_mode_recovery_required', 'the last lifecycle transition does not parse');
    if (parsed.data.outcome.outcome === 'PARTIAL' || parsed.data.outcome.outcome === 'OUTCOME_UNKNOWN') {
      throw new TradeOpsError(
        'trade.market_mode_recovery_required',
        `the last lifecycle transition is ${parsed.data.outcome.outcome}; it needs recovery evidence first`,
      );
    }
    return parsed.data;
  }

  private view(market: Row, last: MarketTransitionRecord | null): MarketModeView {
    return {
      symbol: market.symbol,
      marketId: market.id,
      listingStatus: market.status,
      mode: last?.resolvedState ?? 'OPEN',
      transitionId: last?.transitionId ?? null,
      effectiveAt: last?.effectiveAt ?? null,
    };
  }

  async get(principal: Principal, symbol: string): Promise<MarketModeView> {
    requireOperator(principal);
    const market = await this.market(this.deps.sql, symbol);
    return this.view(market, await this.latest(this.deps.sql, market.id));
  }

  async set(principal: Principal, input: MarketModeSetInput): Promise<MarketModeView> {
    requireOperatorWrite(principal);
    if (!(SETTABLE_MARKET_MODES as readonly string[]).includes(input.mode)) {
      throw new TradeOpsError('trade.market_mode_unsupported', `mode ${input.mode} is not set through this door`);
    }
    const reason = requireReason(input.reason);
    return this.deps.sql.begin(async (tx) => {
      const market = await this.market(tx, input.symbol, true);
      if (market.kind !== 'spot') {
        throw new TradeOpsError('trade.market_mode_unsupported', `${market.symbol} is a ${market.kind} market; this door sets spot modes`);
      }
      const idempotencyKey = `market-mode:${market.id}:${input.approvalId}`;
      const transitionId = lifecycleTransitionId(market.id, input.expectedMode, input.mode, idempotencyKey);
      const [done] = await tx<Array<{ transition: unknown }>>`
        SELECT transition FROM trade.market_lifecycle_evidence WHERE evidence_id = ${transitionId} LIMIT 1`;
      if (done) return this.view(market, marketTransitionRecordSchema.parse(done.transition));

      if (market.status !== 'active') {
        throw new TradeOpsError('trade.market_mode_listing_not_active', `${market.symbol} is ${market.status}; its listing state wins`);
      }
      const last = await this.latest(tx, market.id);
      const current = last?.resolvedState ?? 'OPEN';
      if (!(SETTABLE_MARKET_MODES as readonly string[]).includes(current)) {
        throw new TradeOpsError('trade.market_mode_not_settable', `${market.symbol} is ${current}; this door does not lift that state`);
      }
      if (current !== input.expectedMode) {
        throw new TradeOpsError('trade.market_mode_stale', `expected mode ${input.expectedMode}; the market is ${current}`);
      }
      if (current === input.mode) throw new TradeOpsError('trade.market_mode_unchanged', `the market is already ${current}`);
      const consumed = await consumeApproval(this.deps.approvals, {
        approvalId: input.approvalId,
        actionType: MARKET_MODE_SET_ACTION,
        targetId: `market-mode:${market.symbol}`,
        expectedVersion: last?.transitionId ?? 'none',
        payloadHash: marketModePayloadHash({ symbol: market.symbol, mode: input.mode, expectedMode: input.expectedMode, reason }),
        operationId: input.operationId,
      });
      const nowMs = this.deps.now().getTime();
      const afterMs = last ? Date.parse(last.requestedAt) + 1 : nowMs;
      const at = new Date(Math.max(nowMs, afterMs)).toISOString();
      const record: MarketTransitionRecord = {
        transitionId,
        idempotencyKey,
        marketId: market.id,
        expectedState: input.expectedMode as MarketLifecycleState,
        expectedRuleVersion: '1',
        requestedState: input.mode,
        resolvedState: input.mode,
        reasonCategory: input.mode === 'OPEN' ? 'NORMAL' : 'OPERATOR',
        reasonCode: MODE_REASON[input.mode],
        actorId: principal.userId,
        authorityRef: `approval:${input.approvalId}`,
        approvalRefs: [`approval:${input.approvalId}`, `approver:${consumed.approverId}`],
        requestedAt: at,
        effectiveAt: at,
        expiresAt: null,
        recoveryEvidenceRefs: [],
        outcome: { outcome: 'APPLIED', appliedTargets: [`market:${market.id}`], unresolvedTargets: [] },
      };
      const stored = await new SqlMarketLifecycleEvidenceStore(tx).appendTransition(record);
      await writeOperatorAudit(
        tx,
        {
          id: auditIdFor(transitionId),
          kind: 'market_mode',
          operatorId: principal.userId,
          accountId: null,
          objectId: market.id,
          approverId: consumed.approverId,
          reason,
          detail: { symbol: market.symbol, from: input.expectedMode, to: input.mode, transitionId },
        },
        new Date(at),
      );
      return this.view(market, stored);
    }) as Promise<MarketModeView>;
  }
}
