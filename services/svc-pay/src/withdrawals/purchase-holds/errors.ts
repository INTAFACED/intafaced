import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'purchase_hold.amount_invalid': 'BAD_REQUEST',
  'purchase_hold.ref_differs': 'CONFLICT',
} as const satisfies Record<string, TRPCError['code']>;

export type PurchaseHoldErrorCode = keyof typeof KIND;
export class PurchaseHoldError extends PayDomainError<PurchaseHoldErrorCode> {}
export const purchaseHoldToTrpcError = mapPayDomainError(PurchaseHoldError, KIND);
