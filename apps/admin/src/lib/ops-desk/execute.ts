import 'server-only';
import {
  edgeCall,
  explainRefusal,
  failureRefusal,
  founderRecordCall,
  type DeskRequest,
  type ExecuteFn,
  type ExecuteReply,
  type FounderCallContext,
  founderRecordRead,
} from '@/lib/desk';
import { treasuryWriteTransport } from '@/lib/ledger';
import { normaliseCostAmount } from '@/lib/venue-economics';
import { isRecord } from '@intafaced/contracts/guards';
import { P2P_DISPUTES_RESOLVE } from '@intafaced/contracts/p2p-disputes-procedures';
import { OPS_CAPITAL_SET_THRESHOLD } from '@intafaced/contracts/ops-capital-procedures';
import { OPS_RECORD_VENUE_COST } from '@intafaced/contracts/ops-record-venue-cost-procedures';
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

interface CardFundingAnswer {
  readonly kind: string;
  readonly amount: string;
  readonly threshold: string | null;
  readonly partnerRef: string;
}

function canonicalDecimal(d: string): string {
  const [whole = '', frac = ''] = d.split('.');
  const f = frac.replace(/0+$/, '');
  return `${whole.replace(/^0+(?=\d)/, '')}${f ? `.${f}` : ''}`;
}

function readCardFundingAnswer(raw: unknown): CardFundingAnswer | null {
  if (!isRecord(raw) || typeof raw.kind !== 'string' || typeof raw.amount !== 'string' || typeof raw.partnerRef !== 'string') return null;
  if (!(raw.threshold === null || typeof raw.threshold === 'string')) return null;
  return { kind: raw.kind, amount: raw.amount, threshold: raw.threshold, partnerRef: raw.partnerRef };
}

interface VenueCostAnswer {
  readonly key: string;
  readonly period: string;
  readonly category: string;
  readonly amount: string;
  readonly asset: string;
  readonly version: number;
}

function readVenueCostAnswer(raw: unknown): VenueCostAnswer | null {
  if (!isRecord(raw)) return null;
  const { key, period, category, amount, asset, version } = raw;
  return typeof key === 'string' &&
    typeof period === 'string' &&
    typeof category === 'string' &&
    typeof amount === 'string' &&
    typeof asset === 'string' &&
    typeof version === 'number'
    ? { key, period, category, amount, asset, version }
    : null;
}

interface CapitalThresholdAnswer {
  readonly assetId: string;
  readonly minimum: string;
  readonly contact: string;
  readonly version: number;
}

function readCapitalThresholdAnswer(raw: unknown): CapitalThresholdAnswer | null {
  if (!isRecord(raw)) return null;
  const { assetId, minimum, contact, version } = raw;
  return typeof assetId === 'string' && typeof minimum === 'string' && typeof contact === 'string' && typeof version === 'number'
    ? { assetId, minimum, contact, version }
    : null;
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
    if (request.kind === 'bank.card.funding') {
      const transport = treasuryWriteTransport(ctx.session.userId);
      if ('blocked' in transport) return { ok: false, refusal: transport.blocked.refusal };
      const result = await edgeCall(
        transport,
        'bank',
        'ops.requestCardProgrammeFunding',
        'POST',
        {
          kind: request.fundingKind,
          amount: request.amount,
          threshold: request.threshold === '' ? null : request.threshold,
          reason: request.reason,
          ...ids,
          clientRequestId: ids.operationId,
        },
        readCardFundingAnswer,
      );
      if (result.kind !== 'ok') return failureRefusal('svc-bank', 'bank', result);
      const a = result.data;
      const wantThreshold = request.threshold === '' ? null : canonicalDecimal(request.threshold);
      const gotThreshold = a.threshold === null ? null : canonicalDecimal(a.threshold);
      if (a.kind !== request.fundingKind || canonicalDecimal(a.amount) !== canonicalDecimal(request.amount)) return WRONG_STATE;
      if (wantThreshold !== gotThreshold || a.partnerRef === '') return WRONG_STATE;
      return { ok: true, detail: `svc-bank answered: the card partner took the instruction, reference ${a.partnerRef}.` };
    }
    if (request.kind === 'ops.capital.threshold.set') {
      const result = await founderRecordRead(
        ctx,
        OPS_CAPITAL_SET_THRESHOLD,
        {
          assetId: request.assetId,
          minimum: request.minimum,
          contact: request.contact,
          reason: request.reason,
          idempotencyKey: `capital-threshold-approval:${ids.approvalId}`,
          ...ids,
        },
        readCapitalThresholdAnswer,
      );
      if (result.kind !== 'ok') return failureRefusal('svc-ops', 'ops', result);
      const a = result.data;
      if (a.assetId !== request.assetId || a.contact !== request.contact || (request.minimum === '') !== (a.minimum === ''))
        return WRONG_STATE;
      return {
        ok: true,
        detail:
          a.minimum === ''
            ? `svc-ops answered: the ${a.assetId} threshold is cleared (version ${a.version}); it is not monitored.`
            : `svc-ops answered: the ${a.assetId} minimum buffer is ${a.minimum} (version ${a.version}), escalated to ${a.contact}.`,
      };
    }
    if (request.kind === 'ops.venue_cost.record') {
      const amount = normaliseCostAmount(request.amount);
      const result = await founderRecordRead(
        ctx,
        OPS_RECORD_VENUE_COST,
        {
          period: request.period,
          category: request.category,
          amount,
          asset: request.asset,
          sourceNote: request.reason,
          idempotencyKey: `venue-cost-approval:${ids.approvalId}`,
          ...ids,
        },
        readVenueCostAnswer,
      );
      if (result.kind !== 'ok') return failureRefusal('svc-ops', 'ops', result);
      const a = result.data;
      if (a.period !== request.period || a.category !== request.category || a.amount !== amount || a.asset !== request.asset)
        return WRONG_STATE;
      return {
        ok: true,
        detail: `svc-ops answered and stored version ${a.version} of ${request.category.replace(/_/g, ' ')} for ${a.period}.`,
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
