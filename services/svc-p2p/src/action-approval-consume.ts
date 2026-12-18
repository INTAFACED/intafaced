import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import {
  ActionApprovalConsumeError,
  actionPayloadHash,
  createIdentityApprovalClient as createSharedIdentityApprovalClient,
  readApprovalIds,
  stubApprovalConsumer,
  unwiredApprovalConsumer as sharedUnwiredApprovalConsumer,
  type ActionApprovalConsumer,
} from '@intafaced/contracts/action-approval-client';

export { ActionApprovalConsumeError, stubApprovalConsumer, readApprovalIds };
export type { ActionApprovalConsumer };

export const p2pActionPayloadHash = actionPayloadHash;

export const unwiredApprovalConsumer = (): ActionApprovalConsumer =>
  sharedUnwiredApprovalConsumer('IDENTITY_URL is unpublished; operator mutate does not invent a second person');

export function createIdentityApprovalClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ActionApprovalConsumer {
  return createSharedIdentityApprovalClient({
    s2s,
    service: 'svc-p2p',
    baseUrl,
    internalSecret,
    fail: (message, code) => new ActionApprovalConsumeError(message, code),
  });
}

const DISPUTE_RESOLVE_ACTION = 'p2p.dispute_resolve';

export function disputeResolvePayloadHash(input: { disputeId: string; winner: 'buyer' | 'seller'; note: string }): string {
  return p2pActionPayloadHash(DISPUTE_RESOLVE_ACTION, {
    disputeId: input.disputeId,
    winner: input.winner,
    note: input.note,
  });
}

export interface DisputeResolveApproval {
  readonly approvalId: string;
  readonly operationId: string;
  readonly disputeId: string;
  readonly winner: 'buyer' | 'seller';
  readonly note: string;
}

export async function consumeDisputeResolveApproval(
  approvals: ActionApprovalConsumer,
  input: DisputeResolveApproval,
): Promise<{ approverId: string; requesterId: string }> {
  const hash = disputeResolvePayloadHash(input);
  const consumed = await approvals.consume({
    approvalId: input.approvalId,
    operationId: input.operationId,
    payloadHash: hash,
    targetService: 'svc-p2p',
    targetId: input.disputeId,
    expectedVersion: '1',
  });
  if (consumed.actionType !== DISPUTE_RESOLVE_ACTION) {
    throw new ActionApprovalConsumeError('approval is not p2p.dispute_resolve for this dispute', 'action_approval.consume_failed');
  }
  if (consumed.targetId !== input.disputeId || consumed.payloadHash !== hash) {
    throw new ActionApprovalConsumeError('payload hash does not match the approved action', 'action_approval.consume_failed');
  }
  const approverId = consumed.approverId?.trim() ?? '';
  const requesterId = consumed.requesterId.trim();
  if (!approverId || approverId.toLowerCase() === requesterId.toLowerCase()) {
    throw new ActionApprovalConsumeError(
      'consumed approval has no distinct approver; the requester does not confirm the ruling',
      'action_approval.consume_failed',
    );
  }
  return { approverId, requesterId };
}
