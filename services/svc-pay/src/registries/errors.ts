import { TRPCError } from '@intafaced/contracts/trpc';
import { DualControlError } from '../dual-control.js';
import { ActionApprovalConsumeError } from '../action-approval-consume.js';
import { mapPayDomainError, PayDomainError } from '../namespaces/trpc-domain-error.js';

const KIND = {
  'registries.live_mode_refused': 'FORBIDDEN',
  'registries.venue_unknown': 'BAD_REQUEST',
  'registries.not_found': 'NOT_FOUND',
  'registries.already_exists': 'CONFLICT',
  'registries.version_conflict': 'CONFLICT',
  'registries.create_must_be_inert': 'BAD_REQUEST',
  'registries.limits_inverted': 'BAD_REQUEST',
  'registries.network_unknown': 'BAD_REQUEST',
  'registries.asset_not_on_network': 'BAD_REQUEST',
  'registries.not_routable': 'PRECONDITION_FAILED',
  'registries.enabled_needs_testnet': 'BAD_REQUEST',
} as const satisfies Record<string, TRPCError['code']>;

export type RegistryErrorCode = keyof typeof KIND;
export class RegistryError extends PayDomainError<RegistryErrorCode> {}

const mapRegistryError = mapPayDomainError(RegistryError, KIND);

export function toTrpcError(error: unknown): unknown {
  const mapped = mapRegistryError(error);
  if (mapped !== error) return mapped;
  if (error instanceof DualControlError || error instanceof ActionApprovalConsumeError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: error.message, cause: error });
  }
  return error;
}
