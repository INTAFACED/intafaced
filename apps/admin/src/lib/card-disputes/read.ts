import 'server-only';
import { type FounderCallContext, partFrom, type Part, founderRecordRead } from '@/lib/desk';
import { parseCase, parseQueuePage, refusalWords, type DisputeCase, type DisputeState, type DisputeSummary } from './model';
import { BANK_OPS_CARD_DISPUTES, BANK_OPS_CARD_DISPUTE } from '@intafaced/contracts/bank-ops-procedures';

const labels = {
  service: 'svc-bank',
  forbiddenMessage: 'svc-bank did not accept this founder session for card disputes. Reading needs admin:read.',
  refusedMessage: refusalWords,
} as const;

export async function readDisputeQueue(
  ctx: FounderCallContext,
  state: DisputeState | null,
): Promise<{ asOf: string; queue: Part<{ rows: DisputeSummary[]; more: boolean }> }> {
  const result = await founderRecordRead(ctx, BANK_OPS_CARD_DISPUTES, state ? { state } : {}, parseQueuePage, {
    sendEmptyInput: true,
  });
  return { asOf: new Date().toISOString(), queue: partFrom(result, (d) => d, labels) };
}

export async function readDisputeCase(ctx: FounderCallContext, disputeId: string): Promise<{ asOf: string; dispute: Part<DisputeCase> }> {
  const result = await founderRecordRead(ctx, BANK_OPS_CARD_DISPUTE, { disputeId }, parseCase);
  return { asOf: new Date().toISOString(), dispute: partFrom(result, (d) => d, labels) };
}
