import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDetailedDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'custody_approval.quorum_unset': 'PRECONDITION_FAILED',
  'custody_approval.executor_unwired': 'PRECONDITION_FAILED',
  'custody_approval.conflict': 'CONFLICT',
  'custody_approval.not_found': 'NOT_FOUND',
  'custody_approval.not_pending': 'CONFLICT',
  'custody_approval.expired': 'CONFLICT',
  'custody_approval.hash_mismatch': 'CONFLICT',
  'custody_approval.initiator_cannot_decide': 'FORBIDDEN',
  'custody_approval.approver_not_registered': 'FORBIDDEN',
  'custody_approval.wrong_kind': 'BAD_REQUEST',
  'custody_approval.approver_unknown': 'NOT_FOUND',
  'custody_approval.list_limit_unset': 'BAD_REQUEST',
} as const satisfies Record<string, TRPCError['code']>;

export type CustodyApprovalErrorCode = keyof typeof KIND;
export class CustodyApprovalError extends PayDetailedDomainError<CustodyApprovalErrorCode> {}

export class CustodyTaskExecutionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'CustodyTaskExecutionError';
  }
}

export const custodyApprovalToTrpcError = mapPayDomainError(CustodyApprovalError, KIND);
