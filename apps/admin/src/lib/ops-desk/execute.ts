import 'server-only';
import {
  explainRefusal,
  failureRefusal,
  founderRecordCall,
  type DeskRequest,
  type ExecuteFn,
  type ExecuteReply,
  type FounderCallContext,
  founderRecordRead,
} from '@/lib/desk';
import { isRecord } from '@intafaced/contracts/guards';
import { P2P_DISPUTES_RESOLVE } from '@intafaced/contracts/p2p-disputes-procedures';
import { BANK_OPS_SET_CARD_STATUS } from '@intafaced/contracts/bank-ops-procedures';

interface CardStatusAnswer {
  readonly cardId: string;
  readonly status: string;
  readonly frozenBy: string | null;
}

export function readCardStatusAnswer(raw: unknown): CardStatusAnswer | null {
  if (!isRecord(raw) || typeof raw.cardId !== 'string' || typeof raw.status !== 'string') return null;
  if (!(raw.frozenBy === null || typeof raw.frozenBy === 'string')) return null;
  return { cardId: raw.cardId, status: raw.status, frozenBy: raw.frozenBy };
}

const WRONG_STATE: ExecuteReply = {
  ok: false,
  refusal: explainRefusal('admin.ops_invalid_response', 502, true),
};

export function opsExecute(ctx: FounderCallContext): ExecuteFn {
  return async (request: DeskRequest, ids: { approvalId: string; operationId: string }): Promise<ExecuteReply> => {
    if (request.kind === 'bank.card.status') {
      const result = await founderRecordRead(
        ctx,
        BANK_OPS_SET_CARD_STATUS,
        { cardId: request.cardId, status: request.status, reason: request.reason, ...ids, clientRequestId: ids.operationId },
        readCardStatusAnswer,
      );
      if (result.kind !== 'ok') return failureRefusal('svc-bank', 'bank', result);
      const a = result.data;
      if (a.cardId !== request.cardId || a.status !== request.status) return WRONG_STATE;
      return {
        ok: true,
        detail: `svc-bank answered and its returned card is ${a.status}${a.frozenBy === 'operator' ? ', frozen by an operator' : ''}.`,
      };
    }
    if (request.kind === 'p2p.dispute.resolve') {
      const result = await founderRecordCall(ctx, P2P_DISPUTES_RESOLVE, {
        tradeId: request.tradeId,
        resolution: request.resolution,
        notes: request.reason,
        ...ids,
      });
      if (result.kind !== 'ok') return failureRefusal('svc-p2p', 'p2p', result);
      const a = result.data;
      if (a.id !== request.tradeId || a.escrowKind !== 'contract' || a.status !== 'disputed') return WRONG_STATE;
      return {
        ok: true,
        detail: `svc-p2p recorded the ruling: the coins go ${request.resolution === 'release' ? 'to the buyer' : 'back to the seller'}. They have not moved yet: two support judges now sign it, each with their own wallet.`,
      };
    }
    return { ok: false, refusal: explainRefusal('admin.request_invalid', 400, false) };
  };
}
