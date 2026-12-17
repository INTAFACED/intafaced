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

export const marketActionPayloadHash = actionPayloadHash;

export const unwiredApprovalConsumer = (): ActionApprovalConsumer =>
  sharedUnwiredApprovalConsumer('IDENTITY_URL is unpublished; vendor vet does not invent a second person');

export function createIdentityApprovalClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ActionApprovalConsumer {
  return createSharedIdentityApprovalClient({
    s2s,
    service: 'svc-market',
    baseUrl,
    internalSecret,
    fail: (message, code) => new ActionApprovalConsumeError(message, code),
  });
}
