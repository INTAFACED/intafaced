import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'withdrawal_return.withdrawal_not_found': 'NOT_FOUND',
  'withdrawal_return.not_sent': 'CONFLICT',
  'withdrawal_return.amount_invalid': 'BAD_REQUEST',
  'withdrawal_return.amount_exceeds_withdrawal': 'BAD_REQUEST',
  'withdrawal_return.already_recorded': 'CONFLICT',
  'withdrawal_return.ref_differs': 'CONFLICT',
  'withdrawal_return.not_found': 'NOT_FOUND',
  'withdrawal_return.same_founder': 'FORBIDDEN',
  'withdrawal_return.internal_settlement': 'CONFLICT',
  'withdrawal_return.ledger_refused': 'CONFLICT',
  'withdrawal_return.ledger_outcome_unknown': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, TRPCError['code']>;

export type WithdrawalReturnErrorCode = keyof typeof KIND;
export class WithdrawalReturnError extends PayDomainError<WithdrawalReturnErrorCode> {}
export const withdrawalReturnToTrpcError = mapPayDomainError(WithdrawalReturnError, KIND);
