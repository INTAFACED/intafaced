import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'custody_tx.not_found': 'NOT_FOUND',
  'custody_tx.timeout_state_unknown': 'BAD_REQUEST',
  'custody_tx.cursor_invalid': 'BAD_REQUEST',
  'confirmation.network_unknown': 'BAD_REQUEST',
  'confirmation.default_unset': 'PRECONDITION_FAILED',
  'confirmation.zero_needs_own_wallets': 'PRECONDITION_FAILED',
  'confirmation.expiry_required': 'BAD_REQUEST',
  'confirmation.expiry_in_past': 'BAD_REQUEST',
  'confirmation.request_not_found': 'NOT_FOUND',
  'confirmation.second_approver_required': 'FORBIDDEN',
  'confirmation.request_expired': 'PRECONDITION_FAILED',
  'confirmation.not_approved': 'PRECONDITION_FAILED',
} as const satisfies Record<string, TRPCError['code']>;

export type CustodyTxErrorCode = keyof typeof KIND;
export class CustodyTxError extends PayDomainError<CustodyTxErrorCode> {}
export const custodyTxToTrpcError = mapPayDomainError(CustodyTxError, KIND);
