import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import { MISMATCH_CLASSIFICATIONS, MISMATCH_KINDS, ORDER_TABS, REMARK_MAX } from '@intafaced/contracts/p2p-procedures';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import { codedCancelReason, isCodedCancelText, resolvedByOf } from './cancel-reasons.js';
import { p2pCancelReasonAllowed } from '@intafaced/contracts/p2p-cancel';
import { checkOfferLimit, NO_OFFER_LIMITS, type OfferLimitPolicy } from './merchant-limits.js';
import type { MerchantStatus } from './merchant-programme.js';
import { isSupportedFiat } from '@intafaced/config';
import type { EventBus } from '@intafaced/events';
import {
  POST_IN_FLIGHT_BOUND_SECONDS,
  compare,
  formatAmount,
  parseAmount,
  div,
  mul,
  mulBps,
  sub,
  tradeEscrowAccount,
  userAvailable,
  type Amount,
  refusedWith,
} from '@intafaced/ledger-client';
import type { P2pLedger } from './ledger-client.js';
import {
  DepthError,
  boardRowToOffer,
  claimWriteKey,
  disputeOpenForTrade,
  eitherBlocked,
  lockContactPair,
  encodeOfferCursor,
  type BoardSort,
  finishWriteKey,
  insertChatMessage,
  listChatMessages,
  listContacts,
  markChatRead,
  releasedCounts,
  requestHash,
  selectOfferBoard,
  setContact,
  throwWriteClaim,
  tradesCsv,
  tradesReleasedIn30Days,
  unreadChatCount,
  type ChatMessage,
} from './customer-depth.js';
import { lockInstrumentOwners } from './instrument-lock.js';
import {
  bulkOffers,
  listTodos,
  readPresence,
  setPresence,
  type BulkAction,
  type BulkOutcome,
  type Presence,
  type PresenceMode,
  type PresenceWindow,
  type TodoItem,
} from './merchant-console.js';
import type { P2pLimitDetails } from '@intafaced/contracts';
import {
  BUYER_CANCEL_REASON_PREFIX,
  BUYER_TIMEOUT_REASON,
  ONGOING_TRADE_STATUSES,
  pairLimitRefusal,
  type TakeLimits,
} from './take-limits.js';
import { completionRates, toAppeal, type AppealRecord, type CompletionRates } from './completion-rate.js';
import {
  OrderListError,
  TAB_STATUSES,
  decodeTradeCursor,
  encodeTradeCursor,
  parseOrderListFilter,
  type OrderTab,
  type RawOrderListFilter,
} from './order-list.js';
import {
  ExportPolicyError,
  assertFormatBuilt,
  assertRangeWithinCap,
  assertRowsWithinCap,
  nextUtcMidnight,
  requireSetting,
  startOfUtcDay,
  RECEIPT_QUOTA_LOCK_CLASS,
  EXPORT_QUOTA_LOCK_CLASS,
  type ExportFormat,
  type ExportPolicy,
} from './export-receipt.js';
import { ownStats, payTiming, type OwnStats } from './user-center.js';
import {
  ReviewError,
  editReview,
  leaveReview,
  listReviews,
  moderateReview,
  replyReview,
  reviewRatingOf,
  tradeReviews,
  type ReviewRating,
  type ReviewRatingCounts,
  type ReviewRecord,
} from './reviews.js';
import {
  assertWithinBounds,
  effectivePrice,
  partiesFor,
  quantiseFiat,
  quote,
  PricingError,
  type PriceType,
  type ReferencePriceSource,
} from './pricing.js';
import { adOutsideBand } from './price-guard.js';
import { brokenRuleClass, type AdContentRules } from './ad-content-rules.js';
import {
  AD_MAX_METHODS_SETTING,
  distinctMethodCount,
  requirementsNeedHistory,
  takerRequirementsOf,
  unmetRequirement,
  type TakerRequirements,
} from './taker-requirements.js';
import {
  asKycTier,
  fiatPostingPolicy,
  needsOrderHistory,
  POSTING_THRESHOLDS_SETTING,
  postingChecks,
  type FiatPostingPolicy,
  type FiatPostingThreshold,
  type PostingCheck,
  type PostingThresholds,
} from './posting-eligibility.js';
import {
  buyAdRangeRefusal,
  isVerificationTier,
  remaining,
  verificationBuyRefusal,
  type VerificationLimitConfig,
  type VerificationTier,
} from './verification-limits.js';
import {
  DEFAULT_DEADLINES,
  assertTransition,
  deadlineFor,
  escalationDeadline,
  holdsEscrow,
  isTerminal,
  timeoutActionFor,
  withDeadline,
  TradeStateError,
  type DeadlinePolicy,
  type Deadlines,
  type TradeResolution,
  type TradeStatus,
  TRADE_RESOLUTIONS,
  TRADE_STATUSES,
} from './state.js';
import {
  DEFAULT_XP_POLICY,
  EMPTY_COUNTERS,
  applyOutcome,
  snapshotOf,
  xpFor,
  xpKey,
  type P2pXpAction,
  type ReputationCounters,
  type ReputationSnapshot,
  type TradeOutcome,
  type XpPolicy,
} from './reputation.js';
import {
  InstrumentError,
  methodIdFromOfferEntry,
  methodIdKey,
  methodsWithLiveDestination,
  missingSellDestinations,
  sellOfferBoardable,
  type MethodSettlement,
} from './instruments.js';
import { P2P_COPY, resolveP2pCopy } from './user-copy.js';
import type { DelistReason, DenialSink, InstrumentHeader } from './instrument-service.js';
import { recordSwallowed, withMoneySpan, withSpan } from './tracing.js';
import { affiliateLegAfterP2pRelease, NoopAffiliateAccrue, type AffiliateAccruePort, type AffiliateP2pFeeLeg } from './affiliate-accrue.js';
import { fireAffiliatePayout, NoopAffiliatePayout, type AffiliatePayoutPort } from './affiliate-payout.js';
import { nextReminderAt, type ReminderPolicy, type ReminderState } from './seller-reminders.js';
import { assertMismatchAmount, classifyMismatch, type MismatchKind, type MismatchReport } from './amount-mismatch.js';
import { railMismatch, type PaymentRail, type RailMismatch } from './rail-validate.js';
import { CounterpartyStateUnavailableError, type CounterpartyStatePort } from './counterparty-state.js';
import {
  ADVERTISER_TERMS_SETTING,
  AdvertiserTermsError,
  type AdvertiserTerms,
  type AdvertiserTermsAcceptance,
  type AdvertiserTermsState,
} from './advertiser-terms.js';
import { MAX_EVIDENCE_PER_CALL } from '@intafaced/contracts/p2p-call-schemas';

export type P2pErrorCode =
  | 'p2p.contract_escrow_unavailable'
  | 'p2p.ledger_escrow_off'
  | 'p2p.escrow_contract_held'
  | 'p2p.escrow_deal_mismatch'
  | 'p2p.escrow_kind_immutable'
  | 'p2p.non_instant_not_accepted'
  | 'p2p.floating_not_allowed_for_method'
  | 'p2p.content_rule_violation'
  | 'p2p.content_rules_invalid'
  | 'p2p.posting_threshold_not_met'
  | 'p2p.posting_thresholds_invalid'
  | 'p2p.methods_over_cap'
  | 'p2p.requirement_not_met'
  | 'p2p.dispute_before_settlement'
  | 'p2p.quote_not_found'
  | 'p2p.quote_mismatch'
  | 'p2p.quote_expired'
  | 'p2p.quote_changed'
  | 'p2p.active_order_cap'
  | 'p2p.buying_restricted'
  | 'p2p.release_window_out_of_bounds'
  | 'p2p.insufficient_balance'
  | 'p2p.offer_has_open_trades'
  | 'p2p.offer_private'
  | 'p2p.share_link_expired'
  | 'p2p.share_link_revoked'
  | 'p2p.schedule_invalid'
  | 'p2p.maker_offline'
  | 'p2p.counterparty_unavailable'
  | 'p2p.counterparty_unverifiable'
  | 'p2p.bulk_scope_invalid'
  | 'p2p.edit_quota_reached'
  | 'p2p.offer_unfunded'
  | 'p2p.remind_too_early'
  | 'p2p.remind_rate_limited'
  | 'p2p.mismatch_report_exists'
  | 'p2p.remark_case_exists'
  | 'p2p.remark_not_payee'
  | 'p2p.remark_invalid'
  | 'rail.bank'
  | 'p2p.method_not_rail_validated'
  | 'p2p.rail_mismatch'
  | 'p2p.pair_limit_exceeded'
  | 'p2p.method_delisted'
  | 'p2p.offer_not_found'
  | 'p2p.offer_not_active'
  | 'p2p.method_in_use'
  | 'p2p.offer_method_unsupported'
  | 'p2p.self_trade'
  | 'p2p.trade_not_found'
  | 'p2p.trade_exists'
  | 'p2p.trade_id_required'
  | 'p2p.not_a_party'
  | 'p2p.not_the_seller'
  | 'p2p.cancel_after_paid'
  | 'p2p.cancel_reason_invalid'
  | 'p2p.owner_decision_pending'
  | 'p2p.not_the_buyer'
  | 'p2p.dispute_not_found'
  | 'p2p.dispute_already_open'
  | 'p2p.dispute_already_resolved'
  | 'p2p.escrow_missing'
  | 'p2p.trade_moved'
  | 'p2p.trading_disabled'
  | 'p2p.dispute_evidence_rejected'
  | 'p2p.erase_blocked'
  | 'p2p.erase_raced'
  | 'p2p.ruling_not_attributed'
  | 'p2p.merchant_ineligible'
  | 'p2p.merchant_exists'
  | 'p2p.merchant_not_found'
  | 'p2p.merchant_reason_required'
  | 'p2p.merchant_transition_invalid'
  | 'p2p.offer_limit_exceeded'
  | 'p2p.merchant_history_limit_unset'
  | 'p2p.offer_list_limit_unset'
  | 'p2p.dispute_list_limit_unset'
  | 'p2p.late_settlements_list_limit_unset'
  | 'p2p.trade_list_limit_unset'
  | 'p2p.sweep_settlements_limit_unset'
  | 'p2p.sweep_deadlines_limit_unset'
  | 'p2p.invalid_fee_bps'
  | 'p2p.fee_bps_unset'
  | 'p2p.escrow_deadline_unset'
  | 'p2p.invalid_escrow_deadline'
  | 'p2p.instrument_retention_unset'
  | 'p2p.invalid_instrument_retention'
  | 'p2p.payment_deadline_unset'
  | 'p2p.invalid_payment_deadline'
  | 'p2p.release_deadline_unset'
  | 'p2p.invalid_release_deadline'
  | 'p2p.dispute_sla_unset'
  | 'p2p.invalid_dispute_sla'
  | 'p2p.dispute_escalation_recheck_unset'
  | 'p2p.invalid_dispute_escalation_recheck'
  | 'p2p.sweep_interval_unset'
  | 'p2p.invalid_sweep_interval'
  | 'p2p.release_unpostable'
  | 'p2p.moderation_unreachable'
  | 'p2p.not_a_moderator'
  | 'p2p.chat_thread_unset'
  | 'p2p.public_profile_unavailable'
  | 'p2p.instrument_kms_required'
  | 'p2p.escrow_terms_unproven'
  | 'p2p.escrow_lock_uncertain'
  | 'p2p.idempotency_conflict'
  | 'p2p.idempotency_in_progress'
  | 'p2p.offer_cursor_invalid'
  | 'p2p.blocked'
  | 'p2p.appeal_used'
  | 'p2p.appeal_not_eligible'
  | 'p2p.reason_required'
  | 'p2p.cursor_invalid'
  | 'p2p.filter_invalid'
  | 'p2p.config_unset'
  | 'p2p.export_format_unbuilt'
  | 'p2p.export_range_too_large'
  | 'p2p.export_too_many_rows'
  | 'p2p.export_quota_reached'
  | 'p2p.receipt_quota_reached'
  | 'p2p.receipt_not_available'
  | 'p2p.user_not_found'
  | 'p2p.offer_update_empty'
  | 'p2p.chat_attachment_unwired'
  | 'p2p.chat_text_required'
  | 'p2p.chat_list_limit_unset'
  | 'p2p.export_range_invalid'
  | 'p2p.contact_self'
  | 'p2p.block_open_order'
  | 'p2p.appeal_decided'
  | 'p2p.appeal_not_found'
  | 'p2p.appeal_self_decision'
  | 'p2p.ops_offers_limit_unset'
  | 'p2p.ops_trades_limit_unset'
  | 'p2p.ops_cursor_invalid'
  | 'p2p.ops_count_invalid'
  | 'p2p.dispute_resolve_no_four_eyes'
  | 'p2p.dispute_resolve_approval_mismatch'
  | 'p2p.dispute_resolve_approval_consumed'
  | 'p2p.verification_limits_unset'
  | 'p2p.verification_limits_invalid'
  | 'p2p.verification_level_unwired'
  | 'p2p.verification_limit_currency'
  | 'p2p.verification_order_min'
  | 'p2p.verification_order_max'
  | 'p2p.verification_daily_limit'
  | 'p2p.verification_lifetime_limit'
  | 'p2p.security_change_lock_unset'
  | 'p2p.invalid_security_change_lock'
  | 'p2p.security_change_lock_unwired'
  | 'p2p.review_not_eligible'
  | 'p2p.review_exists'
  | 'p2p.explanation_required'
  | 'p2p.review_list_limit_unset';

const NATURAL_PERSON_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isNaturalPersonId = (id: string | null | undefined): boolean => typeof id === 'string' && NATURAL_PERSON_ID.test(id);

const FundsRefusalFigures = z.object({ availableBalance: z.string(), requested: z.string() });

function shortBalance(err: unknown, asset: string): P2pError {
  const figures = FundsRefusalFigures.parse(err);
  return shortOf(parseAmount(figures.availableBalance), parseAmount(figures.requested), asset, 'this order; nothing was held');
}

interface BuyAdRange {
  tier: string | undefined;
  fiatCurrency: string;
  priceType: PriceType;
  price: Amount;
  minAmt: Amount;
  maxAmt: Amount;
}

function outOfBand(maxBps: number | null): PricingError {
  return new PricingError(
    `This ad's price is more than ${maxBps ?? 0} basis points from the reference price, so it stays hidden until its price or the reference is back inside`,
    'p2p.price_out_of_range',
  );
}

function noReference(asset: string, fiatCurrency: string, what: 'posted' | 'resumed'): PricingError {
  return new PricingError(
    `No ${fiatCurrency} / ${asset} reference price is published, so a floating ad cannot be priced or ${what}; a fixed price still posts`,
    'p2p.reference_price_unavailable',
  );
}

function shortOf(free: Amount, requested: Amount, asset: string, what: string): P2pError {
  const available = formatAmount(free);
  const shortBy = formatAmount(sub(requested, free));
  return new P2pError(`Your free ${asset} balance is ${available}, ${shortBy} short of ${what}`, 'p2p.insufficient_balance', {
    until: null,
    available,
    shortBy,
  });
}

export class P2pError extends Error {
  constructor(
    message: string,
    readonly code: P2pErrorCode,
    readonly limit?: P2pLimitDetails,
  ) {
    super(message);
    this.name = 'P2pError';
  }
}

export function unknownTrade(tradeId: string): P2pError {
  return new P2pError(`Trade ${tradeId} not found`, 'p2p.trade_not_found');
}

function assertReviewListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.reviewListLimitUnset), 'p2p.review_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.reviewListLimitUnset), 'p2p.review_list_limit_unset');
  }
  return Math.min(200, n);
}

export function assertOfferListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.offerListLimitUnset), 'p2p.offer_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.offerListLimitUnset), 'p2p.offer_list_limit_unset');
  }
  return Math.min(200, n);
}

export function assertDisputeListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.disputeListLimitUnset), 'p2p.dispute_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.disputeListLimitUnset), 'p2p.dispute_list_limit_unset');
  }
  return Math.min(200, n);
}

export function assertLateSettlementsListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.lateSettlementsListLimitUnset), 'p2p.late_settlements_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.lateSettlementsListLimitUnset), 'p2p.late_settlements_list_limit_unset');
  }
  return Math.min(200, n);
}

export function assertTradeListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.tradeListLimitUnset), 'p2p.trade_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.tradeListLimitUnset), 'p2p.trade_list_limit_unset');
  }
  return Math.min(200, n);
}

export function assertSweepSettlementsLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.sweepSettlementsLimitUnset), 'p2p.sweep_settlements_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.sweepSettlementsLimitUnset), 'p2p.sweep_settlements_limit_unset');
  }
  return Math.min(200, n);
}

export function assertSweepDeadlinesLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.sweepDeadlinesLimitUnset), 'p2p.sweep_deadlines_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.sweepDeadlinesLimitUnset), 'p2p.sweep_deadlines_limit_unset');
  }
  return Math.min(200, n);
}

export function publishedFeeBps(feeBps: number | null | undefined): number {
  if (feeBps == null) {
    throw new P2pError('P2P_FEE_BPS is unset — refusing rather than inventing a house take', 'p2p.fee_bps_unset');
  }
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 9_999) {
    throw new P2pError(`fee_bps must be an integer in 0..9999, got ${feeBps}`, 'p2p.invalid_fee_bps');
  }
  return feeBps;
}

export function publishedEscrowDeadlineSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_ESCROW_DEADLINE_SECONDS is unset — refusing rather than inventing 120s', 'p2p.escrow_deadline_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 30) {
    throw new P2pError(`P2P_ESCROW_DEADLINE_SECONDS must be an integer ≥ 30, got ${seconds}`, 'p2p.invalid_escrow_deadline');
  }
  return seconds;
}

export function publishedInstrumentRetentionDays(days: number | null | undefined): number {
  if (days == null) {
    throw new P2pError('P2P_INSTRUMENT_RETENTION_DAYS is unset — refusing rather than inventing 90d', 'p2p.instrument_retention_unset');
  }
  if (!Number.isInteger(days) || days < 30 || days > 3_650) {
    throw new P2pError(`P2P_INSTRUMENT_RETENTION_DAYS must be an integer in 30..3650, got ${days}`, 'p2p.invalid_instrument_retention');
  }
  return days;
}

export function publishedPaymentDeadlineSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_PAYMENT_DEADLINE_SECONDS is unset — refusing rather than inventing 15m', 'p2p.payment_deadline_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 60) {
    throw new P2pError(`P2P_PAYMENT_DEADLINE_SECONDS must be an integer ≥ 60, got ${seconds}`, 'p2p.invalid_payment_deadline');
  }
  return seconds;
}

export function publishedReleaseDeadlineSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_RELEASE_DEADLINE_SECONDS is unset — refusing rather than inventing 30m', 'p2p.release_deadline_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 60) {
    throw new P2pError(`P2P_RELEASE_DEADLINE_SECONDS must be an integer ≥ 60, got ${seconds}`, 'p2p.invalid_release_deadline');
  }
  return seconds;
}

export function publishedDisputeSlaSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_DISPUTE_SLA_SECONDS is unset — refusing rather than inventing 7d', 'p2p.dispute_sla_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 3600) {
    throw new P2pError(`P2P_DISPUTE_SLA_SECONDS must be an integer ≥ 3600, got ${seconds}`, 'p2p.invalid_dispute_sla');
  }
  return seconds;
}

export function publishedDisputeEscalationRecheckSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError(
      'P2P_DISPUTE_ESCALATION_RECHECK_SECONDS is unset — refusing rather than inventing 1h',
      'p2p.dispute_escalation_recheck_unset',
    );
  }
  if (!Number.isInteger(seconds) || seconds < 60) {
    throw new P2pError(
      `P2P_DISPUTE_ESCALATION_RECHECK_SECONDS must be an integer ≥ 60, got ${seconds}`,
      'p2p.invalid_dispute_escalation_recheck',
    );
  }
  return seconds;
}

export function publishedSweepIntervalSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_SWEEP_INTERVAL_SECONDS is unset — refusing rather than inventing 30s', 'p2p.sweep_interval_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 5) {
    throw new P2pError(`P2P_SWEEP_INTERVAL_SECONDS must be an integer ≥ 5, got ${seconds}`, 'p2p.invalid_sweep_interval');
  }
  return seconds;
}

export function assertReleasePostable(amount: Amount, feeBps: number): void {
  const published = publishedFeeBps(feeBps);
  const fee = mulBps(amount, published);
  if (amount - fee <= 0n) {
    throw new P2pError(
      `Trade amount is too small for a ${feeBps} bps fee — after the fee the buyer would receive nothing. Raise the size or set fee to 0.`,
      'p2p.release_unpostable',
    );
  }
}

export interface TradeInstrumentAttacher {
  duringTake<T>(run: (sink: DenialSink) => Promise<T>): Promise<T>;

  attachToTrade(
    tx: Queryable,
    input: { tradeId: string; sellerId: string; takerId: string; methodId: string; fiatCurrency: string; sink: DenialSink },
  ): Promise<{ instrumentId: string; fingerprint: string; settlement?: MethodSettlement; cashReleaseSeconds?: number | null }>;

  refuseTake(input: { takerId: string; sellerId: string; tradeId?: string; sink: DenialSink }): Promise<never>;

  liveMethodKeys(
    ownerId: string,
    fiatCurrency: string,
    opts?: { db?: Queryable; exceptInstrumentId?: string },
  ): Promise<ReadonlySet<string>>;

  removeInstrument?(input: { instrumentId: string; ownerId: string }, db?: Queryable): Promise<InstrumentHeader>;

  enabledMethodKeys(): Promise<ReadonlySet<string>>;

  retiredMethod?(methodId: string): Promise<{ reason: DelistReason; delistedAt: Date } | null>;

  boardSettlements?(methodIds: readonly string[], db?: Queryable): Promise<ReadonlyMap<string, MethodSettlement>>;

  cashMethods?(methodIds: readonly string[], db?: Queryable): Promise<ReadonlySet<string>>;
}

export interface P2pServiceOptions {
  instruments: TradeInstrumentAttacher;
  feeBps?: number | null;
  deadlines?: DeadlinePolicy;
  xp?: XpPolicy;
  tradingEnabled?: boolean;
  referencePrices?: ReferencePriceSource;
  offerLimits?: OfferLimitPolicy;
  appealReviewHours?: number;
  followerNoticesPerDay?: number;
  exportPolicy?: ExportPolicy;
  merchantStatusOf?: (userId: string) => Promise<MerchantStatus | null>;
  affiliateAccrue?: AffiliateAccruePort;
  affiliatePayout?: AffiliatePayoutPort;
  verificationLimits?: VerificationLimitConfig;
  securityChangeLockSeconds?: number | null;
  reviewEditWindowSeconds?: number;
  takeLimits?: TakeLimits;
  reminders?: ReminderPolicy;
  offerEditsPerDay?: number | null;
  shareLinkMaxSeconds?: number | null;
  mismatchToleranceBps?: number | null;
  paymentRail?: PaymentRail | null;
  advertiserTerms?: AdvertiserTerms;
  sellBalanceAtPost?: boolean;
  ledgerEscrow?: boolean;
  adContentRules?: AdContentRules;
  postingThresholds?: PostingThresholds;
  adMaxMethods?: number | null;
  priceMaxDeviationBps?: number | null;
  counterpartyState?: CounterpartyStatePort;
}

export interface EvidenceEntry {
  readonly seq: number;
  readonly submittedBy: string | null;
  readonly submittedAt: Date | null;
  readonly item: unknown;
}

const MAX_EVIDENCE_ENTRIES = 200;
const MAX_EVIDENCE_ITEM_BYTES = 8_192;

export interface OfferRecord {
  id: string;
  makerId: string;
  side: 'buy' | 'sell';
  asset: string;
  fiatCurrency: string;
  priceType: PriceType;
  price: Amount;
  minAmt: Amount;
  maxAmt: Amount;
  totalAmt: Amount;
  remainingAmt: Amount;
  methods: JsonValue[];
  terms: string;
  makerTier: string | null;
  acceptsNonInstant: boolean;
  releaseWindowSeconds?: number | null;
  takerRequirements: TakerRequirements | null;
  autoReply: string;
  visibility: OfferVisibility;
  status: 'active' | 'paused' | 'closed';
  pauseReason: OfferPauseReason | null;
  closeReason: OfferCloseReason | null;
  statusSince: Date;
  relistedFrom: string | null;
  relistedAs?: string | null;
  createdAt: Date;
}

export type OfferPauseReason = 'method_removed' | 'price_out_of_range';
export type OfferVisibility = 'public' | 'private';

export interface ShareLinkRecord {
  id: string;
  offerId: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

const ShareLinkRow = z.object({
  id: z.string(),
  offer_id: z.string(),
  created_at: z.date(),
  expires_at: z.date(),
  revoked_at: z.date().nullable(),
});
type ShareLinkRow = z.infer<typeof ShareLinkRow>;

function toShareLink(row: ShareLinkRow): ShareLinkRecord {
  return { id: row.id, offerId: row.offer_id, createdAt: row.created_at, expiresAt: row.expires_at, revokedAt: row.revoked_at };
}

function shareTokenHash(token: string): string {
  return createHash('sha256').update(`p2p.offer.share:${token}`).digest('hex');
}

function relistedOfferId(offerId: string): string {
  const hex = createHash('sha256').update(`p2p.offer.relist:${offerId.toLowerCase()}`).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export type OfferCloseReason = 'by_you' | 'sold_out';

export interface OfferEditQuota {
  limit: number;
  used: number;
  remaining: number;
  resetsAt: Date;
}

export interface MethodRemovalAd {
  offerId: string;
  asset: string;
  fiatCurrency: string;
  pauses: boolean;
}

export interface MethodRemovalImpact {
  instrumentId: string;
  methodId: string;
  fiatCurrency: string;
  ads: MethodRemovalAd[];
}

export interface RemarkCase {
  readonly id: string;
  readonly tradeId: string;
  readonly reporterId: string;
  readonly reportedId: string;
  readonly reporterRole: 'buyer' | 'seller';
  readonly remark: string;
  readonly status: 'open';
  readonly openedAt: Date;
}

export interface RemarkCaseSweepFailure {
  readonly caseId: string;
  readonly code: string | null;
  readonly error: string;
}

const RELEASE_WINDOW_MIN_SECONDS = 60;

const FOLLOWER_FAST_PATH = 100;

export interface FollowerNoticeSweepFailure {
  readonly offerId: string;
  readonly followerId: string;
  readonly code: string | null;
  readonly error: string;
}

export interface OfferPauseSweepFailure {
  readonly instrumentId: string;
  readonly code: string | null;
  readonly error: string;
}

export interface TradeRecord {
  id: string;
  offerId: string;
  sharedFrom: boolean;
  takerId: string;
  makerId: string;
  sellerId: string;
  buyerId: string;
  asset: string;
  fiatCurrency: string;
  amount: Amount;
  price: Amount;
  fiatAmount: Amount;
  method: string;
  feeBps: number;
  status: TradeStatus;
  resolution: TradeResolution | null;
  resolutionReason: string | null;
  chatThreadId: string | null;
  deadlines: Deadlines;
  deadlineAt: Date | null;
  createdAt: Date;
  escrowedAt: Date | null;
  fiatSentAt: Date | null;
  resolvedAt: Date | null;
  settledAt: Date | null;
  termsSnapshot: string | null;
  settlement: MethodSettlement;
  cashReleaseSeconds?: number | null;
  releaseWindowSeconds?: number | null;
  escrowKind: EscrowKind;
  contract: ContractEscrow | null;
}

export type EscrowKind = 'ledger' | 'contract';

export interface ContractEscrowTerms {
  chainId: number;
  token: string;
  units: string;
  buyerWallet: string;
  paymentWindowSeconds: number | null;
  escrow: string | null;
  /** The support judge the deal must name. Null only on an order taken before support could rule: no deal fits it. */
  judge: string | null;
}

export interface ContractEscrow extends ContractEscrowTerms {
  dealId: string | null;
  sellerWallet: string | null;
}

export interface ContractDealRead {
  dealId: string;
  chainId: number;
  escrow: string;
  orderRef: string;
  seller: string;
  buyer: string;
  token: string;
  amount: string;
  arbiter: string | null;
  paymentWindowSeconds: number;
  paymentDeadline: number | null;
  state: 'open' | 'locked' | 'paid' | 'disputed' | 'released' | 'refunded';
  disputedBy: string | null;
  pendingRuling: { judge: string; releaseToBuyer: boolean } | null;
}

export interface DisputeRecord {
  id: string;
  tradeId: string;
  openedBy: string;
  openedVia: 'party' | 'timeout';
  reason: string;
  chatThreadId: string | null;
  evidence: readonly EvidenceEntry[];
  moderatorId: string | null;
  resolution: 'release' | 'refund' | null;
  resolutionNotes: string | null;
  status: 'open' | 'resolved';
  deadlineAt: Date;
  openedAt: Date;
  resolvedAt: Date | null;
  lastSeenByModeratorAt: Date | null;
  moderatorViews: number;
  escalatedAt: Date | null;
  escalations: number;
  escalatedBy: string | null;
  escalationReason: string | null;
  fourEyes: boolean | null;
}

const TradeRow = z.object({
  id: z.string(),
  offer_id: z.string(),
  shared_from: z.boolean().optional(),
  taker_id: z.string(),
  maker_id: z.string(),
  seller_id: z.string(),
  buyer_id: z.string(),
  asset: z.string(),
  fiat_currency: z.string(),
  amount: z.string(),
  price: z.string(),
  fiat_amount: z.string(),
  method: z.string(),
  fee_bps: z.string(),
  status: z.enum(TRADE_STATUSES),
  resolution: z.enum(TRADE_RESOLUTIONS).nullable(),
  resolution_reason: z.string().nullable(),
  chat_thread_id: z.string().nullable(),
  deadlines: z.unknown(),
  deadline_at: z.date().nullable(),
  created_at: z.date(),
  escrowed_at: z.date().nullable(),
  fiat_sent_at: z.date().nullable(),
  resolved_at: z.date().nullable(),
  settled_at: z.date().nullable(),
  terms_snapshot: z.string().nullable().optional(),
  non_instant: z.boolean().optional(),
  settlement_window_seconds: z.number().nullable().optional(),
  cash_release_seconds: z.number().nullable().optional(),
  release_window_seconds: z.number().nullable().optional(),
  escrow_kind: z.enum(['ledger', 'contract']).optional(),
  contract_chain_id: z.number().nullable().optional(),
  contract_token: z.string().nullable().optional(),
  contract_units: z.string().nullable().optional(),
  contract_buyer_wallet: z.string().nullable().optional(),
  contract_payment_window_seconds: z.number().nullable().optional(),
  contract_escrow: z.string().nullable().optional(),
  contract_judge: z.string().nullable().optional(),
  contract_deal_id: z.string().nullable().optional(),
  contract_seller_wallet: z.string().nullable().optional(),
});
type TradeRow = z.infer<typeof TradeRow>;

const OfferRow = z.object({
  id: z.string(),
  maker_id: z.string(),
  side: z.enum(['buy', 'sell']),
  asset: z.string(),
  fiat_currency: z.string(),
  price_type: z.enum(['fixed', 'float']),
  price: z.string(),
  min_amt: z.string(),
  max_amt: z.string(),
  total_amt: z.string(),
  remaining_amt: z.string(),
  methods: z.unknown(),
  terms: z.string(),
  maker_tier: z.string().nullable(),
  accepts_non_instant: z.boolean().optional(),
  release_window_seconds: z.number().nullable().optional(),
  taker_requirements: z.unknown().optional(),
  auto_reply: z.string().optional(),
  status: z.enum(['active', 'paused', 'closed']),
  pause_reason: z.enum(['method_removed', 'price_out_of_range']).nullable().optional(),
  close_reason: z.enum(['by_you', 'sold_out']).nullable().optional(),
  visibility: z.enum(['public', 'private']).optional(),
  status_since: z.date().optional(),
  relisted_from: z.string().nullable().optional(),
  relisted_as: z.string().nullable().optional(),
  created_at: z.date(),
});
type OfferRow = z.infer<typeof OfferRow>;

const DisputeRow = z.object({
  id: z.string(),
  trade_id: z.string(),
  opened_by: z.string(),
  opened_via: z.enum(['party', 'timeout']),
  reason: z.string(),
  chat_thread_id: z.string().nullable(),
  evidence: z.unknown(),
  moderator_id: z.string().nullable(),
  resolution: z.enum(['release', 'refund']).nullable(),
  resolution_notes: z.string().nullable(),
  status: z.enum(['open', 'resolved']),
  deadline_at: z.date(),
  opened_at: z.date(),
  resolved_at: z.date().nullable(),
  last_seen_by_moderator_at: z.date().nullable(),
  moderator_views: z.number(),
  escalated_at: z.date().nullable(),
  escalations: z.number(),
  escalated_by: z.string().nullable(),
  escalation_reason: z.string().nullable(),
  four_eyes: z.boolean().nullable(),
});
type DisputeRow = z.infer<typeof DisputeRow>;

export interface SweepFailure {
  readonly tradeId: string;
  readonly status: TradeStatus;
  readonly code: string | null;
  readonly error: string;
}

export interface SweepResult {
  readonly swept: number;
  readonly failed: number;
  readonly escalated: number;
  readonly failures: SweepFailure[];
}

function describeFailure(tradeId: string, status: TradeStatus, err: unknown): SweepFailure {
  const code =
    err instanceof P2pError || err instanceof TradeStateError || err instanceof PricingError
      ? err.code
      : ((err as { code?: unknown })?.code ?? null);
  return {
    tradeId,
    status,
    code: typeof code === 'string' ? code : null,
    error: err instanceof Error ? err.message : String(err),
  };
}

type Actor = 'seller' | 'buyer' | 'moderator' | 'timeout';

function coinForFiat(fiatAmount: Amount, price: Amount): Amount {
  if (fiatAmount <= 0n) throw new PricingError('The fiat amount must be positive', 'p2p.invalid_amount');
  const amount = div(fiatAmount, price, 'floor');
  if (amount <= 0n) throw new PricingError('The fiat amount buys nothing at this price', 'p2p.invalid_amount');
  return amount;
}

export interface LockedQuote {
  quoteId: string;
  offerId: string;
  method: string;
  amount: Amount;
  price: Amount;
  fiatAmount: Amount;
  feeBps: number;
  fee: Amount;
  netAmount: Amount;
  expiresAt: Date;
  expiresInMs: number;
}

const QuoteRow = z.object({
  quote_id: z.string(),
  taker_id: z.string(),
  offer_id: z.string(),
  method: z.string(),
  offer_price: z.string(),
  amount: z.string(),
  price: z.string(),
  fiat_amount: z.string(),
  fee_bps: z.number(),
  expires_at: z.date(),
  expires_in_ms: z.string(),
});
type QuoteRow = z.infer<typeof QuoteRow>;

async function readQuote(sql: Queryable, quoteId: string): Promise<QuoteRow | null> {
  const rows = QuoteRow.array().parse(
    await sql`
    SELECT *, GREATEST(0, floor(extract(epoch FROM (expires_at - now())) * 1000))::bigint AS expires_in_ms
      FROM p2p.take_quotes WHERE quote_id = ${quoteId}`,
  );
  return rows[0] ?? null;
}

function sameQuoteOrConflict(
  row: QuoteRow,
  input: { takerId: string; offerId: string; method: string; amount?: Amount; fiatAmount?: Amount },
): LockedQuote {
  const amount = parseAmount(row.amount);
  if (
    row.taker_id !== input.takerId ||
    row.offer_id !== input.offerId ||
    row.method !== input.method ||
    (input.amount !== undefined && amount !== input.amount) ||
    (input.fiatAmount !== undefined && parseAmount(row.fiat_amount) !== input.fiatAmount)
  ) {
    throw new P2pError('p2p.idempotency_conflict', 'p2p.idempotency_conflict');
  }
  const fee = mulBps(amount, row.fee_bps);
  return {
    quoteId: row.quote_id,
    offerId: row.offer_id,
    method: row.method,
    amount,
    price: parseAmount(row.price),
    fiatAmount: parseAmount(row.fiat_amount),
    feeBps: row.fee_bps,
    fee,
    netAmount: sub(amount, fee),
    expiresAt: row.expires_at,
    expiresInMs: Number(row.expires_in_ms),
  };
}

async function heldQuote(
  tx: Queryable,
  input: { quoteId: string; tradeId: string; takerId: string; offerId: string; method: string; amount: Amount },
): Promise<QuoteRow | null> {
  const placed = await tx`SELECT 1 FROM p2p.p2p_trades WHERE id = ${input.tradeId}`;
  if (placed.length > 0) return null;
  const row = await readQuote(tx, input.quoteId);
  if (!row || row.taker_id !== input.takerId) throw new P2pError('p2p.quote_not_found', 'p2p.quote_not_found');
  if (row.offer_id !== input.offerId || row.method !== input.method || parseAmount(row.amount) !== input.amount) {
    throw new P2pError('p2p.quote_mismatch: the take differs from the quote it names', 'p2p.quote_mismatch');
  }
  if (Number(row.expires_in_ms) <= 0) {
    throw new P2pError(`p2p.quote_expired: the quote ended at ${row.expires_at.toISOString()}`, 'p2p.quote_expired');
  }
  return row;
}

function assertQuoteTerms(row: QuoteRow, now: { offerPrice: Amount; price: Amount; feeBps: number }): void {
  if (parseAmount(row.offer_price) !== now.offerPrice || parseAmount(row.price) !== now.price || row.fee_bps !== now.feeBps) {
    throw new P2pError('p2p.quote_changed: the price or the fee moved since the quote', 'p2p.quote_changed');
  }
}

const MismatchRow = z.object({
  trade_id: z.string(),
  kind: z.enum(MISMATCH_KINDS),
  amount_received: z.string(),
  expected: z.string(),
  classification: z.enum(MISMATCH_CLASSIFICATIONS),
  tolerance_bps: z.number().nullable(),
  reported_at: z.date(),
});
type MismatchRow = z.infer<typeof MismatchRow>;

const RemarkCaseRow = z.object({
  id: z.string(),
  trade_id: z.string(),
  reporter_id: z.string(),
  reported_id: z.string(),
  reporter_role: z.enum(['buyer', 'seller']),
  remark: z.string(),
  status: z.literal('open'),
  opened_at: z.date(),
  handed_at: z.date().nullable(),
});
type RemarkCaseRow = z.infer<typeof RemarkCaseRow>;

const AppealRow = z.object({
  id: z.string(),
  user_id: z.string(),
  trade_id: z.string(),
  reason: z.string(),
  status: z.enum(['submitted', 'accepted', 'rejected']),
  submitted_at: z.date(),
  review_due_at: z.date(),
  decided_by: z.string().nullable(),
  decided_at: z.date().nullable(),
  decision_reason: z.string().nullable(),
});

function toRemarkCase(row: RemarkCaseRow): RemarkCase {
  return {
    id: row.id,
    tradeId: row.trade_id,
    reporterId: row.reporter_id,
    reportedId: row.reported_id,
    reporterRole: row.reporter_role,
    remark: row.remark,
    status: row.status,
    openedAt: row.opened_at,
  };
}

async function readMismatch(db: Queryable, tradeId: string): Promise<MismatchReport | null> {
  const [row] = MismatchRow.array().parse(
    await db`
    SELECT trade_id, kind, amount_received::text, expected::text, classification, tolerance_bps, reported_at
      FROM p2p.trade_mismatches WHERE trade_id = ${tradeId}
  `,
  );
  return row ? toMismatch(row) : null;
}

function toMismatch(row: MismatchRow): MismatchReport {
  return {
    tradeId: row.trade_id,
    kind: row.kind,
    amountReceived: parseAmount(row.amount_received),
    expected: parseAmount(row.expected),
    classification: row.classification,
    toleranceBps: row.tolerance_bps,
    reportedAt: new Date(row.reported_at),
  };
}

const inlineSchema1 = z.object({ now: z.date() }).array();

async function txNow(tx: Queryable): Promise<Date> {
  const rows = inlineSchema1.parse(await tx`SELECT now() AS now`);
  return rows[0]!.now;
}

const inlineSchema2 = z.object({ open: z.coerce.number().int() }).array();
const inlineSchema3 = z.object({ daily: z.string(), lifetime: z.string() }).array();
const inlineSchema4 = z.object({ id: z.string(), ends_at: z.date().nullable(), total: z.string() }).array();
const inlineSchema5 = z.object({ until: z.date() }).array();
const inlineSchema6 = z.object({ until: z.date() }).array();
const inlineSchema7 = z.object({ subject_id: z.string().nullable() }).array();
const inlineSchema8 = z.object({ id: z.string() }).array();
const inlineSchema9 = z.object({ n: z.number() }).array();
const inlineSchema10 = z.object({ follower_id: z.string(), posted_at: z.date() }).array();
const inlineSchema11 = z.object({ offer_id: z.string(), follower_id: z.string(), posted_at: z.date() }).array();
const inlineSchema12 = z.object({ used: z.number(), resets_at: z.date() }).array();
const inlineSchema13 = z.object({ id: z.string() }).array();
const inlineSchema14 = z.object({ id: z.string() }).array();
const inlineSchema15 = z.object({ on_board: z.boolean() }).array();
const inlineSchema16 = z.object({ expired: z.boolean(), revoked_at: z.date().nullable() }).array();
const inlineSchema17 = z.object({ id: z.string(), total: z.number() }).array();
const inlineSchema18 = z.object({ method_id: z.string(), fiat_currency: z.string() }).array();
const inlineSchema19 = z.object({ id: z.string() }).array();
const inlineSchema20 = z
  .object({
    instrument_id: z.string(),
    maker_id: z.string(),
    method_id: z.string(),
    offer_ids: z.array(z.string()),
    removed_at: z.date(),
  })
  .array();
const inlineSchema21 = z.object({ stale: z.boolean() }).array();
const inlineSchema22 = z.object({ attempts: z.string().nullable(), attempted_at_text: z.string().nullable() }).array();
const inlineSchema23 = z.object({ past_bound: z.boolean(), read_at: z.date() }).array();
const inlineSchema24 = z.object({ has_attempted_at: z.boolean() }).array();
const inlineSchema25 = z.object({ attempts: z.string().nullable() }).array();
const inlineSchema26 = z
  .object({
    attempts: z.string().nullable(),
    attempted_at_text: z.string().nullable(),
    read_at: z.date(),
    past_bound: z.boolean(),
  })
  .array();
const inlineSchema27 = z.object({ attempts: z.string().nullable(), attempted_at_text: z.string().nullable() }).array();
const inlineSchema28 = z.object({ attempted_at_text: z.string().nullable() }).array();
const inlineSchema29 = z.object({ id: z.string() }).array();
const inlineSchema30 = z.object({ trade_id: z.string(), buyer_id: z.string(), seller_id: z.string(), marked_at: z.date() }).array();
const inlineSchema31 = z.object({ n: z.number(), reminded_at: z.date() }).array();
const inlineSchema32 = z.object({ count: z.number(), last_at: z.date().nullable() }).array();
const inlineSchema33 = z
  .object({ trade_id: z.string(), n: z.number(), buyer_id: z.string(), seller_id: z.string(), reminded_at: z.date() })
  .array();
const inlineSchema34 = z.object({ buyer_id: z.string(), seller_id: z.string() }).array();
const inlineSchema35 = z.object({ open: z.string(), overdue: z.string(), escalated: z.string(), never_seen: z.string() }).array();
const inlineSchema36 = z.object({ original_terms_claimed_at: z.date().nullable() }).array();
const inlineSchema37 = z
  .object({
    fee_event_id: z.string(),
    trade_id: z.string(),
    user_id: z.string(),
    fee_amount: z.string(),
    fee_asset: z.string(),
  })
  .array();
const inlineSchema38 = z.object({ fee_event_id: z.string() }).array();
const inlineSchema39 = z
  .object({
    fee_event_id: z.string(),
    trade_id: z.string(),
    user_id: z.string(),
    fee_amount: z.string(),
    fee_asset: z.string(),
  })
  .array();
const inlineSchema40 = z.object({ id: z.string(), status: z.enum(TRADE_STATUSES) }).array();
const inlineSchema41 = z.object({ deadline_at: z.date() }).array();
const inlineSchema42 = z.object({ id: z.string(), status: z.enum(TRADE_STATUSES) }).array();
const inlineSchema43 = z
  .object({
    id: z.string(),
    status: z.enum(TRADE_STATUSES),
    resolution: z.enum(TRADE_RESOLUTIONS).nullable(),
    resolution_reason: z.string().nullable(),
    resolved_at: z.date(),
    last_settle_error: z.string().nullable(),
    last_settle_error_at: z.date().nullable(),
  })
  .array();
const inlineSchema44 = z.object({ status: z.string(), n: z.number() }).array();
const inlineSchema45 = z
  .object({
    trades_total: z.number(),
    completed: z.number(),
    cancelled: z.number(),
    disputed: z.number(),
    disputes_lost: z.number(),
    total_release_secs: z.string(),
    release_samples: z.number(),
  })
  .array();
const inlineSchema46 = z
  .object({
    id: z.string(),
    seller_id: z.string(),
    asset: z.string(),
    amount: z.string(),
    escrow_kind: z.enum(['ledger', 'contract']),
  })
  .array();
const inlineSchema47 = z.object({ n: z.number() }).array();
const inlineSchema48 = z.object({ asset: z.string(), fiat_currency: z.string(), amount: z.string(), fiat_amount: z.string() }).array();
const inlineSchema49 = z.object({ today: z.number() }).array();
const inlineSchema50 = z.object({ today: z.number(), this_trade: z.number() }).array();
const inlineSchema51 = z
  .object({
    trades_total: z.number(),
    completed: z.number(),
    cancelled: z.number(),
    disputed: z.number(),
    disputes_lost: z.number(),
    total_release_secs: z.string(),
    release_samples: z.number(),
  })
  .array();

export class P2pService {
  private readonly feeBps: number | null;
  private readonly deadlines: DeadlinePolicy;
  private readonly xpPolicy: XpPolicy;
  private readonly referencePrices: ReferencePriceSource | undefined;
  private readonly offerLimits: OfferLimitPolicy;
  private readonly appealReviewHours: number | undefined;
  private readonly followerNoticesPerDay: number | undefined;
  private readonly exportPolicy: ExportPolicy;
  private readonly merchantStatusOf: ((userId: string) => Promise<MerchantStatus | null>) | undefined;
  private readonly instruments: TradeInstrumentAttacher;
  private readonly affiliateAccrue: AffiliateAccruePort;
  private readonly affiliatePayout: AffiliatePayoutPort;
  private readonly verificationLimits: VerificationLimitConfig;
  private readonly securityChangeLockSeconds: number | null;
  private readonly reviewEditWindowSeconds: number | undefined;
  private readonly takeLimits: TakeLimits | undefined;
  private readonly reminders: ReminderPolicy;
  private readonly offerEditsPerDay: number | null | undefined;
  private readonly shareLinkMaxSeconds: number | null;
  private readonly mismatchToleranceBps: number | null;
  private readonly paymentRail: PaymentRail | null;
  private readonly advertiserTerms: AdvertiserTerms | undefined;
  private readonly sellBalanceAtPost: boolean;
  readonly ledgerEscrowOffered: boolean;
  private readonly adContentRules: AdContentRules;
  private readonly postingThresholds: PostingThresholds | undefined;
  private readonly adMaxMethods: number | null | undefined;
  private readonly priceMaxDeviationBps: number | null;
  private readonly counterpartyState: CounterpartyStatePort | undefined;
  private tradingEnabled: boolean;

  publishedFee(): { feeBps: number } {
    return { feeBps: publishedFeeBps(this.feeBps) };
  }

  constructor(
    private readonly sql: Sql,
    private readonly ledger: P2pLedger,
    private readonly bus: EventBus,
    options: P2pServiceOptions,
  ) {
    this.instruments = options.instruments;
    if (options.feeBps == null) {
      this.feeBps = null;
    } else {
      this.feeBps = publishedFeeBps(options.feeBps);
    }
    this.deadlines = options.deadlines ?? DEFAULT_DEADLINES;
    this.xpPolicy = options.xp ?? DEFAULT_XP_POLICY;
    this.tradingEnabled = options.tradingEnabled ?? true;
    this.referencePrices = options.referencePrices;
    this.offerLimits = options.offerLimits ?? NO_OFFER_LIMITS;
    this.appealReviewHours = options.appealReviewHours;
    this.followerNoticesPerDay = options.followerNoticesPerDay;
    this.exportPolicy = options.exportPolicy ?? {};
    this.merchantStatusOf = options.merchantStatusOf;
    this.affiliateAccrue = options.affiliateAccrue ?? new NoopAffiliateAccrue();
    this.affiliatePayout = options.affiliatePayout ?? new NoopAffiliatePayout();
    this.verificationLimits = options.verificationLimits ?? { status: 'absent' };
    this.securityChangeLockSeconds = options.securityChangeLockSeconds ?? null;
    this.reviewEditWindowSeconds = options.reviewEditWindowSeconds;
    this.takeLimits = options.takeLimits;
    this.reminders = options.reminders ?? { waitSeconds: null, max: null };
    this.offerEditsPerDay = options.offerEditsPerDay;
    this.shareLinkMaxSeconds = options.shareLinkMaxSeconds ?? null;
    this.mismatchToleranceBps = options.mismatchToleranceBps ?? null;
    this.paymentRail = options.paymentRail ?? null;
    this.advertiserTerms = options.advertiserTerms;
    this.sellBalanceAtPost = options.sellBalanceAtPost === true;
    this.ledgerEscrowOffered = options.ledgerEscrow !== false;
    this.adContentRules = options.adContentRules ?? { status: 'absent' };
    this.postingThresholds = options.postingThresholds;
    this.adMaxMethods = options.adMaxMethods;
    this.priceMaxDeviationBps = options.priceMaxDeviationBps ?? null;
    this.counterpartyState = options.counterpartyState;
  }

  async postingEligibility(input: {
    userId: string;
    tier: string | undefined;
    fiatCurrency: string;
    jurisdiction?: PostingCheck;
  }): Promise<{ policy: FiatPostingPolicy; checks: PostingCheck[] }> {
    const fiatCurrency = input.fiatCurrency.toUpperCase();
    const { policy, threshold } = fiatPostingPolicy(this.postingThresholds ?? { status: 'absent' }, fiatCurrency);
    const checks = threshold
      ? postingChecks(threshold, await this.postingFacts(threshold, { userId: input.userId, tier: input.tier, fiatCurrency }))
      : [];
    const region = input.jurisdiction && (policy === 'thresholds' || policy === 'none') ? [input.jurisdiction] : [];
    return { policy, checks: [...checks, ...region] };
  }

  private async postingFacts(
    threshold: FiatPostingThreshold,
    { userId, tier, fiatCurrency }: { userId: string; tier: string | undefined; fiatCurrency: string },
  ) {
    const [rates, openAds] = await Promise.all([
      needsOrderHistory(threshold) ? completionRates(this.sql, userId) : null,
      threshold.maxOnlineAds === undefined ? 0 : this.openAdsIn(userId, fiatCurrency),
    ]);
    return {
      tier: asKycTier(tier),
      completedOrders: rates?.completedTotal ?? 0,
      countedOrders: rates?.countedTotal ?? 0,
      completionRatePct: rates?.completionRateTotal ?? null,
      openAds,
    };
  }

  private async openAdsIn(makerId: string, fiatCurrency: string, db: Queryable = this.sql): Promise<number> {
    const [row] = inlineSchema2.parse(
      await db`
      SELECT count(*)::int AS open FROM p2p.offers
       WHERE maker_id = ${makerId} AND fiat_currency = ${fiatCurrency} AND status IN ('active', 'paused')`,
    );
    return row?.open ?? 0;
  }

  private async postingRefusal(
    thresholds: PostingThresholds,
    makerId: string,
    fiatCurrency: string,
    tier: string | undefined,
  ): Promise<P2pError | null> {
    const { policy, threshold } = fiatPostingPolicy(thresholds, fiatCurrency);
    if (policy === 'invalid') {
      return new P2pError(`${POSTING_THRESHOLDS_SETTING} is not a whole list, so no ad can be posted`, 'p2p.posting_thresholds_invalid');
    }
    if (policy === 'unset') {
      return new P2pError(`No posting threshold is published for ${fiatCurrency} (${POSTING_THRESHOLDS_SETTING})`, 'p2p.config_unset', {
        until: null,
        currency: fiatCurrency,
      });
    }
    if (!threshold) return null;
    const missing = postingChecks(threshold, await this.postingFacts(threshold, { userId: makerId, tier, fiatCurrency })).find(
      (check) => check.state !== 'met',
    );
    return missing ? postingThresholdNotMet(fiatCurrency, missing) : null;
  }

  private async assertAdQuota(tx: Queryable, makerId: string, fiatCurrency: string): Promise<void> {
    const { threshold } = fiatPostingPolicy(this.postingThresholds ?? { status: 'absent' }, fiatCurrency);
    if (threshold?.maxOnlineAds === undefined) return;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`p2p.ad_quota:${makerId}:${fiatCurrency}`}, 0))`;
    const openAds = await this.openAdsIn(makerId, fiatCurrency, tx);
    const quota = postingChecks(
      { maxOnlineAds: threshold.maxOnlineAds },
      {
        tier: undefined,
        completedOrders: 0,
        countedOrders: 0,
        completionRatePct: null,
        openAds,
      },
    ).find((check) => check.state !== 'met');
    if (quota) throw postingThresholdNotMet(fiatCurrency, quota);
  }

  advertiserTermsState(userId: string): Promise<AdvertiserTermsState> {
    return this.requireAdvertiserTerms().state(userId);
  }

  acceptAdvertiserTerms(userId: string, version: string): Promise<AdvertiserTermsAcceptance> {
    return this.requireAdvertiserTerms().accept(userId, version);
  }

  private requireAdvertiserTerms(): AdvertiserTerms {
    if (!this.advertiserTerms)
      throw new AdvertiserTermsError(`${ADVERTISER_TERMS_SETTING} is not wired, so no ad can be posted`, 'p2p.config_unset');
    return this.advertiserTerms;
  }

  async sellBalance(userId: string, asset: string): Promise<Amount> {
    return (await this.ledger.balance(userAvailable(userId, asset))).amount;
  }

  setTradingEnabled(enabled: boolean): void {
    this.tradingEnabled = enabled;
  }

  isTradingEnabled(): boolean {
    return this.tradingEnabled;
  }

  private assertSellNotLocked(selling: boolean): void {
    if (!selling) return;
    const seconds = this.securityChangeLockSeconds;
    if (seconds == null) return;
    if (!Number.isInteger(seconds) || seconds < 1) {
      throw new P2pError('P2P_SECURITY_CHANGE_LOCK_SECONDS is not a positive whole number of seconds', 'p2p.invalid_security_change_lock');
    }
    throw new P2pError(
      'A security-change sell lock is published, but identity does not publish the change time, so the sell is refused rather than timed from an invented 24 hours',
      'p2p.security_change_lock_unwired',
    );
  }

  securityChangeLock(): { seconds: number } {
    const seconds = this.securityChangeLockSeconds;
    if (seconds == null) {
      throw new P2pError(
        'P2P_SECURITY_CHANGE_LOCK_SECONDS is unset — refusing rather than claiming no lock',
        'p2p.security_change_lock_unset',
      );
    }
    if (!Number.isInteger(seconds) || seconds < 1) {
      throw new P2pError('P2P_SECURITY_CHANGE_LOCK_SECONDS is not a positive whole number of seconds', 'p2p.invalid_security_change_lock');
    }
    throw new P2pError(
      'A security-change sell lock is published, but identity does not publish the change time',
      'p2p.security_change_lock_unwired',
    );
  }

  async verificationAllowance(input: { buyerId: string; tier: string | undefined }): Promise<{
    tier: VerificationTier;
    currency: string;
    orderMin: string;
    orderMax: string;
    dailyMax: string;
    lifetimeMax: string;
    dailyUsed: string;
    lifetimeUsed: string;
    dailyRemaining: string;
    lifetimeRemaining: string;
  }> {
    const config = this.verificationLimits;
    if (config.status === 'absent') {
      throw new P2pError(
        'Verification-level trading limits are unset — refusing rather than inventing a cap',
        'p2p.verification_limits_unset',
      );
    }
    if (config.status === 'invalid') {
      throw new P2pError('Verification-level trading limits are not a complete decimal table', 'p2p.verification_limits_invalid');
    }
    if (!isVerificationTier(input.tier)) {
      throw new P2pError(
        'The signed-in verification level is missing, so the published cap cannot be applied',
        'p2p.verification_level_unwired',
      );
    }
    const caps = config.tiers[input.tier];
    const used = await this.buyerFiatUsed(this.sql, { buyerId: input.buyerId, currency: config.currency, excludeTradeId: null });
    return {
      tier: input.tier,
      currency: config.currency,
      orderMin: formatAmount(caps.orderMin),
      orderMax: formatAmount(caps.orderMax),
      dailyMax: formatAmount(caps.dailyMax),
      lifetimeMax: formatAmount(caps.lifetimeMax),
      dailyUsed: formatAmount(used.daily),
      lifetimeUsed: formatAmount(used.lifetime),
      dailyRemaining: formatAmount(remaining(caps.dailyMax, used.daily)),
      lifetimeRemaining: formatAmount(remaining(caps.lifetimeMax, used.lifetime)),
    };
  }

  private async buyerFiatUsed(
    sql: Queryable,
    input: { buyerId: string; currency: string; excludeTradeId: string | null },
  ): Promise<{ daily: Amount; lifetime: Amount }> {
    const [row] = inlineSchema3.parse(
      await sql`
      SELECT COALESCE(SUM(fiat_amount) FILTER (
               WHERE created_at >= date_trunc('day', timezone('UTC', now())) AT TIME ZONE 'UTC'
             ), 0)::text AS daily,
             COALESCE(SUM(fiat_amount), 0)::text AS lifetime
        FROM p2p.p2p_trades
       WHERE buyer_id = ${input.buyerId}
         AND fiat_currency = ${input.currency}
         AND status IN ('created', 'escrowed', 'fiat_sent', 'released', 'disputed')
         AND (${input.excludeTradeId}::uuid IS NULL OR id <> ${input.excludeTradeId}::uuid)
    `,
    );
    return {
      daily: parseAmount(row?.daily ?? '0'),
      lifetime: parseAmount(row?.lifetime ?? '0'),
    };
  }

  private async assertActiveOrderCap(sql: Queryable, input: { takerId: string; excludeTradeId: string | null }): Promise<void> {
    if (!this.takeLimits) return;
    const cap = this.takeLimits.activeOrderCap;
    if (cap === null) throw new P2pError('The most ongoing orders one person may hold is not set', 'p2p.config_unset');
    const open = inlineSchema4.parse(
      await sql`
      SELECT id,
             CASE WHEN status IN ('created', 'escrowed') AND deadline_at > now() THEN deadline_at END AS ends_at,
             count(*) OVER () AS total
        FROM p2p.p2p_trades
       WHERE (seller_id = ${input.takerId} OR buyer_id = ${input.takerId})
         AND taker_id = ${input.takerId}
         AND status::text IN ${sql([...ONGOING_TRADE_STATUSES])}
         AND id IS DISTINCT FROM ${input.excludeTradeId}::uuid
       ORDER BY ends_at ASC NULLS LAST, created_at ASC, id ASC
       LIMIT 50
    `,
    );
    if (Number(open[0]?.total ?? 0) < cap) return;
    const soonest = open[0]?.ends_at ?? null;
    throw new P2pError(`You already have ${cap} ongoing orders, the most one person may hold at once`, 'p2p.active_order_cap', {
      until: soonest ? soonest.toISOString() : null,
      cap: String(cap),
      openTradeIds: open.map((row) => row.id),
    });
  }

  private adReleaseWindow(seconds: number | undefined, side: 'buy' | 'sell'): number | null {
    if (seconds === undefined) return null;
    const max = this.deadlines.releaseSeconds;
    if (side !== 'sell') {
      throw new P2pError('Only a sell ad sets its own release window', 'p2p.release_window_out_of_bounds', {
        until: null,
        min: String(RELEASE_WINDOW_MIN_SECONDS),
        max: String(max),
      });
    }
    if (!Number.isSafeInteger(seconds) || seconds < RELEASE_WINDOW_MIN_SECONDS || seconds > max) {
      throw new P2pError(
        `An ad's release window is between ${RELEASE_WINDOW_MIN_SECONDS} and ${max} seconds`,
        'p2p.release_window_out_of_bounds',
        { until: null, min: String(RELEASE_WINDOW_MIN_SECONDS), max: String(max) },
      );
    }
    return seconds;
  }

  private async recentBuyerCancels(sql: Queryable, buyerId: string, limit: number | null, windowHours: number): Promise<{ until: Date }[]> {
    return inlineSchema5.parse(
      await sql`
      SELECT resolved_at + make_interval(hours => ${windowHours}) AS until
        FROM p2p.p2p_trades
       WHERE buyer_id = ${buyerId}
         AND status = 'cancelled'
         AND (starts_with(resolution_reason, ${BUYER_CANCEL_REASON_PREFIX}) OR resolution_reason = ${BUYER_TIMEOUT_REASON})
         AND resolved_at > now() - make_interval(hours => ${windowHours})
       ORDER BY resolved_at DESC
       LIMIT ${limit}
    `,
    );
  }

  async buyerCancelCount(
    buyerId: string,
  ): Promise<{ used: number; cap: number; windowHours: number; nextDropAt: Date | null; restrictedUntil: Date | null }> {
    const cancels = this.takeLimits?.buyerCancels;
    if (!cancels || cancels.limit === null || cancels.windowHours === null) {
      throw new P2pError('How many cancelled orders pause buying is not set', 'p2p.config_unset');
    }
    const recent = await this.recentBuyerCancels(this.sql, buyerId, null, cancels.windowHours);
    return {
      used: recent.length,
      cap: cancels.limit,
      windowHours: cancels.windowHours,
      nextDropAt: recent[recent.length - 1]?.until ?? null,
      restrictedUntil: recent.length >= cancels.limit ? (recent[cancels.limit - 1]?.until ?? null) : null,
    };
  }

  private async assertBuyingNotRestricted(
    sql: Queryable,
    input: { buyerId: string; tradeId: string | null; asMaker: boolean },
  ): Promise<void> {
    if (!this.takeLimits) return;
    const { limit, windowHours } = this.takeLimits.buyerCancels;
    if (limit === null || windowHours === null) {
      throw new P2pError('How many cancelled orders pause buying is not set', 'p2p.config_unset');
    }
    const recent = await this.recentBuyerCancels(sql, input.buyerId, limit, windowHours);
    if (recent.length < limit) return;
    if (input.tradeId && (await sql`SELECT 1 FROM p2p.p2p_trades WHERE id = ${input.tradeId}`).length > 0) return;
    if (input.asMaker) throw new P2pError('This offer is not taking orders', 'p2p.offer_not_active');
    throw new P2pError(`You cancelled ${limit} orders within ${windowHours} hours, so buying is paused`, 'p2p.buying_restricted', {
      until: recent[limit - 1]!.until.toISOString(),
      cap: String(limit),
      windowHours: String(windowHours),
    });
  }

  private async assertMethodNotRetired(method: string): Promise<void> {
    const retired = await this.instruments.retiredMethod?.(method);
    if (!retired) return;
    throw new P2pError(`The payment method ${method} is retired: ${retired.reason}`, 'p2p.method_delisted', {
      until: null,
      reason: retired.reason,
    });
  }

  private async assertNonInstantConsent(input: { methods: readonly unknown[]; consented: boolean }): Promise<void> {
    if (input.consented || !this.instruments.boardSettlements) return;
    const ids = input.methods.map(methodIdFromOfferEntry).filter((id): id is string => id !== null);
    const slow = await this.instruments.boardSettlements(ids);
    if (slow.size === 0) return;
    throw new P2pError('The seller has not accepted non-instant payment methods on this ad', 'p2p.non_instant_not_accepted');
  }

  private async assertFloatingAllowed(input: { priceType: PriceType; methods: readonly unknown[]; db?: Queryable }): Promise<void> {
    if (input.priceType !== 'float' || !this.instruments.cashMethods) return;
    const ids = input.methods.map(methodIdFromOfferEntry).filter((id): id is string => id !== null);
    const cash = await this.instruments.cashMethods(ids, input.db);
    if (cash.size === 0) return;
    throw new P2pError(
      `Cash in person has a locked price, so a floating ad cannot list ${[...cash].sort().join(', ')}; post it at a fixed price`,
      'p2p.floating_not_allowed_for_method',
    );
  }

  private assertPairLimit(input: { asset: string; fiatCurrency: string; fiatAmount: Amount }): void {
    if (!this.takeLimits) return;
    const refusal = pairLimitRefusal(this.takeLimits.pairLimits, {
      asset: input.asset,
      fiat: input.fiatCurrency,
      fiatAmount: input.fiatAmount,
    });
    if (!refusal) return;
    if (refusal.code === 'p2p.config_unset') {
      const pair = `${input.asset}/${input.fiatCurrency}`;
      const message =
        refusal.reason === 'pair_unlisted'
          ? `No order limits are published for ${pair}`
          : refusal.reason === 'invalid'
            ? 'The per-pair order limits are not a complete decimal table'
            : 'The per-pair order limits are not set';
      throw new P2pError(message, 'p2p.config_unset');
    }
    const currency = input.fiatCurrency.toUpperCase();
    const min = formatAmount(refusal.bounds.min);
    const max = formatAmount(refusal.bounds.max);
    throw new P2pError(`An order on ${input.asset}/${currency} is between ${min} and ${max} ${currency}`, 'p2p.pair_limit_exceeded', {
      until: null,
      min,
      max,
      currency,
    });
  }

  private async assertBuyerVerificationLimit(
    sql: Queryable,
    input: {
      buyerId: string;
      fiatCurrency: string;
      fiatAmount: Amount;
      tier: string | undefined;
      excludeTradeId: string | null;
      lock: boolean;
      callerIsBuyer: boolean;
    },
  ): Promise<void> {
    if (this.verificationLimits.status === 'absent') return;
    if (input.lock && this.verificationLimits.status === 'active') {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${input.buyerId}))`;
    }
    const used =
      this.verificationLimits.status === 'active'
        ? await this.buyerFiatUsed(sql, {
            buyerId: input.buyerId,
            currency: this.verificationLimits.currency,
            excludeTradeId: input.excludeTradeId,
          })
        : { daily: 0n, lifetime: 0n };
    const code = verificationBuyRefusal(this.verificationLimits, {
      tier: input.tier,
      fiatCurrency: input.fiatCurrency,
      fiatAmount: input.fiatAmount,
      dailyUsed: used.daily,
      lifetimeUsed: used.lifetime,
    });
    if (!code) return;
    const message =
      code === 'p2p.verification_limits_invalid'
        ? 'Verification-level trading limits are not a complete decimal table'
        : code === 'p2p.verification_level_unwired'
          ? 'The signed-in verification level is missing, so the published cap cannot be applied'
          : code === 'p2p.verification_limit_currency'
            ? `This buy is in ${input.fiatCurrency}, which is not the published limit currency, and no rate is invented`
            : code === 'p2p.verification_order_min'
              ? 'This buy is below the verification-level minimum'
              : code === 'p2p.verification_order_max'
                ? 'This buy is above the verification-level per-order maximum'
                : code === 'p2p.verification_daily_limit'
                  ? 'This buy would pass the verification-level daily maximum'
                  : 'This buy would pass the verification-level lifetime maximum';
    throw new P2pError(message, code, input.callerIsBuyer ? await this.verificationLimitDetails(sql, code, input.tier, used) : undefined);
  }

  private async verificationLimitDetails(
    sql: Queryable,
    code: string,
    tier: string | undefined,
    used: { daily: Amount; lifetime: Amount },
  ): Promise<P2pLimitDetails | undefined> {
    const config = this.verificationLimits;
    if (config.status !== 'active' || !isVerificationTier(tier)) return undefined;
    const caps = config.tiers[tier];
    const currency = config.currency;
    if (code === 'p2p.verification_order_min') return { until: null, min: formatAmount(caps.orderMin), currency };
    if (code === 'p2p.verification_order_max') return { until: null, max: formatAmount(caps.orderMax), currency };
    if (code === 'p2p.verification_lifetime_limit') {
      return { until: null, remaining: formatAmount(remaining(caps.lifetimeMax, used.lifetime)), currency };
    }
    if (code !== 'p2p.verification_daily_limit') return undefined;
    const [row] = inlineSchema6.parse(
      await sql`
      SELECT (date_trunc('day', timezone('UTC', now())) + interval '1 day') AT TIME ZONE 'UTC' AS until
    `,
    );
    return { until: row ? row.until.toISOString() : null, remaining: formatAmount(remaining(caps.dailyMax, used.daily)), currency };
  }

  private buyerLimitTier(input: {
    takerId: string;
    buyerId: string;
    takerTier: string | undefined;
    makerTier: string | null;
  }): string | undefined {
    if (input.takerId === input.buyerId) return input.takerTier;
    return input.makerTier ?? undefined;
  }

  private async assertPostable(
    makerId: string,
    side: 'buy' | 'sell',
    asset: string,
    totalAmt: Amount,
    retry: { idempotencyKey: string | undefined; offerId: string | undefined },
    shownTermsVersion: string | undefined,
    content: {
      buyRange?: BuyAdRange;
      terms?: string;
      posting?: { fiatCurrency: string; tier: string | undefined };
      floating?: boolean;
    },
  ): Promise<void> {
    const checkBalance = this.sellBalanceAtPost && side === 'sell';
    const checkContent = this.adContentRules.status !== 'absent';
    const thresholds = this.postingThresholds;
    const posting = thresholds ? content.posting : undefined;
    const floatingFiat = content.floating ? content.posting?.fiatCurrency : undefined;
    if (!this.advertiserTerms && !checkBalance && !content.buyRange && !checkContent && !posting && !floatingFiat) return;
    if (retry.idempotencyKey) {
      const published = inlineSchema7.parse(
        await this.sql`
        SELECT subject_id FROM p2p.write_keys
         WHERE actor_id = ${makerId} AND scope = 'offer.create' AND idempotency_key = ${retry.idempotencyKey}`,
      );
      if (published[0]?.subject_id) return;
    } else if (retry.offerId) {
      const published = inlineSchema8.parse(
        await this.sql`
        SELECT id FROM p2p.offers WHERE id = ${retry.offerId} AND maker_id = ${makerId}`,
      );
      if (published[0]) return;
    }
    this.assertAdContent(content.terms);
    if (content.buyRange) this.assertBuyAdRange(content.buyRange);
    const [, free, refusal, reference] = await Promise.all([
      this.advertiserTerms?.assertAccepted(makerId, shownTermsVersion),
      checkBalance ? this.sellBalance(makerId, asset) : null,
      thresholds && posting ? this.postingRefusal(thresholds, makerId, posting.fiatCurrency, posting.tier) : null,
      floatingFiat ? this.referenceOrNull(asset, floatingFiat) : null,
    ]);
    if (refusal) throw refusal;
    if (floatingFiat && reference === null) throw noReference(asset, floatingFiat, 'posted');
    if (free !== null && compare(totalAmt, free) > 0) throw shortOf(free, totalAmt, asset, "this ad's total; nothing was posted");
  }

  private assertMethodsWithinCap(methods: readonly unknown[]): void {
    if (this.adMaxMethods === undefined) return;
    if (this.adMaxMethods === null) {
      throw new P2pError(
        `The most payment methods one ad may list is not set (${AD_MAX_METHODS_SETTING}); nothing was posted`,
        'p2p.config_unset',
      );
    }
    const listed = distinctMethodCount(methods);
    if (listed <= this.adMaxMethods) return;
    throw new P2pError(
      `This ad lists ${listed} payment methods; at most ${this.adMaxMethods} may be listed. Nothing was posted`,
      'p2p.methods_over_cap',
      { until: null, cap: String(this.adMaxMethods) },
    );
  }

  private async assertTakerMeetsRequirements(
    requirements: TakerRequirements | null,
    takerId: string,
    tier: string | undefined,
  ): Promise<void> {
    if (!requirements) return;
    const rates = requirementsNeedHistory(requirements) ? await completionRates(this.sql, takerId) : null;
    const unmet = unmetRequirement(requirements, {
      tier: asKycTier(tier),
      completedOrders: rates?.completedTotal ?? 0,
      countedOrders: rates?.countedTotal ?? 0,
      completionRatePct: rates?.completionRateTotal ?? null,
    });
    if (!unmet) return;
    throw new P2pError(
      `This ad asks a taker for ${unmet.id.replaceAll('_', ' ')} ${unmet.required}; nothing was reserved`,
      'p2p.requirement_not_met',
      {
        until: null,
        check: unmet.id,
        ...(unmet.current === null ? {} : { current: unmet.current }),
        ...(unmet.required === null ? {} : { required: unmet.required }),
      },
    );
  }

  private assertAdContent(terms: string | undefined): void {
    if (this.adContentRules.status === 'invalid') {
      throw new P2pError('The published ad content rules are not a whole list, so no ad can be screened', 'p2p.content_rules_invalid');
    }
    const ruleClass = terms === undefined ? null : brokenRuleClass(this.adContentRules, terms);
    if (ruleClass) {
      throw new P2pError(`The ad's terms break the "${ruleClass}" content rule; nothing was saved`, 'p2p.content_rule_violation', {
        until: null,
        ruleClass,
      });
    }
  }

  private assertBuyAdRange(input: BuyAdRange): void {
    const refusal = buyAdRangeRefusal(this.verificationLimits, input);
    if (!refusal) return;
    const { code, caps, currency } = refusal;
    const band =
      caps && currency ? { until: null, min: formatAmount(caps.orderMin), max: formatAmount(caps.orderMax), currency } : undefined;
    const message =
      code === 'p2p.verification_limits_invalid'
        ? 'Verification-level trading limits are not a complete decimal table'
        : code === 'p2p.verification_level_unwired'
          ? 'The signed-in verification level is missing, so the published cap cannot be applied to this buy ad'
          : code === 'p2p.verification_limit_currency'
            ? `This buy ad is in ${input.fiatCurrency}, which is not the published limit currency, and no rate is invented`
            : code === 'p2p.verification_order_max'
              ? "This buy ad's per-order maximum is above your verification level's per-order maximum"
              : "This buy ad's per-order minimum is below your verification level's per-order minimum";
    throw new P2pError(message, code, band);
  }

  async createOffer(input: {
    makerId: string;
    side: 'buy' | 'sell';
    asset: string;
    fiatCurrency: string;
    priceType: PriceType;
    price: Amount;
    minAmt: Amount;
    maxAmt: Amount;
    totalAmt?: Amount;
    methods?: unknown[];
    terms?: string;
    offerId?: string;
    idempotencyKey?: string;
    makerTier?: string;
    acceptsNonInstant?: boolean;
    advertiserTermsVersion?: string;
    relistedFrom?: string;
    visibility?: OfferVisibility;
    releaseWindowSeconds?: number;
    takerRequirements?: TakerRequirements;
    autoReply?: string;
  }): Promise<OfferRecord> {
    this.assertTradingEnabled();
    this.assertSellNotLocked(input.side === 'sell');
    if (input.side === 'buy') await this.assertBuyingNotRestricted(this.sql, { buyerId: input.makerId, tradeId: null, asMaker: false });

    const fiatCurrency = input.fiatCurrency.toUpperCase();
    if (!isSupportedFiat(fiatCurrency)) {
      throw new PricingError(`Fiat currency "${fiatCurrency}" is not enabled`, 'p2p.unsupported_fiat');
    }

    if (!Array.isArray(input.methods) || input.methods.length === 0) {
      throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodsRequired), 'p2p.offer_methods_required');
    }
    this.assertMethodsWithinCap(input.methods);
    const takerRequirements = takerRequirementsOf(input.takerRequirements);
    const autoReply = input.autoReply?.trim() ?? '';

    const registered = await this.instruments.enabledMethodKeys();
    if (missingSellDestinations(input.methods, registered).length > 0) {
      throw new InstrumentError(resolveP2pCopy(P2P_COPY.methodUnknown), 'p2p.instrument_method_unknown');
    }

    await this.assertFloatingAllowed({ priceType: input.priceType, methods: input.methods });
    if (input.side === 'sell') {
      const live = await this.instruments.liveMethodKeys(input.makerId, fiatCurrency);
      const missing = missingSellDestinations(input.methods, live);
      if (missing.length > 0) {
        throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodNoDestination), 'p2p.offer_method_no_destination');
      }
      await this.assertNonInstantConsent({ methods: input.methods, consented: input.acceptsNonInstant === true });
    }

    const standing = this.merchantStatusOf ? await this.merchantStatusOf(input.makerId) : null;
    const verdict = checkOfferLimit({ status: standing, maxAmt: input.maxAmt, asset: input.asset, policy: this.offerLimits });
    if (!verdict.withinLimit) throw new P2pError(verdict.reason, 'p2p.offer_limit_exceeded');

    const releaseWindowSeconds = this.adReleaseWindow(input.releaseWindowSeconds, input.side);
    const totalAmt = input.totalAmt ?? input.maxAmt;
    const clientOfferId = input.offerId;
    const idempotencyKey = input.idempotencyKey?.trim() || undefined;
    const makerTier = isVerificationTier(input.makerTier) ? input.makerTier : null;
    await this.assertPostable(
      input.makerId,
      input.side,
      input.asset,
      totalAmt,
      { idempotencyKey, offerId: clientOfferId },
      input.advertiserTermsVersion,
      {
        terms: [input.terms, autoReply].filter(Boolean).join('\n') || undefined,
        posting: { fiatCurrency, tier: input.makerTier },
        floating: input.priceType === 'float',
        buyRange:
          input.side === 'buy'
            ? {
                tier: input.makerTier,
                fiatCurrency,
                priceType: input.priceType,
                price: input.price,
                minAmt: input.minAmt,
                maxAmt: input.maxAmt,
              }
            : undefined,
      },
    );
    const hiddenAtPost = await this.outsidePriceBand({
      asset: input.asset,
      fiatCurrency,
      priceType: input.priceType,
      price: input.price,
    });
    const createHashValue = requestHash([
      input.makerId,
      input.side,
      input.asset,
      fiatCurrency,
      input.priceType,
      formatAmount(input.price),
      formatAmount(input.minAmt),
      formatAmount(input.maxAmt),
      formatAmount(totalAmt),
      JSON.stringify(input.methods ?? []),
      input.terms ?? '',
      clientOfferId ?? '',
      makerTier ?? '',
      ...(input.acceptsNonInstant === true ? ['non-instant'] : []),
      ...(releaseWindowSeconds === null ? [] : [`release:${releaseWindowSeconds}`]),
      ...(takerRequirements === null ? [] : [`requires:${JSON.stringify(takerRequirements)}`]),
      ...(autoReply === '' ? [] : [`auto-reply:${autoReply}`]),
    ]);

    let replayId: string | null = null;
    let createdRow: OfferRow | null = null;
    try {
      const written = await transaction(
        this.sql,
        async (tx) => {
          const offerId = clientOfferId ?? crypto.randomUUID();
          if (input.side === 'sell') await assertSellDestinations(tx, this.instruments, input.makerId, fiatCurrency, input.methods ?? []);
          if (idempotencyKey) {
            const claim = await claimWriteKey(tx, {
              actorId: input.makerId,
              scope: 'offer.create',
              idempotencyKey,
              requestHash: createHashValue,
            });
            if (claim.kind === 'replay' && claim.subjectId) return { replayId: claim.subjectId };
            throwWriteClaim(claim);
          } else if (clientOfferId) {
            const existing = OfferRow.array().parse(await tx`SELECT * FROM p2p.offers WHERE id = ${clientOfferId}`);
            if (existing[0]) {
              if (
                !sameCreate(
                  toOffer(existing[0]),
                  { ...input, releaseWindowSeconds, takerRequirements, autoReply },
                  fiatCurrency,
                  totalAmt,
                  makerTier,
                )
              ) {
                throw new P2pError('p2p.idempotency_conflict', 'p2p.idempotency_conflict');
              }
              return { replayId: clientOfferId };
            }
          }
          if (this.postingThresholds) await this.assertAdQuota(tx, input.makerId, fiatCurrency);

          const rows = OfferRow.array().parse(
            await tx`
            INSERT INTO p2p.offers (
              id, maker_id, side, asset, fiat_currency, price_type, price,
              min_amt, max_amt, total_amt, remaining_amt, methods, terms, status, maker_tier, accepts_non_instant,
              relisted_from, visibility, release_window_seconds, taker_requirements, auto_reply, pause_reason
            )
            VALUES (
              ${offerId}, ${input.makerId}, ${input.side}, ${input.asset}, ${fiatCurrency},
              ${input.priceType}, ${formatAmount(input.price)}::numeric,
              ${formatAmount(input.minAmt)}::numeric, ${formatAmount(input.maxAmt)}::numeric,
              ${formatAmount(totalAmt)}::numeric, ${formatAmount(totalAmt)}::numeric,
              ${tx.json((input.methods ?? []) as never)}, ${input.terms ?? ''}, ${hiddenAtPost ? 'paused' : 'active'}, ${makerTier},
              ${input.acceptsNonInstant === true}, ${input.relistedFrom ?? null}, ${input.visibility ?? 'public'},
              ${releaseWindowSeconds}, ${takerRequirements === null ? null : tx.json(takerRequirements)}, ${autoReply},
              ${hiddenAtPost ? 'price_out_of_range' : null}
            )
            RETURNING *
          `,
          );
          if (idempotencyKey) {
            await finishWriteKey(tx, {
              actorId: input.makerId,
              scope: 'offer.create',
              idempotencyKey,
              subjectId: offerId,
            });
          }
          if (!hiddenAtPost) await this.writeFollowerNotices(tx, rows[0]!);
          return { row: rows[0]! };
        },
        { isolation: 'read committed', maxAttempts: 1 },
      );
      if ('replayId' in written && written.replayId) replayId = written.replayId;
      else if ('row' in written && written.row) createdRow = written.row;
    } catch (err) {
      if (err instanceof DepthError) throw new P2pError(err.message, err.code);
      throw err;
    }

    if (replayId) return this.loadOfferRaw(replayId);
    if (!createdRow) throw new P2pError('p2p.idempotency_in_progress', 'p2p.idempotency_in_progress');
    const offer = toOffer(createdRow);

    await this.bus.publish(
      'p2pOfferCreated',
      {
        offerId: offer.id,
        makerId: offer.makerId,
        side: offer.side,
        asset: offer.asset,
        fiatCurrency: offer.fiatCurrency,
        priceType: offer.priceType,
        price: formatAmount(offer.price),
        minAmount: formatAmount(offer.minAmt),
        maxAmount: formatAmount(offer.maxAmt),
      },
      { idempotencyKey: `p2p.offer:${offer.id}` },
    );
    try {
      await this.handOverFollowerNotices(offer.id);
    } catch (err) {
      recordSwallowed('p2p.trader_posted.publish', err);
    }

    return offer;
  }

  private async writeFollowerNotices(tx: Queryable, row: OfferRow): Promise<number> {
    const perDay = this.followerNoticesPerDay;
    if (perDay === undefined || !Number.isInteger(perDay) || perDay < 1) return 0;
    if ((row.visibility ?? 'public') !== 'public') return 0;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`p2p.follower_notices:${row.maker_id}`}, 0))`;
    const today = inlineSchema9.parse(
      await tx`
      SELECT count(DISTINCT offer_id)::int AS n
        FROM p2p.follower_notices
       WHERE trader_id = ${row.maker_id} AND posted_at > now() - interval '1 day'
    `,
    );
    if (Number(today[0]?.n ?? 0) >= perDay) return 0;
    const written = await tx`
      INSERT INTO p2p.follower_notices (offer_id, follower_id, trader_id, posted_at)
      SELECT ${row.id}, c.owner_id, ${row.maker_id}, now()
        FROM p2p.contacts c
       WHERE c.kind = 'follow'
         AND c.peer_id = ${row.maker_id}
         AND c.owner_id <> ${row.maker_id}
         AND NOT EXISTS (
           SELECT 1 FROM p2p.contacts b
            WHERE b.kind = 'block'
              AND ((b.owner_id = c.owner_id AND b.peer_id = ${row.maker_id}) OR (b.owner_id = ${row.maker_id} AND b.peer_id = c.owner_id))
         )
      ON CONFLICT (offer_id, follower_id) DO NOTHING
      RETURNING follower_id
    `;
    return written.length;
  }

  private async handOverFollowerNotices(offerId: string): Promise<number> {
    const owed = inlineSchema10.parse(
      await this.sql`
      SELECT follower_id, posted_at FROM p2p.follower_notices
       WHERE offer_id = ${offerId} AND handed_at IS NULL AND dropped_at IS NULL
       ORDER BY posted_at ASC, follower_id ASC
       LIMIT ${FOLLOWER_FAST_PATH}
    `,
    );
    if (owed.length === 0) return 0;
    const offer = await this.loadOfferRaw(offerId);
    let sent = 0;
    for (const row of owed) if (await this.handOverFollowerNotice(offer, row.follower_id, row.posted_at)) sent++;
    return sent;
  }

  private async handOverFollowerNotice(offer: OfferRecord, followerId: string, postedAt: Date): Promise<boolean> {
    const stale = offer.status !== 'active' || offer.visibility !== 'public' || (await eitherBlocked(this.sql, offer.makerId, followerId));
    if (stale) {
      await this.sql`
        UPDATE p2p.follower_notices SET dropped_at = now()
         WHERE offer_id = ${offer.id} AND follower_id = ${followerId} AND handed_at IS NULL AND dropped_at IS NULL
      `;
      return false;
    }
    await this.bus.publish(
      'p2pTraderPosted',
      {
        offerId: offer.id,
        traderId: offer.makerId,
        followerId,
        side: offer.side,
        asset: offer.asset,
        fiatCurrency: offer.fiatCurrency,
        postedAt: postedAt.toISOString(),
      },
      { idempotencyKey: `p2p.trader.posted:${offer.id}:${followerId}` },
    );
    await this.sql`
      UPDATE p2p.follower_notices SET handed_at = now()
       WHERE offer_id = ${offer.id} AND follower_id = ${followerId} AND handed_at IS NULL AND dropped_at IS NULL
    `;
    return true;
  }

  async sweepFollowerNotices(limit?: number): Promise<{
    sent: number;
    handed: { offerId: string; followerId: string }[];
    failures: FollowerNoticeSweepFailure[];
  }> {
    const lim = assertSweepSettlementsLimit(limit);
    const owed = inlineSchema11.parse(
      await this.sql`
      SELECT offer_id, follower_id, posted_at FROM p2p.follower_notices
       WHERE handed_at IS NULL AND dropped_at IS NULL
       ORDER BY posted_at ASC
       LIMIT ${lim}
    `,
    );
    const handed: { offerId: string; followerId: string }[] = [];
    const failures: FollowerNoticeSweepFailure[] = [];
    const offers = new Map<string, Promise<OfferRecord>>();
    for (const row of owed) {
      try {
        let offer = offers.get(row.offer_id);
        if (!offer) {
          offer = this.loadOfferRaw(row.offer_id);
          offers.set(row.offer_id, offer);
        }
        if (await this.handOverFollowerNotice(await offer, row.follower_id, row.posted_at)) {
          handed.push({ offerId: row.offer_id, followerId: row.follower_id });
        }
      } catch (err) {
        const code = (err as { code?: unknown })?.code;
        failures.push({
          offerId: row.offer_id,
          followerId: row.follower_id,
          code: typeof code === 'string' ? code : null,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { sent: handed.length, handed, failures };
  }

  async listOffers(
    filter: {
      asset?: string;
      fiatCurrency?: string;
      side?: 'buy' | 'sell';
      makerId?: string;
      limit?: number;
    } = {},
  ): Promise<OfferRecord[]> {
    const limit = assertOfferListLimit(filter.limit);
    const rows = OfferRow.array().parse(
      await this.sql`
      SELECT * FROM p2p.offers
       WHERE status = 'active'
         AND visibility = 'public'
         -- P-ads-merchant-08: an offline maker's ads, or a scheduled one's outside every window, are off the board.
         AND p2p.maker_on_board(maker_id, now())
         AND remaining_amt >= min_amt
         AND (${filter.asset ?? null}::text IS NULL OR asset = ${filter.asset ?? null})
         AND (${filter.fiatCurrency ?? null}::text IS NULL OR fiat_currency = ${filter.fiatCurrency?.toUpperCase() ?? null})
         AND (${filter.side ?? null}::text IS NULL OR side::text = ${filter.side ?? null})
         AND (${filter.makerId ?? null}::text IS NULL OR maker_id = ${filter.makerId ?? null})
       ORDER BY price ASC, created_at ASC
       LIMIT ${limit}
    `,
    );
    const offers = rows.map(toOffer);
    return this.projectBoardMethods(offers);
  }

  async getOffer(offerId: string, viewerId?: string | null, shareToken?: string): Promise<OfferRecord> {
    const offer = await this.loadOfferRaw(offerId);
    await this.assertOfferAccess(this.sql, offer, viewerId ?? null, shareToken);
    if (viewerId && viewerId !== offer.makerId && (await eitherBlocked(this.sql, offer.makerId, viewerId))) {
      throw new P2pError('p2p.blocked', 'p2p.blocked');
    }
    const [projected] = await this.projectBoardMethods([offer]);
    if (!projected && viewerId && viewerId === offer.makerId) return offer;
    if (!projected) throw new P2pError(`Offer ${offerId} not found`, 'p2p.offer_not_found');
    return projected;
  }

  async listOwnOffers(makerId: string, status: 'active' | 'paused' | 'closed', limit?: number): Promise<OfferRecord[]> {
    const lim = assertOfferListLimit(limit);
    const rows = OfferRow.array().parse(
      await this.sql`
      SELECT o.*, (SELECT r.id FROM p2p.offers r WHERE r.relisted_from = o.id) AS relisted_as
        FROM p2p.offers o
       WHERE o.maker_id = ${makerId} AND o.status = ${status}
       ORDER BY o.status_since DESC, o.created_at DESC, o.id
       LIMIT ${lim}
    `,
    );
    return rows.map(toOffer);
  }

  async offerEditQuota(makerId: string, db: Queryable = this.sql): Promise<OfferEditQuota> {
    const limit = this.offerEditsPerDay;
    if (limit === null || limit === undefined) {
      throw new P2pError('P2P_OFFER_EDITS_PER_DAY is not published; ads cannot be edited', 'p2p.config_unset');
    }
    const [row] = inlineSchema12.parse(
      await db`
      SELECT (SELECT count(*)::int FROM p2p.offer_edits
               WHERE maker_id = ${makerId} AND edit_day = (now() AT TIME ZONE 'UTC')::date) AS used,
             (((now() AT TIME ZONE 'UTC')::date + 1)::timestamp AT TIME ZONE 'UTC') AS resets_at
    `,
    );
    const used = row?.used ?? 0;
    return { limit, used, remaining: Math.max(0, limit - used), resetsAt: row!.resets_at };
  }

  private async countOfferEdit(tx: Queryable, makerId: string, idempotencyKey: string, offerId: string): Promise<void> {
    if (this.offerEditsPerDay === undefined) return;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`p2p.offer_edits:${makerId}`}, 0))`;
    const quota = await this.offerEditQuota(makerId, tx);
    if (quota.remaining <= 0) {
      throw new P2pError(
        `You have made ${quota.limit} ad edits today; editing opens again at ${quota.resetsAt.toISOString()}`,
        'p2p.edit_quota_reached',
        { until: quota.resetsAt.toISOString(), cap: String(quota.limit), remaining: '0' },
      );
    }
    await tx`
      INSERT INTO p2p.offer_edits (maker_id, idempotency_key, offer_id, edit_day)
      VALUES (${makerId}, ${idempotencyKey}, ${offerId}, (now() AT TIME ZONE 'UTC')::date)
    `;
  }

  private async closeIfSoldOut(tx: Queryable, offerId: string, locked = false): Promise<OfferRow | null> {
    if (!locked) await tx`SELECT 1 FROM p2p.offers WHERE id = ${offerId} FOR UPDATE`;
    const [closed] = OfferRow.array().parse(
      await tx`
      UPDATE p2p.offers SET status = 'closed', close_reason = 'sold_out', pause_reason = NULL, updated_at = now()
       WHERE id = ${offerId} AND status IN ('active', 'paused') AND remaining_amt < min_amt
         AND NOT EXISTS (
           SELECT 1 FROM p2p.p2p_trades
            WHERE offer_id = ${offerId} AND status IN ('created', 'escrowed', 'fiat_sent', 'disputed')
         )
      RETURNING *
    `,
    );
    return closed ?? null;
  }

  async relistOffer(input: { offerId: string; makerId: string; makerTier?: string }): Promise<OfferRecord> {
    const newOfferId = relistedOfferId(input.offerId);
    const closed = await this.loadOfferRaw(input.offerId);
    if (closed.makerId !== input.makerId) throw new P2pError('Only the maker can relist an offer', 'p2p.not_a_party');
    if (closed.status !== 'closed') {
      throw new P2pError(`Offer ${closed.id} is ${closed.status}; only a closed ad is relisted`, 'p2p.offer_not_active');
    }
    const [already] = inlineSchema13.parse(
      await this.sql`
      SELECT id FROM p2p.offers WHERE relisted_from = ${closed.id}
    `,
    );
    if (already) return this.loadOfferRaw(already.id);
    const [taken] = inlineSchema14.parse(await this.sql`SELECT id FROM p2p.offers WHERE id = ${newOfferId}`);
    return this.createOffer({
      makerId: input.makerId,
      side: closed.side,
      asset: closed.asset,
      fiatCurrency: closed.fiatCurrency,
      priceType: closed.priceType,
      price: closed.price,
      minAmt: closed.minAmt,
      maxAmt: closed.maxAmt,
      totalAmt: closed.totalAmt,
      methods: closed.methods,
      terms: closed.terms,
      offerId: taken ? crypto.randomUUID() : newOfferId,
      idempotencyKey: `relist:${closed.id}`,
      ...(input.makerTier === undefined ? {} : { makerTier: input.makerTier }),
      acceptsNonInstant: closed.acceptsNonInstant,
      ...(closed.releaseWindowSeconds == null
        ? {}
        : { releaseWindowSeconds: Math.min(closed.releaseWindowSeconds, this.deadlines.releaseSeconds) }),
      relistedFrom: closed.id,
      ...(closed.takerRequirements === null ? {} : { takerRequirements: closed.takerRequirements }),
      ...(closed.autoReply === '' ? {} : { autoReply: closed.autoReply }),
      visibility: closed.visibility,
    });
  }

  private async assertCounterpartyMayTrade(makerId: string, takerId: string): Promise<void> {
    if (!this.counterpartyState || makerId === takerId) return;
    let status;
    try {
      status = await this.counterpartyState.statusOf(makerId);
    } catch (err) {
      if (err instanceof CounterpartyStateUnavailableError) {
        throw new P2pError('This ad cannot be checked right now; nothing was held. Try again shortly', 'p2p.counterparty_unverifiable');
      }
      throw err;
    }
    if (status !== 'active') {
      throw new P2pError('This ad cannot take orders; nothing was held', 'p2p.counterparty_unavailable');
    }
  }

  private async assertMakerPresent(db: Queryable, makerId: string, takerId: string | null): Promise<void> {
    if (takerId !== null && takerId === makerId) return;
    const [row] = inlineSchema15.parse(await db`SELECT p2p.maker_on_board(${makerId}, now()) AS on_board`);
    if (row?.on_board !== false) return;
    const presence = await readPresence(db, makerId);
    throw new P2pError('This ad’s maker is away; it takes orders again in their hours', 'p2p.maker_offline', {
      until: presence.nextChangeAt ? presence.nextChangeAt.toISOString() : null,
    });
  }

  private async assertOfferAccess(
    db: Queryable,
    offer: Pick<OfferRecord, 'id' | 'makerId' | 'visibility'>,
    viewerId: string | null,
    shareToken: string | undefined,
  ): Promise<{ sharedFrom: boolean }> {
    const open = offer.visibility === 'public' || (viewerId !== null && viewerId === offer.makerId);
    if (shareToken === undefined || shareToken === '') {
      if (open) return { sharedFrom: false };
      throw new P2pError('This ad is private: it opens only from a link its maker shared', 'p2p.offer_private');
    }
    const [link] = inlineSchema16.parse(
      await db`
      SELECT expires_at <= now() AS expired, revoked_at FROM p2p.offer_share_links
       WHERE token_hash = ${shareTokenHash(shareToken)} AND offer_id = ${offer.id}
    `,
    );
    if (link && !link.revoked_at && !link.expired) return { sharedFrom: true };
    if (open) return { sharedFrom: false };
    if (!link) throw new P2pError('This ad is private: it opens only from a link its maker shared', 'p2p.offer_private');
    if (link.revoked_at) throw new P2pError('Its maker withdrew this link', 'p2p.share_link_revoked');
    throw new P2pError('This link has expired', 'p2p.share_link_expired');
  }

  presence(userId: string): Promise<Presence> {
    return readPresence(this.sql, userId);
  }

  setPresence(
    userId: string,
    input: { mode: PresenceMode; timezone?: string | null; windows?: PresenceWindow[] | null },
  ): Promise<Presence> {
    return setPresence(this.sql, userId, input);
  }

  todos(userId: string, limit: number): Promise<TodoItem[]> {
    return listTodos(this.sql, userId, limit);
  }

  bulkOffers(input: {
    makerId: string;
    action: BulkAction;
    offerIds?: string[] | null;
    all?: boolean;
    idempotencyKey: string;
  }): Promise<BulkOutcome> {
    return bulkOffers(
      this.sql,
      {
        pause: (offerId, makerId) => this.pauseOffer(offerId, makerId),
        resume: (offerId, makerId) => this.resumeOffer(offerId, makerId),
        close: (offerId, makerId) => this.closeOffer(offerId, makerId),
      },
      input,
    );
  }

  async setOfferVisibility(offerId: string, makerId: string, visibility: OfferVisibility): Promise<OfferRecord> {
    const [row] = OfferRow.array().parse(
      await this.sql`
      UPDATE p2p.offers SET visibility = ${visibility}, updated_at = now()
       WHERE id = ${offerId} AND maker_id = ${makerId} AND status <> 'closed'
      RETURNING *
    `,
    );
    if (row) return toOffer(row);
    const existing = await this.loadOfferRaw(offerId);
    if (existing.makerId !== makerId) throw new P2pError('Only the maker can change who sees an offer', 'p2p.not_a_party');
    throw new P2pError(`Offer ${offerId} is closed`, 'p2p.offer_not_active');
  }

  async createShareLink(input: {
    linkId: string;
    offerId: string;
    makerId: string;
    seconds?: number;
  }): Promise<ShareLinkRecord & { token: string }> {
    const max = this.shareLinkMaxSeconds;
    if (max === null) throw new P2pError('P2P_SHARE_LINK_MAX_SECONDS is not published; no link was made', 'p2p.config_unset');
    const offer = await this.loadOfferRaw(input.offerId);
    if (offer.makerId !== input.makerId) throw new P2pError('Only the maker can share an offer', 'p2p.not_a_party');
    if (offer.status === 'closed') throw new P2pError(`Offer ${offer.id} is closed`, 'p2p.offer_not_active');
    const seconds = Math.min(input.seconds ?? max, max);
    const token = randomBytes(24).toString('base64url');
    const [row] = ShareLinkRow.array().parse(
      await this.sql`
      INSERT INTO p2p.offer_share_links (id, offer_id, maker_id, token_hash, expires_at)
      VALUES (${input.linkId}, ${offer.id}, ${input.makerId}, ${shareTokenHash(token)}, now() + make_interval(secs => ${seconds}))
      ON CONFLICT (id) DO NOTHING
      RETURNING id, offer_id, created_at, expires_at, revoked_at
    `,
    );
    if (!row) throw new P2pError('p2p.idempotency_conflict', 'p2p.idempotency_conflict');
    return { ...toShareLink(row), token };
  }

  async listShareLinks(offerId: string, makerId: string): Promise<ShareLinkRecord[]> {
    const offer = await this.loadOfferRaw(offerId);
    if (offer.makerId !== makerId) throw new P2pError('Only the maker can read an offer’s links', 'p2p.not_a_party');
    const rows = ShareLinkRow.array().parse(
      await this.sql`
      SELECT id, offer_id, created_at, expires_at, revoked_at FROM p2p.offer_share_links
       WHERE offer_id = ${offerId} AND maker_id = ${makerId}
       ORDER BY created_at DESC, id
       LIMIT 50
    `,
    );
    return rows.map(toShareLink);
  }

  async revokeShareLink(linkId: string, makerId: string): Promise<ShareLinkRecord> {
    const [row] = ShareLinkRow.array().parse(
      await this.sql`
      UPDATE p2p.offer_share_links SET revoked_at = COALESCE(revoked_at, now())
       WHERE id = ${linkId} AND maker_id = ${makerId}
      RETURNING id, offer_id, created_at, expires_at, revoked_at
    `,
    );
    if (!row) throw new P2pError(`Share link ${linkId} not found`, 'p2p.offer_not_found');
    return toShareLink(row);
  }

  private async loadOfferRaw(offerId: string): Promise<OfferRecord> {
    const rows = OfferRow.array().parse(await this.sql`SELECT * FROM p2p.offers WHERE id = ${offerId}`);
    const row = rows[0];
    if (!row) throw new P2pError(`Offer ${offerId} not found`, 'p2p.offer_not_found');
    return toOffer(row);
  }

  private async projectBoardMethods(offers: OfferRecord[]): Promise<OfferRecord[]> {
    const registered = await this.instruments.enabledMethodKeys();
    const cache = new Map<string, ReadonlySet<string>>();
    const liveFor = async (ownerId: string, fiat: string): Promise<ReadonlySet<string>> => {
      const key = `${ownerId}\0${fiat}`;
      let hit = cache.get(key);
      if (!hit) {
        hit = await this.instruments.liveMethodKeys(ownerId, fiat);
        cache.set(key, hit);
      }
      return hit;
    };

    const out: OfferRecord[] = [];
    for (const offer of offers) {
      if (offer.side !== 'sell') {
        const methods = methodsWithLiveDestination(offer.methods, registered);
        if (methods.length === 0) continue;
        out.push(methods === offer.methods ? offer : { ...offer, methods });
        continue;
      }
      const live = await liveFor(offer.makerId, offer.fiatCurrency);
      if (!sellOfferBoardable(offer.methods, live)) continue;
      const methods = methodsWithLiveDestination(offer.methods, live);
      out.push(methods === offer.methods ? offer : { ...offer, methods });
    }
    return out;
  }

  async closeOffer(offerId: string, makerId: string): Promise<OfferRecord> {
    const row = await transaction(
      this.sql,
      async (tx) => {
        const [locked] = OfferRow.array().parse(await tx`SELECT * FROM p2p.offers WHERE id = ${offerId} FOR UPDATE`);
        if (!locked) throw new P2pError(`Offer ${offerId} not found`, 'p2p.offer_not_found');
        if (locked.maker_id !== makerId) throw new P2pError('Only the maker can close an offer', 'p2p.not_a_party');
        if (locked.status === 'closed') return locked;
        const open = inlineSchema17.parse(
          await tx`
          SELECT id, count(*) OVER ()::int AS total FROM p2p.p2p_trades
           WHERE offer_id = ${offerId} AND status IN ('created', 'escrowed', 'fiat_sent', 'disputed')
           ORDER BY created_at, id
           LIMIT 50
        `,
        );
        if (open.length > 0) {
          const count = open[0]!.total;
          throw new P2pError(
            `This ad has ${count} open ${count === 1 ? 'order' : 'orders'}; it closes once they finish`,
            'p2p.offer_has_open_trades',
            { until: null, openTrades: String(count), openTradeIds: open.map((trade) => trade.id) },
          );
        }
        const [closed] = OfferRow.array().parse(
          await tx`
          UPDATE p2p.offers SET status = 'closed', close_reason = 'by_you', pause_reason = NULL, updated_at = now()
           WHERE id = ${offerId}
          RETURNING *
        `,
        );
        return closed!;
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
    return toOffer(row);
  }

  async pauseOffer(offerId: string, makerId: string): Promise<OfferRecord> {
    const rows = OfferRow.array().parse(
      await this.sql`
      UPDATE p2p.offers SET status = 'paused', updated_at = now()
       WHERE id = ${offerId} AND maker_id = ${makerId} AND status = 'active'
      RETURNING *
    `,
    );
    if (!rows[0]) {
      const existing = await this.loadOfferRaw(offerId);
      if (existing.makerId !== makerId) throw new P2pError('Only the maker can pause an offer', 'p2p.not_a_party');
      if (existing.status === 'paused') return existing;
      if (existing.status === 'closed') {
        throw new P2pError(`Offer ${offerId} is closed and cannot be paused`, 'p2p.offer_not_active');
      }
      throw new P2pError(`Offer ${offerId} is ${existing.status} and cannot be paused`, 'p2p.offer_not_active');
    }
    return toOffer(rows[0]);
  }

  async resumeOffer(offerId: string, makerId: string): Promise<OfferRecord> {
    this.assertTradingEnabled();
    const preview = await this.loadOfferRaw(offerId);
    if (preview.makerId !== makerId) throw new P2pError('Only the maker can resume an offer', 'p2p.not_a_party');
    if (preview.side === 'sell') this.assertSellNotLocked(true);
    if (
      preview.status === 'paused' &&
      preview.priceType === 'float' &&
      (await this.referenceOrNull(preview.asset, preview.fiatCurrency)) === null
    ) {
      throw noReference(preview.asset, preview.fiatCurrency, 'resumed');
    }
    if (preview.status === 'paused' && (await this.outsidePriceBand(preview))) throw outOfBand(this.priceMaxDeviationBps);
    if (preview.status === 'paused') await this.assertFloatingAllowed({ priceType: preview.priceType, methods: preview.methods });
    const rows = await transaction(
      this.sql,
      async (tx) => {
        if (preview.side === 'sell') {
          await lockInstrumentOwners(tx, makerId);
          const [locked] = OfferRow.array().parse(
            await tx`
            SELECT * FROM p2p.offers WHERE id = ${offerId} AND maker_id = ${makerId} AND status = 'paused' FOR UPDATE
          `,
          );
          if (locked) {
            const live = await this.instruments.liveMethodKeys(makerId, locked.fiat_currency, { db: tx });
            if (!sellOfferBoardable(Array.isArray(locked.methods) ? locked.methods : [], live)) {
              throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodNoDestination), 'p2p.offer_method_no_destination');
            }
          }
        }
        return OfferRow.array().parse(
          await tx`
          UPDATE p2p.offers SET status = 'active', pause_reason = NULL, updated_at = now()
           WHERE id = ${offerId} AND maker_id = ${makerId} AND status = 'paused'
          RETURNING *
        `,
        );
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
    if (!rows[0]) {
      const existing = await this.loadOfferRaw(offerId);
      if (existing.makerId !== makerId) throw new P2pError('Only the maker can resume an offer', 'p2p.not_a_party');
      if (existing.status === 'active') return existing;
      if (existing.status === 'closed') {
        throw new P2pError(`Offer ${offerId} is closed and cannot be resumed`, 'p2p.offer_not_active');
      }
      throw new P2pError(`Offer ${offerId} is ${existing.status} and cannot be resumed`, 'p2p.offer_not_active');
    }
    return toOffer(rows[0]);
  }

  async methodRemovalImpact(instrumentId: string, ownerId: string): Promise<MethodRemovalImpact> {
    return (await this.readRemovalImpact(this.sql, instrumentId, ownerId, false)).impact;
  }

  async assertRemovalConfirmed(instrumentId: string, ownerId: string, pauseOfferIds: readonly string[]): Promise<void> {
    const { impact } = await this.readRemovalImpact(this.sql, instrumentId, ownerId, false);
    assertPausesConfirmed(impact, pauseOfferIds);
  }

  private async readRemovalImpact(
    db: Queryable,
    instrumentId: string,
    ownerId: string,
    lock: boolean,
  ): Promise<{ impact: MethodRemovalImpact; stranded: string[] }> {
    const [instrument] = inlineSchema18.parse(
      await db`
      SELECT method_id, fiat_currency FROM p2p.payment_instruments
       WHERE id = ${instrumentId} AND owner_id = ${ownerId} AND status = 'active'
       ${lock ? db`FOR UPDATE` : db``}
    `,
    );
    if (!instrument) {
      throw new InstrumentError(`No payment instrument is available for ${instrumentId}`, 'p2p.instrument_not_found');
    }
    const after = await this.instruments.liveMethodKeys(ownerId, instrument.fiat_currency, { db, exceptInstrumentId: instrumentId });
    const offers = OfferRow.array().parse(
      await db`
      SELECT * FROM p2p.offers
       WHERE maker_id = ${ownerId} AND side = 'sell' AND status IN ('active', 'paused') AND fiat_currency = ${instrument.fiat_currency}
       ORDER BY created_at, id
       ${lock ? db`FOR UPDATE` : db``}
    `,
    );
    const ads: MethodRemovalAd[] = [];
    const stranded: string[] = [];
    for (const row of offers) {
      const methods = Array.isArray(row.methods) ? row.methods : [];
      if (methods.length === 0 || !methodAllowed(methods, instrument.method_id)) continue;
      const pauses = !sellOfferBoardable(methods, after);
      if (row.status === 'active') ads.push({ offerId: row.id, asset: row.asset, fiatCurrency: row.fiat_currency, pauses });
      else if (pauses && (row.pause_reason == null || row.pause_reason === 'price_out_of_range')) stranded.push(row.id);
    }
    return { impact: { instrumentId, methodId: instrument.method_id, fiatCurrency: instrument.fiat_currency, ads }, stranded };
  }

  async removeMethod(input: { instrumentId: string; ownerId: string; pauseOfferIds: readonly string[] }): Promise<InstrumentHeader> {
    const removeInstrument = this.instruments.removeInstrument?.bind(this.instruments);
    if (!removeInstrument) throw new Error('svc-p2p: payment instrument removal is not wired');
    const done = await withSpan('p2p.removeMethod', async () =>
      transaction(
        this.sql,
        async (tx) => {
          await lockInstrumentOwners(tx, input.ownerId);
          const { impact, stranded } = await this.readRemovalImpact(tx, input.instrumentId, input.ownerId, true);
          const pausing = assertPausesConfirmed(impact, input.pauseOfferIds);
          const header = await removeInstrument({ instrumentId: input.instrumentId, ownerId: input.ownerId }, tx);
          if (stranded.length > 0) {
            await tx`
              UPDATE p2p.offers SET pause_reason = 'method_removed', updated_at = now()
               WHERE id = ANY(${stranded}::uuid[]) AND maker_id = ${input.ownerId} AND status = 'paused'
                 AND (pause_reason IS NULL OR pause_reason = 'price_out_of_range')
            `;
          }
          if (pausing.length === 0) return { header, notice: null };
          const paused = inlineSchema19.parse(
            await tx`
            UPDATE p2p.offers SET status = 'paused', pause_reason = 'method_removed', updated_at = now()
             WHERE id = ANY(${pausing}::uuid[]) AND maker_id = ${input.ownerId} AND status = 'active'
            RETURNING id
          `,
          );
          const offerIds = paused.map((r) => r.id).sort();
          const pausedAt = await txNow(tx);
          await tx`
            INSERT INTO p2p.method_removal_pauses (instrument_id, maker_id, method_id, offer_ids, removed_at)
            VALUES (${input.instrumentId}, ${input.ownerId}, ${impact.methodId}, ${offerIds}::uuid[], ${pausedAt})
          `;
          return {
            header,
            notice: { instrumentId: input.instrumentId, makerId: input.ownerId, methodId: impact.methodId, offerIds, pausedAt },
          };
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
    if (done.notice) {
      try {
        await this.handOverOfferPause(done.notice);
      } catch (err) {
        recordSwallowed('p2p.offer_paused.publish', err);
      }
    }
    return done.header;
  }

  private async handOverOfferPause(notice: {
    instrumentId: string;
    makerId: string;
    methodId: string;
    offerIds: string[];
    pausedAt: Date;
  }) {
    await this.bus.publish(
      'p2pOfferPaused',
      {
        instrumentId: notice.instrumentId,
        makerId: notice.makerId,
        methodId: notice.methodId,
        offerIds: notice.offerIds,
        reason: 'method_removed',
        pausedAt: notice.pausedAt.toISOString(),
      },
      { idempotencyKey: `p2p.offer.paused:${notice.instrumentId}` },
    );
    await this.sql`
      UPDATE p2p.method_removal_pauses SET handed_at = now() WHERE instrument_id = ${notice.instrumentId} AND handed_at IS NULL
    `;
  }

  async sweepOfferPauses(limit?: number): Promise<{ sent: number; failures: OfferPauseSweepFailure[] }> {
    const lim = assertSweepSettlementsLimit(limit);
    const owed = inlineSchema20.parse(
      await this.sql`
      SELECT instrument_id, maker_id, method_id, offer_ids, removed_at
        FROM p2p.method_removal_pauses
       WHERE handed_at IS NULL
       ORDER BY removed_at ASC
       LIMIT ${lim}
    `,
    );
    let sent = 0;
    const failures: OfferPauseSweepFailure[] = [];
    for (const row of owed) {
      try {
        await this.handOverOfferPause({
          instrumentId: row.instrument_id,
          makerId: row.maker_id,
          methodId: row.method_id,
          offerIds: row.offer_ids,
          pausedAt: row.removed_at,
        });
        sent++;
      } catch (err) {
        const code = (err as { code?: unknown })?.code;
        failures.push({
          instrumentId: row.instrument_id,
          code: typeof code === 'string' ? code : null,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { sent, failures };
  }

  async takeOffer(input: {
    offerId: string;
    takerId: string;
    amount: Amount;
    method: string;
    tradeId: string;
    tier?: string;
    quoteId?: string;
    shareToken?: string;
    contract?: { chainId: number; token: string; decimals: number; buyerWallet: string; escrow: string; judge: string };
  }): Promise<TradeRecord> {
    this.assertTradingEnabled();
    if (!input.contract) this.assertLedgerEscrowOffered();

    const tradeId = input.tradeId.trim();
    if (!tradeId) {
      throw new P2pError('tradeId is required; a take does not mint one', 'p2p.trade_id_required');
    }

    return withMoneySpan(
      'p2p.takeOffer',
      { operation: 'escrow.lock', tradeId, offerId: input.offerId, amount: formatAmount(input.amount) },
      async (span) => {
        const reserved = await this.reserveTrade({ ...input, tradeId, tier: input.tier });
        span.setAttribute('intafaced.sellerId', reserved.sellerId);
        span.setAttribute('intafaced.buyerId', reserved.buyerId);
        span.setAttribute('intafaced.fiatAmount', formatAmount(reserved.fiatAmount));
        if (reserved.escrowKind === 'contract') return reserved;

        try {
          return await this.ensureEscrowed(reserved.id);
        } catch (err) {
          if (refusedWith(err, ['ledger.insufficient_funds'])) {
            if (reserved.sellerId === input.takerId) throw shortBalance(err, reserved.asset);
            throw new P2pError('This ad cannot fill this order right now; nothing was held', 'p2p.offer_unfunded');
          }
          throw err;
        }
      },
    );
  }

  private async reserveTrade(input: {
    tradeId: string;
    offerId: string;
    takerId: string;
    amount: Amount;
    method: string;
    tier?: string;
    quoteId?: string;
    shareToken?: string;
    contract?: { chainId: number; token: string; decimals: number; buyerWallet: string; escrow: string; judge: string };
  }): Promise<TradeRecord> {
    const preview = await this.loadOfferRaw(input.offerId);
    await this.assertCounterpartyMayTrade(preview.makerId, input.takerId);
    if (preview.makerId !== input.takerId) await this.assertTakerMeetsRequirements(preview.takerRequirements, input.takerId, input.tier);
    const referencePrice =
      preview.priceType === 'float' ? ((await this.referencePrices?.price(preview.asset, preview.fiatCurrency)) ?? null) : null;

    try {
      return await this.instruments.duringTake((sink) =>
        transaction(
          this.sql,
          async (tx) => {
            await lockInstrumentOwners(tx, preview.makerId, input.takerId);

            const rows = OfferRow.array().parse(await tx`SELECT * FROM p2p.offers WHERE id = ${input.offerId} FOR UPDATE`);
            const row = rows[0];
            if (!row) throw new P2pError(`Offer ${input.offerId} not found`, 'p2p.offer_not_found');

            const offer = toOffer(row);
            const { sharedFrom } = await this.assertOfferAccess(tx, offer, input.takerId, input.shareToken);
            await this.assertMakerPresent(tx, offer.makerId, input.takerId);
            if (offer.status !== 'active') {
              throw new P2pError(`Offer ${offer.id} is ${offer.status} and cannot be taken`, 'p2p.offer_not_active');
            }
            if (offer.makerId === input.takerId) {
              throw new P2pError('A maker cannot take their own offer', 'p2p.self_trade');
            }
            await lockContactPair(tx, offer.makerId, input.takerId);
            if (await eitherBlocked(tx, offer.makerId, input.takerId)) {
              throw new P2pError('p2p.blocked', 'p2p.blocked');
            }
            const { sellerId, buyerId } = partiesFor(offer.side, offer.makerId, input.takerId);
            this.assertSellNotLocked(input.takerId === sellerId);
            if (input.contract && input.takerId !== buyerId) {
              throw new P2pError(
                'A contract escrow is chosen by the buyer when taking a sell ad; on a buy ad the escrow is the ledger',
                'p2p.contract_escrow_unavailable',
              );
            }

            if ((await tx`SELECT 1 FROM p2p.p2p_trades WHERE id = ${input.tradeId}`).length > 0) {
              throw new P2pError(`Trade ${input.tradeId} already exists`, 'p2p.trade_exists');
            }

            if (!methodAllowed(offer.methods, input.method)) {
              await this.instruments.refuseTake({ takerId: input.takerId, sellerId, tradeId: input.tradeId, sink });
            }

            assertWithinBounds(input.amount, { minAmt: offer.minAmt, maxAmt: offer.maxAmt, remainingAmt: offer.remainingAmt });
            await this.assertActiveOrderCap(tx, { takerId: input.takerId, excludeTradeId: input.tradeId });
            await this.assertBuyingNotRestricted(tx, { buyerId, tradeId: input.tradeId, asMaker: input.takerId !== buyerId });

            const held = input.quoteId
              ? await heldQuote(tx, {
                  quoteId: input.quoteId,
                  tradeId: input.tradeId,
                  takerId: input.takerId,
                  offerId: offer.id,
                  method: input.method,
                  amount: input.amount,
                })
              : null;
            const priced = quote({
              amount: input.amount,
              ...(held && offer.priceType === 'float'
                ? { priceType: 'fixed' as const, price: parseAmount(held.price), referencePrice: null }
                : { priceType: offer.priceType, price: offer.price, referencePrice }),
              fiatCurrency: offer.fiatCurrency,
            });

            const now = await txNow(tx);
            const deadlineAt = deadlineFor('created', now, this.deadlines);
            const deadlines = withDeadline({}, 'created', deadlineAt);
            const publishedFee = publishedFeeBps(this.feeBps);
            if (held) assertQuoteTerms(held, { offerPrice: offer.price, price: priced.price, feeBps: publishedFee });
            const feeBps = input.contract ? 0 : publishedFee;
            this.assertPairLimit({ asset: offer.asset, fiatCurrency: offer.fiatCurrency, fiatAmount: priced.fiatAmount });
            assertReleasePostable(input.amount, feeBps);
            if (this.verificationLimits.status !== 'absent') {
              await this.assertBuyerVerificationLimit(tx, {
                buyerId,
                fiatCurrency: offer.fiatCurrency,
                fiatAmount: priced.fiatAmount,
                tier: this.buyerLimitTier({
                  takerId: input.takerId,
                  buyerId,
                  takerTier: input.tier,
                  makerTier: offer.makerTier,
                }),
                excludeTradeId: input.tradeId,
                lock: true,
                callerIsBuyer: input.takerId === buyerId,
              });
            }

            const contractUnits = input.contract ? contractUnitsOf(priced.amount, input.contract.decimals) : null;

            await tx`
            UPDATE p2p.offers
               SET remaining_amt = remaining_amt - ${formatAmount(input.amount)}::numeric,
                   updated_at = now()
             WHERE id = ${offer.id}
          `;

            const inserted = TradeRow.array().parse(
              await tx`
            INSERT INTO p2p.p2p_trades (
              id, offer_id, taker_id, maker_id, seller_id, buyer_id, asset, fiat_currency,
              amount, price, fiat_amount, method, fee_bps, status, deadlines, deadline_at, created_at,
              terms_snapshot, shared_from, release_window_seconds,
              escrow_kind, contract_chain_id, contract_token, contract_units, contract_buyer_wallet, contract_escrow,
              contract_judge
            )
            VALUES (
              ${input.tradeId}, ${offer.id}, ${input.takerId}, ${offer.makerId}, ${sellerId}, ${buyerId},
              ${offer.asset}, ${offer.fiatCurrency},
              ${formatAmount(priced.amount)}::numeric, ${formatAmount(priced.price)}::numeric,
              ${formatAmount(priced.fiatAmount)}::numeric, ${input.method}, ${feeBps},
              'created', ${tx.json(deadlines as never)}, ${deadlineAt}, ${now},
              ${offer.terms}, ${sharedFrom}, ${offer.releaseWindowSeconds ?? null},
              ${input.contract ? 'contract' : 'ledger'}, ${input.contract?.chainId ?? null}, ${input.contract?.token ?? null},
              ${contractUnits}, ${input.contract?.buyerWallet ?? null}, ${input.contract?.escrow ?? null},
              ${input.contract?.judge ?? null}
            )
            ON CONFLICT (id) DO NOTHING
            RETURNING *
          `,
            );

            if (!inserted[0]) {
              throw new P2pError(`Trade ${input.tradeId} already exists`, 'p2p.trade_exists');
            }

            if (offer.side === 'sell' && !offer.acceptsNonInstant && this.instruments.boardSettlements) {
              const slow = await this.instruments.boardSettlements([input.method], tx);
              if (slow.size > 0) {
                throw new P2pError('This ad does not accept payment methods that are not instant', 'p2p.non_instant_not_accepted');
              }
            }

            await this.assertFloatingAllowed({ priceType: offer.priceType, methods: [input.method], db: tx });

            const attached = await this.instruments.attachToTrade(tx, {
              tradeId: input.tradeId,
              sellerId,
              takerId: input.takerId,
              methodId: input.method,
              fiatCurrency: offer.fiatCurrency,
              sink,
            });

            const settlement = attached.settlement ?? { instant: true };
            const cashRelease = attached.cashReleaseSeconds ?? null;
            if (settlement.instant && cashRelease === null && !input.contract) return toTrade(inserted[0]);
            if (!settlement.instant && offer.side === 'sell' && !offer.acceptsNonInstant) {
              throw new P2pError('This ad does not accept payment methods that are not instant', 'p2p.non_instant_not_accepted');
            }
            const [profiled] = TradeRow.array().parse(
              await tx`
              UPDATE p2p.p2p_trades
                 SET non_instant = ${!settlement.instant},
                     settlement_window_seconds = ${settlement.instant ? null : settlement.windowSeconds},
                     cash_release_seconds = ${cashRelease},
                     contract_payment_window_seconds = ${input.contract ? paymentWindowOf(settlement, this.deadlines) : null}
               WHERE id = ${input.tradeId}
              RETURNING *
            `,
            );
            return toTrade(profiled!);
          },
          { isolation: 'read committed', maxAttempts: 5 },
        ),
      );
    } catch (err) {
      if (err instanceof InstrumentError && err.code === 'p2p.take_refused' && methodAllowed(preview.methods, input.method)) {
        await this.assertMethodNotRetired(input.method);
      }
      throw err;
    }
  }

  private async ensureEscrowed(tradeId: string, voidReason = 'seller.escrow_lock_failed_insufficient_funds'): Promise<TradeRecord> {
    assertLedgerEscrow(await this.getTrade(tradeId));
    const claimed = await this.claimOrResolveEscrowLock(tradeId, voidReason);
    if (claimed.kind === 'already_moved') return claimed.trade;
    if (claimed.kind === 'locked') {
      await this.publishEscrowLocked(claimed.trade);
      return claimed.trade;
    }
    if (claimed.kind === 'voided') {
      return this.settle(claimed.trade.id);
    }

    let attempt = claimed;
    let outcome:
      | { kind: 'already_moved'; trade: TradeRecord }
      | { kind: 'locked'; trade: TradeRecord }
      | { kind: 'voided_funds'; trade: TradeRecord; failure: unknown }
      | { kind: 'uncertain'; trade: TradeRecord; failure: P2pError }
      | { kind: 'refresh_needed' } = { kind: 'refresh_needed' };

    for (let pass = 0; pass < 2 && outcome.kind === 'refresh_needed'; pass++) {
      if (pass > 0) {
        const refreshed = await this.refreshEscrowLockAttemptTimestamp(tradeId);
        if (refreshed.kind === 'already_moved') return refreshed.trade;
        attempt = { ...attempt, claimedAtText: refreshed.claimedAtText, priorAttemptedAtText: null };
      }
      outcome = await transaction(
        this.sql,
        async (tx) => {
          const trade = await this.lockTrade(tx, tradeId);
          if (trade.status !== 'created') return { kind: 'already_moved' as const, trade };
          await this.requireOriginalTermsClaim(trade.id, tx);

          if (pass === 0 && attempt.hasAttemptedAt) {
            const [before] = inlineSchema21.parse(
              await tx`
                  SELECT (
                    escrow_lock_attempted_at IS NULL
                    OR escrow_lock_attempted_at < now() - interval '5 seconds'
                  ) AS stale
                    FROM p2p.p2p_trades WHERE id = ${trade.id} FOR UPDATE
                `,
            );
            if (before?.stale) {
              return { kind: 'refresh_needed' as const };
            }
          }

          try {
            await this.ledger.postRecipe({
              recipe: 'escrowLock',
              input: {
                tradeId: trade.id,
                sellerId: trade.sellerId,
                buyerId: trade.buyerId,
                assetId: trade.asset,
                amount: formatAmount(trade.amount),
              },
            });
          } catch (err) {
            if (!refusedWith(err, ['ledger.insufficient_funds'])) {
              throw err;
            }
            const [history] = inlineSchema22.parse(
              attempt.hasAttemptedAt
                ? await tx`
                      SELECT escrow_lock_attempts::text AS attempts,
                             escrow_lock_attempted_at::text AS attempted_at_text
                        FROM p2p.p2p_trades WHERE id = ${trade.id} FOR UPDATE
                    `
                : await tx`
                      SELECT escrow_lock_attempts::text AS attempts,
                             NULL::text AS attempted_at_text
                        FROM p2p.p2p_trades WHERE id = ${trade.id} FOR UPDATE
                    `,
            );
            if (attempt.ordinal === '1' && history?.attempts === '1') {
              await this.writeDecision(tx, {
                trade,
                to: 'cancelled',
                resolution: 'voided',
                reason: 'seller.escrow_lock_failed_insufficient_funds',
                now: await txNow(tx),
              });
              return { kind: 'voided_funds' as const, trade: await this.lockTrade(tx, trade.id), failure: err };
            }

            const uncertain = new P2pError('Escrow lock outcome is uncertain; prior attempts may still post', 'p2p.escrow_lock_uncertain');
            const noConcurrentClaim =
              attempt.ordinal !== null
                ? history?.attempts === attempt.ordinal
                : history?.attempts === null && attempt.claimedAtText !== null && history?.attempted_at_text === attempt.claimedAtText;
            if (!attempt.hasAttemptedAt || !noConcurrentClaim || !attempt.priorAttemptedAtText || !attempt.claimedAtText) {
              throw uncertain;
            }

            const [bound] = inlineSchema23.parse(
              await tx`
                  UPDATE p2p.p2p_trades
                     SET escrow_lock_attempted_at = ${attempt.priorAttemptedAtText}::timestamptz
                   WHERE id = ${trade.id}
                     AND status = 'created'
                     AND escrow_lock_attempted_at::text = ${attempt.claimedAtText}
                  RETURNING (escrow_lock_attempted_at <= now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})) AS past_bound,
                            now() AS read_at
                `,
            );
            if (bound?.past_bound) {
              const lockKey = `p2p.escrow.lock:${trade.id}`;
              const booked = await this.ledger.getTxByKey(lockKey);
              if (booked) {
                if (booked.idempotencyKey !== lockKey) {
                  throw new Error(`svc-ledger inconsistent: lock key lookup returned ${booked.idempotencyKey}`);
                }
                return { kind: 'locked' as const, trade: await this.advanceToEscrowed(tx, trade) };
              }
              await this.writeDecision(tx, {
                trade,
                to: 'cancelled',
                resolution: 'voided',
                reason: 'seller.escrow_lock_failed_insufficient_funds',
                now: bound.read_at,
              });
              return { kind: 'voided_funds' as const, trade: await this.lockTrade(tx, trade.id), failure: err };
            }
            return { kind: 'uncertain' as const, trade, failure: uncertain };
          }
          return { kind: 'locked' as const, trade: await this.advanceToEscrowed(tx, trade) };
        },
        { isolation: 'read committed', maxAttempts: 1 },
      );
    }

    if (outcome.kind === 'refresh_needed') {
      throw new P2pError('Escrow lock outcome is uncertain; prior attempts may still post', 'p2p.escrow_lock_uncertain');
    }
    if (outcome.kind === 'voided_funds') {
      await this.settle(outcome.trade.id);
      throw outcome.failure;
    }
    if (outcome.kind === 'uncertain') {
      throw outcome.failure;
    }
    if (outcome.kind === 'locked') {
      await this.publishEscrowLocked(outcome.trade);
    }
    return outcome.trade;
  }

  private async publishEscrowLocked(updated: TradeRecord): Promise<void> {
    if (!updated.escrowedAt) return;
    await this.bus.publish(
      'p2pEscrowLocked',
      {
        tradeId: updated.id,
        offerId: updated.offerId,
        sellerId: updated.sellerId,
        buyerId: updated.buyerId,
        asset: updated.asset,
        amount: formatAmount(updated.amount),
        fiatCurrency: updated.fiatCurrency,
        fiatAmount: formatAmount(updated.fiatAmount),
        paymentDeadline: (updated.deadlineAt ?? updated.escrowedAt).toISOString(),
      },
      { idempotencyKey: `p2p.escrow.lock:${updated.id}` },
    );
  }

  private async claimEscrowLockAttempt(tradeId: string): Promise<string | null> {
    const result = await this.claimOrResolveEscrowLock(tradeId, 'seller.escrow_lock_failed_insufficient_funds');
    return result.kind === 'claimed' ? result.ordinal : null;
  }

  private async claimOrResolveEscrowLock(
    tradeId: string,
    voidReason: string,
  ): Promise<
    | { kind: 'already_moved'; trade: TradeRecord }
    | { kind: 'locked'; trade: TradeRecord }
    | { kind: 'voided'; trade: TradeRecord }
    | {
        kind: 'claimed';
        ordinal: string | null;
        hasAttemptedAt: boolean;
        claimedAtText: string | null;
        priorAttemptedAtText: string | null;
      }
  > {
    return transaction(
      this.sql,
      async (tx) => {
        const trade = await this.lockTrade(tx, tradeId);
        if (trade.status !== 'created') return { kind: 'already_moved' as const, trade };
        await this.requireOriginalTermsClaim(trade.id, tx);
        const [meta] = inlineSchema24.parse(
          await tx`
              SELECT (to_jsonb(t) ? 'escrow_lock_attempted_at') AS has_attempted_at
                FROM p2p.p2p_trades t WHERE t.id = ${trade.id}
            `,
        );
        const hasAttemptedAt = meta?.has_attempted_at === true;
        if (!hasAttemptedAt) {
          const [row] = inlineSchema25.parse(
            await tx`
                UPDATE p2p.p2p_trades SET escrow_lock_attempts = escrow_lock_attempts + 1
                 WHERE id = ${trade.id} RETURNING escrow_lock_attempts::text AS attempts
              `,
          );
          return {
            kind: 'claimed' as const,
            ordinal: row?.attempts ?? null,
            hasAttemptedAt: false,
            claimedAtText: null,
            priorAttemptedAtText: null,
          };
        }
        const [current] = inlineSchema26.parse(
          await tx`
              SELECT escrow_lock_attempts::text AS attempts,
                     escrow_lock_attempted_at::text AS attempted_at_text,
                     now() AS read_at,
                     (
                       escrow_lock_attempted_at IS NOT NULL
                       AND escrow_lock_attempted_at <= now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
                     ) AS past_bound
                FROM p2p.p2p_trades WHERE id = ${trade.id}
            `,
        );
        if (current && current.attempts !== '0' && current.past_bound) {
          const lockKey = `p2p.escrow.lock:${trade.id}`;
          const booked = await this.ledger.getTxByKey(lockKey);
          if (booked) {
            if (booked.idempotencyKey !== lockKey) {
              throw new Error(`svc-ledger inconsistent: lock key lookup returned ${booked.idempotencyKey}`);
            }
            return { kind: 'locked' as const, trade: await this.advanceToEscrowed(tx, trade) };
          }
          await this.writeDecision(tx, {
            trade,
            to: 'cancelled',
            resolution: 'voided',
            reason: voidReason,
            now: current.read_at,
          });
          return { kind: 'voided' as const, trade: await this.lockTrade(tx, trade.id) };
        }
        const [row] = inlineSchema27.parse(
          await tx`
              UPDATE p2p.p2p_trades
                 SET escrow_lock_attempts = escrow_lock_attempts + 1,
                     escrow_lock_attempted_at = now()
               WHERE id = ${trade.id}
              RETURNING escrow_lock_attempts::text AS attempts,
                        escrow_lock_attempted_at::text AS attempted_at_text
            `,
        );
        return {
          kind: 'claimed' as const,
          ordinal: row?.attempts ?? null,
          hasAttemptedAt: true,
          claimedAtText: row?.attempted_at_text ?? null,
          priorAttemptedAtText: current?.attempted_at_text ?? null,
        };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  private async refreshEscrowLockAttemptTimestamp(
    tradeId: string,
  ): Promise<{ kind: 'already_moved'; trade: TradeRecord } | { kind: 'refreshed'; claimedAtText: string | null }> {
    return transaction(
      this.sql,
      async (tx) => {
        const trade = await this.lockTrade(tx, tradeId);
        if (trade.status !== 'created') return { kind: 'already_moved' as const, trade };
        const [row] = inlineSchema28.parse(
          await tx`
              UPDATE p2p.p2p_trades
                 SET escrow_lock_attempted_at = now()
               WHERE id = ${trade.id} AND status = 'created'
              RETURNING escrow_lock_attempted_at::text AS attempted_at_text
            `,
        );
        return { kind: 'refreshed' as const, claimedAtText: row?.attempted_at_text ?? null };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  private async advanceToEscrowed(tx: Queryable, trade: TradeRecord, contractDeadline?: Date): Promise<TradeRecord> {
    const now = await txNow(tx);
    const deadlineAt =
      contractDeadline ??
      deadlineFor('escrowed', now, { ...this.deadlines, paymentSeconds: paymentWindowOf(trade.settlement, this.deadlines) });
    const deadlines = withDeadline(trade.deadlines, 'escrowed', deadlineAt);
    const next = TradeRow.array().parse(
      await tx`
      UPDATE p2p.p2p_trades
         SET status = 'escrowed', escrowed_at = ${now}, deadline_at = ${deadlineAt},
             deadlines = ${tx.json(deadlines as never)}
       WHERE id = ${trade.id} AND status = 'created'
      RETURNING *
    `,
    );
    if (!next[0]) throw new P2pError(`Trade ${trade.id} moved before its lock acknowledgement`, 'p2p.trade_moved');
    await this.bumpReputation(tx, trade.sellerId, 'escrowed');
    await this.bumpReputation(tx, trade.buyerId, 'escrowed');
    return toTrade(next[0]);
  }

  async attachContractDeal(input: { tradeId: string; actorId: string; deal: ContractDealRead }): Promise<TradeRecord> {
    let markedNow = false;
    let disputedNow = false;
    const attached = await withSpan('p2p.attachContractDeal', async () =>
      transaction(
        this.sql,
        async (tx) => {
          markedNow = false;
          disputedNow = false;
          const trade = await this.lockTrade(tx, input.tradeId);
          if (trade.sellerId !== input.actorId && trade.buyerId !== input.actorId) throw unknownTrade(input.tradeId);
          if (trade.escrowKind !== 'contract' || !trade.contract) {
            throw new P2pError('This order is held by the ledger escrow; its escrow kind is fixed at take', 'p2p.escrow_kind_immutable');
          }
          if (trade.sellerId !== input.actorId) throw new P2pError('Only the seller opens and funds the deal', 'p2p.not_the_seller');
          const terms = trade.contract;
          if (terms.dealId !== null) {
            if (terms.dealId === input.deal.dealId) return trade;
            throw new P2pError(`This order is already held by deal ${terms.dealId}`, 'p2p.escrow_deal_mismatch');
          }
          const voidedWhileSellerLocked = trade.status === 'cancelled' && trade.resolution === 'voided';
          if (!voidedWhileSellerLocked) assertTransition(trade.status, 'escrowed');
          const deal = input.deal;
          const wrong = [
            deal.chainId !== terms.chainId && 'network',
            !sameAddress(deal.escrow, terms.escrow) && 'escrow contract',
            deal.orderRef !== contractOrderRef(trade.id) && 'order',
            !sameAddress(deal.token, terms.token) && 'token',
            deal.amount !== terms.units && 'amount',
            !sameAddress(deal.buyer, terms.buyerWallet) && "buyer's wallet",
            !sameAddress(deal.arbiter, terms.judge) && 'support judge',
            deal.paymentWindowSeconds !== terms.paymentWindowSeconds && 'payment window',
          ].filter((x): x is string => typeof x === 'string');
          if (wrong.length > 0) {
            throw new P2pError(`Deal ${deal.dealId} does not match this order: ${wrong.join(', ')}`, 'p2p.escrow_deal_mismatch');
          }
          if (deal.state === 'open' || deal.paymentDeadline === null) {
            throw new P2pError(
              `Deal ${deal.dealId} is ${deal.state}; the seller's coins must be locked in it before it can hold this order`,
              'p2p.escrow_deal_mismatch',
            );
          }
          const paymentDeadline = new Date(deal.paymentDeadline * 1000);
          if (!voidedWhileSellerLocked && deal.state === 'locked') {
            const left = (paymentDeadline.getTime() - (await txNow(tx)).getTime()) / 1000;
            if (left <= Math.max(0, deal.paymentWindowSeconds - this.deadlines.escrowSeconds)) {
              throw new P2pError(
                `Deal ${deal.dealId} was locked too long ago: the buyer would not have this order's payment window`,
                'p2p.escrow_deal_mismatch',
              );
            }
          }
          const [taken] = inlineSchema29.parse(
            await tx`
            SELECT id FROM p2p.p2p_trades
             WHERE contract_chain_id = ${terms.chainId} AND lower(contract_escrow) = ${deal.escrow.toLowerCase()}
               AND contract_deal_id = ${deal.dealId}::numeric AND id <> ${trade.id}
          `,
          );
          if (taken) throw new P2pError(`Deal ${deal.dealId} already holds another order`, 'p2p.escrow_deal_mismatch');
          await tx`
            UPDATE p2p.p2p_trades
               SET contract_deal_id = ${deal.dealId}::numeric, contract_seller_wallet = ${deal.seller}
             WHERE id = ${trade.id} AND contract_deal_id IS NULL
          `;
          if (voidedWhileSellerLocked) return this.lockTrade(tx, trade.id);
          const escrowed = await this.advanceToEscrowed(tx, trade, paymentDeadline);
          const applied = await this.applyDealState(tx, escrowed, deal);
          markedNow = applied.status === 'fiat_sent';
          disputedNow = applied.status === 'disputed';
          return applied;
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
    if (markedNow) await this.tellSellerFiatSent(attached);
    if (disputedNow) await this.announceDispute(await this.getDispute(attached.id));
    return attached;
  }

  async syncContractDeal(input: {
    tradeId: string;
    by: { party: string } | 'support';
    deal: ContractDealRead;
  }): Promise<TradeRecord> {
    let markedNow = false;
    let disputedNow = false;
    const synced = await withSpan('p2p.syncContractDeal', async () =>
      transaction(
        this.sql,
        async (tx) => {
          markedNow = false;
          disputedNow = false;
          const trade = await this.lockTrade(tx, input.tradeId);
          if (input.by !== 'support' && trade.sellerId !== input.by.party && trade.buyerId !== input.by.party) throw unknownTrade(input.tradeId);
          if (trade.escrowKind !== 'contract' || !trade.contract?.dealId) {
            throw new P2pError('This order is not held by a contract deal', 'p2p.escrow_deal_mismatch');
          }
          if (
            trade.contract.dealId !== input.deal.dealId ||
            trade.contract.chainId !== input.deal.chainId ||
            !sameAddress(trade.contract.escrow, input.deal.escrow)
          ) {
            throw new P2pError(`Deal ${input.deal.dealId} does not hold this order`, 'p2p.escrow_deal_mismatch');
          }
          const applied = await this.applyDealState(tx, trade, input.deal);
          markedNow = applied.status === 'fiat_sent' && trade.status !== 'fiat_sent';
          disputedNow = applied.status === 'disputed' && trade.status !== 'disputed';
          return applied;
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
    if (markedNow) await this.tellSellerFiatSent(synced);
    if (disputedNow) await this.announceDispute(await this.getDispute(synced.id));
    return synced;
  }

  private async applyDealState(tx: Queryable, trade: TradeRecord, deal: ContractDealRead): Promise<TradeRecord> {
    const { state } = deal;
    if (isTerminal(trade.status) || state === 'locked' || state === 'open') return trade;
    if (state === 'paid') {
      if (trade.status !== 'escrowed') return trade;
      return this.writeFiatSent(tx, trade);
    }
    const now = await txNow(tx);
    if (state === 'disputed') {
      if (trade.status === 'disputed') return trade;
      assertTransition(trade.status, 'disputed');
      const openedBy = sameAddress(deal.disputedBy, deal.buyer)
        ? trade.buyerId
        : sameAddress(deal.disputedBy, deal.seller)
          ? trade.sellerId
          : null;
      if (openedBy === null) {
        throw new P2pError(`Who disputed deal ${deal.dealId} could not be read from the chain; read it again`, 'p2p.escrow_deal_mismatch');
      }
      await this.writeDispute(tx, {
        trade,
        disputeId: crypto.randomUUID(),
        openedBy,
        origin: 'party',
        reason: 'Opened on the escrow contract, from their own wallet',
        opening: [],
        now,
      });
      return this.lockTrade(tx, trade.id);
    }
    const to: TradeStatus = state === 'released' ? 'released' : 'cancelled';
    const resolution: TradeResolution = state === 'released' ? 'released' : 'refunded';
    assertTransition(trade.status, to);
    await this.writeDecision(tx, { trade, to, resolution, reason: `contract.${state}`, now });
    const [row] = TradeRow.array().parse(
      await tx`
      UPDATE p2p.p2p_trades SET settled_at = ${now} WHERE id = ${trade.id} AND settled_at IS NULL RETURNING *
    `,
    );
    return row ? toTrade(row) : this.lockTrade(tx, trade.id);
  }

  private async voidUnfundedContractOrder(tradeId: string): Promise<void> {
    await transaction(
      this.sql,
      async (tx) => {
        const trade = await this.lockTrade(tx, tradeId);
        if (trade.escrowKind !== 'contract' || trade.status !== 'created' || trade.contract?.dealId) {
          throw new P2pError(`Trade ${tradeId} moved before its funding window closed`, 'p2p.trade_moved');
        }
        const now = await txNow(tx);
        await this.writeDecision(tx, { trade, to: 'cancelled', resolution: 'voided', reason: 'timeout.contract_unfunded', now });
        await tx`UPDATE p2p.p2p_trades SET settled_at = ${now} WHERE id = ${tradeId} AND settled_at IS NULL`;
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  async markFiatSent(tradeId: string, actorId: string): Promise<TradeRecord> {
    const marked = await withSpan('p2p.markFiatSent', async () =>
      transaction(
        this.sql,
        async (tx) => {
          const trade = await this.lockTrade(tx, tradeId);
          if (trade.buyerId !== actorId && trade.sellerId !== actorId) throw unknownTrade(tradeId);
          if (trade.buyerId !== actorId) {
            throw new P2pError('Only the buyer can mark the fiat as sent', 'p2p.not_the_buyer');
          }
          assertTransition(trade.status, 'fiat_sent');

          assertLedgerEscrow(trade);
          return this.writeFiatSent(tx, trade);
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
    await this.tellSellerFiatSent(marked);
    return marked;
  }

  private async tellSellerFiatSent(marked: TradeRecord): Promise<void> {
    try {
      await this.handOverFiatSentNotice({
        tradeId: marked.id,
        buyerId: marked.buyerId,
        sellerId: marked.sellerId,
        markedAt: marked.fiatSentAt!,
      });
    } catch (err) {
      recordSwallowed('p2p.trade_fiat_sent.publish', err);
    }
  }

  private async writeFiatSent(tx: Queryable, trade: TradeRecord): Promise<TradeRecord> {
    const now = await txNow(tx);
    const adWindow = trade.releaseWindowSeconds ? Math.min(trade.releaseWindowSeconds, this.deadlines.releaseSeconds) : null;
    const own = [trade.cashReleaseSeconds, adWindow].filter((s): s is number => typeof s === 'number' && s > 0);
    const released = own.length > 0 ? new Date(now.getTime() + Math.min(...own) * 1000) : deadlineFor('fiat_sent', now, this.deadlines)!;
    const settledBy = trade.settlement.instant || !trade.deadlines.paymentBy ? null : new Date(trade.deadlines.paymentBy);
    const deadlineAt = settledBy && settledBy > released ? settledBy : released;
    const deadlines = withDeadline(trade.deadlines, 'fiat_sent', deadlineAt);

    const rows = TradeRow.array().parse(
      await tx`
      UPDATE p2p.p2p_trades
         SET status = 'fiat_sent', fiat_sent_at = ${now}, deadline_at = ${deadlineAt},
             deadlines = ${tx.json(deadlines as never)}
       WHERE id = ${trade.id} AND status = ${trade.status}
      RETURNING *
    `,
    );
    await tx`
      INSERT INTO p2p.fiat_sent_notices (trade_id, buyer_id, seller_id, marked_at)
      VALUES (${trade.id}, ${trade.buyerId}, ${trade.sellerId}, ${now})
      ON CONFLICT (trade_id) DO NOTHING
    `;
    return toTrade(rows[0]!);
  }

  private async handOverFiatSentNotice(notice: { tradeId: string; buyerId: string; sellerId: string; markedAt: Date }): Promise<void> {
    await this.bus.publish(
      'p2pTradeFiatSent',
      { tradeId: notice.tradeId, buyerId: notice.buyerId, sellerId: notice.sellerId, markedAt: notice.markedAt.toISOString() },
      { idempotencyKey: `p2p.trade_fiat.sent:${notice.tradeId}` },
    );
    await this.sql`
      UPDATE p2p.fiat_sent_notices SET handed_at = now()
       WHERE trade_id = ${notice.tradeId} AND handed_at IS NULL AND dropped_at IS NULL
    `;
  }

  async sweepFiatSentNotices(limit?: number): Promise<{
    sent: number;
    handed: string[];
    failures: SweepFailure[];
  }> {
    const lim = assertSweepSettlementsLimit(limit);
    await this.sql`
      UPDATE p2p.fiat_sent_notices n SET dropped_at = now()
        FROM p2p.p2p_trades t
       WHERE t.id = n.trade_id AND n.handed_at IS NULL AND n.dropped_at IS NULL AND t.status <> 'fiat_sent'
    `;
    const owed = inlineSchema30.parse(
      await this.sql`
      SELECT n.trade_id, n.buyer_id, n.seller_id, n.marked_at
        FROM p2p.fiat_sent_notices n
       WHERE n.handed_at IS NULL AND n.dropped_at IS NULL
       ORDER BY n.marked_at ASC
       LIMIT ${lim}
    `,
    );
    const handed: string[] = [];
    const failures: SweepFailure[] = [];
    for (const row of owed) {
      try {
        await this.handOverFiatSentNotice({
          tradeId: row.trade_id,
          buyerId: row.buyer_id,
          sellerId: row.seller_id,
          markedAt: row.marked_at,
        });
        handed.push(row.trade_id);
      } catch (err) {
        failures.push(describeFailure(row.trade_id, 'fiat_sent', err));
      }
    }
    return { sent: handed.length, handed, failures };
  }

  async remindSeller(tradeId: string, actorId: string): Promise<ReminderState> {
    const { waitSeconds, max } = this.reminders;
    const sent = await withSpan('p2p.remindSeller', async () =>
      transaction(
        this.sql,
        async (tx) => {
          const trade = await this.lockTrade(tx, tradeId);
          if (trade.buyerId !== actorId && trade.sellerId !== actorId) throw unknownTrade(tradeId);
          if (trade.buyerId !== actorId) throw new P2pError('Only the buyer can remind the seller', 'p2p.not_the_buyer');
          if (trade.status !== 'fiat_sent' || !trade.fiatSentAt) {
            throw new TradeStateError(
              `Trade ${tradeId} is ${trade.status}: a reminder is for a paid order waiting on release`,
              isTerminal(trade.status) ? 'p2p.trade_terminal' : 'p2p.invalid_transition',
              trade.status,
              'fiat_sent',
            );
          }
          if (waitSeconds === null || max === null) {
            throw new P2pError('P2P_REMIND_WAIT_SECONDS and P2P_REMIND_MAX are not published; no reminder was sent', 'p2p.config_unset');
          }
          const [last] = inlineSchema31.parse(
            await tx`
            SELECT n, reminded_at FROM p2p.trade_reminders WHERE trade_id = ${tradeId} ORDER BY n DESC LIMIT 1
          `,
          );
          const count = last?.n ?? 0;
          if (count >= max) {
            throw new P2pError(
              `This order already sent the seller ${max} reminders, the most one order may send`,
              'p2p.remind_rate_limited',
              {
                until: null,
                cap: String(max),
              },
            );
          }
          const now = await txNow(tx);
          const nextAt = nextReminderAt(this.reminders, trade.fiatSentAt, last?.reminded_at ?? null)!;
          if (now < nextAt) {
            throw new P2pError('The seller can be reminded once the wait has passed; no reminder was sent', 'p2p.remind_too_early', {
              until: nextAt.toISOString(),
            });
          }
          const n = count + 1;
          await tx`
            INSERT INTO p2p.trade_reminders (trade_id, n, buyer_id, seller_id, reminded_at)
            VALUES (${tradeId}, ${n}, ${trade.buyerId}, ${trade.sellerId}, ${now})
          `;
          return { tradeId, n, buyerId: trade.buyerId, sellerId: trade.sellerId, remindedAt: now };
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
    try {
      await this.handOverReminder(sent);
    } catch (err) {
      recordSwallowed('p2p.trade_reminder.publish', err);
    }
    return this.reminderState(await this.getTrade(tradeId));
  }

  async reminderState(trade: TradeRecord): Promise<ReminderState> {
    const [row] = inlineSchema32.parse(
      await this.sql`
      SELECT count(*)::int AS count, max(reminded_at) AS last_at FROM p2p.trade_reminders WHERE trade_id = ${trade.id}
    `,
    );
    const count = row?.count ?? 0;
    const lastAt = row?.last_at ? new Date(row.last_at) : null;
    const { max } = this.reminders;
    const open = trade.status === 'fiat_sent' && trade.fiatSentAt !== null && max !== null && count < max;
    return { count, lastAt, nextAt: open ? nextReminderAt(this.reminders, trade.fiatSentAt!, lastAt) : null, max };
  }

  private async handOverReminder(reminder: { tradeId: string; n: number; buyerId: string; sellerId: string; remindedAt: Date }) {
    await this.bus.publish(
      'p2pTradeReminderSent',
      {
        tradeId: reminder.tradeId,
        n: reminder.n,
        buyerId: reminder.buyerId,
        sellerId: reminder.sellerId,
        remindedAt: reminder.remindedAt.toISOString(),
      },
      { idempotencyKey: `p2p.trade_reminder.sent:${reminder.tradeId}:${reminder.n}` },
    );
    await this.sql`
      UPDATE p2p.trade_reminders SET handed_at = now()
       WHERE trade_id = ${reminder.tradeId} AND n = ${reminder.n} AND handed_at IS NULL AND dropped_at IS NULL
    `;
  }

  async sweepReminders(limit?: number): Promise<{ sent: number; failures: SweepFailure[] }> {
    const lim = assertSweepSettlementsLimit(limit);
    await this.sql`
      UPDATE p2p.trade_reminders r SET dropped_at = now()
        FROM p2p.p2p_trades t
       WHERE t.id = r.trade_id AND r.handed_at IS NULL AND r.dropped_at IS NULL AND t.status <> 'fiat_sent'
    `;
    const owed = inlineSchema33.parse(
      await this.sql`
      SELECT r.trade_id, r.n, r.buyer_id, r.seller_id, r.reminded_at
        FROM p2p.trade_reminders r
        JOIN p2p.p2p_trades t ON t.id = r.trade_id AND t.status = 'fiat_sent'
       WHERE r.handed_at IS NULL AND r.dropped_at IS NULL
       ORDER BY r.reminded_at ASC
       LIMIT ${lim}
    `,
    );
    let sent = 0;
    const failures: SweepFailure[] = [];
    for (const row of owed) {
      try {
        await this.handOverReminder({
          tradeId: row.trade_id,
          n: row.n,
          buyerId: row.buyer_id,
          sellerId: row.seller_id,
          remindedAt: row.reminded_at,
        });
        sent++;
      } catch (err) {
        failures.push(describeFailure(row.trade_id, 'fiat_sent', err));
      }
    }
    return { sent, failures };
  }

  async reportMismatch(tradeId: string, actorId: string, input: { kind: MismatchKind; amountReceived: Amount }): Promise<MismatchReport> {
    return withSpan('p2p.reportMismatch', async () =>
      transaction(
        this.sql,
        async (tx) => {
          const trade = await this.lockTrade(tx, tradeId);
          if (trade.buyerId !== actorId && trade.sellerId !== actorId) throw unknownTrade(tradeId);
          if (trade.sellerId !== actorId) {
            throw new P2pError('Only the seller, who receives the payment, can report what arrived', 'p2p.not_the_seller');
          }
          const report = await readMismatch(tx, tradeId);
          if (report) {
            if (report.kind === input.kind && report.amountReceived === input.amountReceived) return report;
            throw new P2pError('This order already has an amount report; open a dispute to add to it', 'p2p.mismatch_report_exists');
          }
          if (trade.status !== 'fiat_sent') {
            throw new TradeStateError(
              `Trade ${tradeId} is ${trade.status}: an amount report is for a paid order waiting on release`,
              isTerminal(trade.status) ? 'p2p.trade_terminal' : 'p2p.invalid_transition',
              trade.status,
              'fiat_sent',
            );
          }
          assertMismatchAmount(input.kind, input.amountReceived, trade.fiatAmount, trade.fiatCurrency);
          const toleranceBps = this.mismatchToleranceBps;
          const classification = classifyMismatch(input.amountReceived, trade.fiatAmount, toleranceBps);
          const now = await txNow(tx);
          await tx`
            INSERT INTO p2p.trade_mismatches
              (trade_id, seller_id, kind, amount_received, expected, classification, tolerance_bps, reported_at)
            VALUES (${tradeId}, ${actorId}, ${input.kind}, ${formatAmount(input.amountReceived)}::numeric,
                    ${formatAmount(trade.fiatAmount)}::numeric, ${classification}, ${toleranceBps}, ${now})
          `;
          return {
            tradeId,
            kind: input.kind,
            amountReceived: input.amountReceived,
            expected: trade.fiatAmount,
            classification,
            toleranceBps,
            reportedAt: now,
          };
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
  }

  async mismatchReport(tradeId: string): Promise<MismatchReport | null> {
    return readMismatch(this.sql, tradeId);
  }

  async reportSensitiveRemark(input: { caseId: string; tradeId: string; reporterId: string; remark: string }): Promise<RemarkCase> {
    const remark = input.remark.trim();
    if (remark.length === 0 || remark.length > REMARK_MAX) {
      throw new P2pError(`A reported remark is 1 to ${REMARK_MAX} characters, quoted from the payment note`, 'p2p.remark_invalid');
    }
    const done = await withSpan('p2p.reportSensitiveRemark', async () =>
      transaction(
        this.sql,
        async (tx) => {
          const trade = await this.lockTrade(tx, input.tradeId);
          if (trade.buyerId !== input.reporterId && trade.sellerId !== input.reporterId) throw unknownTrade(input.tradeId);
          if (trade.sellerId !== input.reporterId) {
            throw new P2pError('Only the seller, who receives the payment, reports a remark in its note', 'p2p.remark_not_payee');
          }
          if (trade.escrowedAt === null) {
            throw new TradeStateError(
              `Trade ${input.tradeId} is ${trade.status} and was never funded: there is no payment note to report`,
              isTerminal(trade.status) ? 'p2p.trade_terminal' : 'p2p.invalid_transition',
              trade.status,
              'escrowed',
            );
          }
          const [existing] = RemarkCaseRow.array().parse(
            await tx`
            SELECT * FROM p2p.remark_cases WHERE trade_id = ${input.tradeId} AND reporter_id = ${input.reporterId}
          `,
          );
          if (existing) {
            if (existing.id === input.caseId && existing.remark === remark) return { report: toRemarkCase(existing), fresh: false };
            throw new P2pError('You already reported a remark on this order; open a dispute to add to it', 'p2p.remark_case_exists');
          }
          const reporterRole = trade.sellerId === input.reporterId ? 'seller' : 'buyer';
          const reportedId = reporterRole === 'seller' ? trade.buyerId : trade.sellerId;
          const openedAt = await txNow(tx);
          const [row] = RemarkCaseRow.array().parse(
            await tx`
            INSERT INTO p2p.remark_cases (id, trade_id, reporter_id, reported_id, reporter_role, remark, opened_at)
            VALUES (${input.caseId}, ${input.tradeId}, ${input.reporterId}, ${reportedId}, ${reporterRole}, ${remark}, ${openedAt})
            ON CONFLICT DO NOTHING
            RETURNING *
          `,
          );
          if (!row) throw new P2pError('That report id is already in use; start the report again', 'p2p.remark_case_exists');
          return { report: toRemarkCase(row), fresh: true };
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
    if (done.fresh) {
      try {
        await this.handOverRemarkCase(done.report);
      } catch (err) {
        recordSwallowed('p2p.remark_case_opened.publish', err);
      }
    }
    return done.report;
  }

  async remarkCasesOn(
    tradeId: string,
    userId: string,
  ): Promise<{ mine: RemarkCase | null; againstMe: { caseId: string; openedAt: Date } | null }> {
    const [trade] = inlineSchema34.parse(
      await this.sql`
      SELECT buyer_id, seller_id FROM p2p.p2p_trades WHERE id = ${tradeId}
    `,
    );
    if (!trade || (trade.buyer_id !== userId && trade.seller_id !== userId)) throw unknownTrade(tradeId);
    const rows = RemarkCaseRow.array().parse(
      await this.sql`
      SELECT * FROM p2p.remark_cases WHERE trade_id = ${tradeId} AND (reporter_id = ${userId} OR reported_id = ${userId})
    `,
    );
    const mine = rows.find((row) => row.reporter_id === userId);
    const against = rows.find((row) => row.reported_id === userId);
    return {
      mine: mine ? toRemarkCase(mine) : null,
      againstMe: against ? { caseId: against.id, openedAt: against.opened_at } : null,
    };
  }

  async listRemarkCases(limit: number): Promise<RemarkCase[]> {
    const lim = assertSweepSettlementsLimit(limit);
    const rows = RemarkCaseRow.array().parse(
      await this.sql`
      SELECT * FROM p2p.remark_cases WHERE status = 'open' ORDER BY opened_at ASC, id ASC LIMIT ${lim}
    `,
    );
    return rows.map(toRemarkCase);
  }

  private async handOverRemarkCase(report: RemarkCase) {
    await this.bus.publish(
      'p2pRemarkCaseOpened',
      {
        caseId: report.id,
        tradeId: report.tradeId,
        reportedId: report.reportedId,
        reporterRole: report.reporterRole,
        openedAt: report.openedAt.toISOString(),
      },
      { idempotencyKey: `p2p.remark_case.opened:${report.id}` },
    );
    await this.sql`UPDATE p2p.remark_cases SET handed_at = now() WHERE id = ${report.id} AND handed_at IS NULL`;
  }

  async sweepRemarkCases(limit?: number): Promise<{ sent: number; failures: RemarkCaseSweepFailure[] }> {
    const lim = assertSweepSettlementsLimit(limit);
    const owed = RemarkCaseRow.array().parse(
      await this.sql`
      SELECT * FROM p2p.remark_cases WHERE handed_at IS NULL ORDER BY opened_at ASC LIMIT ${lim}
    `,
    );
    let sent = 0;
    const failures: RemarkCaseSweepFailure[] = [];
    for (const row of owed) {
      try {
        await this.handOverRemarkCase(toRemarkCase(row));
        sent++;
      } catch (err) {
        const code = (err as { code?: unknown })?.code;
        failures.push({
          caseId: row.id,
          code: typeof code === 'string' ? code : null,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { sent, failures };
  }

  paymentValidationBlocker(trade: Pick<TradeRecord, 'method'>): 'rail.bank' | 'p2p.method_not_rail_validated' | null {
    if (!this.paymentRail) return 'rail.bank';
    const wanted = methodIdKey(trade.method);
    for (const m of this.paymentRail.methods) if (methodIdKey(m) === wanted) return null;
    return 'p2p.method_not_rail_validated';
  }

  async validatePayment(
    tradeId: string,
    actorId: string,
  ): Promise<{ outcome: 'released'; trade: TradeRecord } | { outcome: 'pending'; trade: TradeRecord }> {
    const trade = await withSpan('p2p.validatePayment', async () => {
      const trade = await this.getTrade(tradeId);
      if (trade.buyerId !== actorId && trade.sellerId !== actorId) throw unknownTrade(tradeId);
      if (trade.sellerId !== actorId) {
        throw new P2pError('Only the seller, who receives the payment, can have it checked', 'p2p.not_the_seller');
      }
      return trade;
    });
    if (trade.status === 'released' && trade.resolution === 'released') return { outcome: 'released', trade };
    const blocker = this.paymentValidationBlocker(trade);
    if (blocker === 'rail.bank') throw new P2pError('Payment validation needs a bank rail. It is switched off in this build', 'rail.bank');
    if (blocker) throw new P2pError(`The bank rail does not validate ${trade.method} payments`, 'p2p.method_not_rail_validated');
    if (trade.status === 'disputed') {
      throw new P2pError('A disputed trade is resolved by a moderator, not by the bank rail', 'p2p.dispute_already_open');
    }
    if (trade.status !== 'fiat_sent') {
      throw new TradeStateError(
        `Trade ${tradeId} is ${trade.status}: a payment is checked once the buyer marked it paid`,
        isTerminal(trade.status) ? 'p2p.trade_terminal' : 'p2p.invalid_transition',
        trade.status,
        'fiat_sent',
      );
    }
    const confirmation = await this.paymentRail!.confirmation({
      tradeId,
      sellerId: trade.sellerId,
      method: methodIdKey(trade.method),
      reference: tradeId,
    });
    if (!confirmation) return { outcome: 'pending', trade };
    const mismatch = railMismatch({ fiatCurrency: trade.fiatCurrency, fiatAmount: trade.fiatAmount, reference: tradeId }, confirmation);
    if (mismatch) {
      await this.recordRailException(trade, confirmation, mismatch);
      throw new P2pError(`The bank rail's payment does not match this order (${mismatch}); nothing was released`, 'p2p.rail_mismatch');
    }
    return withMoneySpan('p2p.release', { operation: 'escrow.release', tradeId }, async () => {
      try {
        return { outcome: 'released' as const, trade: await this.releaseForSeller(trade, 'rail.validated', 'fiat_sent') };
      } catch (err) {
        if (err instanceof TradeStateError && err.code === 'p2p.trade_terminal') {
          const now = await this.getTrade(tradeId);
          if (now.status === 'released' && now.resolution === 'released') return { outcome: 'released' as const, trade: now };
        }
        throw err;
      }
    });
  }

  private async recordRailException(
    trade: TradeRecord,
    confirmation: { confirmationId: string; currency: string; amount: Amount; reference: string },
    reason: RailMismatch,
  ): Promise<void> {
    await this.sql`
      INSERT INTO p2p.rail_exceptions
        (confirmation_id, trade_id, reason, expected_currency, expected_amount, received_currency, received_amount,
         received_reference, recorded_at)
      VALUES (${confirmation.confirmationId}, ${trade.id}, ${reason}, ${trade.fiatCurrency},
              ${formatAmount(trade.fiatAmount)}::numeric, ${confirmation.currency},
              ${formatAmount(confirmation.amount)}::numeric, ${confirmation.reference}, now())
      ON CONFLICT (trade_id, confirmation_id) DO NOTHING
    `;
  }

  async confirmFiatReceived(tradeId: string, actorId: string): Promise<TradeRecord> {
    return withMoneySpan('p2p.release', { operation: 'escrow.release', tradeId }, async () => {
      const trade = await this.getTrade(tradeId);
      if (trade.buyerId !== actorId && trade.sellerId !== actorId) throw unknownTrade(tradeId);
      if (trade.sellerId !== actorId) {
        throw new P2pError('Only the seller can confirm the fiat was received', 'p2p.not_the_seller');
      }
      return this.releaseForSeller(trade, 'seller.confirmed');
    });
  }

  private async releaseForSeller(
    trade: TradeRecord,
    reason: 'seller.confirmed' | 'rail.validated',
    expectStatus?: TradeStatus,
  ): Promise<TradeRecord> {
    if (trade.status === 'disputed') {
      throw new P2pError('A disputed trade is resolved by a moderator, not by the seller confirming receipt', 'p2p.dispute_already_open');
    }
    assertReleasePostable(trade.amount, trade.feeBps);
    await this.recordDecision({
      tradeId: trade.id,
      to: 'released',
      resolution: 'released',
      reason,
      ...(expectStatus ? { expectStatus } : {}),
    });
    return this.settle(trade.id);
  }

  async cancelTrade(tradeId: string, actorId: string, reason = 'cancelled', reasonCode?: string): Promise<TradeRecord> {
    return withMoneySpan('p2p.cancel', { operation: 'escrow.refund', tradeId }, async () => {
      const current = await this.getTrade(tradeId);
      if (current.sellerId !== actorId && current.buyerId !== actorId) throw unknownTrade(tradeId);
      if (current.status === 'fiat_sent') {
        if (current.sellerId !== actorId) {
          throw new P2pError('The buyer has declared the fiat sent — open a dispute rather than cancelling', 'p2p.not_the_seller');
        }
        throw new P2pError(
          'The buyer has declared the fiat sent — confirm receipt, or open a dispute if you were not paid',
          'p2p.cancel_after_paid',
        );
      }
      if (current.status === 'disputed') {
        throw new P2pError('A disputed trade is resolved by a moderator, not cancelled', 'p2p.dispute_already_open');
      }

      const actor: Actor = current.sellerId === actorId ? 'seller' : 'buyer';
      if (reasonCode !== undefined && !p2pCancelReasonAllowed(actor, reasonCode)) {
        throw new P2pError(`"${reasonCode}" is not a reason the ${actor} can give`, 'p2p.cancel_reason_invalid');
      }
      if (reasonCode === undefined && isCodedCancelText(reason)) {
        throw new P2pError('A written reason may not start with "reason:"; choose a reason code instead', 'p2p.cancel_reason_invalid');
      }
      return this.unwind(tradeId, reasonCode !== undefined ? codedCancelReason(actor, reasonCode) : `${actor}.${reason}`, current.status);
    });
  }

  async requestCancel(tradeId: string, actorId: string): Promise<never> {
    const current = await this.getTrade(tradeId);
    if (current.sellerId !== actorId && current.buyerId !== actorId) throw unknownTrade(tradeId);
    if (current.sellerId !== actorId) throw new P2pError('Only the seller can ask to cancel a paid order', 'p2p.not_the_seller');
    if (current.status !== 'fiat_sent') {
      throw new TradeStateError(
        `Trade ${tradeId} is ${current.status}: a cancellation request is for a paid order; before payment, cancel the order instead`,
        isTerminal(current.status) ? 'p2p.trade_terminal' : 'p2p.invalid_transition',
        current.status,
        'fiat_sent',
      );
    }
    throw new P2pError(
      'Cancelling after the buyer has paid needs a founder decision. It is switched off in this build.',
      'p2p.owner_decision_pending',
    );
  }

  private async unwind(tradeId: string, reason: string, expectStatus?: TradeStatus): Promise<TradeRecord> {
    let trade = await this.getTrade(tradeId);

    if (expectStatus && trade.status !== expectStatus) {
      throw new P2pError(`Trade ${tradeId} was ${expectStatus} when the sweep read it and is now ${trade.status}`, 'p2p.trade_moved');
    }

    if (trade.status === 'created') {
      const voidReason = reason === 'timeout.escrow_incomplete' ? reason : 'seller.escrow_lock_unbooked';
      try {
        trade = await this.ensureEscrowed(tradeId, voidReason);
      } catch (err) {
        if (refusedWith(err, ['ledger.insufficient_funds'])) {
          return this.getTrade(tradeId);
        }
        throw err;
      }
      if (trade.resolution === 'voided') {
        return trade;
      }
    }

    if (!holdsEscrow(trade.status) && !isTerminal(trade.status)) {
      throw new P2pError(`Trade ${tradeId} is ${trade.status} and holds no escrow`, 'p2p.escrow_missing');
    }

    await this.recordDecision({ tradeId, to: 'cancelled', resolution: 'refunded', reason, expectStatus: trade.status });
    return this.settle(tradeId);
  }

  async openDispute(input: {
    tradeId: string;
    openedBy: string;
    reason?: string;
    evidence?: readonly unknown[];
    disputeId?: string;
  }): Promise<DisputeRecord> {
    return withSpan('p2p.openDispute', async () => this.openDisputeInner(input, 'party'));
  }

  private async openDisputeInner(
    input: { tradeId: string; openedBy: string; reason?: string; evidence?: readonly unknown[]; disputeId?: string },
    origin: 'party' | 'timeout',
  ): Promise<DisputeRecord> {
    const disputeId = input.disputeId ?? crypto.randomUUID();
    const supplied = assertEvidenceAcceptable(input.evidence ?? [], 0);

    const dispute = await transaction(
      this.sql,
      async (tx) => {
        const trade = await this.lockTrade(tx, input.tradeId);

        if (origin === 'party' && trade.sellerId !== input.openedBy && trade.buyerId !== input.openedBy) {
          throw unknownTrade(input.tradeId);
        }
        assertLedgerEscrow(trade);
        assertTransition(trade.status, 'disputed');

        const now = await txNow(tx);
        const settledBy = trade.settlement.instant || !trade.deadlines.paymentBy ? null : new Date(trade.deadlines.paymentBy);
        if (origin === 'party' && settledBy && now < settledBy) {
          throw new P2pError(
            'The payment may still be on its way: a dispute opens once the settlement window ends',
            'p2p.dispute_before_settlement',
          );
        }
        return this.writeDispute(tx, {
          trade,
          disputeId,
          openedBy: input.openedBy,
          origin,
          reason: input.reason ?? '',
          opening: envelopesFor(supplied, input.openedBy, now, 0),
          now,
        });
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );

    await this.announceDispute(dispute);

    return dispute;
  }

  private async writeDispute(
    tx: Queryable,
    input: {
      trade: TradeRecord;
      disputeId: string;
      openedBy: string;
      origin: 'party' | 'timeout';
      reason: string;
      opening: readonly EvidenceEnvelope[];
      now: Date;
    },
  ): Promise<DisputeRecord> {
    const { trade, now } = input;
    const deadlineAt = deadlineFor('disputed', now, this.deadlines);
    const deadlines = withDeadline(trade.deadlines, 'disputed', deadlineAt);
    const chatThreadId = trade.chatThreadId ?? crypto.randomUUID();

    const rows = DisputeRow.array().parse(
      await tx`
      INSERT INTO p2p.p2p_disputes (id, trade_id, opened_by, opened_via, reason, evidence, status, deadline_at, opened_at, chat_thread_id)
      VALUES (
        ${input.disputeId}, ${trade.id}, ${input.openedBy}, ${input.origin}, ${input.reason},
        ${tx.json(input.opening as never)}, 'open', ${deadlineAt}, ${now}, ${chatThreadId}
      )
      ON CONFLICT (trade_id) DO NOTHING
      RETURNING *
    `,
    );

    if (!rows[0]) throw new P2pError(`Trade ${trade.id} already has a dispute`, 'p2p.dispute_already_open');
    if (!rows[0].chat_thread_id) {
      throw new P2pError('This trade has no chat thread to attach the dispute to', 'p2p.chat_thread_unset');
    }

    await tx`
      UPDATE p2p.p2p_trades
         SET status = 'disputed',
             deadline_at = ${deadlineAt},
             deadlines = ${tx.json(deadlines as never)},
             chat_thread_id = COALESCE(chat_thread_id, ${chatThreadId}::uuid)
       WHERE id = ${trade.id}
    `;

    await this.bumpReputation(tx, trade.sellerId, 'disputed');
    await this.bumpReputation(tx, trade.buyerId, 'disputed');

    return toDispute(rows[0]);
  }

  private async announceDispute(dispute: DisputeRecord): Promise<void> {
    await this.bus.publish(
      'p2pTradeDisputed',
      {
        tradeId: dispute.tradeId,
        disputeId: dispute.id,
        openedBy: dispute.openedBy,
        reason: dispute.reason,
        moderatorDeadline: dispute.deadlineAt.toISOString(),
      },
      { idempotencyKey: `p2p.dispute:${dispute.id}` },
    );
  }

  async appendDisputeEvidence(input: { tradeId: string; actorId: string; evidence: readonly unknown[] }): Promise<DisputeRecord> {
    return withSpan('p2p.appendDisputeEvidence', async () =>
      transaction(
        this.sql,
        async (tx) => {
          const trade = await this.lockTrade(tx, input.tradeId);
          if (trade.sellerId !== input.actorId && trade.buyerId !== input.actorId) throw unknownTrade(input.tradeId);

          const rows = DisputeRow.array().parse(
            await tx`
            SELECT * FROM p2p.p2p_disputes WHERE trade_id = ${input.tradeId} FOR UPDATE
          `,
          );
          const row = rows[0];
          if (!row) throw new P2pError(`Trade ${input.tradeId} has no dispute`, 'p2p.dispute_not_found');
          if (row.status === 'resolved') {
            throw new P2pError(
              `Dispute ${row.id} has been ruled on — the evidence a ruling was made against cannot change afterwards`,
              'p2p.dispute_already_resolved',
            );
          }

          const existing = normaliseEvidence(row.evidence);
          const supplied = assertEvidenceAcceptable(input.evidence, existing.length);
          const now = await txNow(tx);
          const added = envelopesFor(supplied, input.actorId, now, existing.length);

          const updated = DisputeRow.array().parse(
            await tx`
            UPDATE p2p.p2p_disputes
               SET evidence = evidence || ${tx.json(added as never)}::jsonb
             WHERE id = ${row.id} AND status = 'open'
            RETURNING *
          `,
          );
          return toDispute(updated[0] ?? row);
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
  }

  async listDisputes(input: {
    moderatorId: string;
    /** `unsigned`: ruled on, while the contract still holds the coins because two judges have not signed. */
    status?: 'open' | 'resolved' | 'unsigned';
    limit?: number;
    cursor?: string | null;
  }): Promise<{ disputes: DisputeRecord[]; nextCursor: string | null }> {
    const status = input.status === 'unsigned' ? 'resolved' : (input.status ?? 'open');
    const limit = assertDisputeListLimit(input.limit);
    const after = assertDisputeCursor(input.cursor ?? null);

    const rows = DisputeRow.array().parse(
      await this.sql`
      WITH page AS (
        SELECT id FROM p2p.p2p_disputes
         WHERE status = ${status}
           AND (${input.status === 'resolved'} OR ${orderStillOpen(this.sql)})
           AND (
             ${after}::uuid IS NULL
             OR (deadline_at, id) > (
                  (SELECT c.deadline_at FROM p2p.p2p_disputes c WHERE c.id = ${after}::uuid),
                  ${after}::uuid
                )
           )
         ORDER BY deadline_at ASC, id ASC
         LIMIT ${limit}
      ),
      seen AS (
        UPDATE p2p.p2p_disputes d
           SET last_seen_by_moderator_at = now(), moderator_views = d.moderator_views + 1
          FROM page
         WHERE d.id = page.id
        RETURNING d.*
      )
      SELECT * FROM seen ORDER BY deadline_at ASC, id ASC
    `,
    );

    const disputes = rows.map(toDispute);
    const last = disputes[disputes.length - 1];
    const nextCursor = disputes.length === limit && last ? last.id : null;
    return { disputes, nextCursor };
  }

  async getDisputeAsModerator(tradeId: string, moderatorId: string): Promise<DisputeRecord> {
    void moderatorId;
    const rows = DisputeRow.array().parse(
      await this.sql`
      UPDATE p2p.p2p_disputes
         SET last_seen_by_moderator_at = now(), moderator_views = moderator_views + 1
       WHERE trade_id = ${tradeId}
      RETURNING *
    `,
    );
    const row = rows[0];
    if (!row) throw new P2pError(`Trade ${tradeId} has no dispute`, 'p2p.dispute_not_found');
    return toDispute(row);
  }

  async moderationBacklog(): Promise<{ open: number; overdue: number; escalated: number; neverSeen: number }> {
    const rows = inlineSchema35.parse(
      await this.sql`
      SELECT
        count(*) AS open,
        count(*) FILTER (WHERE deadline_at <= now()) AS overdue,
        count(*) FILTER (WHERE escalated_at IS NOT NULL) AS escalated,
        count(*) FILTER (WHERE last_seen_by_moderator_at IS NULL) AS never_seen
      FROM p2p.p2p_disputes WHERE status = 'open' AND ${orderStillOpen(this.sql)}
    `,
    );
    const row = rows[0]!;
    return {
      open: Number(row.open),
      overdue: Number(row.overdue),
      escalated: Number(row.escalated),
      neverSeen: Number(row.never_seen),
    };
  }

  async resolveDispute(input: {
    tradeId: string;
    moderatorId: string;
    resolution: 'release' | 'refund';
    notes?: string;
    fourEyes?: boolean;
    consumeApproval?: (binding: { disputeId: string; winner: 'buyer' | 'seller'; note: string }) => Promise<void>;
  }): Promise<TradeRecord> {
    if (!isNaturalPersonId(input.moderatorId)) {
      throw new P2pError(
        `A dispute is ruled on by a person. "${input.moderatorId}" is not a natural-person id — that is a lowercase ` +
          `canonical UUID, the same identifier space the two parties are named in. The backstop timer that used to ` +
          `resolve disputes named itself "system:p2p-backstop"; nothing that is not a person may take its place ` +
          `under a different spelling.`,
        'p2p.ruling_not_attributed',
      );
    }

    if (input.resolution === 'release') {
      const trade = await this.getTrade(input.tradeId);
      assertReleasePostable(trade.amount, trade.feeBps);
    }

    const fourEyes = input.fourEyes === true;
    const note = input.notes ?? '';
    const winner = input.resolution === 'release' ? 'buyer' : 'seller';
    if (fourEyes && !input.consumeApproval) {
      throw new P2pError(
        'p2p.dispute_resolve_no_four_eyes — P2P_DISPUTE_RESOLVE_REQUIRES_APPROVAL is on and this ruling has no approval',
        'p2p.dispute_resolve_no_four_eyes',
      );
    }

    return withMoneySpan(
      'p2p.resolveDispute',
      {
        operation: input.resolution === 'release' ? 'escrow.release' : 'escrow.refund',
        tradeId: input.tradeId,
        moderatorId: input.moderatorId,
        resolution: input.resolution,
      },
      async () => {
        let onContract = false;
        const disputeId = await transaction(
          this.sql,
          async (tx) => {
            const trade = await this.lockTrade(tx, input.tradeId);
            const disputes = DisputeRow.array().parse(
              await tx`
              SELECT * FROM p2p.p2p_disputes WHERE trade_id = ${input.tradeId} FOR UPDATE
            `,
            );
            const dispute = disputes[0];
            if (!dispute) throw new P2pError(`Trade ${input.tradeId} has no dispute`, 'p2p.dispute_not_found');
            if (dispute.status === 'resolved') {
              throw new P2pError(`Dispute ${dispute.id} is already resolved`, 'p2p.dispute_already_resolved');
            }

            const to: TradeStatus = input.resolution === 'release' ? 'released' : 'cancelled';
            assertTransition(trade.status, to);
            onContract = trade.escrowKind === 'contract';
            if (onContract && !fourEyes) {
              throw new P2pError(
                'p2p.dispute_resolve_no_four_eyes — a ruling on a contract escrow always needs a second person',
                'p2p.dispute_resolve_no_four_eyes',
              );
            }

            const now = await txNow(tx);

            await tx`
              UPDATE p2p.p2p_disputes
                 SET status = 'resolved', moderator_id = ${input.moderatorId}, resolution = ${input.resolution},
                     resolution_notes = ${input.notes ?? null}, resolved_at = ${now},
                     four_eyes = ${fourEyes}
               WHERE id = ${dispute.id}
            `;

            const loser = input.resolution === 'release' ? trade.sellerId : trade.buyerId;
            await this.bumpReputation(tx, loser, 'dispute_lost');

            // The contract holds these coins: the order closes when the chain shows the judges' ruling, not here.
            if (!onContract) {
              await this.writeDecision(tx, {
                trade,
                to,
                resolution: input.resolution === 'release' ? 'released' : 'refunded',
                reason: `moderator:${input.resolution}`,
                now,
              });
            }

            if (fourEyes && input.consumeApproval) {
              await input.consumeApproval({ disputeId: dispute.id, winner, note });
            }

            return dispute.id;
          },
          { isolation: 'read committed', maxAttempts: fourEyes ? 1 : 5 },
        );

        await this.bus.publish(
          'p2pDisputeResolved',
          {
            disputeId,
            tradeId: input.tradeId,
            moderatorId: input.moderatorId,
            resolution: input.resolution,
            automatic: false,
            ...(input.notes ? { notes: input.notes } : {}),
          },
          { idempotencyKey: `p2p.dispute.resolved:${disputeId}` },
        );

        return onContract ? this.getTrade(input.tradeId) : this.settle(input.tradeId);
      },
    );
  }

  private async recordDecision(input: {
    tradeId: string;
    to: TradeStatus;
    resolution: TradeResolution;
    reason: string;
    expectStatus?: TradeStatus;
  }): Promise<void> {
    await transaction(
      this.sql,
      async (tx) => {
        const trade = await this.lockTrade(tx, input.tradeId);
        assertLedgerEscrow(trade);
        assertTransition(trade.status, input.to);

        if (input.expectStatus && trade.status !== input.expectStatus) {
          throw new P2pError(
            `Trade ${input.tradeId} was ${input.expectStatus} when this was decided and is now ${trade.status}`,
            'p2p.trade_moved',
          );
        }

        if (input.resolution !== 'voided' && !holdsEscrow(trade.status)) {
          throw new P2pError(
            `Trade ${input.tradeId} is ${trade.status}; there is no escrow to ${input.resolution === 'released' ? 'release' : 'refund'}`,
            'p2p.escrow_missing',
          );
        }

        await this.writeDecision(tx, {
          trade,
          to: input.to,
          resolution: input.resolution,
          reason: input.reason,
          now: await txNow(tx),
        });
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  private async writeDecision(
    tx: Queryable,
    args: { trade: TradeRecord; to: TradeStatus; resolution: TradeResolution; reason: string; now: Date },
  ): Promise<void> {
    const { trade, to, resolution, reason, now } = args;
    await this.requireOriginalTermsClaim(trade.id, tx);

    await tx`
      UPDATE p2p.p2p_trades
         SET status = ${to}, resolution = ${resolution}, resolution_reason = ${reason},
             resolved_at = ${now}, deadline_at = NULL
       WHERE id = ${trade.id} AND resolution IS NULL
    `;

    if (resolution !== 'released') {
      await tx`
        UPDATE p2p.offers
           SET remaining_amt = LEAST(total_amt, remaining_amt + ${formatAmount(trade.amount)}::numeric),
               updated_at = now()
         WHERE id = ${trade.offerId} AND status <> 'closed'
      `;
    }

    await this.closeIfSoldOut(tx, trade.offerId);

    if (resolution === 'released') {
      const releaseSecs = trade.escrowedAt ? Math.max(0, Math.round((now.getTime() - trade.escrowedAt.getTime()) / 1000)) : 0;
      await this.bumpReputation(tx, trade.sellerId, 'completed', releaseSecs);
      await this.bumpReputation(tx, trade.buyerId, 'completed');
    } else if (resolution === 'refunded') {
      await this.bumpReputation(tx, trade.sellerId, 'cancelled');
      await this.bumpReputation(tx, trade.buyerId, 'cancelled');
    }
  }

  private async requireOriginalTermsClaim(tradeId: string, sql: Queryable = this.sql): Promise<void> {
    const [row] = inlineSchema36.parse(
      await sql`
      SELECT original_terms_claimed_at FROM p2p.p2p_trades WHERE id = ${tradeId}
    `,
    );
    if (!row?.original_terms_claimed_at) {
      throw new P2pError(
        'Original escrow terms are unproven; legacy rows are preserved without fabricated backfill',
        'p2p.escrow_terms_unproven',
      );
    }
  }

  async settle(tradeId: string): Promise<TradeRecord> {
    try {
      return await this.settleOnce(tradeId);
    } catch (err) {
      await this.persistSettleFailure(tradeId, err);
      throw err;
    }
  }

  private async settleOnce(tradeId: string): Promise<TradeRecord> {
    const trade = await this.getTrade(tradeId);

    if (!trade.resolution) throw new P2pError(`Trade ${tradeId} has no recorded resolution to settle`, 'p2p.escrow_missing');
    if (trade.settledAt) return trade;
    assertLedgerEscrow(trade);
    await this.requireOriginalTermsClaim(trade.id);

    let fee: Amount = 0n;

    if (trade.resolution === 'released') {
      fee = mulBps(trade.amount, trade.feeBps);
      await this.ledger.postRecipe({
        recipe: 'escrowRelease',
        input: {
          tradeId: trade.id,
          sellerId: trade.sellerId,
          buyerId: trade.buyerId,
          assetId: trade.asset,
          amount: formatAmount(trade.amount),
          feeBps: trade.feeBps,
        },
      });
      await this.recordAndDeliverP2pAffiliateAccrual(trade, fee);
    } else if (trade.resolution === 'refunded') {
      await this.ledger.postRecipe({
        recipe: 'escrowRefund',
        input: {
          tradeId: trade.id,
          sellerId: trade.sellerId,
          buyerId: trade.buyerId,
          assetId: trade.asset,
          amount: formatAmount(trade.amount),
          resolution: trade.resolutionReason ?? 'cancelled',
        },
      });
    }

    await this.announceSettlement(trade, fee);

    const rows = TradeRow.array().parse(
      await this.sql`
      UPDATE p2p.p2p_trades
         SET settled_at = now(),
             last_settle_error = NULL,
             last_settle_error_at = NULL
       WHERE id = ${tradeId} AND settled_at IS NULL
      RETURNING *
    `,
    );
    return rows[0] ? toTrade(rows[0]) : await this.getTrade(tradeId);
  }

  private async recordAndDeliverP2pAffiliateAccrual(trade: TradeRecord, fee: Amount): Promise<void> {
    const legs = affiliateLegAfterP2pRelease({
      tradeId: trade.id,
      sellerId: trade.sellerId,
      feeAmount: fee,
      feeAsset: trade.asset,
    });
    for (const leg of legs) {
      await this.sql`
        INSERT INTO p2p.affiliate_accruals (fee_event_id, trade_id, user_id, fee_amount, fee_asset)
        VALUES (${leg.feeEventId}, ${trade.id}, ${leg.userId}, ${formatAmount(leg.feeAmount)}::numeric, ${leg.feeAsset})
        ON CONFLICT DO NOTHING
      `;
      const rows = inlineSchema37.parse(
        await this.sql`
            SELECT fee_event_id, trade_id, user_id, fee_amount::text AS fee_amount, fee_asset
              FROM p2p.affiliate_accruals
             WHERE fee_event_id = ${leg.feeEventId} AND accrued_at IS NULL
          `,
      );
      if (rows[0]) {
        await this.deliverP2pAffiliateAccrualRow(rows[0]);
      }
    }
  }

  private async deliverP2pAffiliateAccrualRow(row: {
    fee_event_id: string;
    trade_id: string;
    user_id: string;
    fee_amount: string;
    fee_asset: string;
  }): Promise<{ delivered: true } | { delivered: false; error: unknown }> {
    const leg: AffiliateP2pFeeLeg = {
      feeEventId: row.fee_event_id,
      userId: row.user_id,
      feeAmount: parseAmount(row.fee_amount),
      feeAsset: row.fee_asset,
    };
    try {
      await this.affiliateAccrue.accrueP2pFee(leg);
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      try {
        await this.sql`
          UPDATE p2p.affiliate_accruals
             SET attempts = attempts + 1,
                 last_attempt_at = now(),
                 last_error = ${msg}
           WHERE fee_event_id = ${leg.feeEventId} AND accrued_at IS NULL
        `;
      } catch {
        void 0;
      }
      return { delivered: false, error: err };
    }
    let marked: Array<{ fee_event_id: string }>;
    try {
      marked = inlineSchema38.parse(
        await this.sql`
            UPDATE p2p.affiliate_accruals
               SET accrued_at = GREATEST(now(), created_at),
                   attempts = attempts + 1,
                   last_attempt_at = now(),
                   last_error = NULL
             WHERE fee_event_id = ${leg.feeEventId} AND accrued_at IS NULL
            RETURNING fee_event_id
          `,
      );
    } catch (err) {
      return { delivered: false, error: err };
    }
    if (marked.length > 0) {
      await fireAffiliatePayout(this.affiliatePayout, [leg]);
    }
    return { delivered: true };
  }

  async sweepAffiliateAccruals(limit?: number): Promise<{
    accrued: number;
    handed: string[];
    failures: SweepFailure[];
  }> {
    const lim = assertSweepSettlementsLimit(limit);
    const owed = inlineSchema39.parse(
      await this.sql`
          SELECT fee_event_id, trade_id, user_id, fee_amount::text AS fee_amount, fee_asset
            FROM p2p.affiliate_accruals
           WHERE accrued_at IS NULL
           ORDER BY created_at ASC, fee_event_id ASC
           LIMIT ${lim}
        `,
    );
    const handed: string[] = [];
    const failures: SweepFailure[] = [];
    for (const row of owed) {
      const result = await this.deliverP2pAffiliateAccrualRow(row);
      if (result.delivered) {
        handed.push(row.fee_event_id);
      } else {
        failures.push(describeFailure(row.trade_id, 'released', result.error));
      }
    }
    return { accrued: handed.length, handed, failures };
  }

  private async persistSettleFailure(tradeId: string, err: unknown): Promise<void> {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
    try {
      await this.sql`
        UPDATE p2p.p2p_trades
           SET last_settle_error = ${message},
               last_settle_error_at = now()
         WHERE id = ${tradeId}
           AND resolved_at IS NOT NULL
           AND settled_at IS NULL
      `;
    } catch {}
  }

  private async announceSettlement(trade: TradeRecord, fee: Amount): Promise<void> {
    const resolvedBy = resolvedByOf(trade.resolutionReason);

    if (trade.resolution === 'released') {
      const releaseSeconds =
        trade.escrowedAt && trade.resolvedAt
          ? Math.max(0, Math.round((trade.resolvedAt.getTime() - trade.escrowedAt.getTime()) / 1000))
          : 0;

      await this.bus.publish(
        'p2pEscrowReleased',
        {
          tradeId: trade.id,
          sellerId: trade.sellerId,
          buyerId: trade.buyerId,
          asset: trade.asset,
          amount: formatAmount(trade.amount),
          fee: formatAmount(fee),
          resolvedBy: resolvedBy === 'moderator' ? 'moderator' : 'seller',
          releaseSeconds,
        },
        { idempotencyKey: `p2p.escrow.release:${trade.id}` },
      );

      await this.awardXp(trade.id, trade.sellerId, 'trade.completed.seller');
      await this.awardXp(trade.id, trade.buyerId, 'trade.completed.buyer');
    } else if (trade.resolution === 'refunded') {
      await this.bus.publish(
        'p2pEscrowRefunded',
        {
          tradeId: trade.id,
          sellerId: trade.sellerId,
          buyerId: trade.buyerId,
          asset: trade.asset,
          amount: formatAmount(trade.amount),
          resolvedBy,
          reason: trade.resolutionReason ?? 'cancelled',
        },
        { idempotencyKey: `p2p.escrow.refund:${trade.id}` },
      );
    }

    if (trade.resolutionReason?.startsWith('moderator:')) {
      const loser = trade.resolution === 'released' ? trade.sellerId : trade.buyerId;
      await this.awardXp(trade.id, loser, 'dispute.lost');
    }
  }

  private async awardXp(tradeId: string, userId: string, action: P2pXpAction): Promise<void> {
    const xpDelta = xpFor(action, this.xpPolicy);
    if (xpDelta === 0) return;

    await this.bus.publish(
      'xpEarned',
      { userId, sourceModule: 'p2p', action, xpDelta, meta: { tradeId } },
      { idempotencyKey: xpKey(tradeId, userId, action) },
    );
  }

  async sweepDeadlines(now?: Date, limit?: number): Promise<SweepResult> {
    const lim = assertSweepDeadlinesLimit(limit);
    const at = now ?? (await txNow(this.sql));

    const due = inlineSchema40.parse(
      await this.sql`
      SELECT id, status FROM p2p.p2p_trades
       WHERE deadline_at IS NOT NULL AND deadline_at <= ${at} AND resolution IS NULL
         -- RC-p2p-02: a contract order's payment clock is the contract's; the sweep only voids an unfunded one and
         -- escalates a dispute nobody has ruled on.
         AND (escrow_kind = 'ledger' OR status IN ('created', 'disputed'))
       ORDER BY deadline_at ASC
       LIMIT ${lim}
    `,
    );

    let swept = 0;
    let escalated = 0;
    const failures: SweepFailure[] = [];

    for (const row of due) {
      try {
        const outcome = await this.applyTimeout(row.id, row.status);
        if (outcome === 'escalated') escalated++;
        else swept++;
      } catch (err) {
        failures.push(describeFailure(row.id, row.status, err));
      }
    }

    return { swept, failed: failures.length, escalated, failures };
  }

  private async applyTimeout(tradeId: string, status: TradeStatus): Promise<'acted' | 'escalated'> {
    const action = timeoutActionFor(status);
    if (!action) return 'acted';

    switch (action) {
      case 'settle_or_void': {
        if ((await this.getTrade(tradeId)).escrowKind === 'contract') {
          await this.voidUnfundedContractOrder(tradeId);
          await this.publishExpired(tradeId, status, 'voided');
          return 'acted';
        }
        const result = await this.unwind(tradeId, 'timeout.escrow_incomplete', status);
        await this.publishExpired(tradeId, status, result.resolution === 'voided' ? 'voided' : 'refunded');
        return 'acted';
      }

      case 'refund': {
        await this.unwind(tradeId, 'timeout.payment_window_elapsed', status);
        await this.publishExpired(tradeId, status, 'refunded');
        return 'acted';
      }

      case 'open_dispute': {
        await this.openDisputeInner(
          {
            tradeId,
            openedBy: (await this.getTrade(tradeId)).buyerId,
            reason: 'timeout.seller_did_not_confirm',
          },
          'timeout',
        );
        await this.publishExpired(tradeId, status, 'disputed');
        return 'acted';
      }

      case 'escalate_dispute': {
        await this.escalateDispute(tradeId);
        return 'escalated';
      }
    }
  }

  async escalateOpenDispute(input: { disputeId: string; actorId: string; reason: string; clientRequestId: string }): Promise<{
    disputeId: string;
    tradeId: string;
    escalatedAt: Date;
    escalations: number;
    deadlineAt: Date;
    actorId: string;
    reason: string;
    replay: boolean;
  }> {
    if (!isNaturalPersonId(input.actorId)) {
      throw new P2pError(`A dispute is escalated by a person. "${input.actorId}" is not a natural-person id.`, 'p2p.ruling_not_attributed');
    }
    const request = requestHash([input.actorId, input.disputeId, input.reason]);
    try {
      return await transaction(
        this.sql,
        async (tx) => {
          const disputes = DisputeRow.array().parse(
            await tx`
            SELECT * FROM p2p.p2p_disputes WHERE id = ${input.disputeId} FOR UPDATE
          `,
          );
          const dispute = disputes[0];
          if (!dispute) throw new P2pError(`Dispute ${input.disputeId} not found`, 'p2p.dispute_not_found');
          if (dispute.status === 'resolved') {
            throw new P2pError(`Dispute ${dispute.id} is already resolved`, 'p2p.dispute_already_resolved');
          }
          const trade = await this.lockTrade(tx, dispute.trade_id);
          if (trade.status !== 'disputed' || trade.resolution !== null) {
            throw new P2pError(`Dispute ${dispute.id} is already resolved`, 'p2p.dispute_already_resolved');
          }

          const claim = await claimWriteKey(tx, {
            actorId: input.actorId,
            scope: 'dispute.escalate',
            idempotencyKey: input.clientRequestId,
            requestHash: request,
          });
          if (claim.kind === 'replay') {
            const current = DisputeRow.array().parse(await tx`SELECT * FROM p2p.p2p_disputes WHERE id = ${dispute.id}`);
            const row = current[0]!;
            if (!row.escalated_at || !trade.deadlineAt) {
              throw new P2pError('p2p.idempotency_in_progress', 'p2p.idempotency_in_progress');
            }
            return {
              disputeId: row.id,
              tradeId: row.trade_id,
              escalatedAt: row.escalated_at,
              escalations: Number(row.escalations),
              deadlineAt: trade.deadlineAt,
              actorId: row.escalated_by ?? input.actorId,
              reason: row.escalation_reason ?? input.reason,
              replay: true,
            };
          }
          throwWriteClaim(claim);

          const stamped = await this.writeEscalation(tx, dispute.trade_id, {
            actorId: input.actorId,
            reason: input.reason,
          });
          await finishWriteKey(tx, {
            actorId: input.actorId,
            scope: 'dispute.escalate',
            idempotencyKey: input.clientRequestId,
            subjectId: dispute.id,
          });
          return { ...stamped, disputeId: dispute.id, actorId: input.actorId, reason: input.reason, replay: false };
        },
        { isolation: 'read committed', maxAttempts: 1 },
      );
    } catch (err) {
      if (err instanceof DepthError) throw new P2pError(err.message, err.code);
      throw err;
    }
  }

  private async escalateDispute(tradeId: string): Promise<void> {
    await transaction(
      this.sql,
      async (tx) => {
        const trade = await this.lockTrade(tx, tradeId);
        if (trade.status !== 'disputed' || trade.resolution !== null) return;
        await this.writeEscalation(tx, tradeId);
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  private async writeEscalation(
    tx: Queryable,
    tradeId: string,
    actor?: { actorId: string; reason: string },
  ): Promise<{ tradeId: string; escalatedAt: Date; escalations: number; deadlineAt: Date }> {
    const now = await txNow(tx);
    const nextCheck = escalationDeadline(now, this.deadlines);
    const disputes = DisputeRow.array().parse(
      await tx`
      UPDATE p2p.p2p_disputes
         SET escalated_at = COALESCE(escalated_at, ${now}),
             escalations = escalations + 1,
             escalated_by = COALESCE(escalated_by, ${actor?.actorId ?? null}),
             escalation_reason = COALESCE(escalation_reason, ${actor?.reason ?? null})
       WHERE trade_id = ${tradeId} AND status = 'open'
      RETURNING *
    `,
    );
    const dispute = disputes[0];
    const trades = inlineSchema41.parse(
      await tx`
      UPDATE p2p.p2p_trades SET deadline_at = ${nextCheck}
       WHERE id = ${tradeId} AND resolution IS NULL
      RETURNING deadline_at
    `,
    );
    const deadlineAt = trades[0]?.deadline_at;
    if (actor && (!dispute?.escalated_at || !deadlineAt)) {
      throw new P2pError(`Trade ${tradeId} has no open dispute`, 'p2p.dispute_not_found');
    }
    return {
      tradeId,
      escalatedAt: dispute?.escalated_at ?? now,
      escalations: Number(dispute?.escalations ?? 0),
      deadlineAt: deadlineAt ?? nextCheck,
    };
  }

  private async publishExpired(
    tradeId: string,
    from: TradeStatus,
    outcome: 'released' | 'refunded' | 'voided' | 'disputed',
  ): Promise<void> {
    await this.bus.publish('p2pTradeExpired', { tradeId, from, outcome }, { idempotencyKey: `p2p.trade.expired:${tradeId}:${from}` });
  }

  async sweepSettlements(limit?: number): Promise<{ settled: number; failed: number; failures: SweepFailure[] }> {
    const lim = assertSweepSettlementsLimit(limit);
    const pending = inlineSchema42.parse(
      await this.sql`
      SELECT id, status FROM p2p.p2p_trades
       WHERE resolved_at IS NOT NULL AND settled_at IS NULL
       ORDER BY resolved_at ASC
       LIMIT ${lim}
    `,
    );

    let settled = 0;
    const failures: SweepFailure[] = [];

    for (const row of pending) {
      try {
        await this.settle(row.id);
        settled++;
      } catch (err) {
        failures.push(describeFailure(row.id, row.status, err));
      }
    }

    return { settled, failed: failures.length, failures };
  }

  async listLateSettlements(
    limit?: number,
    now: Date = new Date(),
  ): Promise<
    Array<{
      tradeId: string;
      status: TradeStatus;
      resolution: TradeResolution | null;
      resolutionReason: string | null;
      resolvedAt: Date;
      ageSeconds: number;
      lastSettleError: string | null;
      lastSettleErrorAt: Date | null;
    }>
  > {
    const lim = assertLateSettlementsListLimit(limit);
    const rows = inlineSchema43.parse(
      await this.sql`
      SELECT id, status, resolution, resolution_reason, resolved_at,
             last_settle_error, last_settle_error_at
        FROM p2p.p2p_trades
       WHERE resolved_at IS NOT NULL AND settled_at IS NULL
       ORDER BY resolved_at ASC
       LIMIT ${lim}
    `,
    );
    const nowMs = now.getTime();
    return rows.map((r) => {
      const resolvedAt = r.resolved_at instanceof Date ? r.resolved_at : new Date(r.resolved_at);
      const lastSettleErrorAt =
        r.last_settle_error_at == null
          ? null
          : r.last_settle_error_at instanceof Date
            ? r.last_settle_error_at
            : new Date(r.last_settle_error_at);
      return {
        tradeId: r.id,
        status: r.status,
        resolution: r.resolution,
        resolutionReason: r.resolution_reason,
        resolvedAt,
        ageSeconds: Math.max(0, Math.floor((nowMs - resolvedAt.getTime()) / 1000)),
        lastSettleError: r.last_settle_error,
        lastSettleErrorAt,
      };
    });
  }

  async getTrade(tradeId: string): Promise<TradeRecord> {
    const rows = TradeRow.array().parse(await this.sql`SELECT * FROM p2p.p2p_trades WHERE id = ${tradeId}`);
    const row = rows[0];
    if (!row) throw unknownTrade(tradeId);
    return toTrade(row);
  }

  async listTrades(userId: string, limit?: number): Promise<TradeRecord[]> {
    const lim = assertTradeListLimit(limit);
    const rows = TradeRow.array().parse(
      await this.sql`
      SELECT * FROM p2p.p2p_trades
       WHERE seller_id = ${userId} OR buyer_id = ${userId}
       ORDER BY created_at DESC
       LIMIT ${lim}
    `,
    );
    return rows.map(toTrade);
  }

  async pageTrades(input: {
    userId: string;
    limit?: number;
    cursor?: string;
    filter?: RawOrderListFilter;
  }): Promise<{ trades: TradeRecord[]; nextCursor: string | null; counts: Record<OrderTab, number> }> {
    const lim = assertTradeListLimit(input.limit);
    let filter;
    let after;
    try {
      filter = parseOrderListFilter(input.filter);
      after = input.cursor === undefined ? undefined : decodeTradeCursor(input.cursor);
    } catch (err) {
      if (err instanceof OrderListError) throw new P2pError(err.message, err.code);
      throw err;
    }
    const sql = this.sql;
    const me = input.userId;
    const common = sql`
      (seller_id = ${me} OR buyer_id = ${me})
      ${filter.asset ? sql`AND asset = ${filter.asset}` : sql``}
      ${filter.side === 'buy' ? sql`AND buyer_id = ${me}` : filter.side === 'sell' ? sql`AND seller_id = ${me}` : sql``}
      ${filter.from ? sql`AND created_at >= ${filter.from}` : sql``}
      ${filter.to ? sql`AND created_at <= ${filter.to}` : sql``}
      ${filter.orderId ? sql`AND id::text LIKE ${filter.orderId + '%'}` : sql``}
    `;
    const tabStatuses = filter.tab ? [...TAB_STATUSES[filter.tab]] : null;
    const rows = TradeRow.extend({ created_us: z.string() })
      .array()
      .parse(
        await sql`
      SELECT *, (floor(extract(epoch FROM created_at) * 1000000))::bigint::text AS created_us
        FROM p2p.p2p_trades
       WHERE ${common}
         ${tabStatuses ? sql`AND status::text IN ${sql(tabStatuses)}` : sql``}
         ${
           after
             ? sql`AND (created_at, id) < (timestamptz 'epoch' + ${after.createdAtMicros}::bigint * interval '1 microsecond', ${after.id}::uuid)`
             : sql``
         }
       ORDER BY created_at DESC, id DESC
       LIMIT ${lim + 1}
    `,
      );
    const page = rows.slice(0, lim);
    const last = page[page.length - 1];
    const nextCursor = rows.length > lim && last ? encodeTradeCursor(last.created_us, last.id) : null;
    const countRows = inlineSchema44.parse(
      await sql`
      SELECT status::text AS status, count(*)::int AS n FROM p2p.p2p_trades WHERE ${common} GROUP BY status
    `,
    );
    const counts = Object.fromEntries(ORDER_TABS.map((t) => [t, 0])) as Record<OrderTab, number>;
    for (const r of countRows) {
      for (const t of ORDER_TABS) if ((TAB_STATUSES[t] as readonly string[]).includes(r.status)) counts[t] += Number(r.n);
    }
    return { trades: page.map(toTrade), nextCursor, counts };
  }

  async getDispute(tradeId: string): Promise<DisputeRecord> {
    const rows = DisputeRow.array().parse(await this.sql`SELECT * FROM p2p.p2p_disputes WHERE trade_id = ${tradeId}`);
    const row = rows[0];
    if (!row) throw new P2pError(`Trade ${tradeId} has no dispute`, 'p2p.dispute_not_found');
    return toDispute(row);
  }

  async reputationOf(userId: string): Promise<ReputationSnapshot> {
    const rows = inlineSchema45.parse(
      await this.sql`
      SELECT trades_total, completed, cancelled, disputed, disputes_lost, total_release_secs, release_samples
        FROM p2p.p2p_reputation WHERE user_id = ${userId}
    `,
    );

    const row = rows[0];
    if (!row) return snapshotOf(EMPTY_COUNTERS);

    return snapshotOf({
      tradesTotal: Number(row.trades_total),
      completed: Number(row.completed),
      cancelled: Number(row.cancelled),
      disputed: Number(row.disputed),
      disputesLost: Number(row.disputes_lost),
      totalReleaseSecs: Number(row.total_release_secs),
      releaseSamples: Number(row.release_samples),
    });
  }

  async escrowIntegrity(): Promise<
    | { ok: true }
    | {
        ok: false;
        drift: Array<{ tradeId: string; sellerId: string; asset: string; expected: string; actual: string }>;
      }
  > {
    const rows = inlineSchema46.parse(
      await this.sql`
      SELECT id, seller_id, asset, amount, escrow_kind
        FROM p2p.p2p_trades
       WHERE status IN ('escrowed', 'fiat_sent', 'disputed')
          OR (resolution IN ('released', 'refunded') AND settled_at IS NULL)
    `,
    );

    const drift: Array<{ tradeId: string; sellerId: string; asset: string; expected: string; actual: string }> = [];
    for (const row of rows) {
      const expected = row.escrow_kind === 'contract' ? 0n : parseAmount(row.amount);
      const actual = (await this.ledger.balance(tradeEscrowAccount(row.seller_id, row.asset, row.id))).amount;
      if (expected !== actual) {
        drift.push({
          tradeId: row.id,
          sellerId: row.seller_id,
          asset: row.asset,
          expected: formatAmount(expected),
          actual: formatAmount(actual),
        });
      }
    }

    return drift.length === 0 ? { ok: true } : { ok: false, drift };
  }

  async updateOffer(input: {
    offerId: string;
    makerId: string;
    idempotencyKey: string;
    price?: Amount;
    minAmt?: Amount;
    maxAmt?: Amount;
    totalAmt?: Amount;
    methods?: unknown[];
    terms?: string;
  }): Promise<OfferRecord> {
    if (
      input.price === undefined &&
      input.minAmt === undefined &&
      input.maxAmt === undefined &&
      input.totalAmt === undefined &&
      input.methods === undefined &&
      input.terms === undefined
    ) {
      throw new P2pError('p2p.offer_update_empty', 'p2p.offer_update_empty');
    }
    const idempotencyKey = input.idempotencyKey.trim();
    if (!idempotencyKey) throw new P2pError('p2p.offer_update_empty', 'p2p.offer_update_empty');
    const previewForLock = await this.loadOfferRaw(input.offerId);
    if (previewForLock.makerId !== input.makerId) throw new P2pError('Only the maker can edit an offer', 'p2p.not_a_party');
    if (previewForLock.side === 'sell') this.assertSellNotLocked(true);
    const hash = requestHash([
      input.offerId,
      input.price === undefined ? '' : formatAmount(input.price),
      input.minAmt === undefined ? '' : formatAmount(input.minAmt),
      input.maxAmt === undefined ? '' : formatAmount(input.maxAmt),
      input.totalAmt === undefined ? '' : formatAmount(input.totalAmt),
      input.methods === undefined ? '' : JSON.stringify(input.methods),
      input.terms ?? '',
    ]);

    if (input.methods) {
      if (!Array.isArray(input.methods) || input.methods.length === 0) {
        throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodsRequired), 'p2p.offer_methods_required');
      }
      const preview = await this.loadOfferRaw(input.offerId);
      if (preview.makerId !== input.makerId) throw new P2pError('Only the maker can edit an offer', 'p2p.not_a_party');
      const registered = await this.instruments.enabledMethodKeys();
      if (missingSellDestinations(input.methods, registered).length > 0) {
        throw new InstrumentError(resolveP2pCopy(P2P_COPY.methodUnknown), 'p2p.instrument_method_unknown');
      }
      await this.assertFloatingAllowed({ priceType: preview.priceType, methods: input.methods });
      if (preview.side === 'sell') {
        const live = await this.instruments.liveMethodKeys(preview.makerId, preview.fiatCurrency);
        if (missingSellDestinations(input.methods, live).length > 0) {
          throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodNoDestination), 'p2p.offer_method_no_destination');
        }
        await this.assertNonInstantConsent({ methods: input.methods, consented: preview.acceptsNonInstant });
      }
    }

    const freeBeforeLock =
      this.sellBalanceAtPost &&
      previewForLock.side === 'sell' &&
      input.totalAmt !== undefined &&
      compare(input.totalAmt, previewForLock.totalAmt) > 0
        ? await this.sellBalance(previewForLock.makerId, previewForLock.asset)
        : null;

    try {
      const written = await transaction(this.sql, async (tx) => {
        if (input.methods && previewForLock.side === 'sell') {
          await assertSellDestinations(tx, this.instruments, previewForLock.makerId, previewForLock.fiatCurrency, input.methods);
        }
        const claim = await claimWriteKey(tx, {
          actorId: input.makerId,
          scope: 'offer.update',
          idempotencyKey,
          requestHash: hash,
        });
        if (claim.kind === 'replay' && claim.subjectId) return { replayId: claim.subjectId };
        throwWriteClaim(claim);

        const locked = OfferRow.array().parse(await tx`SELECT * FROM p2p.offers WHERE id = ${input.offerId} FOR UPDATE`);
        const current = locked[0];
        if (!current) throw new P2pError(`Offer ${input.offerId} not found`, 'p2p.offer_not_found');
        const offer = toOffer(current);
        if (offer.makerId !== input.makerId) throw new P2pError('Only the maker can edit an offer', 'p2p.not_a_party');
        if (offer.status === 'closed') {
          throw new P2pError(`Offer ${offer.id} is closed and cannot be edited`, 'p2p.offer_not_active');
        }
        await this.countOfferEdit(tx, input.makerId, idempotencyKey, offer.id);

        const price = input.price ?? offer.price;
        const minAmt = input.minAmt ?? offer.minAmt;
        const maxAmt = input.maxAmt ?? offer.maxAmt;
        let totalAmt = input.totalAmt ?? offer.totalAmt;
        if (price <= 0n || minAmt <= 0n) throw new P2pError('p2p.offer_update_empty', 'p2p.offer_update_empty');
        if (compare(minAmt, maxAmt) > 0 || compare(maxAmt, totalAmt) > 0) {
          throw new P2pError('p2p.offer_update_empty', 'p2p.offer_update_empty');
        }
        const filled = sub(offer.totalAmt, offer.remainingAmt);
        if (compare(totalAmt, filled) < 0) {
          throw new P2pError('p2p.offer_update_empty', 'p2p.offer_update_empty');
        }
        const remainingAmt = sub(totalAmt, filled);
        const widens =
          compare(mul(maxAmt, price, 'half-up'), mul(offer.maxAmt, offer.price, 'half-up')) > 0 ||
          compare(mul(minAmt, price, 'half-up'), mul(offer.minAmt, offer.price, 'half-up')) < 0;
        if (offer.side === 'buy' && widens) {
          this.assertBuyAdRange({
            tier: offer.makerTier ?? undefined,
            fiatCurrency: offer.fiatCurrency,
            priceType: offer.priceType,
            price,
            minAmt,
            maxAmt,
          });
        }
        if (this.sellBalanceAtPost && offer.side === 'sell' && compare(remainingAmt, offer.remainingAmt) > 0) {
          const free = freeBeforeLock ?? (await this.sellBalance(offer.makerId, offer.asset));
          if (compare(remainingAmt, free) > 0)
            throw shortOf(free, remainingAmt, offer.asset, "this ad's remaining amount; nothing was changed");
        }
        if (input.maxAmt !== undefined) {
          const standing = this.merchantStatusOf ? await this.merchantStatusOf(input.makerId) : null;
          const verdict = checkOfferLimit({ status: standing, maxAmt, asset: offer.asset, policy: this.offerLimits });
          if (!verdict.withinLimit) throw new P2pError(verdict.reason, 'p2p.offer_limit_exceeded');
        }
        const methods = input.methods ?? offer.methods;
        const terms = input.terms ?? offer.terms;
        if (input.terms !== undefined && input.terms !== offer.terms && input.terms.trim() !== '') this.assertAdContent(input.terms);
        if (!Array.isArray(methods) || methods.length === 0) {
          throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodsRequired), 'p2p.offer_methods_required');
        }

        const rows = OfferRow.array().parse(
          await tx`
          UPDATE p2p.offers
             SET price = ${formatAmount(price)}::numeric,
                 min_amt = ${formatAmount(minAmt)}::numeric,
                 max_amt = ${formatAmount(maxAmt)}::numeric,
                 total_amt = ${formatAmount(totalAmt)}::numeric,
                 remaining_amt = ${formatAmount(remainingAmt)}::numeric,
                 methods = ${tx.json(methods as never)},
                 terms = ${terms},
                 updated_at = now()
           WHERE id = ${offer.id}
          RETURNING *
        `,
        );
        const soldOut = await this.closeIfSoldOut(tx, offer.id, true);
        if (soldOut) rows[0] = soldOut;
        await finishWriteKey(tx, {
          actorId: input.makerId,
          scope: 'offer.update',
          idempotencyKey,
          subjectId: offer.id,
        });
        return { row: rows[0]! };
      });
      if ('replayId' in written && written.replayId) return this.loadOfferRaw(written.replayId);
      if ('row' in written && written.row) return toOffer(written.row);
      throw new P2pError('p2p.idempotency_in_progress', 'p2p.idempotency_in_progress');
    } catch (err) {
      if (err instanceof DepthError) throw new P2pError(err.message, err.code);
      throw err;
    }
  }

  async quoteTake(
    input: { offerId: string; takerId: string; method: string; tier?: string; shareToken?: string } & (
      { amount: Amount; fiatAmount?: undefined } | { amount?: undefined; fiatAmount: Amount }
    ),
  ): Promise<{
    amount: Amount;
    price: Amount;
    fiatAmount: Amount;
    feeBps: number;
    fee: Amount;
    netAmount: Amount;
    reservationExpiresAt: Date;
    offerPrice: Amount;
  }> {
    this.assertTradingEnabled();
    const offer = await this.loadOfferRaw(input.offerId);
    await this.assertOfferAccess(this.sql, offer, input.takerId, input.shareToken);
    await this.assertMakerPresent(this.sql, offer.makerId, input.takerId);
    if (offer.status !== 'active') {
      throw new P2pError(`Offer ${offer.id} is ${offer.status} and cannot be taken`, 'p2p.offer_not_active');
    }
    if (offer.makerId === input.takerId) throw new P2pError('A maker cannot take their own offer', 'p2p.self_trade');
    const { sellerId, buyerId } = partiesFor(offer.side, offer.makerId, input.takerId);
    this.assertSellNotLocked(input.takerId === sellerId);
    if (await eitherBlocked(this.sql, offer.makerId, input.takerId)) {
      throw new P2pError('p2p.blocked', 'p2p.blocked');
    }
    await this.assertTakerMeetsRequirements(offer.takerRequirements, input.takerId, input.tier);
    if (!methodAllowed(offer.methods, input.method)) {
      throw new InstrumentError(resolveP2pCopy(P2P_COPY.takeRefused), 'p2p.take_refused');
    }
    await this.assertMethodNotRetired(input.method);
    const referencePrice =
      offer.priceType === 'float' ? ((await this.referencePrices?.price(offer.asset, offer.fiatCurrency)) ?? null) : null;
    if (input.fiatAmount !== undefined && quantiseFiat(input.fiatAmount, offer.fiatCurrency, 'floor') !== input.fiatAmount) {
      throw new PricingError(`A ${offer.fiatCurrency} amount has no finer unit than the currency's own`, 'p2p.invalid_amount');
    }
    const amount = input.amount ?? coinForFiat(input.fiatAmount, effectivePrice({ ...offer, referencePrice }));
    assertWithinBounds(amount, { minAmt: offer.minAmt, maxAmt: offer.maxAmt, remainingAmt: offer.remainingAmt });
    const priced = quote({
      amount,
      priceType: offer.priceType,
      price: offer.price,
      referencePrice,
      fiatCurrency: offer.fiatCurrency,
    });
    const feeBps = publishedFeeBps(this.feeBps);
    assertReleasePostable(amount, feeBps);
    await this.assertActiveOrderCap(this.sql, { takerId: input.takerId, excludeTradeId: null });
    await this.assertBuyingNotRestricted(this.sql, { buyerId, tradeId: null, asMaker: input.takerId !== buyerId });
    this.assertPairLimit({ asset: offer.asset, fiatCurrency: offer.fiatCurrency, fiatAmount: priced.fiatAmount });
    if (this.verificationLimits.status !== 'absent') {
      await this.assertBuyerVerificationLimit(this.sql, {
        buyerId,
        fiatCurrency: offer.fiatCurrency,
        fiatAmount: priced.fiatAmount,
        tier: this.buyerLimitTier({
          takerId: input.takerId,
          buyerId,
          takerTier: input.tier,
          makerTier: offer.makerTier,
        }),
        excludeTradeId: null,
        lock: false,
        callerIsBuyer: input.takerId === buyerId,
      });
    }
    const fee = mulBps(amount, feeBps);
    const netAmount = sub(amount, fee);
    const reservationExpiresAt = deadlineFor('created', new Date(), this.deadlines);
    if (!reservationExpiresAt) throw new P2pError('p2p.escrow_deadline_unset', 'p2p.escrow_deadline_unset');
    return {
      amount: priced.amount,
      price: priced.price,
      fiatAmount: priced.fiatAmount,
      feeBps,
      fee,
      netAmount,
      reservationExpiresAt,
      offerPrice: offer.price,
    };
  }

  async lockQuote(
    input: { quoteId: string; offerId: string; takerId: string; method: string; tier?: string; shareToken?: string } & (
      { amount: Amount; fiatAmount?: undefined } | { amount?: undefined; fiatAmount: Amount }
    ),
  ): Promise<LockedQuote> {
    const existing = await readQuote(this.sql, input.quoteId);
    if (existing) return sameQuoteOrConflict(existing, input);
    await this.sql`DELETE FROM p2p.take_quotes WHERE taker_id = ${input.takerId} AND expires_at < now() - interval '1 day'`;
    const quoted = await this.quoteTake(input);
    await this.sql`
      INSERT INTO p2p.take_quotes (quote_id, taker_id, offer_id, method, offer_price, amount, price, fiat_amount, fee_bps, expires_at)
      VALUES (
        ${input.quoteId}, ${input.takerId}, ${input.offerId}, ${input.method}, ${formatAmount(quoted.offerPrice)}::numeric,
        ${formatAmount(quoted.amount)}::numeric, ${formatAmount(quoted.price)}::numeric,
        ${formatAmount(quoted.fiatAmount)}::numeric, ${quoted.feeBps},
        now() + make_interval(secs => ${this.deadlines.escrowSeconds})
      )
      ON CONFLICT (quote_id) DO NOTHING
    `;
    const row = await readQuote(this.sql, input.quoteId);
    if (!row) throw new P2pError('p2p.quote_not_found', 'p2p.quote_not_found');
    return sameQuoteOrConflict(row, input);
  }

  async listOfferBoard(
    filter: {
      asset?: string;
      fiatCurrency?: string;
      side?: 'buy' | 'sell';
      makerId?: string;
      methodId?: string;
      minFiat?: string;
      fiatAmount?: string;
      sort?: BoardSort;
      viewerId?: string;
      limit?: number;
      cursor?: string | null;
    } = {},
  ): Promise<{ offers: OfferRecord[]; nextCursor: string | null }> {
    const limit = assertOfferListLimit(filter.limit);
    const sort = filter.sort ?? 'price_asc';
    const fiatFilter = (raw: string | undefined): Amount | null => {
      if (raw === undefined) return null;
      let value: Amount;
      try {
        value = parseAmount(raw);
      } catch {
        throw new P2pError('p2p.offer_cursor_invalid', 'p2p.offer_cursor_invalid');
      }
      if (value < 0n) throw new P2pError('p2p.offer_cursor_invalid', 'p2p.offer_cursor_invalid');
      return value;
    };
    const minFiat = fiatFilter(filter.minFiat);
    const fiatAmount = fiatFilter(filter.fiatAmount);
    let rows;
    try {
      rows = await selectOfferBoard(this.sql, {
        asset: filter.asset,
        fiatCurrency: filter.fiatCurrency?.toUpperCase(),
        side: filter.side,
        makerId: filter.makerId,
        methodId: filter.methodId,
        minFiat,
        fiatAmount,
        sort,
        viewerId: filter.viewerId ?? null,
        limit,
        cursor: filter.cursor ?? null,
      });
    } catch (err) {
      if (err instanceof DepthError) throw new P2pError(err.message, err.code);
      throw err;
    }
    const raw = rows.map(boardRowToOffer);
    const offers = await this.projectBoardMethods(raw);
    const lastRaw = raw[raw.length - 1];
    const nextCursor = raw.length === limit && lastRaw ? encodeOfferCursor(lastRaw, sort) : null;
    return { offers, nextCursor };
  }

  async referencePrice(asset: string, fiatCurrency: string): Promise<Amount | null> {
    return (await this.referencePrices?.price(asset, fiatCurrency)) ?? null;
  }

  private referenceOrNull(asset: string, fiatCurrency: string): Promise<Amount | null> {
    return this.referencePrice(asset, fiatCurrency).catch(() => null);
  }

  private async outsidePriceBand(ad: { asset: string; fiatCurrency: string; priceType: PriceType; price: Amount }): Promise<boolean> {
    if (this.priceMaxDeviationBps === null) return false;
    return adOutsideBand(ad, await this.referenceOrNull(ad.asset, ad.fiatCurrency), this.priceMaxDeviationBps);
  }

  async sweepPriceGuard(pageSize = 500): Promise<{ hidden: number; restored: number }> {
    const maxBps = this.priceMaxDeviationBps;
    if (maxBps === null) return { hidden: 0, restored: 0 };
    const size = Math.max(1, Math.min(pageSize, 5000));
    const references = new Map<string, Promise<Amount | null>>();
    let hidden = 0;
    let restored = 0;
    let after: string | null = null;
    for (;;) {
      const rows = OfferRow.array().parse(
        await this.sql`
        SELECT * FROM p2p.offers
         WHERE (status = 'active' OR (status = 'paused' AND pause_reason = 'price_out_of_range'))
           ${after === null ? this.sql`` : this.sql`AND id > ${after}`}
         ORDER BY id
         LIMIT ${size}
      `,
      );
      const hide: string[] = [];
      const restore: string[] = [];
      for (const row of rows) {
        const offer = toOffer(row);
        const pair = `${offer.asset}/${offer.fiatCurrency}`;
        const read = references.get(pair) ?? this.referenceOrNull(offer.asset, offer.fiatCurrency);
        references.set(pair, read);
        const reference = await read;
        const outside = reference !== null && adOutsideBand(offer, reference, maxBps);
        if (reference === null && offer.status === 'active') continue;
        if (offer.status === 'active' && outside) hide.push(offer.id);
        else if (offer.status === 'paused' && !outside) restore.push(offer.id);
      }
      if (hide.length > 0) {
        hidden += (
          await this.sql`
          UPDATE p2p.offers SET status = 'paused', pause_reason = 'price_out_of_range', updated_at = now()
           WHERE id = ANY(${hide}::uuid[]) AND status = 'active'
          RETURNING id`
        ).length;
      }
      if (restore.length > 0) {
        restored += (
          await this.sql`
          UPDATE p2p.offers SET status = 'active', pause_reason = NULL, updated_at = now()
           WHERE id = ANY(${restore}::uuid[]) AND status = 'paused' AND pause_reason = 'price_out_of_range'
          RETURNING id`
        ).length;
      }
      const last = rows.at(-1);
      if (rows.length < size || last === undefined) break;
      after = last.id;
    }
    return { hidden, restored };
  }

  async releasedTradeCounts(offerIds: readonly string[]): Promise<Map<string, number>> {
    return releasedCounts(this.sql, offerIds);
  }

  async tradesInWindow(userId: string): Promise<number> {
    return tradesReleasedIn30Days(this.sql, userId);
  }

  async completionRatesOf(userId: string): Promise<CompletionRates> {
    return completionRates(this.sql, userId);
  }

  async myCompletionAppeal(userId: string): Promise<AppealRecord | null> {
    const rows = AppealRow.array().parse(await this.sql`SELECT * FROM p2p.completion_appeals WHERE user_id = ${userId}`);
    return rows[0] ? toAppeal(rows[0]) : null;
  }

  async submitCompletionAppeal(input: { userId: string; tradeId: string; reason: string }): Promise<AppealRecord> {
    const hours = this.appealReviewHours;
    if (hours === undefined || !Number.isInteger(hours) || hours < 1) {
      throw new P2pError('p2p.config_unset: P2P_APPEAL_REVIEW_HOURS', 'p2p.config_unset');
    }
    const reason = input.reason.trim();
    if (!reason) throw new P2pError('p2p.reason_required', 'p2p.reason_required');
    const existing = await this.myCompletionAppeal(input.userId);
    if (existing) {
      if (existing.tradeId === input.tradeId && existing.reason === reason) return existing;
      throw new P2pError('p2p.appeal_used', 'p2p.appeal_used');
    }
    const trade = await this.getTrade(input.tradeId);
    if (trade.buyerId !== input.userId && trade.sellerId !== input.userId) throw unknownTrade(input.tradeId);
    if (trade.escrowedAt === null || (trade.status !== 'cancelled' && trade.status !== 'disputed')) {
      throw new P2pError('p2p.appeal_not_eligible: only an escrowed order that was cancelled or disputed', 'p2p.appeal_not_eligible');
    }
    const inserted = AppealRow.array().parse(
      await this.sql`
      INSERT INTO p2p.completion_appeals (user_id, trade_id, reason, review_due_at)
      VALUES (${input.userId}, ${trade.id}, ${reason}, now() + make_interval(hours => ${hours}))
      ON CONFLICT (user_id) DO NOTHING
      RETURNING *
    `,
    );
    if (!inserted[0]) {
      const winner = await this.myCompletionAppeal(input.userId);
      if (winner && winner.tradeId === trade.id && winner.reason === reason) return winner;
      throw new P2pError('p2p.appeal_used', 'p2p.appeal_used');
    }
    return toAppeal(inserted[0]);
  }

  async decideCompletionAppeal(input: {
    appealId: string;
    actorId: string;
    decision: 'accepted' | 'rejected';
    reason: string;
  }): Promise<AppealRecord> {
    const reason = input.reason.trim();
    if (!reason) throw new P2pError('p2p.reason_required', 'p2p.reason_required');
    const updated = AppealRow.array().parse(
      await this.sql`
      UPDATE p2p.completion_appeals
         SET status = ${input.decision}, decided_by = ${input.actorId}, decided_at = now(), decision_reason = ${reason}
       WHERE id = ${input.appealId} AND status = 'submitted' AND user_id <> ${input.actorId}
      RETURNING *
    `,
    );
    if (updated[0]) return toAppeal(updated[0]);
    const rows = AppealRow.array().parse(await this.sql`SELECT * FROM p2p.completion_appeals WHERE id = ${input.appealId}`);
    const current = rows[0];
    if (!current) throw new P2pError('p2p.appeal_not_found', 'p2p.appeal_not_found');
    if (current.user_id === input.actorId) throw new P2pError('p2p.appeal_self_decision', 'p2p.appeal_self_decision');
    const record = toAppeal(current);
    if (record.status === input.decision && record.decidedBy === input.actorId && record.decisionReason === reason) return record;
    throw new P2pError('p2p.appeal_decided', 'p2p.appeal_decided');
  }

  private async asReview<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ReviewError) throw new P2pError(err.message, err.code);
      throw err;
    }
  }

  async leaveOrderReview(input: {
    tradeId: string;
    authorId: string;
    rating: ReviewRating;
    comment?: string;
    explanation?: string;
  }): Promise<ReviewRecord> {
    return this.asReview(() => leaveReview(this.sql, input));
  }

  async editOrderReview(input: {
    tradeId: string;
    authorId: string;
    rating?: ReviewRating;
    comment?: string;
    explanation?: string;
  }): Promise<ReviewRecord> {
    const windowSeconds = this.reviewEditWindowSeconds;
    if (windowSeconds === undefined || !Number.isInteger(windowSeconds) || windowSeconds < 1) {
      throw new P2pError('p2p.config_unset: P2P_REVIEW_EDIT_WINDOW_SECONDS', 'p2p.config_unset');
    }
    return this.asReview(() => editReview(this.sql, { ...input, windowSeconds }));
  }

  async replyOrderReview(input: { tradeId: string; subjectId: string; text: string }): Promise<ReviewRecord> {
    return this.asReview(() => replyReview(this.sql, input));
  }

  async moderateOrderReview(input: { reviewId: string; actorId: string; reason: string }): Promise<ReviewRecord> {
    if (!isNaturalPersonId(input.actorId)) {
      throw new P2pError(`A review is hidden by a person. "${input.actorId}" is not a natural-person id.`, 'p2p.ruling_not_attributed');
    }
    return this.asReview(() => moderateReview(this.sql, input));
  }

  async listOrderReviews(input: {
    subjectId: string;
    viewerId: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<{ reviews: ReviewRecord[]; nextCursor: string | null }> {
    const limit = assertReviewListLimit(input.limit);
    return this.asReview(() => listReviews(this.sql, { ...input, limit }));
  }

  async orderReviewsForTrade(input: {
    tradeId: string;
    viewerId: string;
  }): Promise<{ mine: ReviewRecord | null; theirs: ReviewRecord | null }> {
    return this.asReview(() => tradeReviews(this.sql, input));
  }

  async reviewRating(subjectId: string): Promise<ReviewRatingCounts | null> {
    return reviewRatingOf(this.sql, subjectId);
  }

  async ownStats(userId: string): Promise<OwnStats> {
    return ownStats(this.sql, userId);
  }

  async payTimingOf(userId: string): Promise<{ avgPaySecs: number | null; paySamples: number }> {
    return payTiming(this.sql, userId);
  }

  async assertNotBlocked(viewerId: string, subjectId: string): Promise<void> {
    if (viewerId === subjectId) return;
    if (await eitherBlocked(this.sql, viewerId, subjectId)) throw new P2pError('p2p.blocked', 'p2p.blocked');
  }

  async disputeOpen(tradeId: string): Promise<boolean> {
    return disputeOpenForTrade(this.sql, tradeId);
  }

  async sendChatMessage(input: {
    tradeId: string;
    senderId: string;
    clientId: string;
    text: string;
    asModerator: boolean;
    attachment?: unknown;
  }): Promise<{ message: ChatMessage; created: boolean }> {
    if (input.attachment !== undefined) {
      throw new P2pError('p2p.chat_attachment_unwired', 'p2p.chat_attachment_unwired');
    }
    const trade = await this.assertChatParticipant(input.tradeId, input.senderId, input.asModerator);
    const party = trade.buyerId === input.senderId || trade.sellerId === input.senderId;
    if (party && isTerminal(trade.status) && (await eitherBlocked(this.sql, trade.buyerId, trade.sellerId)))
      throw new P2pError('p2p.blocked', 'p2p.blocked');
    try {
      return await insertChatMessage(this.sql, input);
    } catch (err) {
      if (err instanceof DepthError) throw new P2pError(err.message, err.code);
      throw err;
    }
  }

  async listChatMessages(input: {
    tradeId: string;
    viewerId: string;
    asModerator: boolean;
    cursor?: string | null;
    limit?: number;
  }): Promise<{ messages: ChatMessage[]; nextCursor: string | null; unread: number }> {
    await this.assertChatParticipant(input.tradeId, input.viewerId, input.asModerator);
    const limit = assertChatListLimit(input.limit);
    const page = await listChatMessages(this.sql, { tradeId: input.tradeId, cursor: input.cursor ?? null, limit });
    const unread = await unreadChatCount(this.sql, input.tradeId, input.viewerId);
    if (page.nextCursor === null) await markChatRead(this.sql, input.tradeId, input.viewerId);
    return { ...page, unread };
  }

  async unreadChat(input: { tradeId: string; viewerId: string; asModerator: boolean }): Promise<number> {
    await this.assertChatParticipant(input.tradeId, input.viewerId, input.asModerator);
    return unreadChatCount(this.sql, input.tradeId, input.viewerId);
  }

  async setContact(input: {
    ownerId: string;
    peerId: string;
    kind: 'follow' | 'block';
    present: boolean;
    idempotencyKey: string;
  }): Promise<{ following: string[]; blocking: string[] }> {
    try {
      await setContact(this.sql, input);
    } catch (err) {
      if (err instanceof DepthError) throw new P2pError(err.message, err.code);
      throw err;
    }
    return listContacts(this.sql, input.ownerId);
  }

  async listContacts(ownerId: string): Promise<{ following: string[]; blocking: string[] }> {
    return listContacts(this.sql, ownerId);
  }

  async listMyDisputes(input: {
    userId: string;
    status?: 'open' | 'resolved';
    limit?: number;
    cursor?: string | null;
  }): Promise<{ disputes: DisputeRecord[]; nextCursor: string | null }> {
    const limit = assertDisputeListLimit(input.limit);
    const cursor = input.cursor ?? null;
    const rows = DisputeRow.array().parse(
      await this.sql`
      SELECT d.*
        FROM p2p.p2p_disputes d
        JOIN p2p.p2p_trades t ON t.id = d.trade_id
       WHERE (t.buyer_id = ${input.userId} OR t.seller_id = ${input.userId})
         AND (${input.status ?? null}::text IS NULL OR d.status::text = ${input.status ?? null})
         AND (
           ${cursor}::uuid IS NULL
           OR (d.opened_at, d.id) < (
             (SELECT c.opened_at FROM p2p.p2p_disputes c WHERE c.id = ${cursor}::uuid),
             ${cursor}::uuid
           )
         )
       ORDER BY d.opened_at DESC, d.id DESC
       LIMIT ${limit}
    `,
    );
    const disputes = rows.map(toDispute);
    const last = disputes[disputes.length - 1];
    return { disputes, nextCursor: disputes.length === limit && last ? last.id : null };
  }

  async exportTrades(input: { userId: string; from: string; to: string; format?: ExportFormat; now?: Date }): Promise<{
    csv: string;
    rows: number;
    format: 'csv';
    totals: Array<{ asset: string; fiatCurrency: string; amount: string; fiatAmount: string }>;
  }> {
    try {
      const format = assertFormatBuilt(input.format ?? 'csv');
      const maxRangeDays = requireSetting(this.exportPolicy.maxRangeDays, 'P2P_EXPORT_MAX_RANGE_DAYS');
      const maxRows = requireSetting(this.exportPolicy.maxRows, 'P2P_EXPORT_MAX_ROWS');
      const daily = requireSetting(this.exportPolicy.exportDailyQuota, 'P2P_EXPORT_DAILY_QUOTA');
      const now = input.now ?? new Date();
      const from = new Date(input.from);
      const to = new Date(input.to);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from.getTime() > to.getTime()) {
        throw new P2pError('p2p.export_range_invalid', 'p2p.export_range_invalid');
      }
      assertRangeWithinCap(from, to, maxRangeDays);
      const counted = inlineSchema47.parse(
        await this.sql`
        SELECT count(*)::int AS n FROM p2p.p2p_trades
         WHERE (seller_id = ${input.userId} OR buyer_id = ${input.userId})
           AND created_at >= ${from} AND created_at <= ${to}
      `,
      );
      assertRowsWithinCap(Number(counted[0]?.n ?? 0), maxRows);
      const file = await this.renderTradesCsv({ userId: input.userId, from: input.from, to: input.to });
      assertRowsWithinCap(file.rows, maxRows);
      const totals = inlineSchema48.parse(
        await this.sql`
        SELECT asset, fiat_currency, sum(amount)::text AS amount, sum(fiat_amount)::text AS fiat_amount
          FROM p2p.p2p_trades
         WHERE (seller_id = ${input.userId} OR buyer_id = ${input.userId})
           AND created_at >= ${from} AND created_at <= ${to}
         GROUP BY asset, fiat_currency ORDER BY asset, fiat_currency
      `,
      );
      await transaction(this.sql, async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(${EXPORT_QUOTA_LOCK_CLASS}, hashtext(${input.userId}))`;
        const used = inlineSchema49.parse(
          await tx`
          SELECT count(*)::int AS today FROM p2p.export_audit
           WHERE user_id = ${input.userId} AND kind = 'export' AND created_at >= ${startOfUtcDay(now)}
        `,
        );
        if (Number(used[0]?.today ?? 0) >= daily) {
          throw new P2pError(
            `p2p.export_quota_reached: daily quota ${daily} used; resets at ${nextUtcMidnight(now).toISOString()}`,
            'p2p.export_quota_reached',
          );
        }
        await tx`
          INSERT INTO p2p.export_audit (user_id, kind, format, range_from, range_to, row_count, created_at)
          VALUES (${input.userId}, 'export', ${format}, ${from}, ${to}, ${file.rows}, ${now})
        `;
      });
      return {
        ...file,
        format,
        totals: totals.map((t) => ({
          asset: t.asset,
          fiatCurrency: t.fiat_currency,
          amount: formatAmount(parseAmount(t.amount)),
          fiatAmount: formatAmount(parseAmount(t.fiat_amount)),
        })),
      };
    } catch (err) {
      if (err instanceof ExportPolicyError) throw new P2pError(err.message, err.code);
      throw err;
    }
  }

  async tradeReceipt(input: { userId: string; tradeId: string; now?: Date }): Promise<{
    receipt: {
      tradeId: string;
      offerId: string;
      role: 'buyer' | 'seller';
      asset: string;
      amount: string;
      fiatCurrency: string;
      fiatAmount: string;
      price: string;
      feeBps: number;
      method: string;
      createdAt: string;
      escrowedAt: string | null;
      fiatSentAt: string | null;
      resolvedAt: string | null;
    };
    dailyRemaining: number;
    tradeRemaining: number;
  }> {
    const now = input.now ?? new Date();
    try {
      const daily = requireSetting(this.exportPolicy.receiptDailyQuota, 'P2P_RECEIPT_DAILY_QUOTA');
      const perTrade = requireSetting(this.exportPolicy.receiptPerTradeQuota, 'P2P_RECEIPT_PER_TRADE_QUOTA');
      const trade = await this.getTrade(input.tradeId);
      if (trade.buyerId !== input.userId && trade.sellerId !== input.userId) throw unknownTrade(input.tradeId);
      if (trade.status !== 'released') {
        throw new ExportPolicyError(`p2p.receipt_not_available: trade is ${trade.status}`, 'p2p.receipt_not_available');
      }
      return await transaction(this.sql, async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(${RECEIPT_QUOTA_LOCK_CLASS}, hashtext(${input.userId}))`;
        const used = inlineSchema50.parse(
          await tx`
          SELECT count(*) FILTER (WHERE created_at >= ${startOfUtcDay(now)})::int AS today,
                 count(*) FILTER (WHERE trade_id = ${trade.id})::int AS this_trade
            FROM p2p.export_audit WHERE user_id = ${input.userId} AND kind = 'receipt'
        `,
        );
        const today = Number(used[0]?.today ?? 0);
        const thisTrade = Number(used[0]?.this_trade ?? 0);
        if (today >= daily) {
          throw new P2pError(
            `p2p.receipt_quota_reached: daily quota ${daily} used; resets at ${nextUtcMidnight(now).toISOString()}`,
            'p2p.receipt_quota_reached',
          );
        }
        if (thisTrade >= perTrade) {
          throw new P2pError(
            `p2p.receipt_quota_reached: ${perTrade} downloads of this receipt used; does not reset`,
            'p2p.receipt_quota_reached',
          );
        }
        await tx`
          INSERT INTO p2p.export_audit (user_id, kind, format, trade_id, created_at)
          VALUES (${input.userId}, 'receipt', 'data', ${trade.id}, ${now})
        `;
        return {
          receipt: {
            tradeId: trade.id,
            offerId: trade.offerId,
            role: trade.sellerId === input.userId ? ('seller' as const) : ('buyer' as const),
            asset: trade.asset,
            amount: formatAmount(trade.amount),
            fiatCurrency: trade.fiatCurrency,
            fiatAmount: formatAmount(trade.fiatAmount),
            price: formatAmount(trade.price),
            feeBps: trade.feeBps,
            method: trade.method,
            createdAt: trade.createdAt.toISOString(),
            escrowedAt: trade.escrowedAt?.toISOString() ?? null,
            fiatSentAt: trade.fiatSentAt?.toISOString() ?? null,
            resolvedAt: trade.resolvedAt?.toISOString() ?? null,
          },
          dailyRemaining: daily - today - 1,
          tradeRemaining: perTrade - thisTrade - 1,
        };
      });
    } catch (err) {
      if (err instanceof ExportPolicyError) throw new P2pError(err.message, err.code);
      throw err;
    }
  }

  private async renderTradesCsv(input: { userId: string; from: string; to: string }): Promise<{ csv: string; rows: number }> {
    const from = new Date(input.from);
    const to = new Date(input.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from.getTime() > to.getTime()) {
      throw new P2pError('p2p.export_range_invalid', 'p2p.export_range_invalid');
    }
    const rows = TradeRow.array().parse(
      await this.sql`
      SELECT * FROM p2p.p2p_trades
       WHERE (seller_id = ${input.userId} OR buyer_id = ${input.userId})
         AND created_at >= ${from}
         AND created_at <= ${to}
       ORDER BY created_at ASC, id ASC
    `,
    );
    const trades = rows.map(toTrade);
    const csv = tradesCsv(
      input.userId,
      trades.map((trade) => ({
        id: trade.id,
        offerId: trade.offerId,
        sellerId: trade.sellerId,
        buyerId: trade.buyerId,
        asset: trade.asset,
        amount: formatAmount(trade.amount),
        fiatCurrency: trade.fiatCurrency,
        fiatAmount: formatAmount(trade.fiatAmount),
        price: formatAmount(trade.price),
        method: trade.method,
        status: trade.status,
        resolution: trade.resolution,
        createdAt: trade.createdAt.toISOString(),
      })),
    );
    return { csv, rows: trades.length };
  }

  private async assertChatParticipant(tradeId: string, userId: string, asModerator: boolean): Promise<TradeRecord> {
    const trade = await this.getTrade(tradeId);
    if (trade.buyerId === userId || trade.sellerId === userId) return trade;
    if (asModerator && (await disputeOpenForTrade(this.sql, tradeId))) return trade;
    throw unknownTrade(tradeId);
  }

  assertLedgerEscrowOffered(): void {
    if (!this.ledgerEscrowOffered)
      throw new P2pError(
        'The ledger escrow is off: INTAFACED holds no customer coins in this build, so a contract holds the seller’s. Choose the contract escrow',
        'p2p.ledger_escrow_off',
      );
  }

  private assertTradingEnabled(): void {
    if (!this.tradingEnabled) {
      throw new P2pError('P2P trading is disabled by the operator kill-switch', 'p2p.trading_disabled');
    }
  }

  private async lockTrade(tx: Queryable, tradeId: string): Promise<TradeRecord> {
    const rows = TradeRow.array().parse(await tx`SELECT * FROM p2p.p2p_trades WHERE id = ${tradeId} FOR UPDATE`);
    const row = rows[0];
    if (!row) throw unknownTrade(tradeId);
    return toTrade(row);
  }

  private async bumpReputation(tx: Queryable, userId: string, outcome: TradeOutcome, releaseSecs?: number): Promise<void> {
    const rows = inlineSchema51.parse(
      await tx`
      SELECT trades_total, completed, cancelled, disputed, disputes_lost, total_release_secs, release_samples
        FROM p2p.p2p_reputation WHERE user_id = ${userId} FOR UPDATE
    `,
    );

    const current: ReputationCounters = rows[0]
      ? {
          tradesTotal: Number(rows[0].trades_total),
          completed: Number(rows[0].completed),
          cancelled: Number(rows[0].cancelled),
          disputed: Number(rows[0].disputed),
          disputesLost: Number(rows[0].disputes_lost),
          totalReleaseSecs: Number(rows[0].total_release_secs),
          releaseSamples: Number(rows[0].release_samples),
        }
      : EMPTY_COUNTERS;

    const next = snapshotOf(applyOutcome(current, outcome, releaseSecs));

    await tx`
      INSERT INTO p2p.p2p_reputation (
        user_id, trades_total, completed, cancelled, disputed, disputes_lost,
        completion_rate, total_release_secs, release_samples, avg_release_secs, badges, updated_at
      )
      VALUES (
        ${userId}, ${next.tradesTotal}, ${next.completed}, ${next.cancelled}, ${next.disputed}, ${next.disputesLost},
        ${next.completionRate}, ${next.totalReleaseSecs}, ${next.releaseSamples}, ${next.avgReleaseSecs},
        ${toPgTextArray(next.badges)}::text[], now()
      )
      ON CONFLICT (user_id) DO UPDATE SET
        trades_total = EXCLUDED.trades_total,
        completed = EXCLUDED.completed,
        cancelled = EXCLUDED.cancelled,
        disputed = EXCLUDED.disputed,
        disputes_lost = EXCLUDED.disputes_lost,
        completion_rate = EXCLUDED.completion_rate,
        total_release_secs = EXCLUDED.total_release_secs,
        release_samples = EXCLUDED.release_samples,
        avg_release_secs = EXCLUDED.avg_release_secs,
        badges = EXCLUDED.badges,
        updated_at = now()
    `;
  }
}

function toOffer(row: OfferRow): OfferRecord {
  return {
    id: row.id,
    makerId: row.maker_id,
    side: row.side,
    asset: row.asset,
    fiatCurrency: row.fiat_currency,
    priceType: row.price_type,
    price: parseAmount(row.price),
    minAmt: parseAmount(row.min_amt),
    maxAmt: parseAmount(row.max_amt),
    totalAmt: parseAmount(row.total_amt),
    remainingAmt: parseAmount(row.remaining_amt),
    methods: Array.isArray(row.methods) ? row.methods : [],
    terms: row.terms,
    makerTier: row.maker_tier ?? null,
    acceptsNonInstant: row.accepts_non_instant === true,
    releaseWindowSeconds: row.release_window_seconds ?? null,
    takerRequirements: takerRequirementsOf(row.taker_requirements),
    autoReply: row.auto_reply ?? '',
    status: row.status,
    pauseReason: row.pause_reason ?? null,
    closeReason: row.close_reason ?? null,
    visibility: row.visibility ?? 'public',
    statusSince: row.status_since ?? row.created_at,
    relistedFrom: row.relisted_from ?? null,
    ...(row.relisted_as === undefined ? {} : { relistedAs: row.relisted_as }),
    createdAt: row.created_at,
  };
}

function toTrade(row: TradeRow): TradeRecord {
  return {
    id: row.id,
    offerId: row.offer_id,
    sharedFrom: row.shared_from === true,
    takerId: row.taker_id,
    makerId: row.maker_id,
    sellerId: row.seller_id,
    buyerId: row.buyer_id,
    asset: row.asset,
    fiatCurrency: row.fiat_currency,
    amount: parseAmount(row.amount),
    price: parseAmount(row.price),
    fiatAmount: parseAmount(row.fiat_amount),
    method: row.method,
    feeBps: Number(row.fee_bps),
    status: row.status,
    resolution: row.resolution,
    resolutionReason: row.resolution_reason,
    chatThreadId: row.chat_thread_id ?? null,
    deadlines: (row.deadlines ?? {}) as Deadlines,
    deadlineAt: row.deadline_at,
    createdAt: row.created_at,
    escrowedAt: row.escrowed_at,
    fiatSentAt: row.fiat_sent_at,
    resolvedAt: row.resolved_at,
    settledAt: row.settled_at,
    termsSnapshot: row.terms_snapshot ?? null,
    settlement: row.non_instant ? { instant: false, windowSeconds: row.settlement_window_seconds ?? null } : { instant: true },
    cashReleaseSeconds: row.cash_release_seconds ?? null,
    releaseWindowSeconds: row.release_window_seconds ?? null,
    escrowKind: row.escrow_kind === 'contract' ? 'contract' : 'ledger',
    contract:
      row.escrow_kind === 'contract'
        ? {
            chainId: Number(row.contract_chain_id),
            token: row.contract_token!,
            units: String(row.contract_units),
            buyerWallet: row.contract_buyer_wallet!,
            paymentWindowSeconds: row.contract_payment_window_seconds ?? null,
            escrow: row.contract_escrow ?? null,
            judge: row.contract_judge ?? null,
            dealId: row.contract_deal_id === null || row.contract_deal_id === undefined ? null : String(row.contract_deal_id),
            sellerWallet: row.contract_seller_wallet ?? null,
          }
        : null,
  };
}

function paymentWindowOf(settlement: MethodSettlement, deadlines: DeadlinePolicy): number {
  return (settlement.instant ? null : settlement.windowSeconds) ?? deadlines.paymentSeconds;
}

export const contractOrderRef = (tradeId: string): string => `0x${createHash('sha256').update(tradeId.toLowerCase()).digest('hex')}`;

function assertLedgerEscrow(trade: Pick<TradeRecord, 'id' | 'escrowKind'>): void {
  if (trade.escrowKind === 'contract')
    throw new P2pError(
      `Trade ${trade.id} is held by the escrow contract; its parties act on the contract from their own wallets`,
      'p2p.escrow_contract_held',
    );
}

export function contractUnitsOf(amount: Amount, decimals: number): string {
  const drop = 10n ** BigInt(18 - decimals);
  if (decimals < 0 || decimals > 18 || amount <= 0n || amount % drop !== 0n)
    throw new P2pError(`The order amount has more decimal places than the escrow token's ${decimals}`, 'p2p.contract_escrow_unavailable');
  return (amount / drop).toString();
}

const sameAddress = (a: string | null | undefined, b: string | null | undefined) =>
  typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/** The order has not closed. A contract order can close under an open dispute when its two people settle it themselves. */
const orderStillOpen = (sql: Queryable) =>
  sql`EXISTS (SELECT 1 FROM p2p.p2p_trades t WHERE t.id = p2p_disputes.trade_id AND t.resolution IS NULL)`;

function toDispute(row: DisputeRow): DisputeRecord {
  return {
    id: row.id,
    tradeId: row.trade_id,
    openedBy: row.opened_by,
    openedVia: row.opened_via === 'timeout' ? 'timeout' : 'party',
    reason: row.reason,
    chatThreadId: row.chat_thread_id ?? null,
    evidence: normaliseEvidence(row.evidence),
    moderatorId: row.moderator_id,
    resolution: row.resolution,
    resolutionNotes: row.resolution_notes,
    status: row.status,
    deadlineAt: row.deadline_at,
    openedAt: row.opened_at,
    resolvedAt: row.resolved_at,
    lastSeenByModeratorAt: row.last_seen_by_moderator_at ?? null,
    moderatorViews: Number(row.moderator_views ?? 0),
    escalatedAt: row.escalated_at ?? null,
    escalations: Number(row.escalations ?? 0),
    escalatedBy: row.escalated_by ?? null,
    escalationReason: row.escalation_reason ?? null,
    fourEyes: row.four_eyes ?? null,
  };
}

interface EvidenceEnvelope {
  seq: number;
  submittedBy: string;
  submittedAt: string;
  item: unknown;
}

function assertEvidenceAcceptable(items: readonly unknown[], existingCount: number): readonly unknown[] {
  if (!Array.isArray(items)) {
    throw new P2pError('Evidence must be a list', 'p2p.dispute_evidence_rejected');
  }
  if (items.length > MAX_EVIDENCE_PER_CALL) {
    throw new P2pError(`At most ${MAX_EVIDENCE_PER_CALL} pieces of evidence can be submitted at once`, 'p2p.dispute_evidence_rejected');
  }
  if (existingCount + items.length > MAX_EVIDENCE_ENTRIES) {
    throw new P2pError(`A dispute holds at most ${MAX_EVIDENCE_ENTRIES} pieces of evidence`, 'p2p.dispute_evidence_rejected');
  }
  for (const item of items) {
    if (item === undefined) {
      throw new P2pError('Evidence entries cannot be empty', 'p2p.dispute_evidence_rejected');
    }
    if (Buffer.byteLength(JSON.stringify(item) ?? '', 'utf8') > MAX_EVIDENCE_ITEM_BYTES) {
      throw new P2pError(`A piece of evidence must be under ${MAX_EVIDENCE_ITEM_BYTES} bytes`, 'p2p.dispute_evidence_rejected');
    }
  }
  return items;
}

function envelopesFor(items: readonly unknown[], submittedBy: string, at: Date, existingCount: number): EvidenceEnvelope[] {
  return items.map((item, i) => ({
    seq: existingCount + i + 1,
    submittedBy,
    submittedAt: at.toISOString(),
    item,
  }));
}

function normaliseEvidence(raw: unknown): readonly EvidenceEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((element, i) => {
    if (element && typeof element === 'object' && !Array.isArray(element) && 'item' in element && 'submittedBy' in element) {
      const e = element as Partial<EvidenceEnvelope>;
      const at = typeof e.submittedAt === 'string' ? new Date(e.submittedAt) : null;
      return {
        seq: typeof e.seq === 'number' ? e.seq : i + 1,
        submittedBy: typeof e.submittedBy === 'string' ? e.submittedBy : null,
        submittedAt: at && !Number.isNaN(at.getTime()) ? at : null,
        item: e.item,
      };
    }
    return { seq: i + 1, submittedBy: null, submittedAt: null, item: element };
  });
}

function evidenceVisibleTo(dispute: DisputeRecord, viewerId: string): readonly EvidenceEntry[] {
  return dispute.evidence.filter((e) => e.submittedBy !== null && e.submittedBy === viewerId);
}

/**
 * External: THE QUEUE CURSOR IS A DISPUTE ID, AND NOTHING ELSE.
 *
 * Keyset, not offset: the queue is ordered by a column that changes underneath
 * a reader (a dispute resolves, a new one arrives, an escalation lands), and an
 * offset would let one of those shift a dispute past a page boundary and out of
 * view entirely. "The queue skipped one" is the exact failure this whole
 * surface exists to end.
 *
 * The obvious keyset cursor is `<deadline>|<id>`, and it is wrong here for a
 * reason worth writing down. Postgres describes `$n::timestamptz` as a
 * timestamptz parameter, so the driver serialises whatever it is given THROUGH
 * A JS DATE — which holds milliseconds, while the column holds microseconds. A
 * cursor built from the last row therefore lands a fraction of a millisecond
 * BEFORE that row, and every page repeats its predecessor's last entry. A
 * queue that repeats is the same broken promise as one that skips, arrived at
 * from the other side. (`.799344+00` went in; `.799+00` was compared.)
 *
 * So the timestamp never leaves the database. The cursor carries the id, and
 * the ordering key is looked up server-side at full precision. An unknown id
 * yields an empty page rather than an error — dispute rows are never deleted,
 * so the only way to present one is to have invented it.
 */
function assertDisputeCursor(cursor: string | null): string | null {
  if (!cursor) return null;
  if (!/^[0-9a-fA-F-]{36}$/.test(cursor)) {
    throw new P2pError('Malformed queue cursor', 'p2p.dispute_not_found');
  }
  return cursor;
}

export { evidenceVisibleTo };

function sameCreate(
  offer: OfferRecord,
  input: {
    makerId: string;
    side: 'buy' | 'sell';
    asset: string;
    priceType: PriceType;
    price: Amount;
    minAmt: Amount;
    maxAmt: Amount;
    methods?: unknown[];
    terms?: string;
    acceptsNonInstant?: boolean;
    releaseWindowSeconds?: number | null;
    takerRequirements: TakerRequirements | null;
    autoReply: string;
  },
  fiatCurrency: string,
  totalAmt: Amount,
  makerTier: string | null,
): boolean {
  return (
    offer.makerId === input.makerId &&
    offer.side === input.side &&
    offer.asset === input.asset &&
    offer.fiatCurrency === fiatCurrency &&
    offer.priceType === input.priceType &&
    offer.price === input.price &&
    offer.minAmt === input.minAmt &&
    offer.maxAmt === input.maxAmt &&
    offer.totalAmt === totalAmt &&
    offer.terms === (input.terms ?? '') &&
    JSON.stringify(offer.methods) === JSON.stringify(input.methods ?? []) &&
    (offer.makerTier ?? null) === makerTier &&
    offer.acceptsNonInstant === (input.acceptsNonInstant === true) &&
    (offer.releaseWindowSeconds ?? null) === (input.releaseWindowSeconds ?? null) &&
    JSON.stringify(offer.takerRequirements) === JSON.stringify(input.takerRequirements) &&
    offer.autoReply === input.autoReply
  );
}

function assertChatListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit) || Math.floor(limit) < 1) {
    throw new P2pError('p2p.chat_list_limit_unset', 'p2p.chat_list_limit_unset');
  }
  return Math.min(200, Math.floor(limit));
}

function assertPausesConfirmed(impact: MethodRemovalImpact, confirmed: readonly string[]): string[] {
  const agreed = new Set(confirmed.map((id) => id.toLowerCase()));
  const pausing = impact.ads.filter((ad) => ad.pauses).map((ad) => ad.offerId);
  const unconfirmed = pausing.filter((id) => !agreed.has(id.toLowerCase()));
  if (unconfirmed.length > 0) {
    throw new P2pError(
      `This payment method is the only one ${unconfirmed.length} active ad(s) can be paid with (${unconfirmed.join(', ')}). Confirm pausing them to remove it.`,
      'p2p.method_in_use',
    );
  }
  return pausing;
}

async function assertSellDestinations(
  tx: Queryable,
  instruments: Pick<TradeInstrumentAttacher, 'liveMethodKeys'>,
  makerId: string,
  fiatCurrency: string,
  methods: readonly unknown[],
): Promise<void> {
  await lockInstrumentOwners(tx, makerId);
  const live = await instruments.liveMethodKeys(makerId, fiatCurrency, { db: tx });
  if (missingSellDestinations(methods, live).length > 0) {
    throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodNoDestination), 'p2p.offer_method_no_destination');
  }
}

function methodAllowed(methods: unknown[], method: string): boolean {
  if (methods.length === 0) return true;
  const wanted = methodIdKey(method);
  return methods.some((m) => {
    if (typeof m === 'string') return methodIdKey(m) === wanted;
    if (m && typeof m === 'object' && 'id' in m) {
      const id = (m as { id: unknown }).id;
      return typeof id === 'string' && methodIdKey(id) === wanted;
    }
    return false;
  });
}

/**
 * External: Badges as a Postgres array literal.
 *
 * Sent as a string with an explicit `::text[]` cast rather than as a JS array:
 * the driver infers an array's element type from its first element, and the
 * common case here — a new trader with no badges yet — has no first element.
 */
function toPgTextArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
}

export { TradeStateError, PricingError };

function postingThresholdNotMet(fiatCurrency: string, missing: PostingCheck): P2pError {
  return new P2pError(
    `Posting an ad in ${fiatCurrency} needs ${missing.id.replaceAll('_', ' ')} ${missing.required}; nothing was posted`,
    'p2p.posting_threshold_not_met',
    {
      until: null,
      currency: fiatCurrency,
      check: missing.id,
      ...(missing.current === null ? {} : { current: missing.current }),
      ...(missing.required === null ? {} : { required: missing.required }),
    },
  );
}
