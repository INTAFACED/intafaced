import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../namespaces/trpc-domain-error.js';

const KIND = {
  'wallet.travel_rule_undecided': 'PRECONDITION_FAILED',
  'travel_rule.wait_limit_unset': 'PRECONDITION_FAILED',
  'travel_rule.cipher_unwired': 'SERVICE_UNAVAILABLE',
  'travel_rule.key_unknown': 'PRECONDITION_FAILED',
  'travel_rule.withdrawal_not_found': 'NOT_FOUND',
  'travel_rule.transfer_not_found': 'NOT_FOUND',
  'travel_rule.transfer_differs': 'CONFLICT',
  'travel_rule.transition_refused': 'CONFLICT',
  'travel_rule.operator_cannot_bypass': 'FORBIDDEN',
  'travel_rule.message_missing': 'PRECONDITION_FAILED',
  'travel_rule.fields_missing': 'PRECONDITION_FAILED',
  'travel_rule.not_accepted': 'PRECONDITION_FAILED',
  'travel_rule.record_missing': 'PRECONDITION_FAILED',
  'vendor.travelrule': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, TRPCError['code']>;

export type TravelRuleErrorCode = keyof typeof KIND;
export class TravelRuleError extends PayDomainError<TravelRuleErrorCode> {}
export const travelRuleToTrpcError = mapPayDomainError(TravelRuleError, KIND);
