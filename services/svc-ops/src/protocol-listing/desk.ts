import type { ListingState, ProtocolOpsAction, ProtocolOpsActionResult } from '@intafaced/contracts';
import { marketTargetId, poolTargetId, protocolOpsIdempotencyKey, PROTOCOL_OPS_TARGET_SERVICE } from '@intafaced/contracts/protocol-ops';
import { OPS_PROTOCOL_REASON_CODE_UNKNOWN, OPS_PROTOCOL_REASON_CODES_UNSET, OpsError } from '../codes.js';
import { createHash } from 'node:crypto';
import { consumeFounderApproval, type ApprovalConsumer } from '../operator-desks.js';
import type { ListingDecision, ListingDecisionDraft, ListingKind, ListingStore } from './store.js';

export interface ListingDeskDeps {
  readonly store: ListingStore;
  readonly approvals: ApprovalConsumer | undefined;
  readonly reasonCodes: () => Promise<readonly string[]>;
  readonly now: () => string;
}

interface Move {
  readonly action: ProtocolOpsAction;
  readonly kind: ListingKind;
  readonly to: Exclude<ListingState, 'applying'>;
}
const MOVES: Record<ProtocolOpsAction, Move> = {
  'protocol.pool.hide': { action: 'protocol.pool.hide', kind: 'pool', to: 'hidden' },
  'protocol.pool.restore': { action: 'protocol.pool.restore', kind: 'pool', to: 'visible' },
  'protocol.market.delist': { action: 'protocol.market.delist', kind: 'market', to: 'hidden' },
  'protocol.market.restore': { action: 'protocol.market.restore', kind: 'market', to: 'visible' },
};

export class ProtocolListingDesk {
  constructor(private readonly deps: ListingDeskDeps) {}

  hidePool(
    requesterId: string,
    input: { chainId: number; poolAddress: string; reasonCode: string; reason: string; approvalId: string; operationId: string },
  ) {
    return this.apply(MOVES['protocol.pool.hide'], poolTargetId(input.chainId, input.poolAddress), requesterId, input);
  }
  restorePool(requesterId: string, input: { chainId: number; poolAddress: string; approvalId: string; operationId: string }) {
    return this.apply(MOVES['protocol.pool.restore'], poolTargetId(input.chainId, input.poolAddress), requesterId, input);
  }
  delistMarket(
    requesterId: string,
    input: { symbol: string; reasonCode: string; reason: string; approvalId: string; operationId: string },
  ) {
    return this.apply(MOVES['protocol.market.delist'], marketTargetId(input.symbol), requesterId, input);
  }
  restoreMarket(requesterId: string, input: { symbol: string; approvalId: string; operationId: string }) {
    return this.apply(MOVES['protocol.market.restore'], marketTargetId(input.symbol), requesterId, input);
  }

  private async apply(
    move: Move,
    targetId: string,
    requesterId: string,
    input: { approvalId: string; operationId: string; reasonCode?: string; reason?: string },
  ): Promise<ProtocolOpsActionResult> {
    const needsReason = move.to === 'hidden';
    if (needsReason) {
      const codes = await this.deps.reasonCodes();
      if (codes.length === 0) {
        throw new OpsError(OPS_PROTOCOL_REASON_CODES_UNSET, 'there is no reason code to hide a listing under.');
      }
      if (!input.reasonCode || !codes.includes(input.reasonCode)) {
        throw new OpsError(OPS_PROTOCOL_REASON_CODE_UNKNOWN, `"${input.reasonCode ?? ''}" is not a reason code in force.`);
      }
    }
    const key = protocolOpsIdempotencyKey(move.action, targetId, input.approvalId.trim());
    const stored = await this.deps.store.decision(key);
    if (stored) return resultOf(stored);

    const fields: Record<string, string> = { targetId };
    if (needsReason) Object.assign(fields, { reasonCode: input.reasonCode ?? '', reason: input.reason ?? '' });
    const consumed = await consumeFounderApproval(this.deps.approvals, {
      approvalId: input.approvalId,
      operationId: input.operationId,
      requestId: `listing:${createHash('sha256').update(key).digest('hex')}`,
      actionType: move.action,
      targetService: PROTOCOL_OPS_TARGET_SERVICE,
      targetId,
      fields,
      requesterId,
    });

    const draft: ListingDecisionDraft = {
      idempotencyKey: key,
      action: move.action,
      kind: move.kind,
      targetId,
      state: move.to,
      reasonCode: needsReason ? (input.reasonCode ?? null) : null,
      reason: needsReason ? (input.reason ?? null) : null,
      approvalId: consumed.approvalId,
      requesterId: consumed.requesterId,
      approverId: consumed.approverId ?? '',
      policyVersion: consumed.policyVersion,
    };
    return resultOf(await this.deps.store.record(draft, this.deps.now()));
  }
}

function resultOf(decision: ListingDecision): ProtocolOpsActionResult {
  return {
    action: decision.action,
    targetId: decision.targetId,
    state: decision.state,
    outcome: decision.outcome,
    note: decision.note,
    idempotencyKey: decision.idempotencyKey,
  };
}
