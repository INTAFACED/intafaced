import { heldClearingOf, type HeldClearing } from './payment-service/funds.js';
import { payableOnLink } from './payment-service/link-overpayment.js';
import { checkoutUrlFor, paymentLinkCreateFingerprint, paymentLinkCreateKey } from './payment-link-create.js';
import { linkPrice } from './link-price.js';
import { checkoutLookOf, type CheckoutLook } from './checkout-branding/branding.js';
import {
  confirmationFingerprint,
  parseInactiveMessage,
  parseLinkConfirmation,
  paymentLinkEmbedSnippet,
  type LinkConfirmation,
} from './payment-link-share.js';
import {
  type BookedCaptureCompletion,
  type CaptureReconcileInput,
  type CaptureReconcileMode,
  type CaptureReconcileReport,
} from './capture-reconcile.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { preparePaymentAdmission, type PreparedLifecyclePaymentOperation } from './payment-admission.js';
import { FRESH, NOOP_GUARDS, type GuardReplay, type PayGuards } from './seams/guards.js';
import { type PayHaltStore } from './halts/store.js';
import type { PayHaltTarget } from './halts/types.js';
import type { OwnerIdentityAuthorityPort } from './payment-authority.js';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import { formatAmount, parseAmount, type Amount, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import type { PayLedger } from './ledger-client.js';
import { liveAccountsIn } from './sandbox-ledger-guard.js';
import { type PaymentIntent, type RailAdapter, type RailEvent, type RailWebhookRequest } from './rails/rail-adapter.js';
import type { RailRegistry } from './rails/registry.js';
import { PublicCheckoutUnavailable, type ValueMovementPolicy } from './rails/posture.js';
import {
  REFERENCE_RAIL_ROUTING_PROFILES,
  selectSmartCheckoutRail,
  SmartRoutingApprovalRateUnsetError,
  SmartRoutingNoRailError,
  toRoutingDecisionRecord,
  type RailRoutingProfile,
} from './routing/decide.js';
import { RoutingInputError } from './routing-inputs.js';
import { merchantKybMoneyGateRefusal } from './merchant-kyb-money-gate.js';
import { assertCategoryAllows, categoryRails, checkoutCategoryRule } from './onboarding-policy/category.js';
import { methodRailsOf, type MethodRails } from './checkout-methods/catalogue.js';
import { checkoutMethodFor } from './checkout-methods/methods.js';
import { givenPayerName, type PayerNameMatchRule } from './payer-name/match.js';
import { NAME_CHECKED_METHOD, isHeldOpenPayment, recordGivenPayerName } from './payer-name/holds.js';
import { assertOnlyPayoutDestinations, type MerchantPayoutDestinations } from './merchant-payout-destination.js';
import { encodeListCursor } from './list-page.js';
import { type PaymentAttemptView } from './payments/attempts.js';
import { type PaymentListSummary } from './payments/list-summary.js';
import { type MerchantFailure } from './merchant-failure.js';
import { type StoredPricingSnapshot } from './control/snapshots.js';
import { type IdentityPayoutAdmissionPort } from './payout-admission.js';
import { chargebackLedgerEffect, type ChargebackLedgerEffect } from './chargeback-ledger-effect.js';
import {
  defaultDisputeCaseStore,
  type ChargebackLedgerRefuse,
  type DisputeCaseStatus,
  type DisputeCaseStore,
  type RailResolutionOutcome,
} from './fraud/dispute-case.js';
import { NoopAffiliateAccrue, type AffiliateAccruePort } from './affiliate-accrue.js';
import { NoopAffiliatePayout, type AffiliatePayoutPort } from './affiliate-payout.js';
import {
  listMerchantPayoutDestinations,
  removeMerchantPayoutDestination,
  setDefaultMerchantPayoutDestination,
} from './portal-reads/destinations.js';
import { readPayoutLifecycle as readPayoutLifecycleProjection } from './portal-reads/lifecycle.js';
import { listMerchantRefunds, locateRefundMerchant, readMerchantRefund } from './portal-reads/refunds.js';
import { listMerchantStatement } from './portal-reads/statement.js';
import * as merchants from './payment-service/merchants.js';
import * as paymentReads from './payment-service/payment-reads.js';
import * as lifecycle from './payment-service/lifecycle.js';
import * as refunds from './payment-service/refunds.js';
import * as voids from './payment-service/void.js';
import * as webhooks from './payment-service/webhooks.js';
import * as settlement from './payment-service/settlement.js';
import * as payouts from './payment-service/payouts.js';
import * as chargebacks from './payment-service/chargebacks.js';
import {
  PayError,
  assertOwnerPageLimit,
  toMerchant,
  listFilters,
  paymentCreationPayload,
  paymentCustodyFor,
  insertPayment,
  appendEvent,
  totalsFor,
  toPayment,
  partnerFeeBpsOf,
  paymentFeeBpsOf,
} from './payment-service/internal.js';
import { allocateReceivingAddress } from './receiving-wallet/wallet.js';

export {
  PayError,
  assertPaymentHistoryLimit,
  assertPaymentListLimit,
  assertSettlementListLimit,
  publishedDefaultFeeBps,
} from './payment-service/internal.js';

export type PaymentStatus = 'created' | 'authorized' | 'captured' | 'settled' | 'refunded' | 'disputed' | 'failed';
export type SettlementStatus = 'pending' | 'posted' | 'paid_out' | 'failed';

export type PayErrorCode =
  | 'pay.merchant_not_found'
  | 'pay.merchant_forbidden'
  | 'pay.merchant_parent_present'
  | 'pay.starter_fee_unpublished'
  | 'pay.dispute_not_found'
  | 'pay.submerchant_permission_denied'
  | 'pay.merchant_inactive'
  | 'pay.merchant_pricing_invalid'
  | 'pay.merchant_name_invalid'
  | 'pay.fee_bps_unset'
  | 'pay.partner_fee_rate_unset'
  | 'pay.receiving_wallet_unset'
  | 'pay.payment_not_in_our_custody'
  | 'pay.kyb_invalid'
  | 'pay.kyb_operator_required'
  | 'pay.kyb_identity_changed'
  | 'pay.kyb_profile_unbound'
  | 'pay.kyb_required'
  | 'pay.category_prohibited'
  | 'pay.category_not_chosen'
  | 'pay.reserve_terms_unset'
  | 'pay.category_rail_refused'
  | 'pay.payment_not_found'
  | 'pay.payment_list_limit_unset'
  | 'pay.payment_history_limit_unset'
  | 'pay.payment_link_list_limit_unset'
  | 'pay.profile_not_found'
  | 'pay.link_not_found'
  | 'pay.link_inactive'
  | 'pay.link_expired'
  | 'pay.link_exhausted'
  | 'pay.link_payment_waiting'
  | 'pay.link_expiry_invalid'
  | 'pay.link_confirmation_unset'
  | 'pay.link_redirect_not_https'
  | 'pay.link_ttl_unset'
  | 'pay.link_max_ttl_unset'
  | 'pay.checkout_session_ttl_unset'
  | 'pay.checkout_max_open_sessions_unset'
  | 'pay.checkout_session_not_found'
  | 'pay.checkout_session_expired'
  | 'pay.checkout_session_closed'
  | 'pay.checkout_amount_required'
  | 'pay.checkout_busy'
  | 'pay.checkout_rails_unset'
  | 'pay.psp_unset'
  | 'pay.routing_input_missing'
  | 'pay.routing_no_rail'
  | 'pay.routing_approval_rate_unset'
  | 'pay.checkout_method_required'
  | 'pay.checkout_method_not_offered'
  | 'pay.checkout_no_method'
  | 'pay.payer_name_required'
  | 'pay.payer_name_held'
  | 'pay.invalid_amount'
  | 'pay.identity_admission_unavailable'
  | 'pay.identity_admission_denied'
  | 'pay.identity_admission_conflict'
  | 'pay.payout_admission_missing'
  | 'pay.payout_recovery_conflict'
  | 'pay.invalid_transition'
  | 'pay.capture_exceeds_authorized'
  | 'pay.partial_capture_unsupported'
  | 'pay.capture_reconcile_disabled'
  | 'pay.capture_reconcile_batch_limit_unset'
  | 'pay.refund_exceeds_captured'
  | 'pay.nothing_captured'
  | 'pay.refund_in_flight'
  | 'pay.refund_disputed'
  | 'pay.refund_id_spent'
  | 'pay.refund_id_conflict'
  | 'pay.refund_id_required'
  | 'pay.invalid_refund_id'
  | 'pay.void_unsupported'
  | 'pay.void_id_conflict'
  | 'pay.invalid_void_id'
  | 'pay.chargeback_plan_conflict'
  | 'pay.chargeback_shortfall_unfunded'
  | 'pay.chargeback_ledger_failed'
  | 'pay.chargeback_outcome_busy'
  | 'pay.settlement_in_flight'
  | 'pay.settlement_desynced'
  | 'pay.settlement_ledger_conflict'
  | 'pay.settlement_book_unrecognised'
  | 'pay.settlement_not_pending'
  | 'pay.settlement_released'
  | 'pay.settlement_exceeds_proceeds'
  | 'pay.rail_declined'
  | 'pay.rail_failed'
  | 'pay.rail_outcome_unknown'
  | 'pay.ledger_outcome_unknown'
  | 'pay.rail_amount_mismatch'
  | 'pay.rail_pending'
  | 'pay.webhook_invalid'
  | 'pay.webhook_unmatched'
  | 'pay.webhook_event_conflict'
  | 'pay.webhook_url_invalid'
  | 'pay.webhook_endpoint_not_found'
  | 'pay.webhook_not_configured'
  | 'pay.webhook_secret_key_unset'
  | 'pay.webhook_delivery_list_limit_unset'
  | 'pay.webhook_endpoint_list_limit_unset'
  | 'pay.nothing_to_settle'
  | 'pay.payout_clearing_pending'
  | 'pay.fee_exceeds_gross'
  | 'pay.invalid_window'
  | 'pay.settlement_not_found'
  | 'pay.settlement_list_limit_unset'
  | 'pay.refund_not_found'
  | 'pay.destination_list_limit_unset'
  | 'pay.payout_destination_not_found'
  | 'pay.payout_destination_in_flight'
  | 'pay.payout_destination_verified_locked'
  | 'pay.refund_list_limit_unset'
  | 'pay.statement_list_limit_unset'
  | 'pay.statement_range_required'
  | 'pay.statement_range_too_wide'
  | 'pay.statement_too_large'
  | 'pay.statement_busy'
  | 'pay.list_cursor_invalid'
  | 'pay.list_search_invalid'
  | 'pay.list_asset_invalid'
  | 'pay.list_range_invalid'
  | 'pay.list_amount_invalid'
  | 'pay.list_amount_range_invalid'
  | 'pay.list_summary_unreadable'
  | 'pay.checkout_settings_unreadable'
  | 'pay.rail_unknown'
  | 'pay.rail_not_creditable'
  | 'pay.deposit_conflict'
  | 'pay.withdrawal_not_found'
  | 'pay.withdrawal_history_unwired'
  | 'pay.withdrawal_eligibility_unwired'
  | 'pay.withdrawal_amount_held'
  | 'pay.purchase_hold_period_unset'
  | 'pay.withdrawal_cursor_invalid'
  | 'pay.withdrawal_not_cancellable'
  | 'pay.withdrawal_not_reversible'
  | 'pay.withdrawal_canceled'
  | 'pay.withdrawal_self_send'
  | 'pay.internal_destination_external'
  | 'pay.internal_destination_unavailable'
  | 'pay.internal_settlement_unwired'
  | 'pay.internal_settlement_refused'
  | 'pay.internal_asset_unsupported'
  | 'pay.withdrawal_platform_address'
  | 'pay.withdrawal_destination_not_saved'
  | 'pay.withdrawal_destination_network_mismatch'
  | 'pay.withdrawal_destination_unapproved'
  | 'pay.withdrawal_destination_cooling'
  | 'pay.withdrawal_destination_cooling_unset'
  | 'pay.withdrawal_destination_locked'
  | 'pay.withdrawal_destination_blocked'
  | 'pay.withdrawal_destination_unavailable'
  | 'pay.withdrawal_fee_unbound'
  | 'pay.wallet_withdraw_unavailable'
  | 'pay.withdraw_confirmations_unset'
  | 'pay.withdrawal_tag_not_taken'
  | 'pay.withdrawal_tag_unsupported'
  | 'pay.wallet_fee_unset'
  | 'pay.wallet_cap_unset'
  | 'pay.wallet_forbidden'
  | 'pay.wallet_not_found'
  | 'pay.wallet_unconfigured'
  | 'pay.withdrawal_list_limit_unset'
  | 'pay.withdrawal_conflict'
  | 'pay.withdrawal_failed'
  | 'pay.sandbox_rail_refused'
  | 'pay.sandbox_looks_live'
  | 'pay.sandbox_key_refused'
  | 'pay.sandbox_live_account_refused'
  | 'pay.rail_mode_undisclosed'
  | 'pay.validation_failed'
  | 'pay.destination_kind_mismatch'
  | 'pay.invalid_destination_ref'
  | 'pay.payout_destination_missing'
  | 'pay.payout_destination_unverified'
  | 'pay.payout_destination_held'
  | 'pay.payout_destination_not_allowed'
  | 'pay.destination_hold_unset'
  | 'pay.destination_change_pending'
  | 'pay.payout_destination_not_held'
  | 'pay.destination_verify_mismatch'
  | 'pay.payout_destination_conflict'
  | 'pay.destination_step_up_required'
  | 'pay.destination_api_key_refused'
  | 'pay.destination_session_required'
  | 'pay.destination_role_forbidden'
  | 'pay.subscription_not_found'
  | 'pay.subscription_mandate_list_limit_unset'
  | 'pay.subscription_list_limit_unset'
  | 'pay.subscription_execution_list_limit_unset'
  | 'pay.subscription_cycle_list_limit_unset'
  | 'pay.due_subscriptions_batch_limit_unset'
  | 'pay.due_webhook_deliveries_batch_limit_unset'
  | 'pay.mandate_not_found'
  | 'pay.subscription_reconsent_required'
  | 'pay.subscription_inactive'
  | 'pay.mandate_inactive'
  | 'pay.subscription_invalid'
  | 'pay.subscription_driver_absent'
  | 'pay.mandate_rail_absent'
  | 'pay.precharge_notify_unpublished'
  | 'pay.subscription_notify_unwired'
  | 'pay.subscription_notify_failed'
  | 'pay.subscription_exceeds_mandate'
  | 'pay.subscription_fee_unpublished'
  | 'pay.subscription_invoice_unpaid'
  | 'pay.subscription_due_pass_fault'
  | 'pay.subscription_resume_exceeds_mandate'
  | 'pay.idempotency_required'
  | 'pay.idempotency_conflict'
  | 'pay.subscription_mandate_open'
  | 'pay.subscription_legacy_identity_unknown'
  | 'pay.subscription_identity_mismatch'
  | 'pay.price_not_found'
  | 'pay.price_archived'
  | 'pay.product_archived'
  | 'pay.subscription_price_terms_differ'
  | 'pay.link_price_not_one_time'
  | 'pay.link_price_terms_differ';

export function publishedLinkDefaultTtlDays(days: number | null | undefined): number {
  if (days == null) {
    throw new PayError(
      'PAY_LINK_DEFAULT_TTL_DAYS is unset. Blank refuses — never 30. Owner must set a positive integer (30 is allowed if explicit).',
      'pay.link_ttl_unset',
    );
  }
  if (!Number.isInteger(days) || days < 1 || days > 3_650) {
    throw new PayError(`PAY_LINK_DEFAULT_TTL_DAYS must be an integer 1..3650, got ${days}`, 'pay.link_expiry_invalid');
  }
  return days;
}

export function publishedLinkMaxTtlDays(days: number | null | undefined): number {
  if (days == null) {
    throw new PayError(
      'PAY_LINK_MAX_TTL_DAYS is unset. Blank refuses — never 365. Owner must set a positive integer (365 is allowed if explicit).',
      'pay.link_max_ttl_unset',
    );
  }
  if (!Number.isInteger(days) || days < 1 || days > 3_650) {
    throw new PayError(`PAY_LINK_MAX_TTL_DAYS must be an integer 1..3650, got ${days}`, 'pay.link_expiry_invalid');
  }
  return days;
}

export function publishedCheckoutSessionTtlSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new PayError(
      'PAY_CHECKOUT_SESSION_TTL_SECONDS is unset. Blank refuses — never 900. Owner must set an integer 60..86400 (900 is allowed if explicit).',
      'pay.checkout_session_ttl_unset',
    );
  }
  if (!Number.isInteger(seconds) || seconds < 60 || seconds > 86_400) {
    throw new PayError(`PAY_CHECKOUT_SESSION_TTL_SECONDS must be an integer 60..86400, got ${seconds}`, 'pay.checkout_session_ttl_unset');
  }
  return seconds;
}

export function publishedMaxOpenSessionsPerLink(n: number | null | undefined): number {
  if (n == null) {
    throw new PayError(
      'PAY_CHECKOUT_MAX_OPEN_SESSIONS is unset. Blank refuses — never 25. Owner must set an integer 1..10000 (25 is allowed if explicit).',
      'pay.checkout_max_open_sessions_unset',
    );
  }
  if (!Number.isInteger(n) || n < 1 || n > 10_000) {
    throw new PayError(`PAY_CHECKOUT_MAX_OPEN_SESSIONS must be an integer 1..10000, got ${n}`, 'pay.checkout_max_open_sessions_unset');
  }
  return n;
}

export function assertPaymentLinkListLimit(limit: number | undefined): number {
  return assertOwnerPageLimit(
    limit,
    'pay.payment_link_list_limit_unset',
    200,
    'merchant.listLinks page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
  );
}

export function assertWithdrawalListLimit(limit: number | undefined): number {
  return assertOwnerPageLimit(
    limit,
    'pay.withdrawal_list_limit_unset',
    200,
    'withdrawal.mine page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
  );
}

export function assertWebhookDeliveryListLimit(limit: number | undefined): number {
  return assertOwnerPageLimit(
    limit,
    'pay.webhook_delivery_list_limit_unset',
    200,
    'webhook-deliveries page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
  );
}

export function assertWebhookEndpointListLimit(limit: number | undefined): number {
  return assertOwnerPageLimit(
    limit,
    'pay.webhook_endpoint_list_limit_unset',
    200,
    'webhook-endpoints page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
  );
}

export function assertMandateListLimit(limit: number | undefined): number {
  return assertOwnerPageLimit(
    limit,
    'pay.subscription_mandate_list_limit_unset',
    200,
    'mandate.list page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
  );
}

export function assertSubscriptionListLimit(limit: number | undefined): number {
  return assertOwnerPageLimit(
    limit,
    'pay.subscription_list_limit_unset',
    200,
    'subscription.list page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
  );
}

export function assertExecutionListLimit(limit: number | undefined): number {
  return assertOwnerPageLimit(
    limit,
    'pay.subscription_execution_list_limit_unset',
    200,
    'subscription.listExecutions page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
  );
}

export function assertCycleListLimit(limit: number | undefined): number {
  return assertOwnerPageLimit(
    limit,
    'pay.subscription_cycle_list_limit_unset',
    200,
    'subscription.cycles page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
  );
}

export function assertDueSubscriptionsBatchLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new PayError(
      'runDueSubscriptions batch size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.due_subscriptions_batch_limit_unset',
    );
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new PayError(`limit must be an integer 1..500, got ${limit}`, 'pay.validation_failed');
  }
  return limit;
}

export function assertDueWebhookDeliveriesBatchLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new PayError(
      'processDue batch size is unset. Blank refuses — never 25. Pass a positive integer (25 is allowed if explicit).',
      'pay.due_webhook_deliveries_batch_limit_unset',
    );
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new PayError(`limit must be an integer 1..500, got ${limit}`, 'pay.validation_failed');
  }
  return limit;
}

export interface MerchantPricing {
  readonly feeBps?: number;
}

export interface MerchantRecord {
  id: string;
  userId: string;
  mode: 'gateway' | 'psp' | 'payfac';
  tier: number;
  kybStatus: 'none' | 'pending' | 'approved' | 'rejected';
  kybRef: string | null;
  status: 'pending' | 'active' | 'suspended' | 'closed';
  pricing: MerchantPricing;
  settlementPrefs: Record<string, unknown>;
}

export interface PaymentRecord {
  id: string;
  merchantId: string;
  profileId: string | null;
  amount: Amount;
  assetId: string;
  method: string;
  railAdapter: string;
  railRef: string | null;
  status: PaymentStatus;
  createdAt: Date;
}

export interface PaymentView extends PaymentRecord {
  capturedAmount: Amount;
  refundedAmount: Amount;
  customerRef: string | null;
}

export interface PaymentRead extends PaymentView {
  pricingSnapshot: StoredPricingSnapshot | null;
  failure: MerchantFailure | null;
}

export interface PaymentPage {
  items: PaymentRead[];
  nextCursor: string | null;
  summary: PaymentListSummary;
}

export interface PaymentEventRecord {
  id: string;
  event: string;
  payload: Record<string, unknown>;
  railEventId: string | null;
  ts: Date;
}

export interface SettlementRecord {
  id: string;
  merchantId: string;
  window: string;
  assetId: string;
  gross: Amount;
  fees: Amount;
  net: Amount;
  payoutMethod: string | null;
  payoutRef: string | null;
  payoutAttempts: number;
  status: SettlementStatus;
  clearingPending?: HeldClearing[];
}

export interface SettlementRead extends SettlementRecord {
  createdAt: Date;
  sentAt: Date | null;
  settledAt: Date | null;
  failedAt: Date | null;
  failure: MerchantFailure | null;
  pricingSnapshot: StoredPricingSnapshot | null;
}

export interface SettlementPage {
  items: SettlementRead[];
  nextCursor: string | null;
}

export interface SettlementLine {
  paymentId: string;
  amount: Amount | null;
  assetId: string;
  createdAt: Date;
  includedAmountKnown: boolean;
}

export interface SettlementLinePage {
  items: SettlementLine[];
  nextCursor: string | null;
}

export interface WebhookOutcome {
  readonly railId: string;
  readonly eventId: string;
  readonly type: string;
  readonly duplicate: boolean;
  readonly paymentId: string | null;
  readonly applied: boolean;
}

export interface CustodyDepositReceiver {
  receive(input: {
    address: string;
    txHash: string;
    outputIndex: number;
    assetId: string;
    amount: Amount;
    confirmations: number;
  }): Promise<{ state: 'unmatched' } | { state: 'recorded' }>;
  reverse?(input: { address: string; txHash: string; outputIndex: number }): Promise<{ state: 'unmatched' | 'unknown' | 'recorded' }>;
}

export interface PayServiceOptions {
  readonly custodyDeposits?: CustodyDepositReceiver;

  readonly guards?: PayGuards;

  readonly haltStore?: PayHaltStore;

  readonly disputeCases?: DisputeCaseStore;

  readonly defaultFeeBps?: number | null;

  readonly partnerFeeBps?: Readonly<Record<string, number>>;

  readonly custodyLayer?: 'on' | 'off';

  readonly valueMovement?: ValueMovementPolicy;

  readonly publicCheckoutMovement?: ValueMovementPolicy;

  readonly checkoutRails?: readonly CheckoutRail[];

  readonly checkoutRiskBand?: string | null;

  readonly routingProfiles?: readonly RailRoutingProfile[];

  readonly payerNameMatchRule?: PayerNameMatchRule | null;

  readonly checkoutSessionTtlSeconds?: number | null;

  readonly linkDefaultTtlDays?: number | null;

  readonly linkMaxTtlDays?: number | null;

  readonly checkoutPublicBasePath?: string;

  readonly maxOpenSessionsPerLink?: number | null;

  readonly now?: () => Date;

  readonly afterSettlementMerchantLock?: () => void | Promise<void>;

  readonly beforeSettlementPostMerchantLock?: () => void | Promise<void>;

  readonly afterPaymentEvent?: (event: {
    type: 'payment.authorized' | 'payment.captured' | 'payment.refunded' | 'payment.failed';
    payment: PaymentView;
  }) => void | Promise<void>;

  readonly affiliateAccrue?: AffiliateAccruePort;

  readonly affiliatePayout?: AffiliatePayoutPort;

  readonly payoutDestinations?: MerchantPayoutDestinations;
  readonly identityOperationAdmission?: IdentityPayoutAdmissionPort;
  readonly identityAuthorityGuard?: OwnerIdentityAuthorityPort;
  readonly afterPayoutAdmission?: () => void | Promise<void>;
  readonly payoutRailWaitMs?: number | null;

  readonly chargebackOutcomeSlots?: number;
}

export interface CheckoutRail {
  readonly railId: string;
  readonly method: string;
}

export type CheckoutSessionStatus = 'open' | 'completed' | 'expired' | 'cancelled';

export interface CheckoutSessionView {
  readonly id: string;
  readonly status: CheckoutSessionStatus;
  readonly label: string;
  readonly amount: string;
  readonly currency: string;
  readonly method: string;
  readonly expiresAt: string;
  readonly instruction: { readonly reference: string; readonly amount: string; readonly currency: string } | null;
  readonly progress?: { readonly received: string; readonly missing: string; readonly confirming: string } | null;
  readonly heldForReview?: boolean;
  readonly confirmationMessage?: string | null;
  readonly confirmationUrl?: string | null;
}

interface LinkRow {
  id: string;
  merchant_id: string;
  profile_id: string | null;
  label: string;
  amount: string | null;
  currency: string | null;
  active: boolean;
  expires_at: Date | null;
  max_uses: number | null;
  uses: number;
  checkout_config: Record<string, unknown> | null;
  inactive_message: string | null;
}

interface CheckoutSessionRow {
  id: string;
  link_id: string;
  merchant_id: string;
  payment_id: string | null;
  amount: string;
  currency: string;
  rail_adapter: string;
  instruction: Record<string, unknown>;
  status: CheckoutSessionStatus;
  expires_at: Date;
}

export interface PaymentRow {
  id: string;
  merchant_id: string;
  profile_id: string | null;
  amount: string;
  currency: string;
  method: string;
  rail_adapter: string;
  rail_ref: string | null;
  status: PaymentStatus;
  created_at: Date;
  custody?: PaymentCustody;
}

export type PaymentCustody = 'platform' | 'merchant_wallet' | 'partner';

export interface MerchantRow {
  id: string;
  user_id: string;
  mode: MerchantRecord['mode'];
  tier: number;
  kyb_status: MerchantRecord['kybStatus'];
  kyb_ref: string | null;
  status: MerchantRecord['status'];
  pricing: Record<string, unknown>;
  settlement_prefs: Record<string, unknown>;
}

export interface SettlementRow {
  id: string;
  merchant_id: string;
  window: string;
  asset_id: string;
  gross: string;
  fees: string;
  net: string;
  payout_method: string | null;
  payout_ref: string | null;
  payout_attempts: number;
  status: SettlementStatus;
}

export interface SettlementDetailRow extends SettlementRow {
  created_at: Date;
  sent_at: Date | null;
  settled_at: Date | null;
  failed_at: Date | null;
  failure_code: string | null;
  created_at_cursor: string;
}

function storedJsonObject(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function storedDomainList(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return null;
  return value;
}

const DEFAULT_CHECKOUT_RAILS: readonly CheckoutRail[] = [{ railId: 'crypto-native', method: 'crypto' }];

function isCardishCheckoutRail(rail: CheckoutRail): boolean {
  return rail.method.trim().toLowerCase() === 'card' || /card|psp|acquirer/i.test(rail.railId);
}

function checkoutRailsAreUnsetPsp(checkoutRails: readonly CheckoutRail[], rails: RailRegistry): boolean {
  if (checkoutRails.length === 0) return false;
  if (!checkoutRails.every(isCardishCheckoutRail)) return false;
  return checkoutRails.every((r) => !rails.has(r.railId) || rails.get(r.railId).mode === 'absent');
}

function payoutRailWaitOf(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error('pay.payout_rail_wait_invalid: PAY_PAYOUT_RAIL_WAIT_MS must be a positive whole number of milliseconds');
  }
  return value;
}

export type PayServiceInternal = { [K in keyof PayService]: PayService[K] } & {
  sql: PayService['sql'];
  ledger: PayService['ledger'];
  rails: PayService['rails'];
  accountRailOutcome: PayService['accountRailOutcome'];
  acquireChargebackOutcomeSlot: PayService['acquireChargebackOutcomeSlot'];
  admitPaymentOperation: PayService['admitPaymentOperation'];
  affiliateAccrue: PayService['affiliateAccrue'];
  affiliatePayout: PayService['affiliatePayout'];
  afterPayoutAdmission: PayService['afterPayoutAdmission'];
  payoutRailWaitMs: PayService['payoutRailWaitMs'];
  afterSettlementMerchantLock: PayService['afterSettlementMerchantLock'];
  applyWebhook: PayService['applyWebhook'];
  assertListStatus: PayService['assertListStatus'];
  assertMerchantActive: PayService['assertMerchantActive'];
  beforeSettlementPostMerchantLock: PayService['beforeSettlementPostMerchantLock'];
  bookDisputeResolution: PayService['bookDisputeResolution'];
  chargebackBookedTx: PayService['chargebackBookedTx'];
  chargebackLedgerRefusal: PayService['chargebackLedgerRefusal'];
  chargebackOutcomeHeld: PayService['chargebackOutcomeHeld'];
  chargebackOutcomeSlots: PayService['chargebackOutcomeSlots'];
  chargebackOutcomeTails: PayService['chargebackOutcomeTails'];
  chargebackOutcomeWaiters: PayService['chargebackOutcomeWaiters'];
  chargebackSettledPot: PayService['chargebackSettledPot'];
  chargebackSplit: PayService['chargebackSplit'];
  classifyPaymentAdmission: PayService['classifyPaymentAdmission'];
  custodyDeposits: PayService['custodyDeposits'];
  defaultFeeBps: PayService['defaultFeeBps'];
  partnerFeeBps: PayService['partnerFeeBps'];
  disputeCases: PayService['disputeCases'];
  enqueueChargebackOutcome: PayService['enqueueChargebackOutcome'];
  ensureChargebackPlanLive: PayService['ensureChargebackPlanLive'];
  existingPaymentCreation: PayService['existingPaymentCreation'];
  finishBookedCapture: PayService['finishBookedCapture'];
  guards: PayService['guards'];
  haltStore: PayService['haltStore'];
  hasUnresolvedDispute: PayService['hasUnresolvedDispute'];
  identityAuthorityGuard: PayService['identityAuthorityGuard'];
  identityOperationAdmission: PayService['identityOperationAdmission'];
  lockChargebackOutcome: PayService['lockChargebackOutcome'];
  lockMerchantEligibility: PayService['lockMerchantEligibility'];
  markDisputedIfLive: PayService['markDisputedIfLive'];
  markFailed: PayService['markFailed'];
  notifyPayAffiliateAccrue: PayService['notifyPayAffiliateAccrue'];
  notifyPaymentEvent: PayService['notifyPaymentEvent'];
  now: PayService['now'];
  paymentFactsFor: PayService['paymentFactsFor'];
  paymentIsSandbox: PayService['paymentIsSandbox'];
  payerNameMatchRule: PayService['payerNameMatchRule'];
  payoutDestinations: PayService['payoutDestinations'];
  postChargebackOpenOrRefuse: PayService['postChargebackOpenOrRefuse'];
  postPendingSettlement: PayService['postPendingSettlement'];
  custodyLayer: PayService['custodyLayer'];
  prepareSettlement: PayService['prepareSettlement'];
  recognisedPayoutBook: PayService['recognisedPayoutBook'];
  recordChargebackLedgerEffect: PayService['recordChargebackLedgerEffect'];
  recordChargebackPlanConflict: PayService['recordChargebackPlanConflict'];
  recoverBookedRefund: PayService['recoverBookedRefund'];
  refundInner: PayService['refundInner'];
  refuseSandboxLive: PayService['refuseSandboxLive'];
  releaseChargebackOutcomeSlot: PayService['releaseChargebackOutcomeSlot'];
  resolvePayoutDestination: PayService['resolvePayoutDestination'];
  restoreAfterWonDispute: PayService['restoreAfterWonDispute'];
  reverseChargeback: PayService['reverseChargeback'];
  settledPotForPayment: PayService['settledPotForPayment'];
  settlementIncludesSandbox: PayService['settlementIncludesSandbox'];
  settlementPage: PayService['settlementPage'];
  throwUnfundedChargebackShortfall: PayService['throwUnfundedChargebackShortfall'];
  valueMovement: PayService['valueMovement'];
  view: PayService['view'];
  voidChargebackPlan: PayService['voidChargebackPlan'];
  withChargebackOutcomeLock: PayService['withChargebackOutcomeLock'];
  withChargebackOutcomeSlot: PayService['withChargebackOutcomeSlot'];
  writeKybDecision: PayService['writeKybDecision'];
};

export class PayService {
  private get internal(): PayServiceInternal {
    return this as unknown as PayServiceInternal;
  }

  private readonly defaultFeeBps: number | null;
  private readonly partnerFeeBps: Readonly<Record<string, number>>;
  private readonly custodyLayer: 'on' | 'off';
  private readonly valueMovement: ValueMovementPolicy;
  private readonly publicCheckoutMovement: ValueMovementPolicy;
  private readonly checkoutRails: readonly CheckoutRail[];
  private readonly checkoutRiskBand: string | undefined;
  private readonly routingProfiles: readonly RailRoutingProfile[];
  private readonly payerNameMatchRule: PayerNameMatchRule | null;
  private readonly checkoutSessionTtlSeconds: number | null;
  private readonly linkDefaultTtlDays: number | null;
  private readonly linkMaxTtlDays: number | null;
  private readonly checkoutPublicBasePath: string;
  private readonly maxOpenSessionsPerLink: number | null;
  private readonly now: () => Date;
  private readonly custodyDeposits: CustodyDepositReceiver | undefined;
  private readonly afterPaymentEvent:
    | ((event: {
        type: 'payment.authorized' | 'payment.captured' | 'payment.refunded' | 'payment.failed';
        payment: PaymentView;
      }) => void | Promise<void>)
    | undefined;
  private readonly afterSettlementMerchantLock: (() => void | Promise<void>) | undefined;
  private readonly beforeSettlementPostMerchantLock: (() => void | Promise<void>) | undefined;
  private readonly affiliateAccrue: AffiliateAccruePort;
  private readonly affiliatePayout: AffiliatePayoutPort;
  private readonly payoutDestinations: MerchantPayoutDestinations;
  private readonly identityOperationAdmission: IdentityPayoutAdmissionPort | undefined;
  private readonly identityAuthorityGuard: OwnerIdentityAuthorityPort | undefined;
  private readonly afterPayoutAdmission: (() => void | Promise<void>) | undefined;
  private readonly payoutRailWaitMs: number | null;
  private readonly guards: PayGuards;
  private readonly haltStore: PayHaltStore | undefined;
  private readonly disputeCases: DisputeCaseStore;
  private readonly chargebackOutcomeSlots: number;
  private chargebackOutcomeHeld: number;
  private readonly chargebackOutcomeWaiters: Array<() => void>;
  private readonly chargebackOutcomeTails: Map<string, Promise<void>>;

  constructor(
    private readonly sql: Sql,
    private readonly ledger: PayLedger,
    private readonly rails: RailRegistry,
    options: PayServiceOptions = {},
  ) {
    this.defaultFeeBps = options.defaultFeeBps ?? null;
    this.partnerFeeBps = options.partnerFeeBps ?? {};
    this.custodyLayer = options.custodyLayer ?? 'on';
    this.valueMovement = options.valueMovement ?? 'allow-sandbox';
    this.publicCheckoutMovement = options.publicCheckoutMovement ?? this.valueMovement;
    this.checkoutRails = options.checkoutRails ?? DEFAULT_CHECKOUT_RAILS;
    this.checkoutRiskBand = options.checkoutRiskBand?.trim() || undefined;
    this.routingProfiles = options.routingProfiles ?? REFERENCE_RAIL_ROUTING_PROFILES;
    this.payerNameMatchRule = options.payerNameMatchRule ?? null;
    this.checkoutSessionTtlSeconds = options.checkoutSessionTtlSeconds ?? null;
    this.linkDefaultTtlDays = options.linkDefaultTtlDays ?? null;
    this.linkMaxTtlDays = options.linkMaxTtlDays ?? null;
    this.checkoutPublicBasePath = options.checkoutPublicBasePath?.replace(/\/+$/, '') || '';
    this.maxOpenSessionsPerLink = options.maxOpenSessionsPerLink ?? null;
    this.now = options.now ?? (() => new Date());
    this.afterPaymentEvent = options.afterPaymentEvent;
    this.custodyDeposits = options.custodyDeposits;
    this.afterSettlementMerchantLock = options.afterSettlementMerchantLock;
    this.beforeSettlementPostMerchantLock = options.beforeSettlementPostMerchantLock;
    this.affiliateAccrue = options.affiliateAccrue ?? new NoopAffiliateAccrue();
    this.affiliatePayout = options.affiliatePayout ?? new NoopAffiliatePayout();
    this.payoutDestinations = options.payoutDestinations ?? assertOnlyPayoutDestinations();
    this.identityOperationAdmission = options.identityOperationAdmission;
    this.identityAuthorityGuard = options.identityAuthorityGuard;
    this.afterPayoutAdmission = options.afterPayoutAdmission;
    this.payoutRailWaitMs = payoutRailWaitOf(options.payoutRailWaitMs);
    this.guards = options.guards ?? NOOP_GUARDS;
    this.haltStore = options.haltStore;
    this.disputeCases = options.disputeCases ?? defaultDisputeCaseStore;
    this.chargebackOutcomeSlots = chargebackOutcomeSlotCount(options.chargebackOutcomeSlots);
    this.chargebackOutcomeHeld = 0;
    this.chargebackOutcomeWaiters = [];
    this.chargebackOutcomeTails = new Map();
  }

  checkoutMethodRails(onlyRails?: readonly string[]): MethodRails {
    return methodRailsOf({
      checkoutRails: this.checkoutRails,
      profiles: this.routingProfiles,
      rails: this.rails,
      policy: this.publicCheckoutMovement,
      ...(onlyRails ? { onlyRails } : {}),
    });
  }

  destinationBook(): MerchantPayoutDestinations {
    return this.payoutDestinations;
  }

  private uniqueCheckoutMethod(): string | undefined {
    const methods = [...new Set(this.checkoutRails.map((r) => r.method.trim()).filter(Boolean))];
    return methods.length === 1 ? methods[0] : undefined;
  }

  private selectCheckoutRail(input: { geoCountry?: string; method?: string; riskBand?: string }, onlyRails?: readonly string[]) {
    if (this.checkoutRails.length === 0) {
      throw new PublicCheckoutUnavailable(null, 'none-configured');
    }
    if (checkoutRailsAreUnsetPsp(this.checkoutRails, this.rails)) {
      throw new PublicCheckoutUnavailable(null, 'psp-unset');
    }
    try {
      return selectSmartCheckoutRail({
        inputs: {
          geoCountry: input.geoCountry,
          method: input.method ?? this.uniqueCheckoutMethod(),
          riskBand: input.riskBand ?? this.checkoutRiskBand,
        },
        preference: this.checkoutRails.map((r) => r.railId),
        profiles: this.routingProfiles,
        rails: this.rails,
        policy: this.publicCheckoutMovement,
        now: this.now(),
        ...(onlyRails ? { onlyRails } : {}),
      });
    } catch (e) {
      if (e instanceof RoutingInputError) {
        throw new PayError(e.message, 'pay.routing_input_missing', { missing: e.missing });
      }
      if (e instanceof SmartRoutingApprovalRateUnsetError) {
        throw new PayError(e.message, 'pay.routing_approval_rate_unset', { considered: e.considered });
      }
      if (e instanceof SmartRoutingNoRailError) {
        const posture = e.considered.filter((c) => c.reason === 'sandbox' || c.reason === 'absent' || c.reason === 'unhealthy');
        const other = e.considered.filter(
          (c) => c.outcome === 'skipped' && c.reason !== 'sandbox' && c.reason !== 'absent' && c.reason !== 'unhealthy',
        );
        if (posture.length > 0 && other.length === 0) {
          const reason = posture[0]!.reason as 'sandbox' | 'absent' | 'unhealthy';
          throw new PublicCheckoutUnavailable(posture[0]!.railId, reason);
        }
        if (onlyRails && e.considered.some((c) => c.reason === 'category-restricted')) {
          throw new PayError(
            `This business takes payments on ${onlyRails.join(', ')} only, and none of those can take this one`,
            'pay.category_rail_refused',
            {
              allowed: onlyRails,
              considered: e.considered,
            },
          );
        }
        throw new PayError(e.message, 'pay.routing_no_rail', { considered: e.considered });
      }
      throw e;
    }
  }

  private notifyPaymentEvent(
    type: 'payment.authorized' | 'payment.captured' | 'payment.refunded' | 'payment.failed',
    payment: PaymentView,
  ): void {
    if (!this.afterPaymentEvent) return;
    void Promise.resolve(this.afterPaymentEvent({ type, payment })).catch(() => undefined);
  }

  async createMerchant(input: {
    userId: string;
    mode?: MerchantRecord['mode'];
    tier?: number;
    kybStatus?: MerchantRecord['kybStatus'];
    status?: MerchantRecord['status'];
    pricing: { feeBps: number };
    settlementPrefs?: Record<string, unknown>;
    displayName?: string | null;
    legalName?: string | null;
  }): Promise<MerchantRecord> {
    return merchants.createMerchant(this.internal, input);
  }

  async getMerchant(merchantId: string, connection: Queryable = this.sql): Promise<MerchantRecord> {
    return merchants.getMerchant(this.internal, merchantId, connection);
  }

  private async lockMerchantEligibility(sql: Queryable, merchantId: string): Promise<MerchantRecord> {
    return merchants.lockMerchantEligibility(this.internal, sql, merchantId);
  }

  async getMerchantByUserId(userId: string): Promise<MerchantRecord | null> {
    return merchants.getMerchantByUserId(this.internal, userId);
  }

  async submitKyb(input: { merchantId: string; kybRef: string; actor: KybActor }): Promise<MerchantRecord> {
    return merchants.submitKyb(this.internal, input);
  }

  async decideKyb(input: {
    merchantId: string;
    decision: 'approved' | 'rejected';
    identityHash: string;
    beforeWrite?: () => Promise<void>;
    actor: KybActor;
  }): Promise<MerchantRecord> {
    return merchants.decideKyb(this.internal, input);
  }

  async decideKybStub(input: { merchantId: string; decision: 'approved' | 'rejected'; actor: KybActor }): Promise<MerchantRecord> {
    return merchants.decideKybStub(this.internal, input);
  }

  private async writeKybDecision(
    merchantId: string,
    decision: 'approved' | 'rejected',
    actor: KybActor,
    reason: string,
    binding?: { identityHash: string; beforeWrite?: () => Promise<void> },
  ): Promise<MerchantRecord> {
    return merchants.writeKybDecision(this.internal, merchantId, decision, actor, reason, binding);
  }

  async listPayments(input: {
    merchantId: string;
    status?: PaymentStatus;
    limit?: number;
    cursor?: string;
    search?: string;
    assetId?: string;
    from?: string;
    to?: string;
    linkId?: string;
    amountMin?: string;
    amountMax?: string;
    railMode?: 'sandbox';
    searchRailRef?: boolean;
  }): Promise<PaymentPage> {
    return paymentReads.listPayments(this.internal, input);
  }

  async listPaymentAttempts(paymentId: string): Promise<PaymentAttemptView[]> {
    return paymentReads.listPaymentAttempts(this.internal, paymentId);
  }

  async paymentConfirmations(paymentId: string): Promise<{ seen: number; required: number; asOf: string } | null> {
    return paymentReads.paymentConfirmations(this.internal, paymentId);
  }

  async paymentFacts(paymentId: string): Promise<{ pricingSnapshot: StoredPricingSnapshot | null; failure: MerchantFailure | null }> {
    return paymentReads.paymentFacts(this.internal, paymentId);
  }

  private async paymentFactsFor(
    ids: string[],
  ): Promise<Map<string, { pricingSnapshot: StoredPricingSnapshot | null; failure: MerchantFailure | null }>> {
    return paymentReads.paymentFactsFor(this.internal, ids);
  }

  private assertListStatus(status: string | undefined, allowed: readonly string[]): void {
    return paymentReads.assertListStatus(this.internal, status, allowed);
  }

  async createProfile(input: {
    merchantId: string;
    checkoutConfig?: Record<string, unknown>;
    feeRouting?: Record<string, unknown>;
    domains?: readonly string[];
  }): Promise<{ id: string; merchantId: string }> {
    await this.getMerchant(input.merchantId);

    const rows = await this.sql<Array<{ id: string }>>`
      INSERT INTO pay.payment_profiles (merchant_id, checkout_config, fee_routing, domains)
      VALUES (
        ${input.merchantId}, ${this.sql.json((input.checkoutConfig ?? {}) as never)},
        ${this.sql.json((input.feeRouting ?? {}) as never)}, ${(input.domains ?? []) as string[]}
      )
      RETURNING id
    `;
    return { id: rows[0]!.id, merchantId: input.merchantId };
  }

  async getCheckoutSettings(merchantId: string): Promise<
    | { status: 'not_configured' }
    | {
        status: 'configured';
        profileId: string;
        checkoutConfig: Record<string, unknown>;
        feeRouting: Record<string, unknown>;
        domains: string[];
        createdAt: string;
      }
  > {
    await this.getMerchant(merchantId);
    const rows = await this.sql<
      Array<{
        id: string;
        checkout_config: unknown;
        fee_routing: unknown;
        domains: unknown;
        created_at: Date;
      }>
    >`
      SELECT id, checkout_config, fee_routing, domains, created_at
        FROM pay.payment_profiles
       WHERE merchant_id = ${merchantId}
       ORDER BY created_at DESC, id DESC
       LIMIT 1
    `;
    const row = rows[0];
    if (!row) return { status: 'not_configured' };
    const checkoutConfig = storedJsonObject(row.checkout_config);
    const feeRouting = storedJsonObject(row.fee_routing);
    const domains = storedDomainList(row.domains);
    if (!checkoutConfig || !feeRouting || !domains) {
      throw new PayError('Stored checkout settings are not a readable object', 'pay.checkout_settings_unreadable');
    }
    return {
      status: 'configured',
      profileId: row.id,
      checkoutConfig,
      feeRouting,
      domains,
      createdAt: row.created_at.toISOString(),
    };
  }

  async createPaymentLink(input: {
    merchantId: string;
    label: string;
    profileId?: string | null;
    amount?: Amount;
    currency?: string;
    priceId?: string;
    expiresAt?: Date | null;
    maxUses?: number;
    idempotencyKey?: string;
    confirmation?: LinkConfirmation;
  }): Promise<{
    id: string;
    token: string;
    prefix: string;
    label: string;
    expiresAt: Date;
    maxUses: number | null;
    checkoutUrl: string;
  }> {
    const key = paymentLinkCreateKey(input.idempotencyKey);
    if (!key.ok) {
      throw new PayError('Idempotency-Key must be 1 to 255 characters. Nothing was written.', 'pay.idempotency_required');
    }

    if (input.maxUses !== undefined && (!Number.isInteger(input.maxUses) || input.maxUses < 1)) {
      throw new PayError(`maxUses must be a positive integer, got ${input.maxUses}`, 'pay.invalid_amount');
    }

    const share = parseLinkConfirmation(input.confirmation);
    if (!share.ok) {
      throw new PayError(
        share.code === 'pay.link_redirect_not_https'
          ? 'A confirmation redirect must be an https address. Nothing was stored.'
          : 'A confirmation message cannot be blank. Nothing was stored.',
        share.code,
      );
    }

    const fingerprint = key.key
      ? paymentLinkCreateFingerprint({
          merchantId: input.merchantId,
          label: input.label,
          profileId: input.profileId ?? null,
          amount: input.amount === undefined ? null : formatAmount(input.amount),
          currency: input.currency ?? null,
          expiresAt: input.expiresAt === undefined ? 'default' : input.expiresAt === null ? 'null' : input.expiresAt.toISOString(),
          maxUses: input.maxUses ?? null,
          ...(input.confirmation !== undefined ? { confirmation: confirmationFingerprint(share.message, share.url) } : {}),
          ...(input.priceId !== undefined ? { priceId: input.priceId } : {}),
        })
      : null;

    if (!key.key) {
      this.assertMerchantActive(await this.getMerchant(input.merchantId));
      const expiresAt = this.linkExpiryFor(input.expiresAt);
      await this.assertLinkProfile(this.sql, input.merchantId, input.profileId);
      return transaction(this.sql, async (tx) =>
        this.insertPaymentLink(tx, {
          ...input,
          ...(input.priceId !== undefined ? await linkPrice(tx, input.merchantId, input.priceId, input) : {}),
          expiresAt,
          confirmationMessage: share.message,
          confirmationUrl: share.url,
        }),
      );
    }

    const idempotencyKey = key.key;
    return transaction(this.sql, async (tx) => {
      const merchant = await this.lockMerchantForLinkCreate(tx, input.merchantId);
      const claimed = await tx<Array<{ idempotency_key: string }>>`
        INSERT INTO pay.payment_link_create_idempotency (
          merchant_id, idempotency_key, request_fingerprint
        ) VALUES (
          ${merchant.id}, ${idempotencyKey}, ${fingerprint}
        )
        ON CONFLICT (merchant_id, idempotency_key) DO NOTHING
        RETURNING idempotency_key
      `;
      if (claimed.length === 0) {
        const prior = await tx<Array<{ request_fingerprint: string; link_id: string | null }>>`
          SELECT request_fingerprint, link_id
            FROM pay.payment_link_create_idempotency
           WHERE merchant_id = ${merchant.id}
             AND idempotency_key = ${idempotencyKey}
        `;
        const row = prior[0];
        if (!row || row.request_fingerprint !== fingerprint) {
          throw new PayError('Idempotency-Key was already used with a different request body', 'pay.idempotency_conflict');
        }
        if (!row.link_id) {
          throw new PayError('Payment link create idempotency claim has no link', 'pay.link_not_found');
        }
        return this.readCreatedLink(tx, merchant.id, row.link_id);
      }

      this.assertMerchantActive(merchant);
      const expiresAt = this.linkExpiryFor(input.expiresAt);
      await this.assertLinkProfile(tx, input.merchantId, input.profileId);
      const created = await this.insertPaymentLink(tx, {
        ...input,
        ...(input.priceId !== undefined ? await linkPrice(tx, input.merchantId, input.priceId, input) : {}),
        expiresAt,
        confirmationMessage: share.message,
        confirmationUrl: share.url,
      });
      const pointed = await tx`
        UPDATE pay.payment_link_create_idempotency
           SET link_id = ${created.id}
         WHERE merchant_id = ${merchant.id}
           AND idempotency_key = ${idempotencyKey}
           AND link_id IS NULL
      `;
      if (pointed.count !== 1) {
        throw new PayError('Payment link create idempotency claim was not stored', 'pay.link_not_found');
      }
      return created;
    });
  }

  private async lockMerchantForLinkCreate(sql: Queryable, merchantId: string): Promise<MerchantRecord> {
    const rows = await sql<MerchantRow[]>`
      SELECT id, user_id, mode, tier, kyb_status, kyb_ref, status, pricing, settlement_prefs
        FROM pay.merchants WHERE id = ${merchantId} FOR UPDATE
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Merchant ${merchantId} not found`, 'pay.merchant_not_found');
    return toMerchant(row);
  }

  private async assertLinkProfile(sql: Queryable, merchantId: string, profileId: string | null | undefined): Promise<void> {
    if (!profileId) return;
    const profiles = await sql<Array<{ id: string }>>`
      SELECT id FROM pay.payment_profiles
       WHERE id = ${profileId} AND merchant_id = ${merchantId}
    `;
    if (!profiles[0]) throw new PayError('payment profile not found for merchant', 'pay.profile_not_found');
  }

  private checkoutUrl(token: string): string {
    return checkoutUrlFor(token, this.checkoutPublicBasePath);
  }

  private async insertPaymentLink(
    sql: Queryable,
    input: {
      merchantId: string;
      label: string;
      profileId?: string | null;
      amount?: Amount;
      currency?: string;
      priceId?: string;
      expiresAt: Date;
      maxUses?: number;
      confirmationMessage?: string | null;
      confirmationUrl?: string | null;
    },
  ): Promise<{
    id: string;
    token: string;
    prefix: string;
    label: string;
    expiresAt: Date;
    maxUses: number | null;
    checkoutUrl: string;
  }> {
    const token = `pl_${randomBytes(24).toString('base64url')}`;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const prefix = token.slice(0, 10);
    const rows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.payment_links (
        merchant_id, profile_id, token_hash, token_prefix, checkout_token, label, amount, currency, expires_at, max_uses,
        confirmation_message, confirmation_url, price_id
      ) VALUES (
        ${input.merchantId},
        ${input.profileId ?? null},
        ${tokenHash},
        ${prefix},
        ${token},
        ${input.label},
        ${input.amount === undefined ? null : formatAmount(input.amount)}::numeric,
        ${input.currency ?? null},
        ${input.expiresAt},
        ${input.maxUses ?? null},
        ${input.confirmationMessage ?? null},
        ${input.confirmationUrl ?? null},
        ${input.priceId ?? null}
      )
      RETURNING id
    `;
    return {
      id: rows[0]!.id,
      token,
      prefix,
      label: input.label,
      expiresAt: input.expiresAt,
      maxUses: input.maxUses ?? null,
      checkoutUrl: this.checkoutUrl(token),
    };
  }

  private async readCreatedLink(
    sql: Queryable,
    merchantId: string,
    linkId: string,
  ): Promise<{
    id: string;
    token: string;
    prefix: string;
    label: string;
    expiresAt: Date;
    maxUses: number | null;
    checkoutUrl: string;
  }> {
    const rows = await sql<
      Array<{
        id: string;
        merchant_id: string;
        token_prefix: string;
        checkout_token: string | null;
        label: string;
        expires_at: Date | null;
        max_uses: number | null;
      }>
    >`
      SELECT id, merchant_id, token_prefix, checkout_token, label, expires_at, max_uses
        FROM pay.payment_links
       WHERE id = ${linkId}
         AND merchant_id = ${merchantId}
    `;
    const row = rows[0];
    if (!row || row.merchant_id !== merchantId || !row.checkout_token || !row.expires_at) {
      throw new PayError('Payment link create idempotency claim has no link', 'pay.link_not_found');
    }
    return {
      id: row.id,
      token: row.checkout_token,
      prefix: row.token_prefix,
      label: row.label,
      expiresAt: row.expires_at,
      maxUses: row.max_uses === null ? null : Number(row.max_uses),
      checkoutUrl: this.checkoutUrl(row.checkout_token),
    };
  }

  private linkExpiryFor(requested: Date | null | undefined): Date {
    const now = this.now().getTime();
    const maxDays = publishedLinkMaxTtlDays(this.linkMaxTtlDays);
    const cap = new Date(now + maxDays * 24 * 60 * 60 * 1000);

    if (requested === null) {
      throw new PayError(
        `A payment link cannot be created without an expiry — it is a capability URL, and whoever holds it can pay ` +
          `against it. Omit expiresAt for the owner-published default lifetime, or name a date at most ` +
          `${maxDays} days out.`,
        'pay.link_expiry_invalid',
      );
    }
    if (requested === undefined) {
      const days = publishedLinkDefaultTtlDays(this.linkDefaultTtlDays);
      return new Date(now + days * 24 * 60 * 60 * 1000);
    }
    if (Number.isNaN(requested.getTime())) throw new PayError('expiresAt is not a date', 'pay.link_expiry_invalid');
    if (requested.getTime() <= now) {
      throw new PayError('A payment link cannot be created already expired', 'pay.link_expiry_invalid');
    }
    return requested.getTime() > cap.getTime() ? cap : requested;
  }

  async resolvePaymentLink(token: string): Promise<{
    id: string;
    merchantId: string;
    profileId: string | null;
    label: string;
    amount: string | null;
    currency: string | null;
    expiresAt: string | null;
    remainingUses: number | null;
    checkoutConfig: Record<string, unknown>;
  }> {
    return this.readLink(this.sql, token);
  }

  async checkoutLook(ref: { linkToken: string } | { sessionToken: string }): Promise<CheckoutLook | null> {
    const tokenHash = createHash('sha256')
      .update('linkToken' in ref ? ref.linkToken : ref.sessionToken)
      .digest('hex');
    const rows =
      'linkToken' in ref
        ? await this.sql<Array<{ brand_color: string; logo_type: string | null; logo_bytes: Buffer | null }>>`
            SELECT b.brand_color, b.logo_type, b.logo_bytes
              FROM pay.payment_links l JOIN pay.checkout_branding b ON b.merchant_id = l.merchant_id
             WHERE l.token_hash = ${tokenHash}`
        : await this.sql<Array<{ brand_color: string; logo_type: string | null; logo_bytes: Buffer | null }>>`
            SELECT b.brand_color, b.logo_type, b.logo_bytes
              FROM pay.checkout_sessions s JOIN pay.checkout_branding b ON b.merchant_id = s.merchant_id
             WHERE s.token_hash = ${tokenHash}`;
    return rows[0] ? checkoutLookOf(rows[0]) : null;
  }

  private async readLink(
    sql: Queryable,
    token: string,
    options: { forUpdate?: boolean } = {},
  ): Promise<{
    id: string;
    merchantId: string;
    profileId: string | null;
    label: string;
    amount: string | null;
    currency: string | null;
    expiresAt: string | null;
    remainingUses: number | null;
    checkoutConfig: Record<string, unknown>;
  }> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const rows = options.forUpdate
      ? await sql<LinkRow[]>`
          SELECT l.id, l.merchant_id, l.profile_id, l.label, l.amount::text, l.currency,
                 l.active, l.expires_at, l.max_uses, l.uses, NULL::jsonb AS checkout_config,
                 l.inactive_message
            FROM pay.payment_links l
           WHERE l.token_hash = ${tokenHash}
           FOR UPDATE
        `
      : await sql<LinkRow[]>`
          SELECT l.id, l.merchant_id, l.profile_id, l.label, l.amount::text, l.currency,
                 l.active, l.expires_at, l.max_uses, l.uses, p.checkout_config,
                 l.inactive_message
            FROM pay.payment_links l
            LEFT JOIN pay.payment_profiles p ON p.id = l.profile_id
           WHERE l.token_hash = ${tokenHash}
        `;

    const row = rows[0];
    if (!row) throw new PayError('payment link not found', 'pay.link_not_found');
    if (!row.active) {
      const message = row.inactive_message?.trim() ?? '';
      if (!message) throw new PayError('payment link not found', 'pay.link_not_found');
      throw new PayError(message, 'pay.link_inactive');
    }
    if (row.expires_at && row.expires_at.getTime() < this.now().getTime()) {
      throw new PayError('payment link expired', 'pay.link_expired');
    }

    const maxUses = row.max_uses === null ? null : Number(row.max_uses);
    const remainingUses = maxUses === null ? null : Math.max(0, maxUses - Number(row.uses));
    if (remainingUses !== null && remainingUses <= 0) {
      throw new PayError('payment link has been used the maximum number of times', 'pay.link_exhausted');
    }

    return {
      id: row.id,
      merchantId: row.merchant_id,
      profileId: row.profile_id,
      label: row.label,
      amount: row.amount,
      currency: row.currency,
      expiresAt: row.expires_at?.toISOString() ?? null,
      remainingUses,
      checkoutConfig: row.checkout_config ?? {},
    };
  }

  async listPaymentLinks(
    merchantId: string,
    query:
      | { limit?: number; cursor?: string; search?: string; assetId?: string; from?: string; to?: string; active?: boolean }
      | number
      | undefined,
  ): Promise<{
    items: Array<{
      id: string;
      prefix: string;
      label: string;
      amount: string | null;
      currency: string | null;
      active: boolean;
      expiresAt: string | null;
      maxUses: number | null;
      uses: number;
      createdAt: string;
      token: string | null;
      checkoutUrl: string | null;
      inactiveMessage: string | null;
      confirmationMessage: string | null;
      confirmationUrl: string | null;
      embedSnippet: string | null;
      priceId: string | null;
    }>;
    nextCursor: string | null;
  }> {
    await this.getMerchant(merchantId);
    const input = typeof query === 'number' || query === undefined ? { limit: query } : query;
    const page = assertPaymentLinkListLimit(input.limit);
    const filters = listFilters(input);
    const cursorAt = filters.cursor?.createdAtCursor ?? null;
    const cursorId = filters.cursor?.id ?? null;
    const rows = await this.sql<
      Array<{
        id: string;
        token_prefix: string;
        checkout_token: string | null;
        label: string;
        amount: string | null;
        currency: string | null;
        active: boolean;
        expires_at: Date | null;
        max_uses: number | null;
        uses: number;
        created_at: Date;
        created_at_cursor: string;
        inactive_message: string | null;
        confirmation_message: string | null;
        confirmation_url: string | null;
        price_id: string | null;
      }>
    >`
      SELECT id, token_prefix, checkout_token, label, amount::text, currency, active, expires_at, max_uses, uses, created_at,
             inactive_message, confirmation_message, confirmation_url, price_id,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
        FROM pay.payment_links
       WHERE merchant_id = ${merchantId}
         AND (${input.active ?? null}::boolean IS NULL OR active = ${input.active ?? null})
         AND (${filters.assetId}::text IS NULL OR currency = ${filters.assetId})
         AND (${filters.from}::timestamptz IS NULL OR created_at >= ${filters.from})
         AND (${filters.to}::timestamptz IS NULL OR created_at < ${filters.to})
         AND (
           ${filters.search}::text IS NULL
           OR id::text = lower(${filters.search})
           OR starts_with(lower(label), lower(${filters.search}))
         )
         AND (
           ${cursorAt}::text IS NULL
           OR (created_at, id) < ((${cursorAt}::text)::timestamptz, ${cursorId}::uuid)
         )
       ORDER BY created_at DESC, id DESC
       LIMIT ${page + 1}
    `;
    const kept = rows.slice(0, page);
    const last = kept[kept.length - 1];
    return {
      items: kept.map((r) => this.toPaymentLinkListItem(r)),
      nextCursor: rows.length > page && last ? encodeListCursor(last.created_at_cursor, last.id) : null,
    };
  }

  async getPaymentLink(
    merchantId: string,
    linkId: string,
  ): Promise<{
    id: string;
    prefix: string;
    label: string;
    amount: string | null;
    currency: string | null;
    active: boolean;
    expiresAt: string | null;
    maxUses: number | null;
    uses: number;
    createdAt: string;
    token: string | null;
    checkoutUrl: string | null;
    inactiveMessage: string | null;
    confirmationMessage: string | null;
    confirmationUrl: string | null;
    embedSnippet: string | null;
    priceId: string | null;
  }> {
    await this.getMerchant(merchantId);
    const rows = await this.sql<
      Array<{
        id: string;
        token_prefix: string;
        checkout_token: string | null;
        label: string;
        amount: string | null;
        currency: string | null;
        active: boolean;
        expires_at: Date | null;
        max_uses: number | null;
        uses: number;
        created_at: Date;
        inactive_message: string | null;
        confirmation_message: string | null;
        confirmation_url: string | null;
        price_id: string | null;
      }>
    >`
      SELECT id, token_prefix, checkout_token, label, amount::text, currency, active, expires_at, max_uses, uses, created_at,
             inactive_message, confirmation_message, confirmation_url, price_id
        FROM pay.payment_links
       WHERE id = ${linkId}
         AND merchant_id = ${merchantId}
    `;
    const row = rows[0];
    if (!row) throw new PayError('payment link not found', 'pay.link_not_found');
    return this.toPaymentLinkListItem(row);
  }

  private toPaymentLinkListItem(r: {
    id: string;
    token_prefix: string;
    checkout_token: string | null;
    label: string;
    amount: string | null;
    currency: string | null;
    active: boolean;
    expires_at: Date | null;
    max_uses: number | null;
    uses: number;
    created_at: Date;
    inactive_message: string | null;
    confirmation_message: string | null;
    confirmation_url: string | null;
    price_id: string | null;
  }): {
    id: string;
    prefix: string;
    label: string;
    amount: string | null;
    currency: string | null;
    active: boolean;
    expiresAt: string | null;
    maxUses: number | null;
    uses: number;
    createdAt: string;
    token: string | null;
    checkoutUrl: string | null;
    inactiveMessage: string | null;
    confirmationMessage: string | null;
    confirmationUrl: string | null;
    embedSnippet: string | null;
    priceId: string | null;
  } {
    const token = r.checkout_token;
    const checkoutUrl = token ? this.checkoutUrl(token) : null;
    return {
      id: r.id,
      prefix: r.token_prefix,
      label: r.label,
      amount: r.amount,
      currency: r.currency,
      active: r.active,
      expiresAt: r.expires_at?.toISOString() ?? null,
      maxUses: r.max_uses === null ? null : Number(r.max_uses),
      uses: Number(r.uses),
      createdAt: r.created_at.toISOString(),
      token,
      checkoutUrl,
      inactiveMessage: r.inactive_message,
      confirmationMessage: r.confirmation_message,
      confirmationUrl: r.confirmation_url,
      embedSnippet: paymentLinkEmbedSnippet({
        checkoutUrl,
        amount: r.amount,
        currency: r.currency,
        label: r.label,
      }),
      priceId: r.price_id,
    };
  }

  async deactivatePaymentLink(merchantId: string, linkId: string, message?: string): Promise<{ deactivated: boolean }> {
    await this.getMerchant(merchantId);
    const parsed = parseInactiveMessage(message);
    if (!parsed.ok) {
      throw new PayError('A deactivation message is too long. Nothing was changed.', parsed.code);
    }
    const result = await this.sql`
      UPDATE pay.payment_links
         SET active = false,
             inactive_message = ${parsed.message}
       WHERE id = ${linkId} AND merchant_id = ${merchantId} AND active = true
    `;
    return { deactivated: result.count > 0 };
  }

  async openCheckoutSession(input: {
    linkToken: string;
    amount?: Amount;
    assetId?: string;
    geoCountry?: string;
    method?: string;
    riskBand?: string;
    payerName?: string;
  }): Promise<{ sessionToken: string; session: CheckoutSessionView }> {
    const categoryRule = await checkoutCategoryRule(this.sql, input.linkToken);
    if (categoryRule?.class === 'prohibited') assertCategoryAllows(categoryRule, null);
    const onlyRails = categoryRails(categoryRule) ?? undefined;
    const offeredMethod = await checkoutMethodFor(this.sql, this.checkoutMethodRails(onlyRails), input, this.now(), {
      categoryLimited: onlyRails !== undefined,
    });
    const decision = this.selectCheckoutRail(
      {
        geoCountry: input.geoCountry,
        method: offeredMethod,
        riskBand: input.riskBand,
      },
      onlyRails,
    );
    const adapter = decision.adapter;
    assertCategoryAllows(categoryRule, adapter.id);
    const method = this.checkoutRails.find((r) => r.railId === adapter.id)!.method;
    const payerName = adapter.checksPayerName ? givenPayerName(input.payerName) : null;
    if (adapter.checksPayerName && payerName === null) {
      throw new PayError('Give the name on the bank account you will pay from', 'pay.payer_name_required', { method });
    }

    const opened = await transaction(
      this.sql,
      async (tx) => {
        const link = await this.readLink(tx, input.linkToken, { forUpdate: true });

        const merchant = await this.lockMerchantEligibility(tx, link.merchantId);
        this.assertMerchantActive(merchant);
        const custody = paymentCustodyFor(this.custodyLayer, adapter);
        if (custody === 'merchant_wallet') paymentFeeBpsOf(merchant, this.defaultFeeBps);
        if (custody === 'partner') partnerFeeBpsOf(this.partnerFeeBps, adapter.id);

        const open = await tx<Array<{ n: string }>>`
          SELECT COUNT(*)::text AS n FROM pay.checkout_sessions
           WHERE link_id = ${link.id} AND status = 'open' AND expires_at > ${this.now()}
        `;
        const limit = publishedMaxOpenSessionsPerLink(this.maxOpenSessionsPerLink);
        if (Number.parseInt(open[0]?.n ?? '0', 10) >= limit) {
          throw new PayError(`Too many checkout sessions are already open on this payment link`, 'pay.checkout_busy', {
            limit,
          });
        }

        if (link.remainingUses !== null) {
          const waiting = await payableOnLink(tx, link.id);
          if (waiting >= link.remainingUses) {
            throw new PayError('a payment opened on this payment link is still waiting to be paid', 'pay.link_payment_waiting', {
              waiting,
            });
          }
        }

        const linkAmount = link.amount === null ? undefined : parseAmount(link.amount);
        const amount = linkAmount ?? input.amount;
        if (amount === undefined) {
          throw new PayError('This payment link needs the payer to state an amount', 'pay.checkout_amount_required');
        }
        if (amount <= 0n) throw new PayError('Payment amount must be positive', 'pay.invalid_amount');

        const currency = link.currency ?? input.assetId;
        if (!currency) {
          throw new PayError('This payment link needs the payer to state a currency', 'pay.checkout_amount_required');
        }

        const paymentId = randomUUID();
        const creationInput = {
          requestId: paymentId,
          merchantId: link.merchantId,
          profileId: link.profileId,
          amount,
          assetId: currency,
          method,
          railAdapter: adapter.id,
          metadata: { source: 'checkout', linkId: link.id },
        };
        await this.guards.beforePaymentAdmit({
          tx,
          kind: 'payment.create',
          paymentId,
          merchantId: link.merchantId,
          payload: paymentCreationPayload(creationInput, paymentId),
          replay: FRESH,
        });
        if (this.identityOperationAdmission)
          await preparePaymentAdmission(
            tx,
            {
              paymentId,
              merchantId: link.merchantId,
              kind: 'payment.create',
              payload: paymentCreationPayload(creationInput, paymentId),
            },
            async () => this.assertMerchantActive(merchant),
            this.identityAuthorityGuard,
          );
        const payment = await insertPayment(tx, { ...creationInput, id: paymentId, custody });
        if (custody === 'merchant_wallet') await allocateReceivingAddress(tx, link.merchantId, payment.id);
        if (payerName !== null) await recordGivenPayerName(tx, payment.id, payerName);

        await appendEvent(tx, payment.id, 'rail.selected', toRoutingDecisionRecord(decision));

        const sessionToken = `cs_${randomBytes(24).toString('base64url')}`;
        const rows = await tx<CheckoutSessionRow[]>`
          INSERT INTO pay.checkout_sessions (
            link_id, merchant_id, payment_id, token_hash, token_prefix,
            amount, currency, rail_adapter, expires_at
          ) VALUES (
            ${link.id}, ${link.merchantId}, ${payment.id},
            ${createHash('sha256').update(sessionToken).digest('hex')},
            ${sessionToken.slice(0, 10)},
            ${formatAmount(amount)}::numeric, ${currency}, ${adapter.id},
            ${new Date(this.now().getTime() + publishedCheckoutSessionTtlSeconds(this.checkoutSessionTtlSeconds) * 1000)}
          )
          RETURNING id, link_id, merchant_id, payment_id, amount, currency, rail_adapter, instruction, status, expires_at
        `;

        return { sessionToken, row: rows[0]!, label: link.label, method, creationInput };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );

    if (this.identityOperationAdmission) {
      try {
        await this.createPayment(opened.creationInput);
      } catch (error) {
        await this.sql`UPDATE pay.checkout_sessions SET status='cancelled',updated_at=now() WHERE id=${opened.row.id}`;
        throw error;
      }
    }
    const withInstruction = await this.ensureInstruction(opened.row);

    return {
      sessionToken: opened.sessionToken,
      session: toCheckoutSessionView(withInstruction, opened.label, opened.method),
    };
  }

  async getCheckoutSession(sessionToken: string): Promise<CheckoutSessionView> {
    const tokenHash = createHash('sha256').update(sessionToken).digest('hex');
    const rows = await this.sql<
      Array<CheckoutSessionRow & { label: string; confirmation_message: string | null; confirmation_url: string | null }>
    >`
      SELECT s.id, s.link_id, s.merchant_id, s.payment_id, s.amount::text, s.currency,
             s.rail_adapter, s.instruction, s.status, s.expires_at, l.label,
             l.confirmation_message, l.confirmation_url
        FROM pay.checkout_sessions s
        JOIN pay.payment_links l ON l.id = s.link_id
       WHERE s.token_hash = ${tokenHash}
    `;
    const row = rows[0];
    if (!row) throw new PayError('checkout session not found', 'pay.checkout_session_not_found');

    const method = this.checkoutRails.find((r) => r.railId === row.rail_adapter)?.method ?? 'crypto';

    if (row.status !== 'open') {
      const view = toCheckoutSessionView(row, row.label, method, {
        message: row.confirmation_message,
        url: row.confirmation_url,
      });
      return row.status === 'expired' ? { ...view, ...(await this.checkoutArrivals(row.payment_id, method)) } : view;
    }

    if (row.expires_at.getTime() <= this.now().getTime()) {
      await this.sql`
        UPDATE pay.checkout_sessions SET status = 'expired', updated_at = now()
         WHERE id = ${row.id} AND status = 'open'
      `;
      const view = toCheckoutSessionView({ ...row, status: 'expired' }, row.label, method);
      return { ...view, ...(await this.checkoutArrivals(row.payment_id, method)) };
    }

    const view = toCheckoutSessionView(await this.ensureInstruction(row), row.label, method);
    return { ...view, ...(await this.checkoutArrivals(row.payment_id, method)) };
  }

  private async checkoutArrivals(
    paymentId: string | null,
    method: string,
  ): Promise<Pick<CheckoutSessionView, 'progress' | 'heldForReview'>> {
    if (paymentId && method === NAME_CHECKED_METHOD && (await isHeldOpenPayment(this.sql, paymentId))) {
      return { progress: null, heldForReview: true };
    }
    return { progress: await this.checkoutProgress(paymentId) };
  }

  private async checkoutProgress(paymentId: string | null): Promise<CheckoutSessionView['progress']> {
    if (!paymentId) return null;
    const rows = await this.sql<Array<{ received: string | null; missing: string | null; confirming: string | null }>>`
      SELECT e.payload->>'received' AS received, e.payload->>'missing' AS missing, e.payload->>'confirming' AS confirming
        FROM pay.payment_events e
        JOIN pay.payments p ON p.id = e.payment_id
       WHERE e.payment_id = ${paymentId} AND e.event = 'rail.pending'
         -- Only while the payment still takes the rest: once it is authorized, captured or failed, "send the missing"
         -- would ask a payer for money nothing will count.
         AND p.status = 'created'
       ORDER BY e.seq DESC
       LIMIT 1
    `;
    const latest = rows[0];
    if (!latest?.received || !latest.missing) return null;
    const received = parseAmount(latest.received);
    const missing = parseAmount(latest.missing);
    if (received <= 0n || missing <= 0n) return null;
    const confirming = latest.confirming ? parseAmount(latest.confirming) : 0n;
    return { received: formatAmount(received), missing: formatAmount(missing), confirming: formatAmount(confirming) };
  }

  private async ensureInstruction(row: CheckoutSessionRow): Promise<CheckoutSessionRow> {
    if (!row.payment_id) return row;
    if (typeof row.instruction?.reference === 'string' && row.instruction.reference) return row;

    let railRef: string | null;
    try {
      railRef = (await this.authorize(row.payment_id)).railRef;
    } catch (err) {
      await this.sql`
        UPDATE pay.checkout_sessions SET status = 'cancelled', updated_at = now()
         WHERE id = ${row.id} AND status = 'open'
      `;
      throw err;
    }

    if (!railRef) return row;

    const instruction = { reference: railRef, amount: row.amount, currency: row.currency };
    await this.sql`
      UPDATE pay.checkout_sessions
         SET instruction = ${this.sql.json(instruction as never)}, updated_at = now()
       WHERE id = ${row.id} AND status = 'open'
    `;
    return { ...row, instruction };
  }

  async expireCheckoutSessions(): Promise<{ expired: number }> {
    const result = await this.sql`
      UPDATE pay.checkout_sessions
         SET status = 'expired', updated_at = now()
       WHERE status = 'open' AND expires_at <= ${this.now()}
    `;
    return { expired: result.count };
  }

  async createPayment(input: {
    requestId?: string;
    identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
    merchantId: string;
    profileId?: string | null;
    amount: Amount;
    assetId: string;
    method: string;
    railAdapter: string;
    instrument?: PaymentIntent['instrument'];
    customerRef?: string;
    metadata?: Record<string, string>;
    keyEnv?: 'live' | 'sandbox';
  }): Promise<PaymentView> {
    return lifecycle.createPayment(this.internal, input);
  }

  private async admitPaymentOperation<T>(
    input: PreparedLifecyclePaymentOperation,
    effect: (tx: Queryable, admitted: boolean) => Promise<T>,
  ): Promise<T> {
    return lifecycle.admitPaymentOperation(this.internal, input, effect);
  }

  private async classifyPaymentAdmission(tx: Queryable, input: PreparedLifecyclePaymentOperation): Promise<GuardReplay> {
    return lifecycle.classifyPaymentAdmission(this.internal, tx, input);
  }

  private async existingPaymentCreation(
    tx: Queryable,
    input: Parameters<PayService['createPayment']>[0],
    paymentId: string,
  ): Promise<PaymentView | null> {
    return lifecycle.existingPaymentCreation(this.internal, tx, input, paymentId);
  }

  async authorize(
    paymentId: string,
    options: { identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'] } = {},
  ): Promise<PaymentView> {
    return lifecycle.authorize(this.internal, paymentId, options);
  }

  async capture(
    paymentId: string,
    options: {
      amount?: Amount;
      identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
      keyEnv?: 'sandbox';
    } = {},
  ): Promise<PaymentView> {
    return lifecycle.capture(this.internal, paymentId, options);
  }

  private async finishBookedCapture(tx: Queryable, row: PaymentRow, booked: BookedCaptureCompletion): Promise<PaymentView> {
    return lifecycle.finishBookedCapture(this.internal, tx, row, booked);
  }

  async reconcileAuthorizedCaptures(input: CaptureReconcileInput, mode: CaptureReconcileMode): Promise<CaptureReconcileReport> {
    return lifecycle.reconcileAuthorizedCaptures(this.internal, input, mode);
  }

  async refund(
    paymentId: string,
    amount: Amount,
    options: {
      refundId?: string;
      keyEnv?: 'sandbox';
      identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
    } = {},
  ): Promise<PaymentView> {
    return refunds.refund(this.internal, paymentId, amount, options);
  }

  async voidAuthorization(paymentId: string, options: { voidId: string; reason?: string }): Promise<PaymentView> {
    return voids.voidAuthorization(this.internal, paymentId, options);
  }

  private async refundInner(
    paymentId: string,
    amount: Amount,
    options: {
      refundId?: string;
      keyEnv?: 'sandbox';
      identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
    },
  ): Promise<PaymentView> {
    return refunds.refundInner(this.internal, paymentId, amount, options);
  }

  private async settledPotForPayment(sql: Queryable, paymentId: string, merchantUserId: string): Promise<'proceeds' | 'user'> {
    return refunds.settledPotForPayment(this.internal, sql, paymentId, merchantUserId);
  }

  private async chargebackSettledPot(paymentId: string, merchantUserId: string): Promise<'proceeds' | 'user'> {
    return refunds.chargebackSettledPot(this.internal, paymentId, merchantUserId);
  }

  private async hasUnresolvedDispute(sql: Sql, merchantId: string, assetId: string): Promise<boolean> {
    return refunds.hasUnresolvedDispute(this.internal, sql, merchantId, assetId);
  }

  private async recognisedPayoutBook(input: {
    settlementId: string;
    merchantId: string;
    merchantUserId: string;
    window: string;
    assetId: string;
  }): Promise<'legacy' | 'proceeds'> {
    return refunds.recognisedPayoutBook(this.internal, input);
  }

  private async recoverBookedRefund(
    error: unknown,
    input: {
      key: string;
      paymentId: string;
      refundId: string;
      merchantId: string;
      merchantUserId: string;
      assetId: string;
      rail: string;
      amount: Amount;
    },
  ): Promise<{ tx: LedgerTx; source: 'clearing' | 'settled'; settledPot: 'proceeds' | 'user' } | null> {
    return refunds.recoverBookedRefund(this.internal, error, input);
  }

  async handleWebhook(railId: string, request: RailWebhookRequest): Promise<WebhookOutcome> {
    return webhooks.handleWebhook(this.internal, railId, request);
  }

  private async applyWebhook(adapter: RailAdapter, event: RailEvent): Promise<WebhookOutcome> {
    return webhooks.applyWebhook(this.internal, adapter, event);
  }

  private async markFailed(paymentId: string, failureCode: string): Promise<void> {
    return webhooks.markFailed(this.internal, paymentId, failureCode);
  }

  async markDisputed(
    paymentId: string,
    meta: {
      disputeId: string;
      reasonCode?: string | null;
      ledgerWire?: 'posted' | 'refused';
      ledgerTxId?: string | null;
    },
  ): Promise<PaymentView> {
    return webhooks.markDisputed(this.internal, paymentId, meta);
  }

  private async markDisputedIfLive(paymentId: string, meta: Parameters<PayService['markDisputed']>[1]): Promise<boolean> {
    return webhooks.markDisputedIfLive(this.internal, paymentId, meta);
  }

  private async restoreAfterWonDispute(paymentId: string, disputeId: string): Promise<void> {
    return webhooks.restoreAfterWonDispute(this.internal, paymentId, disputeId);
  }

  async heldClearing(merchantId: string, assetId?: string): Promise<HeldClearing[]> {
    return heldClearingOf(this.internal.sql, merchantId, assetId);
  }

  async settleWindow(input: {
    merchantId: string;
    window: string;
    assetId: string;
    from?: Date;
    to?: Date;
    keyEnv?: 'sandbox';
  }): Promise<SettlementRecord> {
    return settlement.settleWindow(this.internal, input);
  }

  private async postPendingSettlement(
    settlementId: string,
    replay: GuardReplay,
    span?: { setAttribute: (k: string, v: string | number) => void },
  ): Promise<SettlementRecord> {
    return settlement.postPendingSettlement(this.internal, settlementId, replay, span);
  }

  private async notifyPayAffiliateAccrue(posted: SettlementRecord, merchantUserId: string): Promise<void> {
    return settlement.notifyPayAffiliateAccrue(this.internal, posted, merchantUserId);
  }

  async sweepAffiliateAccruals(limit?: number): Promise<settlement.PayAffiliateAccrualSweepResult> {
    return settlement.sweepAffiliateAccruals(this.internal, limit);
  }

  private async prepareSettlement(input: {
    merchantId: string;
    window: string;
    assetId: string;
    from?: Date;
    to?: Date;
  }): Promise<SettlementRecord> {
    return settlement.prepareSettlement(this.internal, input);
  }

  async releasePendingSettlement(input: { settlementId: string; reason: string }): Promise<SettlementRecord> {
    return settlement.releasePendingSettlement(this.internal, input);
  }

  private async accountRailOutcome(input: {
    kind: 'failure' | 'success' | 'throw';
    target: PayHaltTarget;
    railId: string;
    failureCode?: string | null;
    eventKey?: string;
    connection?: Sql;
  }): Promise<void> {
    return settlement.accountRailOutcome(this.internal, input);
  }

  async payoutSettlement(input: {
    settlementId: string;
    railId: string;
    destination?: { kind: string; ref: string };
    identityAuthority?: import('@intafaced/contracts').IdentityOperationIntent['authority'];
    keyEnv?: 'sandbox';
  }): Promise<SettlementRecord> {
    return payouts.payoutSettlement(this.internal, input);
  }

  async reconcileDispatchedPayout(settlementId: string): Promise<SettlementRecord> {
    return payouts.reconcileDispatchedPayout(this.internal, settlementId);
  }

  private async resolvePayoutDestination(railId: string, merchantId: string, connection?: Sql): Promise<{ kind: string; ref: string }> {
    return payouts.resolvePayoutDestination(this.internal, railId, merchantId, connection);
  }

  async getSettlement(settlementId: string, connection: Queryable = this.sql): Promise<SettlementRecord> {
    return payouts.getSettlement(this.internal, settlementId, connection);
  }

  async listSettlements(input: {
    merchantId: string;
    status?: SettlementStatus;
    limit?: number;
    cursor?: string;
    search?: string;
    assetId?: string;
    from?: string;
    to?: string;
  }): Promise<SettlementPage> {
    return payouts.listSettlements(this.internal, input);
  }

  async readSettlement(settlementId: string): Promise<SettlementRead> {
    return payouts.readSettlement(this.internal, settlementId);
  }

  async listSettlementLines(input: { settlementId: string; limit?: number; cursor?: string }): Promise<SettlementLinePage> {
    return payouts.listSettlementLines(this.internal, input);
  }

  private async settlementPage(rows: SettlementDetailRow[], limit: number): Promise<SettlementPage> {
    return payouts.settlementPage(this.internal, rows, limit);
  }

  async getPayment(paymentId: string): Promise<PaymentView> {
    return paymentReads.getPayment(this.internal, paymentId);
  }

  async history(paymentId: string, requestedLimit?: number): Promise<PaymentEventRecord[]> {
    return paymentReads.history(this.internal, paymentId, requestedLimit);
  }

  async clearingBalance(merchantId: string, assetId: string): Promise<Amount> {
    return paymentReads.clearingBalance(this.internal, merchantId, assetId);
  }

  async merchantBalance(merchantId: string, assetId: string): Promise<Amount> {
    return paymentReads.merchantBalance(this.internal, merchantId, assetId);
  }

  async openChargeback(input: {
    disputeId: string;
    paymentId: string;
    merchantId: string;
    amount: string;
    assetId: string;
    keyEnv?: 'sandbox';
  }): Promise<{ txId: string; openingTxId: string | null; shortfallTxId: string | null }> {
    return chargebacks.openChargeback(this.internal, input);
  }

  private async chargebackSplit(
    paymentId: string,
    disputeId: string,
    amount: Amount,
    settledPot: 'proceeds' | 'user',
    compute: () => Promise<{ fromClearing: Amount; fromMerchantBalance: Amount; shortfall: Amount; uncovered?: Amount }>,
  ): Promise<ChargebackSplit> {
    return chargebacks.chargebackSplit(this.internal, paymentId, disputeId, amount, settledPot, compute);
  }

  private async voidChargebackPlan(
    paymentId: string,
    disputeId: string,
    planSeq: string,
    idempotencyKey: string,
  ): Promise<{ id: string } | null> {
    return chargebacks.voidChargebackPlan(this.internal, paymentId, disputeId, planSeq, idempotencyKey);
  }

  private async ensureChargebackPlanLive(paymentId: string, disputeId: string, plan: ChargebackSplit): Promise<void> {
    return chargebacks.ensureChargebackPlanLive(this.internal, paymentId, disputeId, plan);
  }

  private async bookDisputeResolution(input: {
    disputeId: string;
    paymentId: string;
    merchantId: string;
    amount: string;
    assetId: string;
    outcome: 'won' | 'lost' | 'closed';
    amountExplicit?: boolean;
  }): Promise<ChargebackLedgerEffect> {
    return chargebacks.bookDisputeResolution(this.internal, input);
  }

  private async reverseChargeback(input: {
    disputeId: string;
    paymentId: string;
    merchantId: string;
    amount: string;
    assetId: string;
    amountExplicit?: boolean;
  }): Promise<ChargebackLedgerEffect> {
    return chargebacks.reverseChargeback(this.internal, input);
  }

  private chargebackLedgerRefusal(e: unknown): PayError {
    return chargebacks.chargebackLedgerRefusal(this.internal, e);
  }

  private async throwUnfundedChargebackShortfall(input: {
    paymentId: string;
    disputeId: string;
    openingTxId: string | null;
    shortfall?: string;
    fund?: string;
  }): Promise<never> {
    return chargebacks.throwUnfundedChargebackShortfall(this.internal, input);
  }

  private async recordChargebackLedgerEffect(
    paymentId: string,
    disputeId: string,
    effect: Parameters<typeof chargebackLedgerEffect>[0],
  ): Promise<void> {
    return chargebacks.recordChargebackLedgerEffect(this.internal, paymentId, disputeId, effect);
  }

  private async withChargebackOutcomeLock<T>(disputeId: string, fn: () => Promise<T>): Promise<T> {
    return chargebacks.withChargebackOutcomeLock(this.internal, disputeId, fn);
  }

  private enqueueChargebackOutcome<T>(disputeId: string, run: () => Promise<T>): Promise<T> {
    return chargebacks.enqueueChargebackOutcome(this.internal, disputeId, run);
  }

  private async withChargebackOutcomeSlot<T>(run: () => Promise<T>): Promise<T> {
    return chargebacks.withChargebackOutcomeSlot(this.internal, run);
  }

  private acquireChargebackOutcomeSlot(): Promise<void> {
    return chargebacks.acquireChargebackOutcomeSlot(this.internal);
  }

  private releaseChargebackOutcomeSlot(): void {
    return chargebacks.releaseChargebackOutcomeSlot(this.internal);
  }

  private async lockChargebackOutcome<T>(disputeId: string, fn: () => Promise<T>): Promise<T> {
    return chargebacks.lockChargebackOutcome(this.internal, disputeId, fn);
  }

  private async chargebackBookedTx(key: string): Promise<LedgerTx | null> {
    return chargebacks.chargebackBookedTx(this.internal, key);
  }

  private async recordChargebackPlanConflict(input: {
    merchantId: string;
    disputeId: string;
    paymentId: string;
    amount: string;
    assetId: string;
    reasonCode: string | null;
    railEventId: string;
    railId: string;
    storedStatus: DisputeCaseStatus;
    outcome: RailResolutionOutcome;
    evidenceDueBy: Date | null;
  }): Promise<void> {
    return chargebacks.recordChargebackPlanConflict(this.internal, input);
  }

  private async postChargebackOpenOrRefuse(input: {
    disputeId: string;
    paymentId: string;
    merchantId: string;
    amount: string;
    assetId: string;
  }): Promise<{ ledgerPost?: { txId: string }; ledgerRefuse?: ChargebackLedgerRefuse }> {
    return chargebacks.postChargebackOpenOrRefuse(this.internal, input);
  }

  private async view(sql: Queryable, row: PaymentRow): Promise<PaymentView> {
    const totals = await totalsFor(sql, row.id);
    return { ...toPayment(row), capturedAmount: totals.captured, refundedAmount: totals.refunded, customerRef: totals.customerRef };
  }

  private assertMerchantActive(merchant: MerchantRecord): void {
    if (merchant.status !== 'active') {
      throw new PayError(`Merchant ${merchant.id} is ${merchant.status}`, 'pay.merchant_inactive');
    }
    const kybRefuse = merchantKybMoneyGateRefusal({
      merchantId: merchant.id,
      status: merchant.status,
      kybStatus: merchant.kybStatus,
      valueMovement: this.valueMovement,
    });
    if (kybRefuse) {
      throw new PayError(kybRefuse.message, kybRefuse.code, kybRefuse.detail);
    }
  }

  private portalFail(message: string, code: PayErrorCode): never {
    throw new PayError(message, code);
  }

  listPayoutDestinations(input: { merchantId: string; limit?: number; cursor?: string }) {
    return listMerchantPayoutDestinations(this.sql, input, (message, code) => this.portalFail(message, code), this.now());
  }

  setDefaultPayoutDestination(input: { merchantId: string; destinationId: string }) {
    return setDefaultMerchantPayoutDestination(this.sql, input, (message, code) => this.portalFail(message, code), this.now());
  }

  removePayoutDestination(input: { merchantId: string; destinationId: string }) {
    return removeMerchantPayoutDestination(this.sql, input, (message, code) => this.portalFail(message, code));
  }

  listRefunds(input: Parameters<typeof listMerchantRefunds>[2]) {
    return listMerchantRefunds(this.sql, this.ledger, input, (message, code) => this.portalFail(message, code));
  }

  locateRefund(refundEventId: string) {
    return locateRefundMerchant(this.sql, refundEventId, (message, code) => this.portalFail(message, code));
  }

  readRefund(refundEventId: string) {
    return readMerchantRefund(this.sql, this.ledger, refundEventId, (message, code) => this.portalFail(message, code));
  }

  listStatement(input: Parameters<typeof listMerchantStatement>[2]) {
    return listMerchantStatement(this.sql, this.ledger, input, (message, code) => this.portalFail(message, code));
  }

  private async paymentIsSandbox(sql: Queryable, paymentId: string): Promise<boolean> {
    const rows = await sql<Array<{ sandbox: string | null }>>`
      SELECT payload->>'sandbox' AS sandbox
        FROM pay.payment_events
       WHERE payment_id = ${paymentId} AND event = 'created'
       LIMIT 1
    `;
    return rows[0]?.sandbox === 'true';
  }

  private async settlementIncludesSandbox(sql: Queryable, settlementId: string): Promise<boolean> {
    const rows = await sql<Array<{ ok: number }>>`
      SELECT 1 AS ok
        FROM pay.payment_events inc
        JOIN pay.payment_events created
          ON created.payment_id = inc.payment_id AND created.event = 'created'
       WHERE inc.event = 'settlement.included'
         AND inc.payload->>'settlementId' = ${settlementId}
         AND created.payload->>'sandbox' = 'true'
       LIMIT 1
    `;
    return rows.length > 0;
  }

  private refuseSandboxLive(sandbox: boolean, request: PostRequest): void {
    if (!sandbox) return;
    const live = liveAccountsIn(request);
    if (live.length === 0) return;
    throw new PayError('A sandbox payment cannot post to a live ledger account. NOTHING WAS POSTED.', 'pay.sandbox_live_account_refused', {
      accounts: live.map((account) =>
        account.purpose
          ? `${account.ownerType}:${account.ownerId}:${account.kind}:${account.purpose}`
          : `${account.ownerType}:${account.ownerId}:${account.kind}`,
      ),
    });
  }

  readPayoutLifecycle(settlementId: string) {
    return readPayoutLifecycleProjection(this.sql, settlementId, (message, code) => this.portalFail(message, code));
  }
}

function toCheckoutSessionView(
  row: CheckoutSessionRow,
  label: string,
  method: string,
  confirmation?: { message: string | null; url: string | null },
): CheckoutSessionView {
  const reference = typeof row.instruction?.reference === 'string' ? row.instruction.reference : null;
  return {
    id: row.id,
    status: row.status,
    label,
    amount: formatAmount(parseAmount(row.amount)),
    currency: row.currency,
    method,
    expiresAt: row.expires_at.toISOString(),
    instruction: reference ? { reference, amount: formatAmount(parseAmount(row.amount)), currency: row.currency } : null,
    confirmationMessage: confirmation?.message ?? null,
    confirmationUrl: confirmation?.url ?? null,
  };
}

function chargebackOutcomeSlotCount(slots: number | undefined): number {
  const value = slots ?? 1;
  if (!Number.isInteger(value) || value < 1) {
    throw new Error('pay.chargeback_outcome_slots: chargebackOutcomeSlots must be an integer of at least 1');
  }
  return value;
}

export type ChargebackSplit = {
  fromClearing: Amount;
  fromMerchantBalance: Amount;
  shortfall: Amount;
  settledPot: 'proceeds' | 'user';
  planSeq: string;
  amount: string;
  replayed: boolean;
};

export type ChargebackPlan = {
  amount: string;
  fromClearing: string;
  fromMerchantBalance: string;
  shortfall?: string;
  settledPot?: 'proceeds' | 'user';
  seq: string;
};

export interface KybActor {
  readonly id: string;
  readonly scope: string;
}
