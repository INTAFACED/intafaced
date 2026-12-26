import type { RefusalStatus } from '@intafaced/contracts/procedure';

/** Every refusal this service gives, by name. */
export const REFUSALS = {
  'request.invalid': 'BAD_REQUEST',
  'session.required': 'UNAUTHORIZED',
  'service.required': 'UNAUTHORIZED',
  'service.not_allowed': 'FORBIDDEN',
  'session.challenge_unknown': 'UNAUTHORIZED',
  'session.signature_wrong': 'UNAUTHORIZED',
  'owner.app_fee_unset': 'PRECONDITION_FAILED',
  'owner.leader_share_unset': 'PRECONDITION_FAILED',
  'owner.early_share_unset': 'PRECONDITION_FAILED',
  'owner.early_most_unset': 'PRECONDITION_FAILED',
  'owner.early_days_unset': 'PRECONDITION_FAILED',
  'owner.builder_unset': 'PRECONDITION_FAILED',
  'owner.request_share_unset': 'PRECONDITION_FAILED',
  'fee.above_venue_cap': 'BAD_REQUEST',
  'split.no_recipient': 'BAD_REQUEST',
  'split.too_many_recipients': 'BAD_REQUEST',
  'split.repeated_address': 'BAD_REQUEST',
  'split.share_not_positive': 'BAD_REQUEST',
  'split.shares_above_whole': 'BAD_REQUEST',
  'split.shares_above_leader_part': 'BAD_REQUEST',
  'split.recipient_is_intafaced': 'BAD_REQUEST',
  'split.recipient_is_nobody': 'BAD_REQUEST',
  'split.recipient_not_on_venue': 'PRECONDITION_FAILED',
  'desk.not_found': 'NOT_FOUND',
  'desk.not_yours': 'FORBIDDEN',
  'desk.name_taken': 'CONFLICT',
  'desk.name_not_yours': 'FORBIDDEN',
  'invite.not_found': 'NOT_FOUND',
  'invite.terms_changed': 'CONFLICT',
  'member.earns_from_desk': 'FORBIDDEN',
  'member.already_in_a_desk': 'CONFLICT',
  'member.not_in_a_desk': 'FORBIDDEN',
  'split.not_accepted': 'CONFLICT',
  'wallet.not_a_test_network': 'BAD_REQUEST',
  'approval.not_found': 'NOT_FOUND',
  'approval.signature_wrong': 'BAD_REQUEST',
  'approval.attempt_old': 'CONFLICT',
  'approval.too_low': 'PRECONDITION_FAILED',
  'approval.too_high': 'PRECONDITION_FAILED',
  'builder.below_minimum': 'PRECONDITION_FAILED',
  'builder.wrong_account_mode': 'PRECONDITION_FAILED',
  'idempotency.key_missing': 'BAD_REQUEST',
  'idempotency.key_reused': 'CONFLICT',
  'order.too_many_prepared': 'TOO_MANY_REQUESTS',
  'order.not_found': 'NOT_FOUND',
  'order.market_unknown': 'BAD_REQUEST',
  'order.size_invalid': 'BAD_REQUEST',
  'order.price_invalid': 'BAD_REQUEST',
  'order.expired': 'PRECONDITION_FAILED',
  'order.signature_wrong': 'BAD_REQUEST',
  'order.attempt_old': 'CONFLICT',
  'order.signer_not_yours': 'FORBIDDEN',
  'order.terms_unknown': 'CONFLICT',
  'statement.period_invalid': 'BAD_REQUEST',
  'statement.version_unknown': 'NOT_FOUND',
  'statement.closes_by_itself': 'PRECONDITION_FAILED',
  'account.too_many_requests': 'TOO_MANY_REQUESTS',
  'caller.too_many_requests': 'TOO_MANY_REQUESTS',
  'account.not_on_venue': 'PRECONDITION_FAILED',
  'venue.unavailable': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, RefusalStatus>;

export type RefusalCode = keyof typeof REFUSALS;

export function refusalsOf<const C extends RefusalCode>(...codes: readonly C[]): Record<C, RefusalStatus> {
  const has = (all: Record<string, RefusalStatus>): all is Record<C, RefusalStatus> => codes.every((c) => c in all);
  const all: Record<string, RefusalStatus> = Object.fromEntries(codes.map((c) => [c, REFUSALS[c]]));
  if (!has(all)) throw new Error('every code has its status');
  return all;
}
