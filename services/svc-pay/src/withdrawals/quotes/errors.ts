import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'pay.fee_unset': 'PRECONDITION_FAILED',
  'withdrawal_quote.policy_unset': 'PRECONDITION_FAILED',
  'withdrawal_quote.fee_source_unwired': 'PRECONDITION_FAILED',
  'withdrawal_quote.network_unknown': 'BAD_REQUEST',
  'withdrawal_quote.network_disabled': 'PRECONDITION_FAILED',
  'withdrawal_quote.asset_not_on_network': 'BAD_REQUEST',
  'withdrawal_quote.below_minimum': 'BAD_REQUEST',
  'withdrawal_quote.above_maximum': 'BAD_REQUEST',
  'withdrawal_quote.off_step': 'BAD_REQUEST',
  'withdrawal_quote.tag_required': 'PRECONDITION_FAILED',
  'withdrawal_quote.amount_invalid': 'BAD_REQUEST',
  'withdrawal_quote.fee_exceeds_amount': 'BAD_REQUEST',
  'withdrawal_quote.quote_differs': 'CONFLICT',
  'withdrawal_quote.not_found': 'NOT_FOUND',
  'withdrawal_quote.expired': 'PRECONDITION_FAILED',
  'withdrawal_quote.already_used': 'CONFLICT',
  'withdrawal_quote.client_ref_taken': 'CONFLICT',
  'withdrawal_quote.unwired': 'SERVICE_UNAVAILABLE',
  'withdrawal_quote.required': 'BAD_REQUEST',
  'withdrawal_quote.terms_differ': 'CONFLICT',
  'withdrawal_quote.fee_mode_unsupported': 'PRECONDITION_FAILED',
} as const satisfies Record<string, TRPCError['code']>;

export type WithdrawalQuoteErrorCode = keyof typeof KIND;
export class WithdrawalQuoteError extends PayDomainError<WithdrawalQuoteErrorCode> {}
export const withdrawalQuoteToTrpcError = mapPayDomainError(WithdrawalQuoteError, KIND);
