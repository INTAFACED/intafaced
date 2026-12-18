import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDetailedDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'withdrawal_approval.policy_unset': 'PRECONDITION_FAILED',
  'withdrawal_approval.not_required': 'PRECONDITION_FAILED',
  'withdrawal_approval.required': 'PRECONDITION_FAILED',
  'withdrawal_approval.conflict': 'CONFLICT',
  'withdrawal_approval.not_found': 'NOT_FOUND',
  'withdrawal_approval.not_pending': 'CONFLICT',
  'withdrawal_approval.expired': 'CONFLICT',
  'withdrawal_approval.initiator_cannot_approve': 'FORBIDDEN',
  'withdrawal_approval.approver_not_eligible': 'FORBIDDEN',
  'withdrawal_approval.eligibility_unavailable': 'SERVICE_UNAVAILABLE',
  'withdrawal_approval.eligibility_unwired': 'PRECONDITION_FAILED',
  'withdrawal_approval.list_limit_unset': 'BAD_REQUEST',
  'withdrawal_approval.amount_invalid': 'BAD_REQUEST',
  'withdrawal_approval.insufficient_funds': 'PRECONDITION_FAILED',
} as const satisfies Record<string, TRPCError['code']>;

export type WithdrawalApprovalErrorCode = keyof typeof KIND;
export class WithdrawalApprovalError extends PayDetailedDomainError<WithdrawalApprovalErrorCode> {}
export const withdrawalApprovalToTrpcError = mapPayDomainError(WithdrawalApprovalError, KIND);
