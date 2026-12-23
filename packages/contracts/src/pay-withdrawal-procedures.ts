import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { payWithdrawalTierLimitsOutputSchema } from './pay-withdrawal-tier-limits.js';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';
import { withdrawalAllowanceSchema } from './withdrawal-allowance.js';
const assetId = assetIdSchema.min(1).max(16);

const STATUS = {
  'pay.invalid_amount': 'BAD_REQUEST',
  'pay.wallet_withdraw_unavailable': 'BAD_REQUEST',
  'pay.withdraw_confirmations_unset': 'BAD_REQUEST',
  'pay.withdrawal_destination_not_saved': 'BAD_REQUEST',
  'pay.withdrawal_destination_network_mismatch': 'BAD_REQUEST',
  'pay.withdrawal_destination_blocked': 'BAD_REQUEST',
  'pay.withdrawal_destination_unapproved': 'PRECONDITION_FAILED',
  'pay.withdrawal_destination_cooling': 'PRECONDITION_FAILED',
  'pay.withdrawal_destination_cooling_unset': 'PRECONDITION_FAILED',
  'pay.withdrawal_destination_unavailable': 'PRECONDITION_FAILED',
  'pay.withdrawal_destination_locked': 'FORBIDDEN',
  'pay.withdrawal_fee_unbound': 'PRECONDITION_FAILED',
  'pay.withdrawal_tag_not_taken': 'BAD_REQUEST',
  'pay.withdrawal_tag_unsupported': 'PRECONDITION_FAILED',
  'pay.withdrawal_self_send': 'BAD_REQUEST',
  'pay.withdrawal_platform_address': 'BAD_REQUEST',
  'pay.withdrawal_amount_held': 'CONFLICT',
  'pay.withdrawal_conflict': 'CONFLICT',
  'pay.withdrawal_canceled': 'CONFLICT',
  'pay.internal_asset_unsupported': 'BAD_REQUEST',
  'pay.internal_destination_external': 'BAD_REQUEST',
  'pay.internal_destination_unavailable': 'BAD_REQUEST',
  'pay.internal_settlement_refused': 'BAD_REQUEST',
  'pay.internal_settlement_unwired': 'PRECONDITION_FAILED',
  'pay.rail_failed': 'BAD_REQUEST',
  'pay.rail_amount_mismatch': 'BAD_REQUEST',
  'pay.rail_outcome_unknown': 'PRECONDITION_FAILED',
  'pay.ledger_outcome_unknown': 'PRECONDITION_FAILED',
  'pay.guard_unavailable': 'SERVICE_UNAVAILABLE',
  'pay.guard_halted': 'SERVICE_UNAVAILABLE',
  'pay.guard_halt_store_unavailable': 'SERVICE_UNAVAILABLE',
  'pay.guard_screening_refuse': 'FORBIDDEN',
  'pay.guard_screening_review': 'SERVICE_UNAVAILABLE',
  'pay.guard_screening_unavailable': 'SERVICE_UNAVAILABLE',
  'pay.guard_destination_not_allowlisted': 'FORBIDDEN',
  'pay.guard_withdrawal_approval_required': 'FORBIDDEN',
  'pay.guard_withdrawal_approval_terms': 'FORBIDDEN',
  'pay.guard_withdrawal_limit_exceeded': 'FORBIDDEN',
  'pay.guard_withdrawal_limit_unset': 'FORBIDDEN',
  'pay.guard_withdrawal_limits_off': 'SERVICE_UNAVAILABLE',
  'pay.guard_withdrawal_limits_unwired': 'SERVICE_UNAVAILABLE',
  'pay.guard_withdrawal_tier_unwired': 'SERVICE_UNAVAILABLE',
  'withdrawal_approval.required': 'PRECONDITION_FAILED',
  'withdrawal_approval.amount_invalid': 'BAD_REQUEST',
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
  'withdrawal_network_rules.unset': 'PRECONDITION_FAILED',
  'withdrawal_network_rules.unwired': 'SERVICE_UNAVAILABLE',
  'pay.withdrawal_not_found': 'NOT_FOUND',
  'pay.withdrawal_not_cancellable': 'CONFLICT',
  'pay.withdrawal_list_limit_unset': 'PRECONDITION_FAILED',
  'pay.withdrawal_cursor_invalid': 'BAD_REQUEST',
  'pay.withdrawal_history_unwired': 'PRECONDITION_FAILED',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const LIMITS = [
  'pay.guard_unavailable',
  'pay.guard_withdrawal_limit_unset',
  'pay.guard_withdrawal_limits_off',
  'pay.guard_withdrawal_limits_unwired',
  'pay.guard_withdrawal_tier_unwired',
] as const;

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read' } as const;

export const PAY_WITHDRAWAL_LIMITS = defineProcedure({
  ...base,
  name: 'pay.withdrawal.limits',
  kind: 'query',
  path: 'withdrawal.limits',
  access: READ,
  refusals: refuse(...LIMITS),
  input: z.object({ assetId }),
  output: withdrawalAllowanceSchema,
  samples: [
    { verdict: 'accept', input: { assetId: 'USDC' } },
    { verdict: 'refuse', input: { assetId: '' } },
  ],
});

export const PAY_WITHDRAWAL_TIER_LIMITS = defineProcedure({
  ...base,
  name: 'pay.withdrawal.tierLimits',
  kind: 'query',
  path: 'withdrawal.tierLimits',
  access: READ,
  refusals: refuse(...LIMITS),
  input: z.object({}).strict().optional(),
  output: payWithdrawalTierLimitsOutputSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { tier: 'full' } },
  ],
});
