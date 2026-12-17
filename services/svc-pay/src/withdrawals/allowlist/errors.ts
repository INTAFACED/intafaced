import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDetailedDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'pay.destination_not_allowlisted': 'FORBIDDEN',
  'allowlist.quorum_unset': 'PRECONDITION_FAILED',
  'allowlist.conflict': 'CONFLICT',
  'allowlist.not_found': 'NOT_FOUND',
  'allowlist.not_waiting': 'CONFLICT',
  'allowlist.hash_mismatch': 'CONFLICT',
  'allowlist.requester_cannot_approve': 'FORBIDDEN',
  'allowlist.approver_not_eligible': 'FORBIDDEN',
  'allowlist.eligibility_unavailable': 'SERVICE_UNAVAILABLE',
  'allowlist.eligibility_unwired': 'PRECONDITION_FAILED',
  'allowlist.address_invalid': 'BAD_REQUEST',
  'allowlist.address_listed': 'CONFLICT',
  'allowlist.label_taken': 'CONFLICT',
  'allowlist.entry_not_found': 'NOT_FOUND',
  'allowlist.entry_not_removable': 'CONFLICT',
  'allowlist.mode_already_off': 'CONFLICT',
  'allowlist.mode_already_on': 'CONFLICT',
  'allowlist.policy_unchanged': 'CONFLICT',
  'allowlist.list_limit_unset': 'BAD_REQUEST',
} as const satisfies Record<string, TRPCError['code']>;

export type AllowlistErrorCode = keyof typeof KIND;
export class AllowlistError extends PayDetailedDomainError<AllowlistErrorCode> {}
export const allowlistToTrpcError = mapPayDomainError(AllowlistError, KIND);
