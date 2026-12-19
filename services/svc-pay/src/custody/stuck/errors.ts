import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'rail.crypto': 'SERVICE_UNAVAILABLE',
  'stuck.withdrawal_not_found': 'NOT_FOUND',
  'stuck.wallet_not_found': 'NOT_FOUND',
  'stuck.network_unknown': 'BAD_REQUEST',
  'stuck.already_linked': 'CONFLICT',
  'stuck.not_linked': 'PRECONDITION_FAILED',
  'stuck.not_in_flight': 'PRECONDITION_FAILED',
  'stuck.nonce_mismatch': 'CONFLICT',
  'stuck.threshold_unset': 'PRECONDITION_FAILED',
  'stuck.action_differs': 'CONFLICT',
  'stuck.action_not_found': 'NOT_FOUND',
  'stuck.replacer_refused': 'PRECONDITION_FAILED',
  'stuck.outcome_unknown': 'SERVICE_UNAVAILABLE',
  'stuck.cancel_unwired': 'SERVICE_UNAVAILABLE',
  'stuck.cancel_refused': 'PRECONDITION_FAILED',
  'stuck.reverse_evidence_mismatch': 'BAD_REQUEST',
  'stuck.reverse_needs_drop': 'PRECONDITION_FAILED',
  'stuck.reverse_exists': 'CONFLICT',
  'stuck.reverse_stale': 'PRECONDITION_FAILED',
  'stuck.reverse_original_mined': 'PRECONDITION_FAILED',
  'stuck.reverse_not_found': 'NOT_FOUND',
  'stuck.second_approver_required': 'FORBIDDEN',
  'stuck.reverse_not_approved': 'PRECONDITION_FAILED',
  'stuck.reverse_unwired': 'SERVICE_UNAVAILABLE',
  'stuck.reverse_failed': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, TRPCError['code']>;

export type CustodyStuckErrorCode = keyof typeof KIND;
export class CustodyStuckError extends PayDomainError<CustodyStuckErrorCode> {}
export const custodyStuckToTrpcError = mapPayDomainError(CustodyStuckError, KIND);
