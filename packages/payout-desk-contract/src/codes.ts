import { z } from 'zod';

/** What can be wrong with a list. The first ones have to be fixed, the others a person has to accept. */
export const PROBLEM_CODES = [
  'address_missing',
  'address_is_a_name',
  'address_not_valid',
  'address_checksum_wrong',
  'address_nobody',
  'address_is_the_token',
  'address_is_the_desk',
  'address_is_the_firm',
  'address_blocked',
  'amount_missing',
  'amount_zero',
  'amount_negative',
  'amount_has_comma',
  'amount_too_fine',
  'amount_not_valid',
  // `1.250`: 1250 or 1.25. An error in a file or pasted text, a warning for `lines`, which a program sends.
  'amount_two_ways',
  'reference_twice',
  'reference_already_used',
  'over_limit_per_person',
  'over_limit_per_payout',
  'too_many_people',
  // From `twoApproversFrom` on, alone or together with what one person approved and that can still be paid or was paid in the last hour.
  'second_approver_needed',
  'address_is_a_contract',
  'address_twice',
  'paid_before',
  // The address is in another payout of the firm that is not paid yet and still can be, whatever the amount.
  'in_open_payout',
  'same_list_as_before',
] as const;
export const problemCodeSchema = z.enum(PROBLEM_CODES);
export type ProblemCode = z.infer<typeof problemCodeSchema>;

/** Why a payout stands where it stands, and what has to happen next. Each has one sentence of ours, which comes with it as `note`. */
export const NOTE_CODES = [
  // A list that is not asked for yet.
  'list_has_errors',
  'list_has_warnings',
  'ready_to_ask',
  // Waiting for people.
  'waiting_for_approval',
  'approvals_start_again',
  'time_is_over',
  'earlier_approval_open',
  'reference_taken',
  'first_payout_not_final',
  'other_list_not_final',
  // Approved. What holds it up lies with the firm.
  'insufficient_balance',
  'blocked_by_token',
  'signature_no_longer_valid',
  'second_approval_no_longer_valid',
  'approval_cancelled',
  'authorization_expired',
  'firm_sends_it',
  // Approved. What holds it up lies with us or the network.
  'sent_in_a_moment',
  'nothing_sent_now',
  'no_network_fees_now',
  'relay_busy',
  'relay_too_much_gas',
  'relay_firm_limit',
  'relay_day_limit',
  'relay_out_of_gas',
  'relay_failed_too_often',
  // In the app: payments are stopped for everybody, or nobody can say whether an account is frozen or its dollars are still free.
  'payments_wait',
  'transaction_failed',
  'network_did_not_answer',
  'refused',
  // The chain says something that we cannot show yet. Nobody of the list may be paid again.
  'already_paid_out',
  'paid_and_not_found',
  'contract_says_not_paid',
  // Over, or nearly.
  'paid_not_final',
  'approval_ended',
  'withdrawn_still_open',
  'used_for_another_list',
] as const;
export const noteCodeSchema = z.enum(NOTE_CODES);
export type NoteCode = z.infer<typeof noteCodeSchema>;

/** Why the last try to deliver a webhook failed. */
export const DELIVERY_ERROR_CODES = ['address_refused', 'bad_answer', 'no_answer'] as const;
export const deliveryErrorCodeSchema = z.enum(DELIVERY_ERROR_CODES);
export type DeliveryErrorCode = z.infer<typeof deliveryErrorCodeSchema>;
