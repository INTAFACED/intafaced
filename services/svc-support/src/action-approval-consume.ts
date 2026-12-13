import { TRPCError } from '@trpc/server';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import {
  ActionApprovalConsumeError,
  actionPayloadHash,
  createIdentityApprovalClient as createSharedIdentityApprovalClient,
  readApprovalIds,
  unwiredApprovalConsumer as sharedUnwiredApprovalConsumer,
  type ActionApprovalConsumer,
} from '@intafaced/contracts/action-approval-client';

export { ActionApprovalConsumeError };
export type { ActionApprovalConsumer };

export const supportActionPayloadHash = actionPayloadHash;

export const unwiredApprovalConsumer = (): ActionApprovalConsumer =>
  sharedUnwiredApprovalConsumer('IDENTITY_URL is unpublished; support settings do not invent a second person');

export function createIdentityApprovalClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ActionApprovalConsumer {
  return createSharedIdentityApprovalClient({
    s2s,
    service: 'svc-support',
    baseUrl,
    internalSecret,
    fail: (message, code) => new ActionApprovalConsumeError(message, code),
  });
}

export interface ConsumedSupportApproval {
  readonly approvedBy: string;
  readonly approvalId: string;
}

export async function consumeSupportApproval(
  approvals: ActionApprovalConsumer,
  opts: {
    readonly input: { readonly approvalId?: string | null; readonly operationId?: string | null };
    readonly actionType: string;
    readonly payloadHash: string;
    readonly requestId: string;
    readonly actorId: string;
  },
): Promise<ConsumedSupportApproval> {
  try {
    const ids = readApprovalIds(opts.input);
    const consumed = await approvals.consume({
      approvalId: ids.approvalId,
      operationId: ids.operationId,
      payloadHash: opts.payloadHash,
      targetService: 'svc-support',
      targetId: opts.actionType,
      expectedVersion: '1',
      requestId: opts.requestId,
      consumerPrincipalId: opts.actorId,
    });
    if (
      consumed.targetService !== 'svc-support' ||
      consumed.targetId !== opts.actionType ||
      consumed.payloadHash !== opts.payloadHash ||
      consumed.approvalId !== ids.approvalId ||
      consumed.status !== 'CONSUMED'
    ) {
      throw new ActionApprovalConsumeError('the approval is for a different action', 'action_approval.consume_failed');
    }
    if (!consumed.approverId || consumed.approverId === opts.actorId) {
      throw new ActionApprovalConsumeError('a second person must approve; self-approval is refused', 'action_approval.consume_failed');
    }
    return { approvedBy: consumed.approverId, approvalId: ids.approvalId };
  } catch (err) {
    if (err instanceof ActionApprovalConsumeError) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: `${err.message} [${err.code}]`, cause: err });
    }
    throw err;
  }
}
