import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'rail.crypto': 'SERVICE_UNAVAILABLE',
  'utxo.wallet_not_found': 'NOT_FOUND',
  'utxo.wallet_has_no_address': 'PRECONDITION_FAILED',
  'utxo.not_found': 'NOT_FOUND',
  'utxo.not_labellable': 'CONFLICT',
  'utxo.network_unknown': 'BAD_REQUEST',
  'utxo.triggers_unset': 'PRECONDITION_FAILED',
  'utxo.confirmations_unset': 'PRECONDITION_FAILED',
  'utxo.not_due': 'PRECONDITION_FAILED',
  'utxo.nothing_to_consolidate': 'PRECONDITION_FAILED',
  'utxo.intent_differs': 'CONFLICT',
  'utxo.outcome_unknown': 'SERVICE_UNAVAILABLE',
  'utxo.node_failed': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, TRPCError['code']>;

export type CustodyUtxoErrorCode = keyof typeof KIND;
export class CustodyUtxoError extends PayDomainError<CustodyUtxoErrorCode> {}
export const custodyUtxoToTrpcError = mapPayDomainError(CustodyUtxoError, KIND);
