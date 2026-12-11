import { REASON_MAX, REASON_MIN } from '@/lib/approval-fields';
import { isRecord } from '@intafaced/contracts/guards';

export interface EscalateRequest {
  readonly action: 'p2p.dispute.escalate';
  readonly disputeId: string;
  readonly reason: string;
  readonly clientRequestId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^[A-Za-z0-9_-]{8,128}$/;

export function readDirectRequest(raw: unknown): EscalateRequest | null {
  if (!isRecord(raw) || Object.keys(raw).sort().join(',') !== 'action,clientRequestId,disputeId,reason') return null;
  if (raw.action !== 'p2p.dispute.escalate') return null;
  if (typeof raw.disputeId !== 'string' || !UUID.test(raw.disputeId)) return null;
  if (typeof raw.clientRequestId !== 'string' || !KEY.test(raw.clientRequestId)) return null;
  if (typeof raw.reason !== 'string') return null;
  const reason = raw.reason.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return null;
  return { action: 'p2p.dispute.escalate', disputeId: raw.disputeId, reason, clientRequestId: raw.clientRequestId };
}

export function describeDirect(request: EscalateRequest): string {
  return `Escalate dispute ${request.disputeId}: it is marked escalated and its trade deadline is re-armed the way the timeout sweep does. No money moves, and the dispute’s own deadline does not change.`;
}

export function newRequestKey(random: () => string = () => crypto.randomUUID()): string {
  return `console-${random()}`;
}
