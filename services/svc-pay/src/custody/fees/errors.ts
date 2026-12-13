import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'custody_fees.network_unknown': 'BAD_REQUEST',
  'custody_fees.not_configured': 'NOT_FOUND',
  'custody_fees.estimator_unwired': 'PRECONDITION_FAILED',
  'custody_fees.estimate_failed': 'PRECONDITION_FAILED',
  'custody_fees.cap_unset': 'PRECONDITION_FAILED',
  'custody_fees.unit_mismatch': 'PRECONDITION_FAILED',
  'custody_fees.fee_above_cap': 'PRECONDITION_FAILED',
  'custody_fees.refuel_differs': 'CONFLICT',
} as const satisfies Record<string, TRPCError['code']>;

export type CustodyFeesErrorCode = keyof typeof KIND;
export class CustodyFeesError extends PayDomainError<CustodyFeesErrorCode> {}
export const custodyFeesToTrpcError = mapPayDomainError(CustodyFeesError, KIND);
