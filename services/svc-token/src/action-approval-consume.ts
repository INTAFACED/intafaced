import type { ActionApproval, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import {
  ActionApprovalConsumeError,
  actionPayloadHash,
  assertFounderAudienceAttestation,
  createIdentityApprovalClient as createSharedIdentityApprovalClient,
  readApprovalIds,
  stubApprovalConsumer as sharedStubApprovalConsumer,
  unwiredApprovalConsumer as sharedUnwiredApprovalConsumer,
  type ActionApprovalConsumer,
} from '@intafaced/contracts/action-approval-client';

export { ActionApprovalConsumeError, assertFounderAudienceAttestation };
export type { ActionApprovalConsumer };

export const unwiredApprovalConsumer = (): ActionApprovalConsumer =>
  sharedUnwiredApprovalConsumer('IDENTITY_URL is unpublished; operator treasury mutate does not invent a second person');

export const stubApprovalConsumer = (approverId: string): ActionApprovalConsumer =>
  sharedStubApprovalConsumer(approverId, { founders: true });

export function createIdentityApprovalClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ActionApprovalConsumer {
  return createSharedIdentityApprovalClient({
    s2s,
    service: 'svc-token',
    baseUrl,
    internalSecret,
    fail: (message, code) => new ActionApprovalConsumeError(message, code),
  });
}

export async function consumeTokenApproval(
  approvals: ActionApprovalConsumer,
  cmd: { readonly approvalId?: string | null; readonly operationId?: string | null },
  actionType: string,
  fields: Record<string, string>,
  expectedVersion: string,
): Promise<ActionApproval> {
  const ids = readApprovalIds(cmd);
  const consumed = await approvals.consume({
    approvalId: ids.approvalId,
    operationId: ids.operationId,
    payloadHash: actionPayloadHash(actionType, fields),
    targetService: 'svc-token',
    targetId: actionType,
    expectedVersion,
  });
  assertFounderAudienceAttestation(consumed, { actionType, targetService: 'svc-token', targetId: actionType });
  return consumed;
}
