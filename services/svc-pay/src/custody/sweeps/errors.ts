import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'custody_sweep.policy_unset': 'PRECONDITION_FAILED',
  'custody_sweep.policy_invalid': 'BAD_REQUEST',
  'custody_sweep.deposit_not_found': 'NOT_FOUND',
  'custody_sweep.deposit_not_credited': 'PRECONDITION_FAILED',
  'custody_sweep.sweep_not_found': 'NOT_FOUND',
  'custody_sweep.in_flight': 'CONFLICT',
  'custody_sweep.sweep_final': 'CONFLICT',
  'custody_sweep.policy_changed': 'CONFLICT',
  'custody_sweep.stale_ttl_unset': 'PRECONDITION_FAILED',
  'rail.crypto': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, TRPCError['code']>;

export type CustodySweepErrorCode = keyof typeof KIND;
export class CustodySweepError extends PayDomainError<CustodySweepErrorCode> {}
export const custodySweepToTrpcError = mapPayDomainError(CustodySweepError, KIND);
