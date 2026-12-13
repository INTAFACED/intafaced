import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../namespaces/trpc-domain-error.js';

const KIND = {
  'custody.entity_not_found': 'NOT_FOUND',
  'custody.entity_differs': 'CONFLICT',
  'custody.vault_not_found': 'NOT_FOUND',
  'custody.vault_differs': 'CONFLICT',
  'custody.name_taken': 'CONFLICT',
  'custody.version_conflict': 'CONFLICT',
  'custody.network_unknown': 'BAD_REQUEST',
  'custody.asset_not_on_network': 'BAD_REQUEST',
  'custody.wallet_not_found': 'NOT_FOUND',
  'custody.address_not_found': 'NOT_FOUND',
  'custody.customer_already_has_entity': 'CONFLICT',
} as const satisfies Record<string, TRPCError['code']>;

export type CustodyErrorCode = keyof typeof KIND;
export class CustodyError extends PayDomainError<CustodyErrorCode> {}
export const custodyToTrpcError = mapPayDomainError(CustodyError, KIND);
