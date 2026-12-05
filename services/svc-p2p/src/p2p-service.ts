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
  InsufficientFundsError,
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

/**
 * svc-p2p — PEER-TO-PEER TRADING WITH ESCROW (§6.2).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONE THING THIS FILE IS FOR
 *
 * Locked funds must always reach exactly one terminal state. Not usually. Not
 * after an operator intervenes. Always, including when the process dies at the
 * worst possible instruction.
 *
 * Two properties do the work, and everything else is bookkeeping around them:
 *
 *   1 · **DECIDE, THEN POST.** A terminal decision is written and committed to
 *       `p2p_trades.resolution` BEFORE the ledger post that acts on it. The
 *       database allows exactly one resolution per trade
 *       (`p2p_trades_resolution_matches_status_ck`), so "released to both
 *       parties" is not a race to lose — it is a row that cannot be written.
 *       Crash between the decision and the post and the funds are *late*, not
 *       stranded: `sweepSettlements()` finds `resolved_at IS NOT NULL AND
 *       settled_at IS NULL` and re-posts, and every recipe is keyed on the
 *       trade id so re-posting moves nothing twice.
 *
 *   2 · **RE-DRIVE, DON'T INTERROGATE.** "Did the escrow lock post?" is
 *       answered by calling `escrowLock` again. Its business key
 *       (`p2p.escrow.lock:<tradeId>`) makes a retry return the original
 *       transaction if it did, and fail on funds if it did not. So a trade
 *       stuck in `created` is never ambiguous, and — critically — a refund is
 *       never posted against an escrow that was never funded. That matters
 *       because escrow is pooled per (user, asset): a spurious refund would not
 *       fail, it would quietly pay the seller out of somebody else's trade.
 *
 * Doctrine §0.6: this service holds no balances. `p2p_trades.amount` is the
 * quantity that was locked, recorded once and never mutated. The value itself
 * is in the ledger's `escrow` account kind, and `escrowIntegrity()` proves the
 * two agree.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export type P2pErrorCode =
  // RC-p2p-02: the contract escrow.
  | 'p2p.contract_escrow_unavailable'
  // The custody switch is off: INTAFACED holds no customer coins, so the ledger escrow is offered nowhere.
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
  // P-ads-merchant-08: a presence schedule that is not a valid week, and a bulk action naming no ads or too many.
  | 'p2p.schedule_invalid'
  | 'p2p.maker_offline'
  // The ad's maker is frozen, closed or unknown to identity (one code for all three), or identity could not say.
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
  // P-ads-merchant-18: the payment method is the last payable one of an active sell ad; confirm to pause the ads.
  | 'p2p.method_in_use'
  | 'p2p.offer_method_unsupported'
  | 'p2p.self_trade'
  | 'p2p.trade_not_found'
  | 'p2p.trade_exists'
  | 'p2p.trade_id_required'
  | 'p2p.not_a_party'
  | 'p2p.not_the_seller'
  | 'p2p.cancel_after_paid'
  // P-trade-orders-19: a cancel reason from the other side's list, and the seller's cancellation request, parked until the
  // founders choose how a paid order may be cancelled (ENGINE-SPEC section 5, options A to D).
  | 'p2p.cancel_reason_invalid'
  | 'p2p.owner_decision_pending'
  | 'p2p.not_the_buyer'
  | 'p2p.dispute_not_found'
  | 'p2p.dispute_already_open'
  | 'p2p.dispute_already_resolved'
  | 'p2p.escrow_missing'
  // The trade changed state between the moment a caller decided what to do with
  // it and the moment it took the row lock to do it. The timeout sweep is the
  // caller this exists for: it reads a status, then acts on it several round
  // trips later, and the action for the state it read is not the action for the
  // state the trade is now in.
  | 'p2p.trade_moved'
  | 'p2p.trading_disabled'
  | 'p2p.dispute_evidence_rejected'
  | 'p2p.erase_blocked'
  // An erase reached the end of its transaction unable to honestly make the
  // report it was about to return, so it rolled back rather than commit a
  // manifest that was wrong. See the re-assertion at the end of `eraseFor`.
  | 'p2p.erase_raced'
  // A ruling on a dispute was offered without a person's name on it.
  | 'p2p.ruling_not_attributed'
  /** Merchant programme (TRK-p2p.merchants Stage 1). */
  | 'p2p.merchant_ineligible'
  | 'p2p.merchant_exists'
  | 'p2p.merchant_not_found'
  | 'p2p.merchant_reason_required'
  | 'p2p.merchant_transition_invalid'
  | 'p2p.offer_limit_exceeded'
  // merchants.history page size unpublished. Blank is not the whole event log.
  | 'p2p.merchant_history_limit_unset'
  // offers.list page size unpublished. Blank is not 50.
  | 'p2p.offer_list_limit_unset'
  // disputes.list page size unpublished. Blank is not 50.
  | 'p2p.dispute_list_limit_unset'
  // ops.lateSettlements page size unpublished. Blank is not 100.
  | 'p2p.late_settlements_list_limit_unset'
  // trades.list page size unpublished. Blank is not 50.
  | 'p2p.trade_list_limit_unset'
  // sweepSettlements / sweepDeadlines batch unpublished. Blank is not 100.
  | 'p2p.sweep_settlements_limit_unset'
  | 'p2p.sweep_deadlines_limit_unset'
  // Fractional fee_bps would round in Postgres numeric(8,0); refuse instead.
  | 'p2p.invalid_fee_bps'
  // Owner house take unpublished. Blank P2P_FEE_BPS is not 30 and not 0.
  | 'p2p.fee_bps_unset'
  // Owner escrow clock unpublished. Blank P2P_ESCROW_DEADLINE_SECONDS is not 120.
  | 'p2p.escrow_deadline_unset'
  | 'p2p.invalid_escrow_deadline'
  // Owner instrument retention unpublished. Blank P2P_INSTRUMENT_RETENTION_DAYS is not 90.
  | 'p2p.instrument_retention_unset'
  | 'p2p.invalid_instrument_retention'
  // Owner payment/release/sweep/dispute SLA unpublished. Blank is not 15m / 30m / 7d / 1h / 30s.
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
  // amount - ceil(fee) would leave the buyer with nothing — ledger refuses the
  // release recipe forever after a decision would strand the pot as late.
  | 'p2p.release_unpostable'
  // Deployment has no moderator allowlist and the caller does not hold
  // admin:compliance — the queue exists but nobody can authenticate into it.
  | 'p2p.moderation_unreachable'
  // Allowlist is set; this principal is simply not on it.
  | 'p2p.not_a_moderator'
  // Open wrote a dispute without a thread id. Should not happen: open allocates
  // when the trade has none. Named so a client never sees a fake empty chat.
  | 'p2p.chat_thread_unset'
  | 'p2p.public_profile_unavailable'
  // Payment-instrument details are jsonb at rest. Live offer create stays
  // refuse-closed until OWNER KMS envelope encryption is wired — a key
  // improvised here is the appearance of protection without the substance.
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
  // P-disputes-security-15. Blank is not a zero cap and not "5000 USD".
  | 'p2p.verification_limits_unset'
  | 'p2p.verification_limits_invalid'
  | 'p2p.verification_level_unwired'
  | 'p2p.verification_limit_currency'
  | 'p2p.verification_order_min'
  | 'p2p.verification_order_max'
  | 'p2p.verification_daily_limit'
  | 'p2p.verification_lifetime_limit'
  // No identity event carries the change time. A published duration is not 24h.
  | 'p2p.security_change_lock_unset'
  | 'p2p.invalid_security_change_lock'
  | 'p2p.security_change_lock_unwired'
  // P-ads-merchant-21. A second leave returns the first; a different reply does not.
  | 'p2p.review_not_eligible'
  | 'p2p.review_exists'
  | 'p2p.explanation_required'
  | 'p2p.review_list_limit_unset';

/**
 * A lowercase canonical UUID — the natural-person identifier space, and the ONE
 * kind of principal that may rule on a dispute.
 *
 * The same rule as `p2p.is_natural_person_id` in
 * `drizzle/0003_p2p_dispute_ruling_invariant.sql`, and it lives in both places
 * on purpose: this one gives a caller a sentence they can act on, and the SQL
 * one is what makes it true against a migration, a psql session, or a writer
 * that never came through this service. Same arrangement as
 * `assertOwnerIdentifierSpace` and svc-ledger's §4.2 CHECK, which is where this
 * identifier space is defined.
 *
 * An ALLOWLIST, replacing a `LIKE 'system:%'` denylist that `System:p2p-backstop`
 * walked straight through — along with `automation:p2p` and `p2p-backstop`. A
 * denylist has to name every way a machine might describe itself and is wrong
 * as soon as someone invents another; the set of ways a PERSON is named here is
 * closed and has one member. Lowercase specifically, for the reason svc-ledger
 * 0005 STEP 1 gives: accepting both cases of one UUID is how a case bypass
 * re-enters through the identifier instead of through the namespace.
 */
export const NATURAL_PERSON_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isNaturalPersonId = (id: string | null | undefined): boolean => typeof id === 'string' && NATURAL_PERSON_ID.test(id);

/** The seller's own figures on a refused lock: what is free now and how much more the order needs. */
function shortBalance(err: InsufficientFundsError, asset: string): P2pError {
  return shortOf(parseAmount(err.availableBalance), parseAmount(err.requested), asset, 'this order; nothing was held');
}

/** `p2p.insufficient_balance` with the free amount and the shortfall, the figures the room shows. */
/** What a buy ad's per-order range is checked on against its maker's verification level (P-ads-merchant-02). */
interface BuyAdRange {
  tier: string | undefined;
  fiatCurrency: string;
  priceType: PriceType;
  price: Amount;
  minAmt: Amount;
  maxAmt: Amount;
}

/** P-ads-merchant-03: an ad whose price sits outside the owner's band around the reference does not come back on the board. */
function outOfBand(maxBps: number | null): PricingError {
  return new PricingError(
    `This ad's price is more than ${maxBps ?? 0} basis points from the reference price, so it stays hidden until its price or the reference is back inside`,
    'p2p.price_out_of_range',
  );
}

/** P-ads-merchant-03: a floating ad with no reference for its pair cannot be priced, so it is not listed. */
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
    /** The figures behind a take limit, copied onto the error as `data.p2pLimit` (contracts `p2pLimitOf`). */
    readonly limit?: P2pLimitDetails,
  ) {
    super(message);
    this.name = 'P2pError';
  }
}

/**
 * Absent and not-yours are this one error.
 *
 * The id is the one the caller already typed. A missing row and a trade the
 * caller is not a party to must produce the same code and the same sentence,
 * or a probe can tell them apart. A party still gets the specific refusal.
 */
export function unknownTrade(tradeId: string): P2pError {
  return new P2pError(`Trade ${tradeId} not found`, 'p2p.trade_not_found');
}

/** reviews.list page size. Blank / non-finite / <1 refuses. Never invent 50. */
export function assertReviewListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.reviewListLimitUnset), 'p2p.review_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new P2pError(resolveP2pCopy(P2P_COPY.reviewListLimitUnset), 'p2p.review_list_limit_unset');
  }
  return Math.min(200, n);
}

/** Owner-published offers.list page size. Blank / non-finite / <1 refuses. Never invent 50. */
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

/** Owner-published disputes.list page size. Blank / non-finite / <1 refuses. Never invent 50. */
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

/** Owner-published ops.lateSettlements page size. Blank / non-finite / <1 refuses. Never invent 100. */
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

/** Owner-published trades.list page size. Blank / non-finite / <1 refuses. Never invent 50. */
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

/** Owner-published settlement-sweep batch. Blank / non-finite / <1 refuses. Never invent 100. */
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

/** Owner-published deadline-sweep batch. Blank / non-finite / <1 refuses. Never invent 100. */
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

/** Published house take, or refuse. Blank env is not 30 and not 0. */
export function publishedFeeBps(feeBps: number | null | undefined): number {
  if (feeBps == null) {
    throw new P2pError('P2P_FEE_BPS is unset — refusing rather than inventing a house take', 'p2p.fee_bps_unset');
  }
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 9_999) {
    throw new P2pError(`fee_bps must be an integer in 0..9999, got ${feeBps}`, 'p2p.invalid_fee_bps');
  }
  return feeBps;
}

/** Published created-state escrow clock, or refuse. Blank env is not 120s. */
export function publishedEscrowDeadlineSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_ESCROW_DEADLINE_SECONDS is unset — refusing rather than inventing 120s', 'p2p.escrow_deadline_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 30) {
    throw new P2pError(`P2P_ESCROW_DEADLINE_SECONDS must be an integer ≥ 30, got ${seconds}`, 'p2p.invalid_escrow_deadline');
  }
  return seconds;
}

/** Published closed-trade instrument retention, or refuse. Blank env is not 90d. */
export function publishedInstrumentRetentionDays(days: number | null | undefined): number {
  if (days == null) {
    throw new P2pError('P2P_INSTRUMENT_RETENTION_DAYS is unset — refusing rather than inventing 90d', 'p2p.instrument_retention_unset');
  }
  if (!Number.isInteger(days) || days < 30 || days > 3_650) {
    throw new P2pError(`P2P_INSTRUMENT_RETENTION_DAYS must be an integer in 30..3650, got ${days}`, 'p2p.invalid_instrument_retention');
  }
  return days;
}

/** Published escrowed-state payment clock, or refuse. Blank env is not 15m. */
export function publishedPaymentDeadlineSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_PAYMENT_DEADLINE_SECONDS is unset — refusing rather than inventing 15m', 'p2p.payment_deadline_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 60) {
    throw new P2pError(`P2P_PAYMENT_DEADLINE_SECONDS must be an integer ≥ 60, got ${seconds}`, 'p2p.invalid_payment_deadline');
  }
  return seconds;
}

/** Published fiat_sent-state release clock, or refuse. Blank env is not 30m. */
export function publishedReleaseDeadlineSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_RELEASE_DEADLINE_SECONDS is unset — refusing rather than inventing 30m', 'p2p.release_deadline_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 60) {
    throw new P2pError(`P2P_RELEASE_DEADLINE_SECONDS must be an integer ≥ 60, got ${seconds}`, 'p2p.invalid_release_deadline');
  }
  return seconds;
}

/** Published moderator SLA, or refuse. Blank env is not 7d. */
export function publishedDisputeSlaSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_DISPUTE_SLA_SECONDS is unset — refusing rather than inventing 7d', 'p2p.dispute_sla_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 3600) {
    throw new P2pError(`P2P_DISPUTE_SLA_SECONDS must be an integer ≥ 3600, got ${seconds}`, 'p2p.invalid_dispute_sla');
  }
  return seconds;
}

/** Published dispute re-raise interval, or refuse. Blank env is not 1h. */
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

/** Published sweep tick, or refuse. Blank env is not 30s. */
export function publishedSweepIntervalSeconds(seconds: number | null | undefined): number {
  if (seconds == null) {
    throw new P2pError('P2P_SWEEP_INTERVAL_SECONDS is unset — refusing rather than inventing 30s', 'p2p.sweep_interval_unset');
  }
  if (!Number.isInteger(seconds) || seconds < 5) {
    throw new P2pError(`P2P_SWEEP_INTERVAL_SECONDS must be an integer ≥ 5, got ${seconds}`, 'p2p.invalid_sweep_interval');
  }
  return seconds;
}

/**
 * A release must leave the buyer a positive leg after the house fee.
 *
 * `mulBps` ceils: amount = 1 scaled unit with any fee_bps ≥ 1 yields fee = 1 and
 * buyer = 0. The ledger recipe then throws InvalidEntryError. If we wrote
 * resolution=released first, settle would fail forever and the pot would sit
 * as "late" with no postable terminal. Refuse before the decision (and at take,
 * before any inventory is reserved).
 */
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

/**
 * The half of `InstrumentService` this file is allowed to know about.
 *
 * Narrow on purpose. svc-p2p's escrow paths need exactly one thing from payment
 * instruments — "freeze the seller's destination onto this trade, or refuse the
 * take" — and nothing here should be able to reach a disclosure path by
 * accident. The reveal rules live in `instrument-service.ts`, behind an
 * interface this file cannot call.
 */
export interface TradeInstrumentAttacher {
  /**
   * THE FLUSH BOUNDARY, and the only source of a `DenialSink`.
   *
   * `reserveTrade`'s transaction runs inside this. A refusal raised in there
   * cannot write its own access-log row: writing on `tx` loses the row to the
   * abort the refusal itself causes, and writing on the service's pool asks for
   * a second connection while this transaction holds the first — which, ten
   * concurrent refusals deep on a pool of ten, is a permanent deadlock nothing
   * times out of. So a refusal queues its row on the sink, and this wrapper
   * writes it after the transaction has settled and released its connection.
   */
  duringTake<T>(run: (sink: DenialSink) => Promise<T>): Promise<T>;

  attachToTrade(
    tx: Queryable,
    input: { tradeId: string; sellerId: string; takerId: string; methodId: string; fiatCurrency: string; sink: DenialSink },
  ): Promise<{ instrumentId: string; fingerprint: string; settlement?: MethodSettlement; cashReleaseSeconds?: number | null }>;

  /**
   * THE ONE REFUSAL. Queues the attempt against the seller, then throws.
   *
   * On the interface rather than built here because it produces an access-log
   * row, and this file must not own a second way to describe a payment
   * instrument. Both reasons a take can fail on the method — the OFFER not
   * accepting it, and the SELLER not holding a destination for it — go through
   * it, so a caller cannot tell them apart.
   *
   * The `sink` is required by the type system rather than by a comment: a
   * refusal that cannot be raised without one cannot be raised outside the
   * `duringTake` scope that ends by writing it down.
   */
  refuseTake(input: { takerId: string; sellerId: string; tradeId?: string; sink: DenialSink }): Promise<never>;

  /**
   * Method ids the owner can actually be paid on right now, for one fiat.
   *
   * Keys are lowercased (same rule as `methodIdKey` / instrument storage). Used
   * by sell-offer create and the board so a method with no live destination is
   * never advertised — closing the residual named on `TAKE_REFUSED_MESSAGE`.
   * Empty operator registry ⇒ empty set: a leftover destination is not a rail.
   */
  liveMethodKeys(
    ownerId: string,
    fiatCurrency: string,
    opts?: { db?: Queryable; exceptInstrumentId?: string },
  ): Promise<ReadonlySet<string>>;

  /**
   * P-ads-merchant-18: remove the owner's active instrument inside the caller's transaction, so the ads it was the last
   * destination for pause in the same commit. Optional so a test stub without instruments still builds; `removeMethod`
   * refuses without it.
   */
  removeInstrument?(input: { instrumentId: string; ownerId: string }, db?: Queryable): Promise<InstrumentHeader>;

  /**
   * Method ids an operator has registered and left enabled. Empty = no payable
   * rail exists yet — not "any string the maker types is a method".
   */
  enabledMethodKeys(): Promise<ReadonlySet<string>>;

  /**
   * P-trade-orders-03: why a method is retired everywhere, or `null`. Read outside any take transaction (it runs on
   * the instrument service's own pool). Optional so a test stub without a catalogue still builds.
   */
  retiredMethod?(methodId: string): Promise<{ reason: DelistReason; delistedAt: Date } | null>;

  /**
   * P-disputes-security-09: each non-instant method's board profile (absent = instant). Optional so a test stub without
   * a catalogue still builds (every method then reads instant).
   */
  boardSettlements?(methodIds: readonly string[], db?: Queryable): Promise<ReadonlyMap<string, MethodSettlement>>;

  /**
   * P-ads-merchant-19: the methods any market's enabled row calls cash in person (a locked price). Optional so a test
   * stub without a catalogue still builds (no method is then cash).
   */
  cashMethods?(methodIds: readonly string[], db?: Queryable): Promise<ReadonlySet<string>>;
}

export interface P2pServiceOptions {
  /**
   * Where the buyer will be told to send the fiat.
   *
   * NOT optional, and the compiler enforcing that is the point: a P2pService
   * built without one would take offers, lock escrow, and leave every buyer
   * with nowhere to pay — the exact hole this collaborator exists to close.
   */
  instruments: TradeInstrumentAttacher;
  /** Platform fee taken off the escrowed amount at release. Null/omit = unset refuse. */
  feeBps?: number | null;
  deadlines?: DeadlinePolicy;
  xp?: XpPolicy;
  /** Kill-switch. Blocks new offers and takes; never blocks settlement. */
  tradingEnabled?: boolean;
  /** Floating offers need one. Absent = floating offers cannot be taken. */
  referencePrices?: ReferencePriceSource;
  /**
   * Offer size ceilings by merchant standing (TRK-p2p.merchants Stage 2).
   * Absent = no ceiling, which is the behaviour before Stage 2 existed.
   */
  offerLimits?: OfferLimitPolicy;
  /** P-trade-orders-21: hours support has to review a completion appeal. Unset → appeal refuses `p2p.config_unset`. */
  appealReviewHours?: number;
  /**
   * P-ads-merchant-22: how many of one trader's new ads a day reach their followers as a notice. Unset → no follower
   * notice is written; the ad posts as usual.
   */
  followerNoticesPerDay?: number;
  /** P-trade-orders-14 owner caps for capped exports and receipts. Unset → those paths refuse `p2p.config_unset`. */
  exportPolicy?: ExportPolicy;
  /**
   * This maker's merchant standing, or `null` when they are not in the programme.
   *
   * A PORT, not the service: svc-p2p's escrow paths must not be able to reach
   * the merchant writer by accident, and this file needs exactly one fact from
   * it. `index.ts` supplies it from `MerchantService`; tests supply a stub.
   */
  merchantStatusOf?: (userId: string) => Promise<MerchantStatus | null>;
  /**
   * Identity affiliate accrue after house p2p fees post. Default noop.
   * Failures must not unwind escrowRelease.
   */
  affiliateAccrue?: AffiliateAccruePort;
  /**
   * Identity affiliate payout after accrue. Default noop. Failures must not
   * unwind escrowRelease. Body is `{ feeEventId }` only.
   */
  affiliatePayout?: AffiliatePayoutPort;
  /**
   * P-disputes-security-15. Omit or `{ status: 'absent' }` leaves takes as they
   * are. `invalid` refuses every new buy. `active` caps the buyer's fiat in
   * the named currency only.
   */
  verificationLimits?: VerificationLimitConfig;
  /**
   * Owner seconds a security-setting change would lock selling. Null or omit
   * is unpublished. A positive integer cannot be applied: identity does not
   * publish the change time, and 24 hours is not assumed.
   */
  securityChangeLockSeconds?: number | null;
  /**
   * P-ads-merchant-21: seconds after a review is left during which the author
   * may edit it. Unset refuses `p2p.config_unset`. Never invent a window.
   */
  reviewEditWindowSeconds?: number;
  /**
   * P-trade-orders-03. The ongoing-order cap and the per-pair fiat bounds. `index.ts` always passes the owner's
   * values, where blank refuses every take `p2p.config_unset`; omitted is a service built without them (tests).
   */
  takeLimits?: TakeLimits;
  /**
   * P-trade-orders-15. The wait before (and between) seller reminders and how many an order may send. `index.ts`
   * always passes the owner's values, where blank refuses every reminder `p2p.config_unset`; omitted is unset too.
   */
  reminders?: ReminderPolicy;
  /**
   * P-ads-merchant-06. Ad edits one person may make per UTC day. `index.ts` always passes the owner's value, where
   * blank (null) refuses every edit `p2p.config_unset`; omitted is a service built without a cap (tests).
   */
  offerEditsPerDay?: number | null;
  /**
   * P-ads-merchant-07. The longest a share link may live, in seconds. Blank (null or omitted) refuses every new link
   * `p2p.config_unset`; links already made keep their own end time.
   */
  shareLinkMaxSeconds?: number | null;
  /**
   * P-trade-orders-20. The owner's amount-mismatch band, in basis points of the order's fiat amount. Blank (null or
   * omitted) classifies nothing: every report goes to a person.
   */
  mismatchToleranceBps?: number | null;
  /**
   * P-trade-orders-11. The bank rail that validates payments, or null: no banking partner is wired in this build, so
   * every validation refuses `rail.bank`. Tests pass a TEST rail.
   */
  paymentRail?: PaymentRail | null;
  /**
   * P-ads-merchant-01. The advertiser terms every new ad needs accepted, or omitted for a service built without them
   * (tests). `index.ts` always passes them, where a blank version refuses every post `p2p.config_unset`.
   */
  advertiserTerms?: AdvertiserTerms;
  /**
   * P-ads-merchant-01. Check a new sell ad's total against the maker's free balance of its coin, read from the ledger.
   * Advisory: nothing is reserved at post, the escrow locks at take. `index.ts` turns it on; tests built without it
   * leave posting as it was.
   */
  sellBalanceAtPost?: boolean;
  /**
   * Whether the ledger escrow is offered: only with the custody switch on (`index.ts`, `LEDGER_CUSTODY_LAYER`). Off,
   * INTAFACED holds no customer coins, so a take with the ledger escrow refuses `p2p.ledger_escrow_off` before anything
   * is locked, and the contract escrow is the escrow. Unset: offered, as before (tests built without it).
   */
  ledgerEscrow?: boolean;
  /** P-ads-merchant-05. Compliance's content rules for an ad's terms. Absent: no list is published, the filter is off. */
  adContentRules?: AdContentRules;
  /**
   * P-ads-merchant-12. Compliance's posting thresholds per fiat (`posting-eligibility.ts`), or omitted for a service
   * built without them (tests). `index.ts` always passes them, where a fiat with nothing published refuses every post
   * in it `p2p.config_unset`.
   */
  postingThresholds?: PostingThresholds;
  /**
   * P-ads-merchant-04. The most payment methods one ad may list (`P2P_AD_MAX_METHODS`), or null when the owner left it
   * blank, which refuses every post `p2p.config_unset`. Omitted is a service built without it (tests): no cap is checked.
   */
  adMaxMethods?: number | null;
  /**
   * P-ads-merchant-03. How far an ad's price may sit from its pair's reference, in basis points (`P2P_PRICE_MAX_DEVIATION_BPS`),
   * or null when the owner left it blank: no band, so no ad is hidden by it. Omitted is the same (tests).
   */
  priceMaxDeviationBps?: number | null;
  /**
   * Whether the ad's maker may be the other side of a new order (svc-identity's account status). `index.ts`
   * always passes it, where no IDENTITY_URL refuses every take `p2p.counterparty_unverifiable`; omitted is a service
   * built without it (tests).
   */
  counterpartyState?: CounterpartyStatePort;
}

/**
 * ONE PIECE OF EVIDENCE, AND WHO PUT IT THERE.
 *
 * Stored as an envelope rather than the bare item, for two reasons that are the
 * same reason twice:
 *
 *   · the record of a dispute has to say who said what, or a moderator ruling
 *     on it is ruling on an anonymous pile;
 *   · `disputes.get` shows a party their OWN submissions and nobody else's,
 *     which is not expressible without attribution on each entry.
 *
 * `seq` is assigned under the dispute's row lock and is dense from 1, so a gap
 * is visible. Nothing here is ever rewritten — the database refuses
 * (`p2p_disputes_evidence_append_only_trg`).
 */
export interface EvidenceEntry {
  readonly seq: number;
  /** `null` only for rows written before evidence was attributed. Never guessed. */
  readonly submittedBy: string | null;
  readonly submittedAt: Date | null;
  readonly item: unknown;
}

/** Caps, enforced here AND by the column's CHECK constraints. */
export const MAX_EVIDENCE_ENTRIES = 200;
export const MAX_EVIDENCE_ITEM_BYTES = 8_192;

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
  /** Maker verification tier at create. Null when it was never stored. */
  makerTier: string | null;
  /** P-disputes-security-09: the seller consented at post to methods whose money arrives within a settlement window. */
  acceptsNonInstant: boolean;
  /** P-trade-orders-15: seconds the seller has to release once paid, before a dispute opens; null is the published clock. */
  releaseWindowSeconds?: number | null;
  /** P-ads-merchant-04: what a taker must have to take this ad, or null when it asks nothing more. Fixed at post. */
  takerRequirements: TakerRequirements | null;
  /** P-ads-merchant-04: the advertiser's greeting to a taker, screened like the terms; '' when the ad has none. */
  autoReply: string;
  /** P-ads-merchant-07: `public` ads are on the board; `private` ones only reach their maker or a share link. */
  visibility: OfferVisibility;
  status: 'active' | 'paused' | 'closed';
  /** P-ads-merchant-18: why the service paused it (`method_removed`); null when it is not paused or the maker paused it. */
  pauseReason: OfferPauseReason | null;
  /** P-ads-merchant-06: why it is closed (`by_you`, `sold_out`); null when it is not closed or was closed before reasons. */
  closeReason: OfferCloseReason | null;
  /** P-ads-merchant-06: when it came into its present status. */
  statusSince: Date;
  /** P-ads-merchant-06: the closed ad this one relisted, or null. */
  relistedFrom: string | null;
  /** P-ads-merchant-06: on My Ads' closed list only, the ad this closed one was relisted as, or null. */
  relistedAs?: string | null;
  createdAt: Date;
}

export type OfferPauseReason = 'method_removed' | 'price_out_of_range';
export type OfferVisibility = 'public' | 'private';

/** P-ads-merchant-07: one share link as its maker sees it. The token itself is shown once, when it is made. */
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

/** P-ads-merchant-07: a share token is stored only as this hash. */
export function shareTokenHash(token: string): string {
  return createHash('sha256').update(`p2p.offer.share:${token}`).digest('hex');
}

/**
 * P-ads-merchant-06: the id of the ad that relists closed ad `offerId`, the same every time (a UUID made from a SHA-256 of
 * the closed id), so a relist retried after a lost reply finds the ad it already posted.
 */
export function relistedOfferId(offerId: string): string {
  const hex = createHash('sha256').update(`p2p.offer.relist:${offerId.toLowerCase()}`).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export type OfferCloseReason = 'by_you' | 'sold_out';

/** P-ads-merchant-06: a person's ad edits today against the owner's daily cap. */
export interface OfferEditQuota {
  limit: number;
  used: number;
  remaining: number;
  /** The next UTC midnight, when the count starts again. */
  resetsAt: Date;
}

/** One active sell ad that lists the payment method being removed (P-ads-merchant-18, J-p2p-04 #4). */
export interface MethodRemovalAd {
  offerId: string;
  asset: string;
  fiatCurrency: string;
  /** True when this method is the ad's last payable one: removing it takes the ad off the board, so it pauses. */
  pauses: boolean;
}

/** What removing one payment instrument does to the maker's ads. `ads` is empty when another destination keeps the method payable. */
export interface MethodRemovalImpact {
  instrumentId: string;
  methodId: string;
  fiatCurrency: string;
  ads: MethodRemovalAd[];
}

/** P-ads-merchant-19: a case opened by a party's report of a sensitive remark in an order's payment note. */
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

/** A remark-case notice the sweep could not hand over, with the reason. */
export interface RemarkCaseSweepFailure {
  readonly caseId: string;
  readonly code: string | null;
  readonly error: string;
}

/** P-trade-orders-15: an ad's own release window is at least this long, the published release clock's own floor. */
export const RELEASE_WINDOW_MIN_SECONDS = 60;

/** P-ads-merchant-22: how many follower notices a post hands over itself; the sweep takes any more. */
const FOLLOWER_FAST_PATH = 100;

/** One followed-trader notice the sweep could not hand to the bus. */
export interface FollowerNoticeSweepFailure {
  readonly offerId: string;
  readonly followerId: string;
  readonly code: string | null;
  readonly error: string;
}

/** One removal notice the sweep could not hand to the bus. */
export interface OfferPauseSweepFailure {
  readonly instrumentId: string;
  readonly code: string | null;
  readonly error: string;
}

export interface TradeRecord {
  id: string;
  offerId: string;
  /** P-ads-merchant-07: taken through a share link (written once at take). */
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
  /** Present once a thread is allocated — at take never, at dispute open always. */
  chatThreadId: string | null;
  deadlines: Deadlines;
  deadlineAt: Date | null;
  createdAt: Date;
  escrowedAt: Date | null;
  fiatSentAt: Date | null;
  resolvedAt: Date | null;
  settledAt: Date | null;
  /** The ad's terms text copied at take; later ad edits never change it. Null on orders placed before 0015. */
  termsSnapshot: string | null;
  /** P-disputes-security-09: the method's profile in the market the buyer pays into, copied at take. */
  settlement: MethodSettlement;
  /** P-ads-merchant-19: the cash-in-person release window copied at take, or null on a transfer method. */
  cashReleaseSeconds?: number | null;
  /** P-trade-orders-15: the ad's own release window copied at take, or null when the ad kept the published clock. */
  releaseWindowSeconds?: number | null;
  /** RC-p2p-02: who holds the coins, chosen at take and fixed after. */
  escrowKind: EscrowKind;
  /** The contract deal's terms and, once attached, the deal; null on a ledger order. */
  contract: ContractEscrow | null;
}

/** RC-p2p-02: `ledger` (svc-ledger holds the coins) or `contract` (the SovereignEscrow contract does; no ledger entry). */
export type EscrowKind = 'ledger' | 'contract';

/** The terms a contract deal must carry, fixed at take (the chain, the token, base units, the buyer's wallet, the window). */
export interface ContractEscrowTerms {
  chainId: number;
  token: string;
  /** Base units of `token`, a decimal string. */
  units: string;
  buyerWallet: string;
  disputeWindowSeconds: number;
}

export interface ContractEscrow extends ContractEscrowTerms {
  /** The opened deal, once the seller attached it; null before. */
  dealId: string | null;
  sellerWallet: string | null;
}

/** The deal as svc-protocol reads it from the chain (contracts `ProtocolEscrowDeal`), the fields this service checks. */
export interface ContractDealRead {
  dealId: string;
  chainId: number;
  seller: string;
  buyer: string;
  token: string;
  amount: string;
  arbiter: string | null;
  disputeWindowSeconds: number;
  disputeDeadline: number | null;
  timeout: 'refund_seller' | 'release_buyer';
  state: 'open' | 'locked' | 'disputed' | 'released' | 'refunded';
}

export interface DisputeRecord {
  id: string;
  tradeId: string;
  openedBy: string;
  /**
   * `party` — a natural person called `disputes.open`.
   * `timeout` — the fiat_sent clock opened it; `openedBy` is the party of
   * interest (buyer who marked fiat sent), not a filing attribution.
   */
  openedVia: 'party' | 'timeout';
  reason: string;
  /** Null only on rows opened before 0007. New opens always persist one. */
  chatThreadId: string | null;
  evidence: readonly EvidenceEntry[];
  moderatorId: string | null;
  resolution: 'release' | 'refund' | null;
  resolutionNotes: string | null;
  status: 'open' | 'resolved';
  deadlineAt: Date;
  openedAt: Date;
  resolvedAt: Date | null;
  /** Non-null iff this row has actually been served to a moderator. */
  lastSeenByModeratorAt: Date | null;
  moderatorViews: number;
  escalatedAt: Date | null;
  escalations: number;
  /** Moderator who escalated by hand. Null when only the timeout sweep has re-armed. */
  escalatedBy: string | null;
  escalationReason: string | null;
  /** Null while open. false = single moderator. true = approval consumed with the ruling. */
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
  // numeric in the table, so a string on the wire.
  fee_bps: z.string(),
  status: z.enum(TRADE_STATUSES),
  resolution: z.enum(TRADE_RESOLUTIONS).nullable(),
  resolution_reason: z.string().nullable(),
  chat_thread_id: z.string().nullable(),
  // jsonb; `toTrade` narrows it to `Deadlines` as it always has.
  deadlines: z.unknown(),
  deadline_at: z.date().nullable(),
  created_at: z.date(),
  escrowed_at: z.date().nullable(),
  fiat_sent_at: z.date().nullable(),
  resolved_at: z.date().nullable(),
  settled_at: z.date().nullable(),
  // Added by 0015; a database still before it (the upgrade test in immutable-terms.test.ts) has no such column.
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
  contract_dispute_window_seconds: z.number().nullable().optional(),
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
  // jsonb with no shape check in the table; every reader narrows with `Array.isArray`.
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
  // jsonb; `normaliseEvidence` reads it.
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

/**
 * WHY ONE TRADE THE SWEEP TOUCHED DID NOT MOVE.
 *
 * The sweeps deliberately keep going when one trade fails — one bad trade must
 * not stop the next from settling — and the price of that must not be a bare
 * `catch { failed++ }`: a counter, and the reason discarded. That is how the
 * escrow guard's refusal ("a disputed escrow terminates only on a human
 * ruling") reached a `catch`, was thrown away, and surfaced as an assertion
 * failure in another branch's test run that named nothing at all.
 *
 * The message is carried, not the Error: the caller logs this, and an Error
 * dragged into a log line brings a stack that says where the sweep is rather
 * than what refused.
 */
export interface SweepFailure {
  readonly tradeId: string;
  readonly status: TradeStatus;
  /** The service's own code where there is one — `p2p.escrow_missing`, etc. */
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

/** Who authorised a terminal decision. Goes on the event and into the trace. */
type Actor = 'seller' | 'buyer' | 'moderator' | 'timeout';

/** The coin amount a fiat amount buys at `price`, rounded down to the ledger's precision: never more fiat than asked. */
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
  /** Milliseconds left by the database clock when read, so a client can count down without trusting its own clock. */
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

/** The same request as the row it names: one taker, ad, method and size (coin or fiat, as asked). */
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

/**
 * The locked quote a take names, if it still holds: the caller's, for this ad, method and amount, inside its window.
 * Null when this take already placed its trade, so a retry reaches that trade rather than a refusal saying nothing was
 * placed. Read inside the reservation transaction, before pricing: a floating ad is placed at the quoted price.
 */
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

/** The ad's own price and the fee are what the quote saw, and the take prices at the quoted price. */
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

/** A `p2p.completion_appeals` row, the shape `toAppeal` reads. */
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

/** The order's amount report, read with `db` (the order's transaction, or the pool). */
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

/**
 * THE CLOCK. Postgres', never this process'.
 *
 * `settled_at` is stamped by the database (`SET settled_at = now()`), and the
 * two properties this service exists to guarantee both compare against it:
 * "decide, then post" means `resolved_at <= settled_at`, and
 * `sweepSettlements()` orders the decisions it has to re-drive by `resolved_at`.
 * Reading `new Date()` for one side of those comparisons and `now()` for the
 * other put an unbounded skew term into an ordering that value depends on — a
 * Node clock a few milliseconds ahead of the server's is enough to record a
 * decision as having happened AFTER the movement it authorised, which is an
 * audit trail that contradicts itself.
 *
 * It also does not survive a second replica. Two svc-p2p processes each stamp
 * `resolved_at` from their own hardware, so the sweeper's FIFO becomes an
 * ordering over two clocks that were never synchronised. Postgres is the one
 * clock every replica already shares, so every instant on the row comes from
 * here — not just the two the test happens to compare.
 *
 * `now()` is the TRANSACTION timestamp, not the statement timestamp, and that
 * is deliberate:
 *
 *   · Within one transaction it is a constant, so `resolveDispute` stamps the
 *     trade's `resolved_at` and the dispute's `resolved_at` with the identical
 *     instant. One ruling happened at one moment; two rows disagreeing about
 *     when a moderator decided would be the audit-trail hole all over again.
 *   · Across transactions it still gives strict ordering where we need it.
 *     `settled_at` is written by a LATER, separate transaction — the decision
 *     has committed before the ledger post is even attempted — so its
 *     transaction timestamp is strictly greater. `clock_timestamp()` would buy
 *     no extra strictness here and would cost the constant above.
 *
 * The truncation is also in the safe direction: the driver parses Postgres'
 * microseconds down to JS millisecond precision, so a value read here and bound
 * back into a column is always <= the true transaction timestamp, never past it.
 */
async function txNow(tx: Queryable): Promise<Date> {
  const rows = z
    .object({ now: z.date() })
    .array()
    .parse(await tx`SELECT now() AS now`);
  return rows[0]!.now;
}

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
  /** Whether a take may use the ledger escrow (the custody switch on); see the `ledgerEscrow` option. */
  readonly ledgerEscrowOffered: boolean;
  private readonly adContentRules: AdContentRules;
  private readonly postingThresholds: PostingThresholds | undefined;
  private readonly adMaxMethods: number | null | undefined;
  private readonly priceMaxDeviationBps: number | null;
  private readonly counterpartyState: CounterpartyStatePort | undefined;
  private tradingEnabled: boolean;

  /**
   * P-trade-orders-22 (read only): the house take every new order freezes at take, charged once on release and taken off
   * the released amount. Unset refuses `p2p.fee_bps_unset`, as a take does; never a made-up rate.
   */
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

  /**
   * P-ads-merchant-12. The posting checklist for one fiat: what compliance published for it and every check, met or
   * not, with the person's value and the target. Posting in the fiat refuses on the same checks (`postingRefusal`).
   * The fiat is read in capitals, as `createOffer` stores it.
   */
  async postingEligibility(input: {
    userId: string;
    tier: string | undefined;
    fiatCurrency: string;
    /** The jurisdiction gate's verdict on the caller's region, judged by the router; listed last, never re-judged here. */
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

  /** The level from the request, the order history only when a threshold needs it, and the open ads only under a quota. */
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

  /** P-ads-merchant-12: the person's open ads in one fiat market (listed or paused), the count its quota caps. */
  private async openAdsIn(makerId: string, fiatCurrency: string, db: Queryable = this.sql): Promise<number> {
    const [row] = z
      .object({ open: z.coerce.number().int() })
      .array()
      .parse(
        await db`
      SELECT count(*)::int AS open FROM p2p.offers
       WHERE maker_id = ${makerId} AND fiat_currency = ${fiatCurrency} AND status IN ('active', 'paused')`,
      );
    return row?.open ?? 0;
  }

  /**
   * P-ads-merchant-12. A new ad in a fiat needs every posting threshold compliance published for it. A fiat with
   * nothing published refuses `p2p.config_unset` naming it; "none" leaves posting to the jurisdiction gate. Returned,
   * not thrown, so the caller refuses in a fixed order whichever read finishes first.
   */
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

  /**
   * P-ads-merchant-12: the fiat market's open-ads quota, counted inside the create transaction under one lock per maker
   * and fiat, so two posts at the same moment cannot both see one below the quota. The count before the transaction
   * (`postingRefusal`) keeps the refusal order; this one decides.
   */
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

  /** P-ads-merchant-01: the advertiser terms version to accept and the caller's acceptance, or `p2p.config_unset`. */
  advertiserTermsState(userId: string): Promise<AdvertiserTermsState> {
    return this.requireAdvertiserTerms().state(userId);
  }

  /** P-ads-merchant-01: accept exactly the published advertiser terms version. Accepting again returns the first. */
  acceptAdvertiserTerms(userId: string, version: string): Promise<AdvertiserTermsAcceptance> {
    return this.requireAdvertiserTerms().accept(userId, version);
  }

  private requireAdvertiserTerms(): AdvertiserTerms {
    if (!this.advertiserTerms)
      throw new AdvertiserTermsError(`${ADVERTISER_TERMS_SETTING} is not wired, so no ad can be posted`, 'p2p.config_unset');
    return this.advertiserTerms;
  }

  /**
   * P-ads-merchant-01: the caller's free balance of `asset`, as the ledger holds it, which a new sell ad's total may
   * not exceed. The same read the post check makes, so the form and the refusal agree.
   */
  async sellBalance(userId: string, asset: string): Promise<Amount> {
    return (await this.ledger.balance(userAvailable(userId, asset))).amount;
  }

  /**
   * Kill-switch (§14 admin controls).
   *
   * Blocks new offers and new takes only. Settlement, disputes and both sweeps
   * keep running, because a switch that could freeze settlement would be a
   * switch that strands every open escrow — the exact failure this service
   * exists to make impossible.
   */
  setTradingEnabled(enabled: boolean): void {
    this.tradingEnabled = enabled;
  }

  /** Same freeze new block/RFQ quotes and accepts honour. */
  isTradingEnabled(): boolean {
    return this.tradingEnabled;
  }

  /**
   * A published sell lock cannot see when the password, phone, email or
   * authenticator last changed. Refusing the sell is the closed door. An
   * unpublished duration does not pretend the seller is clear.
   */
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
    const [row] = z
      .object({ daily: z.string(), lifetime: z.string() })
      .array()
      .parse(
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

  /**
   * P-trade-orders-03: the taker's ongoing orders against the owner's cap. In a take this runs after
   * `lockInstrumentOwners`, which holds the taker's key until the transaction ends, so one person's takes run one after
   * another and two cannot both take the last place; a quote reads without a lock and the take checks again.
   *
   * The refusal lists the open orders (the first 50) and the soonest deadline still ahead among those that end by
   * themselves: an order not yet paid is cancelled when its window runs out. A paid or disputed order frees its place
   * only when someone acts, so it gives no end time, and with only those open the refusal has none.
   */
  private async assertActiveOrderCap(sql: Queryable, input: { takerId: string; excludeTradeId: string | null }): Promise<void> {
    if (!this.takeLimits) return;
    const cap = this.takeLimits.activeOrderCap;
    if (cap === null) throw new P2pError('The most ongoing orders one person may hold is not set', 'p2p.config_unset');
    const open = z
      .object({ id: z.string(), ends_at: z.date().nullable(), total: z.string() })
      .array()
      .parse(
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

  /**
   * P-trade-orders-15: a sell ad's own release window, or null to keep the published release clock. It may only
   * shorten that clock: below 60 s (the published clock's own floor), above the published clock, or on a buy ad refuses
   * `p2p.release_window_out_of_bounds` with both bounds.
   */
  private adReleaseWindow(seconds: number | undefined, side: 'buy' | 'sell'): number | null {
    if (seconds === undefined) return null;
    const max = this.deadlines.releaseSeconds;
    // The seller releases, so only the seller's own ad may shorten the seller's clock: a buy ad's maker is the buyer.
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

  /**
   * P-trade-orders-05: the buyer's cancels counted over the last `windowHours` (their own cancels and payment windows
   * they let run out), on the database clock, newest first, at most `limit` of them (all of them when `limit` is null),
   * each with when it stops counting.
   * A seller's cancel, an unfinished lock and a moderator's refund are not the buyer's doing.
   */
  private async recentBuyerCancels(sql: Queryable, buyerId: string, limit: number | null, windowHours: number): Promise<{ until: Date }[]> {
    return z
      .object({ until: z.date() })
      .array()
      .parse(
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

  /**
   * P-trade-orders-05: how many of the buyer's cancels count now (within the last `windowHours`), out of how many
   * pause buying, when the earliest of them stops counting, and until when buying is paused (null when it is not). A
   * blank limit refuses `p2p.config_unset`, as a take does.
   */
  async buyerCancelCount(
    buyerId: string,
  ): Promise<{ used: number; cap: number; windowHours: number; nextDropAt: Date | null; restrictedUntil: Date | null }> {
    const cancels = this.takeLimits?.buyerCancels;
    if (!cancels || cancels.limit === null || cancels.windowHours === null) {
      throw new P2pError('How many cancelled orders pause buying is not set', 'p2p.config_unset');
    }
    // Every cancel in the window counts, even past the threshold; buying returns when the newest `limit` of them
    // have left the window, so the pause ends with the `limit`-th newest.
    const recent = await this.recentBuyerCancels(this.sql, buyerId, null, cancels.windowHours);
    return {
      used: recent.length,
      cap: cancels.limit,
      windowHours: cancels.windowHours,
      nextDropAt: recent[recent.length - 1]?.until ?? null,
      restrictedUntil: recent.length >= cancels.limit ? (recent[cancels.limit - 1]?.until ?? null) : null,
    };
  }

  /**
   * P-trade-orders-05: a buyer who cancelled the owner's number of orders within the window (their own cancels and
   * payment windows they let run out) may not buy until the oldest of those leaves it: no take of a sell ad, no new
   * buy ad, and no seller fills their buy ad meanwhile. Selling is not paused. Read on the database clock, under the
   * instrument-owner lock on a take.
   */
  private async assertBuyingNotRestricted(
    sql: Queryable,
    input: { buyerId: string; tradeId: string | null; /** The buyer is the ad's maker, not the person asking. */ asMaker: boolean },
  ): Promise<void> {
    if (!this.takeLimits) return;
    const { limit, windowHours } = this.takeLimits.buyerCancels;
    if (limit === null || windowHours === null) {
      throw new P2pError('How many cancelled orders pause buying is not set', 'p2p.config_unset');
    }
    const recent = await this.recentBuyerCancels(sql, input.buyerId, limit, windowHours);
    if (recent.length < limit) return;
    // A retry of a take that already placed its trade is that trade (`p2p.trade_exists` below), never "paused,
    // nothing placed" because of cancels made since.
    if (input.tradeId && (await sql`SELECT 1 FROM p2p.p2p_trades WHERE id = ${input.tradeId}`).length > 0) return;
    // A seller taking a paused buyer's ad is told only that the ad takes no orders: the pause is the buyer's own.
    if (input.asMaker) throw new P2pError('This offer is not taking orders', 'p2p.offer_not_active');
    // The latest `limit` cancels are all inside the window; buying returns when the oldest of them leaves it.
    throw new P2pError(`You cancelled ${limit} orders within ${windowHours} hours, so buying is paused`, 'p2p.buying_restricted', {
      until: recent[limit - 1]!.until.toISOString(),
      cap: String(limit),
      windowHours: String(windowHours),
    });
  }

  /**
   * P-trade-orders-03: an ad may still list a method the operator has since retired everywhere. The take refuses by
   * name with the operator's reason; a retirement has no end time. A method merely without the seller's destination
   * keeps the uniform take refusal, which says nothing about anyone's accounts.
   */
  private async assertMethodNotRetired(method: string): Promise<void> {
    const retired = await this.instruments.retiredMethod?.(method);
    if (!retired) return;
    throw new P2pError(`The payment method ${method} is retired: ${retired.reason}`, 'p2p.method_delisted', {
      until: null,
      reason: retired.reason,
    });
  }

  /**
   * P-disputes-security-09: a sell ad that lists a method whose money arrives within a settlement window needs the
   * seller's consent at post (and on an edit that lists one), so no seller is surprised by a slow payment. "Non-instant"
   * is the catalogue's word (any market), never the seller's own market: the same rule refuses a take, and a refusal that
   * depended on where the seller is paid would tell any taker that.
   */
  private async assertNonInstantConsent(input: { methods: readonly unknown[]; consented: boolean }): Promise<void> {
    if (input.consented || !this.instruments.boardSettlements) return;
    const ids = input.methods.map(methodIdFromOfferEntry).filter((id): id is string => id !== null);
    const slow = await this.instruments.boardSettlements(ids);
    if (slow.size === 0) return;
    throw new P2pError('The seller has not accepted non-instant payment methods on this ad', 'p2p.non_instant_not_accepted');
  }

  /**
   * P-ads-merchant-19: cash in person has a locked price, so a floating ad may not list a method any market calls cash.
   * Checked at post, on an edit that changes the methods, and again at take (the operator may make a method cash later).
   */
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

  /** P-trade-orders-03: the order's fiat amount against the owner's bounds for this asset and fiat pair. */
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
      /** The figures are the buyer's own: they go out only when the caller is the buyer. */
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

  /**
   * The figures a person needs to act on a verification-level refusal: the bound they crossed, what is left, and
   * when the daily allowance starts again (the next UTC day, the same boundary `buyerFiatUsed` counts by). The
   * lifetime and per-order bounds have no end time; a higher verification level is the way past them.
   */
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
    const [row] = z
      .object({ until: z.date() })
      .array()
      .parse(
        await sql`
      SELECT (date_trunc('day', timezone('UTC', now())) + interval '1 day') AT TIME ZONE 'UTC' AS until
    `,
      );
    return { until: row ? row.until.toISOString() : null, remaining: formatAmount(remaining(caps.dailyMax, used.daily)), currency };
  }

  /**
   * The taker's signed-in tier counts only when the taker is the buyer.
   * On a buy ad the maker is the buyer, so the tier stored at create is the cap.
   * A row that never stored one is `undefined`, which a published table refuses.
   */
  private buyerLimitTier(input: {
    takerId: string;
    buyerId: string;
    takerTier: string | undefined;
    makerTier: string | null;
  }): string | undefined {
    if (input.takerId === input.buyerId) return input.takerTier;
    return input.makerTier ?? undefined;
  }

  // ── Offers (§6.2) ──────────────────────────────────────────────────────────

  /**
   * P-ads-merchant-01. What a new ad needs from its maker that the offer itself cannot show: the published advertiser
   * terms accepted (and, from the form, the version it showed), and for a sell ad a free balance of the coin that
   * covers the total, (P-ads-merchant-12) the posting thresholds for the ad's fiat, and (P-ads-merchant-03) for a
   * floating ad a reference price to resolve against, or `p2p.reference_price_unavailable`. The balance check is advisory,
   * at post only: nothing is reserved, the escrow locks per order at take. A retry of a create that already published
   * (same key, or with no key the same offer id) skips every check, so a
   * lost reply always returns the ad; the transaction below then answers it as a replay.
   */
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
      /** P-ads-merchant-03: a floating ad, whose pair (the posting fiat) needs a reference price to resolve against. */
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
      const published = z
        .object({ subject_id: z.string().nullable() })
        .array()
        .parse(
          await this.sql`
        SELECT subject_id FROM p2p.write_keys
         WHERE actor_id = ${makerId} AND scope = 'offer.create' AND idempotency_key = ${retry.idempotencyKey}`,
        );
      if (published[0]?.subject_id) return;
    } else if (retry.offerId) {
      const published = z
        .object({ id: z.string() })
        .array()
        .parse(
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

  /** P-ads-merchant-04: the owner's cap on how many payment methods one ad lists; blank refuses every post. */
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

  /**
   * P-ads-merchant-04: a taker below one of the ad's counterparty requirements is refused, before anything is reserved,
   * with the check, their value (absent when they have none yet) and what the ad needs.
   */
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

  /**
   * P-ads-merchant-05. An ad's terms are screened against compliance's content rules (`ad-content-rules.ts`). The
   * refusal names the rule class (in `limit.ruleClass`) and never the matched phrase.
   */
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

  /**
   * P-ads-merchant-02. A buy ad's per-order range must fit the maker's verification level, the cap every take of it
   * meets (`buyAdRangeRefusal`). The refusal carries the level's per-order band, so the form can say what fits.
   */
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
    /** Client-chosen key. A retry with the same key and the same body returns the first offer. */
    idempotencyKey?: string;
    /** Signed-in maker tier at create. Anything else is stored as never-set. */
    makerTier?: string;
    /** P-disputes-security-09: the seller's consent to non-instant methods. Absent is no consent. */
    acceptsNonInstant?: boolean;
    /** P-ads-merchant-01: the advertiser terms version the form showed, which must be the published one. */
    advertiserTermsVersion?: string;
    /** P-ads-merchant-06: the closed ad this post relists (`relistOffer` only). */
    relistedFrom?: string;
    /** P-ads-merchant-07: who may see the ad from its first moment; absent is public. `relistOffer` keeps the closed ad's. */
    visibility?: OfferVisibility;
    /** P-trade-orders-15: the ad's own release window; absent keeps the published release clock. */
    releaseWindowSeconds?: number;
    /** P-ads-merchant-04: what a taker must have; absent or empty asks nothing more. */
    takerRequirements?: TakerRequirements;
    /** P-ads-merchant-04: the advertiser's greeting to a taker; absent is none. */
    autoReply?: string;
  }): Promise<OfferRecord> {
    this.assertTradingEnabled();
    this.assertSellNotLocked(input.side === 'sell');
    // A paused buyer posts no buy ad either (P-trade-orders-05).
    if (input.side === 'buy') await this.assertBuyingNotRestricted(this.sql, { buyerId: input.makerId, tradeId: null, asMaker: false });

    const fiatCurrency = input.fiatCurrency.toUpperCase();
    if (!isSupportedFiat(fiatCurrency)) {
      // §6.2: 100+ fiat currencies are config, not code. The registry in
      // packages/config decides what we serve; this service never has a list.
      throw new PricingError(`Fiat currency "${fiatCurrency}" is not enabled`, 'p2p.unsupported_fiat');
    }

    // AN OFFER MUST DECLARE HOW IT CAN BE PAID.
    //
    // `methodAllowed` treats an offer with no declared methods as accepting
    // ANYTHING, which looks like a reasonable "the terms text is the contract"
    // default. It is not reasonable next to the take refusal: on an offer that
    // declares nothing, the ONLY thing that can refuse a take is the seller's
    // instrument set, so every method id a caller cares to try is answered
    // cleanly. That is the take oracle again, in its sharpest form — an offer
    // whose maker never chose to publish anything becomes a per-method probe of
    // its own seller.
    //
    // Refused at creation, for NEW offers only. Existing ones keep working and
    // refuse at take, honestly — breaking live offers to close a hole would
    // cost makers real liquidity for a fix they did not ask for.
    if (!Array.isArray(input.methods) || input.methods.length === 0) {
      throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodsRequired), 'p2p.offer_methods_required');
    }
    this.assertMethodsWithinCap(input.methods);
    const takerRequirements = takerRequirementsOf(input.takerRequirements);
    const autoReply = input.autoReply?.trim() ?? '';

    /**
     * AN EMPTY REGISTRY IS NOT A PAYABLE RAIL.
     *
     * `offer_method_no_destination` says "this method exists; go register a
     * destination." That is the wrong sentence when no operator has registered
     * a schema: it makes an invented string look like a live rail the seller
     * merely forgot to fill in. Buy offers used to skip every method check, so
     * the public board could advertise whatever the maker typed. Both sides
     * now require an enabled operator schema first. Destinations stay the
     * second gate, and only for sell.
     */
    const registered = await this.instruments.enabledMethodKeys();
    if (missingSellDestinations(input.methods, registered).length > 0) {
      throw new InstrumentError(resolveP2pCopy(P2P_COPY.methodUnknown), 'p2p.instrument_method_unknown');
    }

    /**
     * SELL OFFERS ONLY LIST METHODS THE MAKER CAN BE PAID ON.
     *
     * A sell maker is the seller. Advertising a method with no active destination
     * turns every take attempt into a confirm/deny of "do they hold details for
     * this rail" — the residual left after take refusals became uniform. Buy
     * offers skip this: the seller is the taker, unknown at post time.
     */
    await this.assertFloatingAllowed({ priceType: input.priceType, methods: input.methods });
    if (input.side === 'sell') {
      const live = await this.instruments.liveMethodKeys(input.makerId, fiatCurrency);
      const missing = missingSellDestinations(input.methods, live);
      if (missing.length > 0) {
        throw new PricingError(resolveP2pCopy(P2P_COPY.offerMethodNoDestination), 'p2p.offer_method_no_destination');
      }
      await this.assertNonInstantConsent({ methods: input.methods, consented: input.acceptsNonInstant === true });
    }

    /**
     * OFFER CEILING BY MERCHANT STANDING (TRK-p2p.merchants Stage 2).
     *
     * An offer is a promise to complete a trade of that size, and an account
     * with no record promising a very large one is the shape of most exit
     * scams. The merchant programme is the record that justifies a bigger
     * promise, so the badge and the ceiling are one control seen from two sides.
     *
     * CREATE always. Standing is read on every create (or treated as not-in-
     * programme when no reader is wired) so a non-approved maker never inherits
     * the merchant slot. Missing reader + armed policy still applies the
     * standard band — skipping the check would let every size through.
     * An edit checks the same ceiling when the maker sends a new maxAmt,
     * whether or not the size goes up. An edit that does not send maxAmt
     * leaves the existing promise alone.
     */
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
      // Only a consenting create adds a part, so every other create keeps the hash it had before consent existed.
      ...(input.acceptsNonInstant === true ? ['non-instant'] : []),
      // Likewise only an ad with its own release window adds one.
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
          // P-ads-merchant-18: the destinations checked above are checked again under the maker's instrument key, so a
          // removal at the same moment either sees this ad (and pauses it) or this post sees the method gone.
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
          // P-ads-merchant-22: the notices owed to this trader's followers, from the same commit as the ad.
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
    // The followers' notices are owed from the commit above. Handing them to the bus here is the fast path; if this
    // process dies first, or the bus is down, the sweep hands them over on its next tick.
    try {
      await this.handOverFollowerNotices(offer.id);
    } catch (err) {
      recordSwallowed('p2p.trader_posted.publish', err);
    }

    return offer;
  }

  /**
   * P-ads-merchant-22: one outbox row per person who follows the maker of a newly posted public ad, written in the ad's
   * own transaction. A private ad, a pair where either side blocked the other, and a trader past the owner's daily
   * figure write none; a blank figure writes none. An ad is posted once and an edit never comes here, so a follower is
   * told once per ad. Returns how many followers are owed a notice.
   */
  private async writeFollowerNotices(tx: Queryable, row: OfferRow): Promise<number> {
    const perDay = this.followerNoticesPerDay;
    if (perDay === undefined || !Number.isInteger(perDay) || perDay < 1) return 0;
    if ((row.visibility ?? 'public') !== 'public') return 0;
    // One trader's posts count against the daily figure one at a time, so posts at the same moment cannot pass it together.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`p2p.follower_notices:${row.maker_id}`}, 0))`;
    const today = z
      .object({ n: z.number() })
      .array()
      .parse(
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

  /**
   * The fast path after a post: hands over at most FOLLOWER_FAST_PATH notices for one ad, so posting stays quick however
   * many people follow the trader; the sweep hands over the rest. The bus and svc-notify dedupe on the pair.
   */
  private async handOverFollowerNotices(offerId: string): Promise<number> {
    const owed = z
      .object({ follower_id: z.string(), posted_at: z.date() })
      .array()
      .parse(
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

  /**
   * One notice, checked again at hand-over: if the pair has blocked each other since, or the ad is no longer up and
   * public, it is dropped (stamped, never sent). Otherwise it goes to the bus, then is stamped as handed. Answers whether
   * it was sent.
   */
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

  /** Hand over every followed-trader notice still owed, oldest first; each ad is read once per sweep. */
  async sweepFollowerNotices(limit?: number): Promise<{
    sent: number;
    /** Each notice this pass handed to the bus, by its ad and follower. */
    handed: { offerId: string; followerId: string }[];
    failures: FollowerNoticeSweepFailure[];
  }> {
    const lim = assertSweepSettlementsLimit(limit);
    const owed = z
      .object({ offer_id: z.string(), follower_id: z.string(), posted_at: z.date() })
      .array()
      .parse(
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
    // P-ads-merchant-07: a private ad reaches only its maker, or whoever holds a live share link to it.
    await this.assertOfferAccess(this.sql, offer, viewerId ?? null, shareToken);
    if (viewerId && viewerId !== offer.makerId && (await eitherBlocked(this.sql, offer.makerId, viewerId))) {
      throw new P2pError('p2p.blocked', 'p2p.blocked');
    }
    const [projected] = await this.projectBoardMethods([offer]);
    // The maker still reads their own ad when no method on it is payable (P-ads-merchant-18: an ad paused because its last
    // method was removed stays visible to its maker, with the reason, so it can be resumed). Projected otherwise, so the
    // edit form never offers a method with no destination back.
    if (!projected && viewerId && viewerId === offer.makerId) return offer;
    // Zero payable methods is not on the public board — same answer as missing,
    // so get-by-id cannot confirm "listed rails, no destination / no schema".
    if (!projected) throw new P2pError(`Offer ${offerId} not found`, 'p2p.offer_not_found');
    return projected;
  }

  /**
   * The maker's own ads in one status, the latest to enter it first, as stored. The board lists active ads only; this is
   * how a maker finds the ads that are paused (by hand, or because the last payment method went) to resume them, and the
   * closed ones, each with why and with the ad it was relisted as, if any (P-ads-merchant-06).
   */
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

  /**
   * P-ads-merchant-06: the person's ad edits today against the owner's daily cap, and when the count starts again (the
   * next UTC midnight). A blank cap refuses `p2p.config_unset`, and so does a service built without one (tests), whose
   * edits are not counted.
   */
  async offerEditQuota(makerId: string, db: Queryable = this.sql): Promise<OfferEditQuota> {
    const limit = this.offerEditsPerDay;
    if (limit === null || limit === undefined) {
      throw new P2pError('P2P_OFFER_EDITS_PER_DAY is not published; ads cannot be edited', 'p2p.config_unset');
    }
    const [row] = z
      .object({ used: z.number(), resets_at: z.date() })
      .array()
      .parse(
        await db`
      SELECT (SELECT count(*)::int FROM p2p.offer_edits
               WHERE maker_id = ${makerId} AND edit_day = (now() AT TIME ZONE 'UTC')::date) AS used,
             (((now() AT TIME ZONE 'UTC')::date + 1)::timestamp AT TIME ZONE 'UTC') AS resets_at
    `,
      );
    const used = row?.used ?? 0;
    return { limit, used, remaining: Math.max(0, limit - used), resetsAt: row!.resets_at };
  }

  /**
   * P-ads-merchant-06: counts one accepted edit against the person's daily cap, inside the edit's transaction. The
   * person's edits run one after another under a transaction lock on their id, so two cannot both take the last one.
   * The row is keyed by the edit's own key, so the edit's retry (a replay, answered before this) never counts twice.
   */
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

  /**
   * P-ads-merchant-06: an ad whose remaining amount is under its per-order minimum, with no order on it still open, can
   * never be taken again, so it closes as sold out. Run inside the write that left it so (a release, an edit), under the
   * ad's row lock, so it closes once and a take waiting on the lock reads it closed.
   */
  private async closeIfSoldOut(tx: Queryable, offerId: string, locked = false): Promise<OfferRow | null> {
    // The row lock comes first, so the open-order check below reads after any take that held it has committed.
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

  /**
   * P-ads-merchant-06: relist a closed ad. A closed ad never reopens (its orders keep the terms they were taken on), so
   * relisting posts a new ad from it, with a fresh create time, through every check a new ad passes (`createOffer`):
   * advertiser terms, posting thresholds, level limits, content rules, free balance, payable methods. One relist per
   * closed ad: the new ad's id and key come from the closed ad's id, so a retry, a second press or a race is the same
   * relist, and asking again later returns that ad.
   */
  async relistOffer(input: { offerId: string; makerId: string; makerTier?: string }): Promise<OfferRecord> {
    const newOfferId = relistedOfferId(input.offerId);
    const closed = await this.loadOfferRaw(input.offerId);
    if (closed.makerId !== input.makerId) throw new P2pError('Only the maker can relist an offer', 'p2p.not_a_party');
    if (closed.status !== 'closed') {
      throw new P2pError(`Offer ${closed.id} is ${closed.status}; only a closed ad is relisted`, 'p2p.offer_not_active');
    }
    // Relisted already: that ad is the answer, whatever it has done since (an ad is relisted once).
    const [already] = z
      .object({ id: z.string() })
      .array()
      .parse(
        await this.sql`
      SELECT id FROM p2p.offers WHERE relisted_from = ${closed.id}
    `,
      );
    if (already) return this.loadOfferRaw(already.id);
    // Anyone can work out the derived id and post an ad under it first. If it is taken by an ad that is not this relist,
    // use a fresh id; the key `relist:<closedId>` and the one-relist index keep the relist single either way.
    const [taken] = z
      .object({ id: z.string() })
      .array()
      .parse(await this.sql`SELECT id FROM p2p.offers WHERE id = ${newOfferId}`);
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
      // Kept, but never longer than today's published clock, so a relist is not refused for a clock the owner shortened.
      ...(closed.releaseWindowSeconds == null
        ? {}
        : { releaseWindowSeconds: Math.min(closed.releaseWindowSeconds, this.deadlines.releaseSeconds) }),
      relistedFrom: closed.id,
      ...(closed.takerRequirements === null ? {} : { takerRequirements: closed.takerRequirements }),
      ...(closed.autoReply === '' ? {} : { autoReply: closed.autoReply }),
      // A private ad relisted stays private: relisting never puts on the board what its maker kept off it.
      visibility: closed.visibility,
    });
  }

  /**
   * The ad's maker is the other side of the order and is not the caller, so the edge's frozen/closed check on
   * the caller never covers them. A frozen, closed or unknown maker refuses `p2p.counterparty_unavailable`, one code
   * for all three; an unanswered check refuses `p2p.counterparty_unverifiable`. Either way nothing is reserved.
   */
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

  /**
   * P-ads-merchant-08: an ad whose maker is offline, or on a schedule outside every window, takes no order; it is off
   * the board for the same reason. Refuses `p2p.maker_offline` with when the maker's hours open again (null when
   * offline with no schedule). Orders already open are not touched.
   */
  private async assertMakerPresent(db: Queryable, makerId: string, takerId: string | null): Promise<void> {
    if (takerId !== null && takerId === makerId) return;
    const [row] = z
      .object({ on_board: z.boolean() })
      .array()
      .parse(await db`SELECT p2p.maker_on_board(${makerId}, now()) AS on_board`);
    if (row?.on_board !== false) return;
    const presence = await readPresence(db, makerId);
    throw new P2pError('This ad’s maker is away; it takes orders again in their hours', 'p2p.maker_offline', {
      until: presence.nextChangeAt ? presence.nextChangeAt.toISOString() : null,
    });
  }

  /**
   * P-ads-merchant-07: who may see, quote and take an ad. A public ad is open to all, and its maker always sees their
   * own. A private ad needs a live share link to it (made, not revoked, not past its end). An order taken through a live
   * link is marked shared. A dead or unknown token never stands in the way of an ad the caller may open without one; on
   * a private ad it is refused by why (an unknown token says no more than private).
   */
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
    const [link] = z
      .object({ expired: z.boolean(), revoked_at: z.date().nullable() })
      .array()
      .parse(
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

  /** P-ads-merchant-08: the caller's presence; no row is online. */
  presence(userId: string): Promise<Presence> {
    return readPresence(this.sql, userId);
  }

  /** P-ads-merchant-08: online, offline, or a weekly schedule in the person's time zone (`p2p.schedule_invalid`). */
  setPresence(
    userId: string,
    input: { mode: PresenceMode; timezone?: string | null; windows?: PresenceWindow[] | null },
  ): Promise<Presence> {
    return setPresence(this.sql, userId, input);
  }

  /** P-ads-merchant-08: the caller's open orders that wait on someone, soonest deadline first. */
  todos(userId: string, limit: number): Promise<TodoItem[]> {
    return listTodos(this.sql, userId, limit);
  }

  /** P-ads-merchant-08: pause, resume or remove several of the caller's ads, each answering for itself, once per key. */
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

  /** P-ads-merchant-07: make an ad public (on the board) or private (by its links only). Open orders are unaffected. */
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

  /**
   * P-ads-merchant-07: a new share link to the maker's open ad. The token is random and returned once; only its hash
   * is kept. It lives `seconds` (the owner's longest when not given, never longer). A blank owner lifetime refuses
   * `p2p.config_unset`.
   */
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
    // The same link id again: the token was shown once and is not kept, so a retry cannot give it back.
    if (!row) throw new P2pError('p2p.idempotency_conflict', 'p2p.idempotency_conflict');
    return { ...toShareLink(row), token };
  }

  /** P-ads-merchant-07: the maker's links to one of their ads, newest first, without tokens. */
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

  /** P-ads-merchant-07: withdraw a link at once. Revoking twice is the same revoke. */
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

  /** Maker management / take path — unfiltered methods as stored. */
  private async loadOfferRaw(offerId: string): Promise<OfferRecord> {
    const rows = OfferRow.array().parse(await this.sql`SELECT * FROM p2p.offers WHERE id = ${offerId}`);
    const row = rows[0];
    if (!row) throw new P2pError(`Offer ${offerId} not found`, 'p2p.offer_not_found');
    return toOffer(row);
  }

  /**
   * Board honesty: only methods that are actually payable.
   *
   * Sell offers expose methods with a live destination on an enabled schema.
   * Buy offers cannot advertise a destination (the seller is the taker) but
   * they still must not list a method the operator has never registered —
   * that is how an empty registry looks like a rail. Offers with zero payable
   * methods drop off the board: an empty methods list would re-open the
   * "accept anything" take oracle that create already refuses.
   *
   * Live lookup is cached per (maker, fiat) inside one call so a 50-row board
   * does not issue 50 identical queries for one maker.
   */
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

  /**
   * Close an ad. P-ads-merchant-06: while an order on it is still open (created, escrowed, paid or disputed) closing
   * refuses `p2p.offer_has_open_trades` with how many and which (the first 50); closing never cancels an order. Read
   * under the ad's row lock, which a take holds too, so no take lands between the count and the close.
   */
  async closeOffer(offerId: string, makerId: string): Promise<OfferRecord> {
    const row = await transaction(
      this.sql,
      async (tx) => {
        const [locked] = OfferRow.array().parse(await tx`SELECT * FROM p2p.offers WHERE id = ${offerId} FOR UPDATE`);
        if (!locked) throw new P2pError(`Offer ${offerId} not found`, 'p2p.offer_not_found');
        if (locked.maker_id !== makerId) throw new P2pError('Only the maker can close an offer', 'p2p.not_a_party');
        if (locked.status === 'closed') return locked;
        const open = z
          .object({ id: z.string(), total: z.number() })
          .array()
          .parse(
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

  /**
   * Pause an active offer — hide remaining liquidity without closing.
   *
   * The schema has always carried `paused` as a distinct status (not a flag): a
   * paused offer is invisible on the board and cannot be taken, but open trades
   * against it continue and the maker can resume. Closing withdraws inventory
   * permanently; pausing is the reversible cousin the enum promised and the
   * API never exposed.
   */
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

  /**
   * Resume a paused offer onto the board. Closed stays closed — re-list is a
   * new offer, not a resume of one the maker already withdrew.
   */
  async resumeOffer(offerId: string, makerId: string): Promise<OfferRecord> {
    this.assertTradingEnabled();
    const preview = await this.loadOfferRaw(offerId);
    if (preview.makerId !== makerId) throw new P2pError('Only the maker can resume an offer', 'p2p.not_a_party');
    if (preview.side === 'sell') this.assertSellNotLocked(true);
    // P-ads-merchant-03: a paused floating ad comes back on the board only while a reference prices its pair.
    if (
      preview.status === 'paused' &&
      preview.priceType === 'float' &&
      (await this.referenceOrNull(preview.asset, preview.fiatCurrency)) === null
    ) {
      throw noReference(preview.asset, preview.fiatCurrency, 'resumed');
    }
    if (preview.status === 'paused' && (await this.outsidePriceBand(preview))) throw outOfBand(this.priceMaxDeviationBps);
    // P-ads-merchant-19: nor while it lists a method the operator made cash in person during the pause (a locked price).
    if (preview.status === 'paused') await this.assertFloatingAllowed({ priceType: preview.priceType, methods: preview.methods });
    // P-ads-merchant-18: a paused sell ad comes back only while one of its methods still has a live destination, read under
    // the maker's instrument key so a removal running at the same moment either pauses it after this or is seen here.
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

  // ── Removing a payment method an ad needs (P-ads-merchant-18, J-p2p-04 #4) ──

  /**
   * Which of the maker's active sell ads list this instrument's method, and which of them it is the last payable method
   * for. Read-only: the remove dialog shows it, and the ads marked `pauses` are the ones the person confirms pausing.
   */
  async methodRemovalImpact(instrumentId: string, ownerId: string): Promise<MethodRemovalImpact> {
    return (await this.readRemovalImpact(this.sql, instrumentId, ownerId, false)).impact;
  }

  /**
   * The same refusal `removeMethod` makes, read before the router spends the person's confirmation on a removal that
   * would be refused anyway. `removeMethod` checks again under the maker's key.
   */
  async assertRemovalConfirmed(instrumentId: string, ownerId: string, pauseOfferIds: readonly string[]): Promise<void> {
    const { impact } = await this.readRemovalImpact(this.sql, instrumentId, ownerId, false);
    assertPausesConfirmed(impact, pauseOfferIds);
  }

  /**
   * `impact` lists the active sell ads; `stranded` are the ones the maker paused by hand that lose their last payable
   * method too. They are already off the board, so nothing is asked about them; they take the reason, so the maker reads
   * why resuming needs a method first.
   */
  private async readRemovalImpact(
    db: Queryable,
    instrumentId: string,
    ownerId: string,
    lock: boolean,
  ): Promise<{ impact: MethodRemovalImpact; stranded: string[] }> {
    const [instrument] = z
      .object({ method_id: z.string(), fiat_currency: z.string() })
      .array()
      .parse(
        await db`
      SELECT method_id, fiat_currency FROM p2p.payment_instruments
       WHERE id = ${instrumentId} AND owner_id = ${ownerId} AND status = 'active'
       ${lock ? db`FOR UPDATE` : db``}
    `,
      );
    if (!instrument) {
      throw new InstrumentError(`No payment instrument is available for ${instrumentId}`, 'p2p.instrument_not_found');
    }
    // One active destination per method and currency (`instrument_slot_taken`), so without this one the method is not
    // payable; the ads it leaves with no payable method at all are the ones that pause.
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

  /**
   * Remove a payment instrument (the step-up is the router's, before this). When it is the last payable method of any
   * active sell ad, the removal is refused with `p2p.method_in_use` unless `pauseOfferIds` names every such ad: the ads
   * the person was shown and agreed to pause, so an ad posted since is never paused unseen. Then the instrument goes,
   * those ads pause with reason `method_removed`, and the maker's notice is owed, all in one commit. Under the maker's
   * instrument key, so a post, a take, a resume or a second removal cannot interleave with the read.
   */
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
          const paused = z
            .object({ id: z.string() })
            .array()
            .parse(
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
    // Owed from the commit above; the sweep hands it over if this process dies first or the bus is down.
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

  /** Hand over every removal notice still owed, oldest first. The maker was told on the ad itself either way. */
  async sweepOfferPauses(limit?: number): Promise<{ sent: number; failures: OfferPauseSweepFailure[] }> {
    const lim = assertSweepSettlementsLimit(limit);
    const owed = z
      .object({
        instrument_id: z.string(),
        maker_id: z.string(),
        method_id: z.string(),
        offer_ids: z.array(z.string()),
        removed_at: z.date(),
      })
      .array()
      .parse(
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

  // ── Taking an offer → escrowLock (§6.2) ────────────────────────────────────

  /**
   * Take an offer.
   *
   * Three phases, in this order and no other:
   *
   *   A · Reserve (committed).  Bounds, liquidity and pricing are validated and
   *       the inventory is reserved under a row lock. Nothing has moved yet, so
   *       every rejection here happens **before any lock** — an over-max take,
   *       an under-min take, and the losing side of a concurrent race all fail
   *       with the seller's balance untouched.
   *
   *   B · Lock.  `escrowLock`, keyed `p2p.escrow.lock:<tradeId>`.
   *
   *   C · Advance (committed).  The trade becomes `escrowed`.
   *
   * *If this crashes exactly here, whose funds are stranded?*
   *
   *   · After A, before B — nobody's. Nothing is locked. The trade sits in
   *     `created` with a short deadline and the sweep unwinds it.
   *   · After B, before C — nobody's, but the answer is not obvious, which is
   *     why it is written down. The trade says `created` while the seller's
   *     asset is actually in escrow. The sweep re-calls `escrowLock`; it is
   *     idempotent, returns the original transaction, and the trade is then
   *     known to hold escrow and is refunded. The lock is never *guessed* at,
   *     because a wrong guess in the "it locked" direction pays the seller out
   *     of a different trade's escrow.
   */
  async takeOffer(input: {
    offerId: string;
    takerId: string;
    amount: Amount;
    method: string;
    /**
     * No per-take fee override. Fee is the service default only (`P2P_FEE_BPS` /
     * constructor). Rank discounts (§4.1) are product law not yet wired — when
     * they land, they must change the service fee policy, not a caller field
     * that lets a hostile take set fee to zero.
     */
    tradeId: string;
    /** Signed-in verification tier. Required only once a limit table is published. */
    tier?: string;
    /**
     * P-trade-orders-06: the locked quote this take places. Past its window the take refuses `p2p.quote_expired`;
     * a moved price or fee refuses `p2p.quote_changed`. Both before anything is reserved.
     */
    quoteId?: string;
    /** P-ads-merchant-07: the share link the taker came by. Required for a private ad; marks the order shared. */
    shareToken?: string;
    /**
     * RC-p2p-02: a contract-escrow order. The caller (the router) has already checked the contract is deployed and the
     * asset has a token on its chain; this names that chain and token, the buyer's wallet and the dispute window.
     * Absent: a ledger order, exactly as before.
     */
    contract?: { chainId: number; token: string; decimals: number; buyerWallet: string; disputeWindowSeconds: number };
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
        // A contract order locks nothing here: it waits in `created` for the seller to open and fund the deal from their
        // own wallet (`attachContractDeal`). No ledger recipe is called for it, now or later.
        if (reserved.escrowKind === 'contract') return reserved;

        try {
          return await this.ensureEscrowed(reserved.id);
        } catch (err) {
          // ensureEscrowed throws a funds refusal only after the lock's first and only attempt was refused and the order
          // voided, so both codes below mean nothing is held (the customer app counts them as definite).
          if (err instanceof InsufficientFundsError) {
            // P-trade-orders-06: the taker sells into a buy ad from a balance that falls short; they hear by how much.
            if (reserved.sellerId === input.takerId) throw shortBalance(err, reserved.asset);
            // The maker of a sell ad holds less than it offers: the buyer is told the ad cannot fill, never its figures.
            throw new P2pError('This ad cannot fill this order right now; nothing was held', 'p2p.offer_unfunded');
          }
          throw err;
        }
      },
    );
  }

  /** Phase A — validate, price, reserve inventory, write the `created` row. */
  private async reserveTrade(input: {
    tradeId: string;
    offerId: string;
    takerId: string;
    amount: Amount;
    method: string;
    tier?: string;
    quoteId?: string;
    shareToken?: string;
    contract?: { chainId: number; token: string; decimals: number; buyerWallet: string; disputeWindowSeconds: number };
  }): Promise<TradeRecord> {
    // Read the offer once, unlocked, purely to decide whether a reference price
    // is needed. Fetching a mark price is a network call; holding the offer's
    // row lock across it would serialise every taker behind the slowest feed.
    // Raw load: board projection must not make an unboardable sell look like a
    // missing offer mid-take. Take still refuses with the uniform message when
    // the destination is gone; get/list stay honest for strangers.
    const preview = await this.loadOfferRaw(input.offerId);
    // Before anything is reserved, and outside the transaction (a network call must not hold the offer lock).
    await this.assertCounterpartyMayTrade(preview.makerId, input.takerId);
    if (preview.makerId !== input.takerId) await this.assertTakerMeetsRequirements(preview.takerRequirements, input.takerId, input.tier);
    const referencePrice =
      preview.priceType === 'float' ? ((await this.referencePrices?.price(preview.asset, preview.fiatCurrency)) ?? null) : null;

    /**
     * `duringTake` wraps the transaction, not the other way round.
     *
     * A refused take has to be written to the access log and the row has to
     * survive the abort the refusal causes, so it cannot go on `tx`. It also
     * cannot go on the service's own pool from in here: this transaction is
     * holding a connection, and a second request against the same pool is a
     * queue entry that only clears when this transaction ends — which it cannot
     * do, because it is waiting on that request. Ten of those, on the default
     * pool of ten, and svc-p2p never serves another request; the ten offers
     * stay row-locked too. Neither `statement_timeout` nor the transaction
     * retry can reach it, because no statement is running.
     *
     * So the refusal is queued in memory and written by `duringTake`'s
     * `finally`, once `transaction` has rolled back and given the connection
     * back. Same row, same reason, one connection at a time.
     */
    try {
      return await this.instruments.duringTake((sink) =>
        transaction(
          this.sql,
          async (tx) => {
            // BEFORE ANY ROW LOCK, and before the offer is even read: this take
            // will copy one of these two people's bank details onto the trade,
            // and `eraseFor` is the other writer of that data. Whichever of them
            // arrives second must SEE the first rather than read around it —
            // without this, an erase committing between this transaction's
            // instrument read and its snapshot INSERT left cleartext account
            // details on a trade the person had just been told was clear.
            //
            // Both parties, because either can be the seller depending on the
            // offer's side; sorted inside the helper, so two takes cannot
            // deadlock on each other. `preview.makerId` rather than the locked
            // row's: locks must come before row locks, and `maker_id` is written
            // once and never updated. See `instrument-lock.ts`.
            await lockInstrumentOwners(tx, preview.makerId, input.takerId);

            const rows = OfferRow.array().parse(await tx`SELECT * FROM p2p.offers WHERE id = ${input.offerId} FOR UPDATE`);
            const row = rows[0];
            if (!row) throw new P2pError(`Offer ${input.offerId} not found`, 'p2p.offer_not_found');

            const offer = toOffer(row);
            // P-ads-merchant-07: read under the ad's row lock, so a link revoked before this take is seen revoked.
            const { sharedFrom } = await this.assertOfferAccess(tx, offer, input.takerId, input.shareToken);
            await this.assertMakerPresent(tx, offer.makerId, input.takerId);
            if (offer.status !== 'active') {
              throw new P2pError(`Offer ${offer.id} is ${offer.status} and cannot be taken`, 'p2p.offer_not_active');
            }
            if (offer.makerId === input.takerId) {
              // Self-trading manufactures a completion record, and a flawless P2P
              // record raises limits platform-wide (§6.2 → §4.1).
              throw new P2pError('A maker cannot take their own offer', 'p2p.self_trade');
            }
            // Under the pair lock a block takes too, so the two can never both commit (P-ads-merchant-22).
            await lockContactPair(tx, offer.makerId, input.takerId);
            if (await eitherBlocked(tx, offer.makerId, input.takerId)) {
              throw new P2pError('p2p.blocked', 'p2p.blocked');
            }
            // Computed here rather than after pricing, because the refusal below
            // has to name the seller in the access log.
            const { sellerId, buyerId } = partiesFor(offer.side, offer.makerId, input.takerId);
            this.assertSellNotLocked(input.takerId === sellerId);
            // RC-p2p-02: the contract escrow is the buyer's choice on a sell ad: the buyer names the wallet the deal pays.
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
              // NOT a distinct error any more. "The offer does not accept that
              // method" and "the seller holds no destination for that method" are
              // the same sentence to the caller, deliberately: any difference
              // between them is a bit of information about someone else's bank
              // accounts, handed out for free. See `TAKE_REFUSED_MESSAGE`.
              await this.instruments.refuseTake({ takerId: input.takerId, sellerId, tradeId: input.tradeId, sink });
            }

            // BEFORE ANY LOCK. Both bounds and the remaining liquidity, under the
            // row lock, so two concurrent takers cannot both pass the same check.
            assertWithinBounds(input.amount, { minAmt: offer.minAmt, maxAmt: offer.maxAmt, remainingAmt: offer.remainingAmt });
            await this.assertActiveOrderCap(tx, { takerId: input.takerId, excludeTradeId: input.tradeId });
            await this.assertBuyingNotRestricted(tx, { buyerId, tradeId: input.tradeId, asMaker: input.takerId !== buyerId });

            // P-trade-orders-06: a named quote holds its price. A floating ad is placed at the price it was quoted at,
            // not at the reference read a moment ago; a fixed ad's price must be the one quoted.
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
            // Fee is constructor/`P2P_FEE_BPS` only — never a take-time argument.
            // Unset refuses rather than inventing 30 (or 0).
            const publishedFee = publishedFeeBps(this.feeBps);
            if (held) assertQuoteTerms(held, { offerPrice: offer.price, price: priced.price, feeBps: publishedFee });
            // RC-p2p-02: the contract deal is opened with no fee and no fee recipient, so a contract order records none.
            const feeBps = input.contract ? 0 : publishedFee;
            this.assertPairLimit({ asset: offer.asset, fiatCurrency: offer.fiatCurrency, fiatAmount: priced.fiatAmount });
            // Before inventory moves: a dust take that cannot post a release would
            // lock value into a trade that can never settle.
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

            // RC-p2p-02: the deal's amount in the token's base units. An order finer than the token can hold refuses.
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
              escrow_kind, contract_chain_id, contract_token, contract_units, contract_buyer_wallet,
              contract_dispute_window_seconds
            )
            VALUES (
              ${input.tradeId}, ${offer.id}, ${input.takerId}, ${offer.makerId}, ${sellerId}, ${buyerId},
              ${offer.asset}, ${offer.fiatCurrency},
              ${formatAmount(priced.amount)}::numeric, ${formatAmount(priced.price)}::numeric,
              ${formatAmount(priced.fiatAmount)}::numeric, ${input.method}, ${feeBps},
              'created', ${tx.json(deadlines as never)}, ${deadlineAt}, ${now},
              ${offer.terms}, ${sharedFrom}, ${offer.releaseWindowSeconds ?? null},
              ${input.contract ? 'contract' : 'ledger'}, ${input.contract?.chainId ?? null}, ${input.contract?.token ?? null},
              ${contractUnits}, ${input.contract?.buyerWallet ?? null}, ${input.contract?.disputeWindowSeconds ?? null}
            )
            ON CONFLICT (id) DO NOTHING
            RETURNING *
          `,
            );

            if (!inserted[0]) {
              // A retry of the same take. The inventory was already reserved by the
              // original, so it must not be reserved again — abort the transaction
              // rather than let the decrement above stand.
              throw new P2pError(`Trade ${input.tradeId} already exists`, 'p2p.trade_exists');
            }

            // WHERE THE BUYER WILL SEND THE MONEY, frozen onto the trade in the same
            // transaction that created it. Two things follow from it being here:
            //
            //   · a trade with no destination is not a state that can be committed,
            //     so the buyer is never shown a payment step with nothing in it;
            //   · a seller with no destination is refused BEFORE any lock, with the
            //     rest of phase A. The alternative is escrowing their asset against
            //     a payment nobody can make and letting them find out fifteen
            //     minutes later, via a timeout, that it was knowable up front.
            //
            // The snapshot is taken now and never re-read, which is also what stops
            // a seller swapping the destination once the buyer has started paying.
            // P-disputes-security-09: a sell ad without the seller's consent takes no method the catalogue calls
            // non-instant. Decided before the seller's destination is read, from catalogue facts the board already
            // shows, so the refusal says nothing about where the seller is paid.
            if (offer.side === 'sell' && !offer.acceptsNonInstant && this.instruments.boardSettlements) {
              // On the take's own connection: a second one from the pool could wait behind this transaction.
              const slow = await this.instruments.boardSettlements([input.method], tx);
              if (slow.size > 0) {
                throw new P2pError('This ad does not accept payment methods that are not instant', 'p2p.non_instant_not_accepted');
              }
            }

            // P-ads-merchant-19: the operator may have made a listed method cash in person since the ad was posted.
            await this.assertFloatingAllowed({ priceType: offer.priceType, methods: [input.method], db: tx });

            const attached = await this.instruments.attachToTrade(tx, {
              tradeId: input.tradeId,
              sellerId,
              takerId: input.takerId,
              methodId: input.method,
              fiatCurrency: offer.fiatCurrency,
              sink,
            });

            // The order copies the profile of the market it pays into: its payment deadline and earliest dispute come
            // from it, whatever the operator changes later. The check above already refused a sell ad without consent
            // (the destination's market is one of the catalogue's), so this one only holds if a stub disagrees.
            const settlement = attached.settlement ?? { instant: true };
            // P-ads-merchant-19: an order paid in cash in person keeps the row's release window, whatever changes later.
            const cashRelease = attached.cashReleaseSeconds ?? null;
            if (settlement.instant && cashRelease === null) return toTrade(inserted[0]);
            if (!settlement.instant && offer.side === 'sell' && !offer.acceptsNonInstant) {
              throw new P2pError('This ad does not accept payment methods that are not instant', 'p2p.non_instant_not_accepted');
            }
            const [profiled] = TradeRow.array().parse(
              await tx`
              UPDATE p2p.p2p_trades
                 SET non_instant = ${!settlement.instant},
                     settlement_window_seconds = ${settlement.instant ? null : settlement.windowSeconds},
                     cash_release_seconds = ${cashRelease}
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
      // The uniform take refusal, explained when the method is retired everywhere (a catalogue fact, nothing about
      // anyone's accounts). Asked only here, after the rollback has given the connection back (a pool request from
      // inside the transaction is the queue described above), and only for a refused take: a retry of a take that
      // already placed its trade answers `p2p.trade_exists` before any method check and is never relabelled.
      if (err instanceof InstrumentError && err.code === 'p2p.take_refused' && methodAllowed(preview.methods, input.method)) {
        await this.assertMethodNotRetired(input.method);
      }
      throw err;
    }
  }

  /**
   * Phase B + C — post `escrowLock` and advance the trade to `escrowed`.
   *
   * Idempotent and re-drivable from anywhere: the sweep calls it, a retry calls
   * it, and calling it on an already-escrowed trade is a no-op read.
   */
  private async ensureEscrowed(tradeId: string, voidReason = 'seller.escrow_lock_failed_insufficient_funds'): Promise<TradeRecord> {
    // RC-p2p-02: never a ledger lock for a contract order, whoever calls (a take, a sweep, a retry).
    assertLedgerEscrow(await this.getTrade(tradeId));
    // Commit the possible remote attempt BEFORE dispatch. HTTP abort cannot
    // cancel a request already accepted by the ledger, nor prove it had no effect.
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
      | { kind: 'voided_funds'; trade: TradeRecord; failure: InsufficientFundsError }
      | { kind: 'uncertain'; trade: TradeRecord; failure: P2pError }
      | { kind: 'refresh_needed' } = { kind: 'refresh_needed' };

    for (let pass = 0; pass < 2 && outcome.kind === 'refresh_needed'; pass++) {
      if (pass > 0) {
        const refreshed = await this.refreshEscrowLockAttemptTimestamp(tradeId);
        if (refreshed.kind === 'already_moved') return refreshed.trade;
        attempt = { ...attempt, claimedAtText: refreshed.claimedAtText, priorAttemptedAtText: null };
      }
      // Serialize the post and its outcome on the existing trade row. A delayed
      // definitive failure must not void a different attempt whose lock posted.
      outcome = await transaction(
        this.sql,
        async (tx) => {
          const trade = await this.lockTrade(tx, tradeId);
          if (trade.status !== 'created') return { kind: 'already_moved' as const, trade };
          await this.requireOriginalTermsClaim(trade.id, tx);

          if (pass === 0 && attempt.hasAttemptedAt) {
            const [before] = z
              .object({ stale: z.boolean() })
              .array()
              .parse(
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
            if (!(err instanceof InsufficientFundsError)) {
              // An ambiguous outcome rolls back the status write. The original
              // immutable claim remains, so a sweep can replay the same recipe.
              throw err;
            }
            const [history] = z
              .object({ attempts: z.string().nullable(), attempted_at_text: z.string().nullable() })
              .array()
              .parse(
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
              // A complete first-attempt funds refusal has no earlier remote intent.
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
              // This refusal describes only this invocation. Earlier accepted
              // handlers may still post even after our await timed out or died.
              throw uncertain;
            }

            const [bound] = z
              .object({ past_bound: z.boolean(), read_at: z.date() })
              .array()
              .parse(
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
        // Every new remote invocation requires another independently committed claim.
        { isolation: 'read committed', maxAttempts: 1 },
      );
    }

    if (outcome.kind === 'refresh_needed') {
      throw new P2pError('Escrow lock outcome is uncertain; prior attempts may still post', 'p2p.escrow_lock_uncertain');
    }
    // Settlement and announcements use the pool only after releasing the row
    // transaction; nesting either here would consume a second connection.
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
        const [meta] = z
          .object({ has_attempted_at: z.boolean() })
          .array()
          .parse(
            await tx`
              SELECT (to_jsonb(t) ? 'escrow_lock_attempted_at') AS has_attempted_at
                FROM p2p.p2p_trades t WHERE t.id = ${trade.id}
            `,
          );
        const hasAttemptedAt = meta?.has_attempted_at === true;
        if (!hasAttemptedAt) {
          const [row] = z
            .object({ attempts: z.string().nullable() })
            .array()
            .parse(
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
        const [current] = z
          .object({
            attempts: z.string().nullable(),
            attempted_at_text: z.string().nullable(),
            read_at: z.date(),
            past_bound: z.boolean(),
          })
          .array()
          .parse(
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
        const [row] = z
          .object({ attempts: z.string().nullable(), attempted_at_text: z.string().nullable() })
          .array()
          .parse(
            await tx`
              UPDATE p2p.p2p_trades
                 SET escrow_lock_attempts = escrow_lock_attempts + 1,
                     escrow_lock_attempted_at = now()
               WHERE id = ${trade.id}
              RETURNING escrow_lock_attempts::text AS attempts,
                        escrow_lock_attempted_at::text AS attempted_at_text
            `,
          );
        // NULL remains unknown; upgrading must never bless untracked history.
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
        const [row] = z
          .object({ attempted_at_text: z.string().nullable() })
          .array()
          .parse(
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

  /** Stamp an acknowledged lock while the caller still holds the trade row. */
  private async advanceToEscrowed(tx: Queryable, trade: TradeRecord): Promise<TradeRecord> {
    const now = await txNow(tx);
    // P-disputes-security-09: a non-instant order's payment window is its method's settlement window; a blank window
    // keeps the published payment deadline.
    const window = trade.settlement.instant ? null : trade.settlement.windowSeconds;
    const deadlineAt = deadlineFor('escrowed', now, window === null ? this.deadlines : { ...this.deadlines, paymentSeconds: window });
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
    // Count reputation only after an acknowledged lock, in the same commit.
    await this.bumpReputation(tx, trade.sellerId, 'escrowed');
    await this.bumpReputation(tx, trade.buyerId, 'escrowed');
    return toTrade(next[0]);
  }

  // ── RC-p2p-02: the contract escrow ─────────────────────────────────────────

  /**
   * The seller attaches the deal they opened and funded from their own wallet. `deal` is the chain's own answer
   * (svc-protocol `escrow.deal`, read by the router for this request), never the caller's word: it must carry exactly the
   * order's terms (chain, token, base units, the buyer's wallet, no arbiter, the dispute window, refund on timeout) and be
   * locked. The order then moves to `escrowed` with the deal id written once. One deal backs one order (unique index).
   * Retrying with the same deal returns the order; a different deal refuses `p2p.escrow_deal_mismatch`. No ledger call.
   */
  async attachContractDeal(input: { tradeId: string; actorId: string; deal: ContractDealRead }): Promise<TradeRecord> {
    return withSpan('p2p.attachContractDeal', async () =>
      transaction(
        this.sql,
        async (tx) => {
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
          assertTransition(trade.status, 'escrowed');
          const deal = input.deal;
          const wrong = [
            deal.chainId !== terms.chainId && 'network',
            !sameAddress(deal.token, terms.token) && 'token',
            deal.amount !== terms.units && 'amount',
            !sameAddress(deal.buyer, terms.buyerWallet) && "buyer's wallet",
            deal.arbiter !== null && 'arbiter',
            deal.disputeWindowSeconds !== terms.disputeWindowSeconds && 'dispute window',
            deal.timeout !== 'refund_seller' && 'timeout disposition',
          ].filter((x): x is string => typeof x === 'string');
          if (wrong.length > 0) {
            throw new P2pError(`Deal ${deal.dealId} does not match this order: ${wrong.join(', ')}`, 'p2p.escrow_deal_mismatch');
          }
          if (deal.state !== 'locked') {
            throw new P2pError(
              `Deal ${deal.dealId} is ${deal.state}; the seller's coins must be locked in it before it can hold this order`,
              'p2p.escrow_deal_mismatch',
            );
          }
          const [taken] = z
            .object({ id: z.string() })
            .array()
            .parse(
              await tx`
            SELECT id FROM p2p.p2p_trades
             WHERE contract_chain_id = ${terms.chainId} AND contract_deal_id = ${deal.dealId}::numeric AND id <> ${trade.id}
          `,
            );
          if (taken) throw new P2pError(`Deal ${deal.dealId} already holds another order`, 'p2p.escrow_deal_mismatch');
          await tx`
            UPDATE p2p.p2p_trades
               SET contract_deal_id = ${deal.dealId}::numeric, contract_seller_wallet = ${deal.seller}
             WHERE id = ${trade.id} AND contract_deal_id IS NULL
          `;
          return this.advanceToEscrowed(tx, trade);
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
  }

  /**
   * Either party brings the order to what its deal says on the chain (`deal`, read by the router): released pays the
   * buyer, so the order completes; refunded returns the coins to the seller, so it is cancelled; disputed is the
   * contract's own dispute, settled by the refund both agreed after its window. Locked changes nothing. The decision
   * is written and stamped settled in one transaction, since the contract already moved the coins: no ledger recipe is
   * called. Running it twice for one chain state changes the order once.
   */
  async syncContractDeal(input: { tradeId: string; actorId: string; deal: ContractDealRead }): Promise<TradeRecord> {
    return withSpan('p2p.syncContractDeal', async () =>
      transaction(
        this.sql,
        async (tx) => {
          const trade = await this.lockTrade(tx, input.tradeId);
          if (trade.sellerId !== input.actorId && trade.buyerId !== input.actorId) throw unknownTrade(input.tradeId);
          if (trade.escrowKind !== 'contract' || !trade.contract?.dealId) {
            throw new P2pError('This order is not held by a contract deal', 'p2p.escrow_deal_mismatch');
          }
          if (trade.contract.dealId !== input.deal.dealId || trade.contract.chainId !== input.deal.chainId) {
            throw new P2pError(`Deal ${input.deal.dealId} does not hold this order`, 'p2p.escrow_deal_mismatch');
          }
          const state = input.deal.state;
          if (isTerminal(trade.status) || state === 'locked' || state === 'open') return trade;
          const now = await txNow(tx);
          if (state === 'disputed') {
            if (trade.status === 'disputed') return trade;
            assertTransition(trade.status, 'disputed');
            // The contract's own deadline: after it, anyone may settle the deal by the refund agreed at open.
            const deadlineAt = new Date((input.deal.disputeDeadline ?? Math.floor(now.getTime() / 1000)) * 1000);
            const [row] = TradeRow.array().parse(
              await tx`
              UPDATE p2p.p2p_trades
                 SET status = 'disputed', deadline_at = ${deadlineAt},
                     deadlines = ${tx.json(withDeadline(trade.deadlines, 'disputed', deadlineAt) as never)}
               WHERE id = ${trade.id} AND status = ${trade.status}
              RETURNING *
            `,
            );
            if (!row) throw new P2pError(`Trade ${trade.id} moved while its deal was read`, 'p2p.trade_moved');
            return toTrade(row);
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
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
  }

  /** A contract order still in `created` with no deal attached: voided and stamped settled, nothing to post. */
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

  // ── Buyer marks the fiat sent ──────────────────────────────────────────────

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

          const now = await txNow(tx);
          // P-disputes-security-09: on a non-instant order the release timeout (which opens a dispute) never comes
          // before the payment window ends, so no dispute of any origin opens while the money may still be on its way.
          // P-ads-merchant-19: an order paid in cash in person takes the method row's release window, copied at take.
          // P-trade-orders-15: an ad's own release window, copied at take, shortens the published clock; with both a
          // cash window and an ad window the shorter holds.
          // The ad's window never outlasts today's published clock, even if the owner shortened it after the take.
          const adWindow = trade.releaseWindowSeconds ? Math.min(trade.releaseWindowSeconds, this.deadlines.releaseSeconds) : null;
          const own = [trade.cashReleaseSeconds, adWindow].filter((s): s is number => typeof s === 'number' && s > 0);
          const released =
            own.length > 0 ? new Date(now.getTime() + Math.min(...own) * 1000) : deadlineFor('fiat_sent', now, this.deadlines)!;
          const settledBy = trade.settlement.instant || !trade.deadlines.paymentBy ? null : new Date(trade.deadlines.paymentBy);
          const deadlineAt = settledBy && settledBy > released ? settledBy : released;
          const deadlines = withDeadline(trade.deadlines, 'fiat_sent', deadlineAt);

          const rows = TradeRow.array().parse(
            await tx`
            UPDATE p2p.p2p_trades
               SET status = 'fiat_sent', fiat_sent_at = ${now}, deadline_at = ${deadlineAt},
                   deadlines = ${tx.json(deadlines as never)}
             WHERE id = ${tradeId} AND status = ${trade.status}
            RETURNING *
          `,
          );
          // The outbox row: the seller's notice is owed from this commit, whatever happens to the process next.
          await tx`
            INSERT INTO p2p.fiat_sent_notices (trade_id, buyer_id, seller_id, marked_at)
            VALUES (${tradeId}, ${trade.buyerId}, ${trade.sellerId}, ${now})
            ON CONFLICT (trade_id) DO NOTHING
          `;
          return toTrade(rows[0]!);
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
    // The notice is owed from the commit above (its outbox row has no `handed_at` yet). Handing it to the bus here is
    // the fast path; if this process dies first, or the bus is down, the sweep hands it over on its next tick.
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
    return marked;
  }

  /**
   * P-trade-orders-23: tell the seller the buyer marked the order paid. The bus dedupes on the trade id (a trade is
   * marked paid once), then the stamp says the notice left. A crash between the two only means one more hand-over,
   * which the bus and svc-notify both drop.
   */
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

  /**
   * Hand over every buyer-paid notice still owed: a trade in `fiat_sent` whose notice never reached the bus. Oldest
   * first. A trade that has moved on (released, disputed) is no longer owed one: "check the payment before you
   * release" would be wrong by then.
   */
  async sweepFiatSentNotices(limit?: number): Promise<{
    sent: number;
    /** The trades whose buyer-paid notice this pass handed to the bus. */
    handed: string[];
    failures: SweepFailure[];
  }> {
    const lim = assertSweepSettlementsLimit(limit);
    // Close what is no longer owed first, so the owed index only ever holds live notices.
    await this.sql`
      UPDATE p2p.fiat_sent_notices n SET dropped_at = now()
        FROM p2p.p2p_trades t
       WHERE t.id = n.trade_id AND n.handed_at IS NULL AND n.dropped_at IS NULL AND t.status <> 'fiat_sent'
    `;
    const owed = z
      .object({ trade_id: z.string(), buyer_id: z.string(), seller_id: z.string(), marked_at: z.date() })
      .array()
      .parse(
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

  // ── Seller reminders (P-trade-orders-15) ─────────────────────────────────────

  /**
   * J-p2p-02 #2: the buyer of a paid order reminds the seller to check the payment and release. The owner's wait runs
   * from the moment the order was marked paid, and again from each reminder; the owner's count caps them. The row is
   * written under the order's lock, so two presses at once send one; it is also the outbox for the seller's notice.
   */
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
            // Same refusal as any other move the order's state does not allow: terminal stays terminal.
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
          const [last] = z
            .object({ n: z.number(), reminded_at: z.date() })
            .array()
            .parse(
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
    // Owed from the commit above; the sweep hands it over if this process dies first or the bus is down.
    try {
      await this.handOverReminder(sent);
    } catch (err) {
      recordSwallowed('p2p.trade_reminder.publish', err);
    }
    return this.reminderState(await this.getTrade(tradeId));
  }

  /** An order's reminders as its parties see them. Reads only; a stranger never reaches it (callers filter parties first). */
  async reminderState(trade: TradeRecord): Promise<ReminderState> {
    const [row] = z
      .object({ count: z.number(), last_at: z.date().nullable() })
      .array()
      .parse(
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

  /** Hand over every reminder still owed, oldest first; one for an order no longer waiting on release is closed unsent. */
  async sweepReminders(limit?: number): Promise<{ sent: number; failures: SweepFailure[] }> {
    const lim = assertSweepSettlementsLimit(limit);
    await this.sql`
      UPDATE p2p.trade_reminders r SET dropped_at = now()
        FROM p2p.p2p_trades t
       WHERE t.id = r.trade_id AND r.handed_at IS NULL AND r.dropped_at IS NULL AND t.status <> 'fiat_sent'
    `;
    // Only orders still waiting on release: one released between the drop above and this read is left for the next
    // tick's drop, never handed over as "please release".
    const owed = z
      .object({ trade_id: z.string(), n: z.number(), buyer_id: z.string(), seller_id: z.string(), reminded_at: z.date() })
      .array()
      .parse(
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

  // ── Amount mismatch (P-trade-orders-20) ──────────────────────────────────────

  /**
   * J-p2p-02 #3: the seller of a paid order reports that the money in their own bank is not the order's amount. One
   * report per order, written under the order's lock and classified by the owner's band then. The same report again
   * (a lost reply) returns the first; a different one refuses `p2p.mismatch_report_exists`. Nothing moves and the order
   * stays paid: a report never releases, and outside the band the dispute path is the way on.
   */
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

  /** An order's amount report, or null. Reads only; callers filter parties first. */
  async mismatchReport(tradeId: string): Promise<MismatchReport | null> {
    return readMismatch(this.sql, tradeId);
  }

  // ── Sensitive remarks in a payment note (P-ads-merchant-19) ───────────────────

  /**
   * J-p2p-04 #5: a party to an order reports a sensitive remark the other party wrote in the payment note (a coin name,
   * "crypto", anything the method row's note rules forbid). A case opens against the other party, under the order's
   * lock, one per (order, reporter): the same report again (a lost reply) returns the first, a different one refuses
   * `p2p.remark_case_exists`. The case row is the outbox of the notice that tells the reported party; nothing moves.
   */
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
          // The buyer pays and writes the payment note; only the seller, who receives it, has a remark to report.
          if (trade.sellerId !== input.reporterId) {
            throw new P2pError('Only the seller, who receives the payment, reports a remark in its note', 'p2p.remark_not_payee');
          }
          // No payment note exists on an order that was never funded: the buyer pays only once the coin is held.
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
          // The case id is already another report's (another order, or another person): never theirs to replay.
          if (!row) throw new P2pError('That report id is already in use; start the report again', 'p2p.remark_case_exists');
          return { report: toRemarkCase(row), fresh: true };
        },
        { isolation: 'read committed', maxAttempts: 5 },
      ),
    );
    // Owed from the commit above; the sweep hands it over if this process dies first or the bus is down.
    if (done.fresh) {
      try {
        await this.handOverRemarkCase(done.report);
      } catch (err) {
        recordSwallowed('p2p.remark_case_opened.publish', err);
      }
    }
    return done.report;
  }

  /**
   * The remark cases on this order as the caller may see them: their own report in full, and whether the other party
   * reported them (when and under which case, never the quote). A caller who is not a party gets not found.
   */
  async remarkCasesOn(
    tradeId: string,
    userId: string,
  ): Promise<{ mine: RemarkCase | null; againstMe: { caseId: string; openedAt: Date } | null }> {
    const [trade] = z
      .object({ buyer_id: z.string(), seller_id: z.string() })
      .array()
      .parse(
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

  /** The open remark cases, oldest first: the queue staff read. Callers gate on the moderator check first. */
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

  /** Hand over every remark-case notice still owed, oldest first. */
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

  // ── Payment validation through a bank rail (P-trade-orders-11) ──────────────

  /**
   * What stands between this order and an automatic check: `rail.bank` while no rail is wired, or
   * `p2p.method_not_rail_validated` when the rail does not cover the order's method. Null when it can be checked.
   */
  paymentValidationBlocker(trade: Pick<TradeRecord, 'method'>): 'rail.bank' | 'p2p.method_not_rail_validated' | null {
    if (!this.paymentRail) return 'rail.bank';
    const wanted = methodIdKey(trade.method);
    for (const m of this.paymentRail.methods) if (methodIdKey(m) === wanted) return null;
    return 'p2p.method_not_rail_validated';
  }

  /**
   * J-p2p-02 #4: the seller of a paid order asks the bank rail whether the payment arrived. An exact match (currency,
   * amount and the order's id as the reference) releases once, through the same decide-then-post as the seller's own
   * release, so a release by hand at the same moment still posts once. Nothing arrived yet answers `pending`. Anything
   * else leaves an exception row for a person and refuses `p2p.rail_mismatch`; nothing is released.
   */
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
    // A second press after the release answers the same released order, whatever the rail does since.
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
        // The seller released by hand between the read and this decision: that one release stands.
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

  // ── Release · refund · dispute ─────────────────────────────────────────────

  /** Seller confirms the fiat landed → `escrowRelease`. The happy path. */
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

  /**
   * The seller's release, by hand or on the bank rail's proof: one decide-then-post, so two at once post once (the
   * loser of the row lock is refused `p2p.trade_terminal` and posts nothing).
   */
  private async releaseForSeller(
    trade: TradeRecord,
    reason: 'seller.confirmed' | 'rail.validated',
    expectStatus?: TradeStatus,
  ): Promise<TradeRecord> {
    // Same legible refuse as cancel: a disputed escrow terminates only on a
    // human ruling. Without this, the seller hits the DB trigger as a raw
    // check_violation instead of `p2p.dispute_already_open` — money still
    // safe, but the API lied about which path failed.
    if (trade.status === 'disputed') {
      throw new P2pError('A disputed trade is resolved by a moderator, not by the seller confirming receipt', 'p2p.dispute_already_open');
    }
    // Defense in depth: take already refuses unpostable dust, but a trade row
    // could predate the gate or arrive via a future writer.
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

  /**
   * Cancel → `escrowRefund`, in full, to the seller.
   *
   * Who may cancel:
   *   · from `escrowed`  — either party. The buyer has not claimed to have paid,
   *     so nobody is out of pocket off-platform.
   *   · from `fiat_sent` — nobody. The buyer may already have paid off-platform, and
   *     `cancelled` is terminal, so a refund here would leave the buyer no dispute
   *     route. The seller confirms receipt or opens a dispute (a moderator decides);
   *     the buyer's route is `openDispute` too. The `fiat_sent` clock opens a dispute
   *     as well, never a refund.
   */
  /**
   * `reasonCode` (P-trade-orders-19) is a code from the caller's side's list (`@intafaced/contracts/p2p-cancel`); when
   * given it is the stored reason. Without it, the free-text `reason` is stored as before.
   */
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
      // The state refusals above come first: on a paid or disputed order no reason would let the cancel through.
      if (reasonCode !== undefined && !p2pCancelReasonAllowed(actor, reasonCode)) {
        throw new P2pError(`"${reasonCode}" is not a reason the ${actor} can give`, 'p2p.cancel_reason_invalid');
      }
      // Free text may not spell a coded reason's marker, so a code is only ever one the caller chose from the list.
      if (reasonCode === undefined && isCodedCancelText(reason)) {
        throw new P2pError('A written reason may not start with "reason:"; choose a reason code instead', 'p2p.cancel_reason_invalid');
      }
      // The reason string carries the actor, so the refund event and the audit
      // trail both say who unwound the trade without a second column.
      return this.unwind(tradeId, reasonCode !== undefined ? codedCancelReason(actor, reasonCode) : `${actor}.${reason}`, current.status);
    });
  }

  /**
   * P-trade-orders-19 (2): the seller's request to cancel a paid order. What the seller may do from `fiat_sent` is the
   * founders' decision (ENGINE-SPEC section 5, options A to D), not recorded yet, so the seller of a paid order is always
   * refused `p2p.owner_decision_pending`. The buyer is not the one who may ask (`p2p.not_the_seller`), and an order that
   * is not paid has no request to make (`p2p.invalid_transition`, or `p2p.trade_terminal` once it has ended). It reads
   * the order and writes nothing.
   */
  async requestCancel(tradeId: string, actorId: string): Promise<never> {
    const current = await this.getTrade(tradeId);
    if (current.sellerId !== actorId && current.buyerId !== actorId) throw unknownTrade(tradeId);
    if (current.sellerId !== actorId) throw new P2pError('Only the seller can ask to cancel a paid order', 'p2p.not_the_seller');
    if (current.status !== 'fiat_sent') {
      // Same refusal as any other move the order's state does not allow: terminal stays terminal.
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

  /**
   * Refund path shared by cancel and the timeout sweep.
   *
   * Always re-drives the lock first. From `created` that is what turns "did it
   * lock?" from a guess into a fact; from `escrowed`/`fiat_sent` it is a no-op.
   */
  private async unwind(tradeId: string, reason: string, expectStatus?: TradeStatus): Promise<TradeRecord> {
    let trade = await this.getTrade(tradeId);

    // The timeout sweep chose this action from a status it read outside the row
    // lock, several round trips ago. If the trade has moved since, its new state
    // carries its own deadline and its own action, and the next sweep will take
    // that one — so this pass refuses rather than applying a decision made about
    // a trade that no longer exists in that form.
    //
    // `escalateDispute` already re-checks this way under its lock. This is the
    // same check on the two sweep paths that actually move value, which did not
    // have it.
    if (expectStatus && trade.status !== expectStatus) {
      throw new P2pError(`Trade ${tradeId} was ${expectStatus} when the sweep read it and is now ${trade.status}`, 'p2p.trade_moved');
    }

    if (trade.status === 'created') {
      const voidReason = reason === 'timeout.escrow_incomplete' ? reason : 'seller.escrow_lock_unbooked';
      try {
        trade = await this.ensureEscrowed(tradeId, voidReason);
      } catch (err) {
        if (err instanceof InsufficientFundsError) {
          // ensureEscrowed already voided it — nothing was ever locked.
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

    // The status observed just above, re-checked under the row lock. Closes the
    // window between that read and the decision write — the one a concurrent
    // `markFiatSent` fits into, on the cancel path as much as the sweep's.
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
        // RC-p2p-02: a contract order is disputed on the contract (its own window and pre-agreed timeout), never here.
        assertLedgerEscrow(trade);
        assertTransition(trade.status, 'disputed');

        const now = await txNow(tx);
        // P-disputes-security-09: on a non-instant method the money may still be on its way until the payment window
        // ends, so a party's dispute opens only after it.
        const settledBy = trade.settlement.instant || !trade.deadlines.paymentBy ? null : new Date(trade.deadlines.paymentBy);
        if (origin === 'party' && settledBy && now < settledBy) {
          throw new P2pError(
            'The payment may still be on its way: a dispute opens once the settlement window ends',
            'p2p.dispute_before_settlement',
          );
        }
        const deadlineAt = deadlineFor('disputed', now, this.deadlines);
        const deadlines = withDeadline(trade.deadlines, 'disputed', deadlineAt);
        // Copy the trade's thread when it already has one; otherwise allocate
        // and persist on BOTH rows. A uuid is an identifier, not a transcript.
        const chatThreadId = trade.chatThreadId ?? crypto.randomUUID();

        // Attributed from the first entry, not from the first APPEND. Evidence
        // filed at open and evidence filed on Tuesday are the same kind of
        // record and a moderator should not have to tell them apart by which
        // API call happened to carry them.
        const opening = envelopesFor(supplied, input.openedBy, now, 0);

        const rows = DisputeRow.array().parse(
          await tx`
          INSERT INTO p2p.p2p_disputes (id, trade_id, opened_by, opened_via, reason, evidence, status, deadline_at, opened_at, chat_thread_id)
          VALUES (
            ${disputeId}, ${input.tradeId}, ${input.openedBy}, ${origin}, ${input.reason ?? ''},
            ${tx.json(opening as never)}, 'open', ${deadlineAt}, ${now}, ${chatThreadId}
          )
          ON CONFLICT (trade_id) DO NOTHING
          RETURNING *
        `,
        );

        if (!rows[0]) throw new P2pError(`Trade ${input.tradeId} already has a dispute`, 'p2p.dispute_already_open');
        if (!rows[0].chat_thread_id) {
          throw new P2pError('This trade has no chat thread to attach the dispute to', 'p2p.chat_thread_unset');
        }

        await tx`
          UPDATE p2p.p2p_trades
             SET status = 'disputed',
                 deadline_at = ${deadlineAt},
                 deadlines = ${tx.json(deadlines as never)},
                 chat_thread_id = COALESCE(chat_thread_id, ${chatThreadId}::uuid)
           WHERE id = ${input.tradeId}
        `;

        await this.bumpReputation(tx, trade.sellerId, 'disputed');
        await this.bumpReputation(tx, trade.buyerId, 'disputed');

        return toDispute(rows[0]);
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );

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

    return dispute;
  }

  /**
   * A PARTY ADDS EVIDENCE AFTER THE FACT.
   *
   * Before this, evidence could only be supplied in the single `disputes.open`
   * call — and a dispute opened by the release timeout carries a reason and
   * nothing else, so the party who was handed a dispute they did not ask for
   * had no way to put anything into it at all. A buyer who gets their bank
   * receipt an hour later had nowhere to put it.
   *
   * APPEND-ONLY, three times over, because the three are not the same promise:
   *
   *   · there is no update or delete procedure — the API has no verb for it;
   *   · the write is `evidence = evidence || …`, so this code cannot rewrite
   *     history even by mistake;
   *   · the database refuses any update whose evidence is not the old evidence
   *     with entries added on the end, from any client at all.
   *
   * Only while the dispute is OPEN. Once a moderator has ruled, the record the
   * ruling was made against must stay the record the ruling was made against.
   */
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

  // ── The moderator queue ────────────────────────────────────────────────────

  /**
   * THE QUEUE. Open disputes, most overdue first.
   *
   * Two things about this method are load-bearing and neither is the SELECT:
   *
   *   1 · **It stamps what it serves, in the same statement.** A row can only
   *       leave here if `last_seen_by_moderator_at` was written for it — the
   *       final SELECT reads out of the UPDATE's RETURNING, not out of the
   *       page CTE, so "served but unrecorded" is not a state this code can
   *       produce. That stamp is the only fact in the schema that distinguishes
   *       "we shipped a queue endpoint" from "a human reached this dispute",
   *       and the first one is a claim about our repo rather than about the
   *       world.
   *
   *   2 · **The order is the SLA.** `deadline_at ASC` over `status = 'open'` is
   *       exactly `p2p_disputes_open_idx`, which existed from the first
   *       migration and which, until this method, nothing queried. An escalated
   *       dispute keeps its original (now past) deadline precisely so it stays
   *       at the top of this list instead of being pushed down by the re-arm.
   *
   * Keyset pagination on `(deadline_at, id)`: an offset would let a dispute
   * resolved mid-page shift a later one out of view, and "the queue silently
   * skipped one" is the failure this whole exercise exists to end.
   */
  async listDisputes(input: {
    /** Who is reading. Recorded, because an unattributed queue read proves nothing. */
    moderatorId: string;
    status?: 'open' | 'resolved';
    limit?: number;
    cursor?: string | null;
  }): Promise<{ disputes: DisputeRecord[]; nextCursor: string | null }> {
    const status = input.status ?? 'open';
    const limit = assertDisputeListLimit(input.limit);
    const after = assertDisputeCursor(input.cursor ?? null);

    const rows = DisputeRow.array().parse(
      await this.sql`
      WITH page AS (
        SELECT id FROM p2p.p2p_disputes
         WHERE status = ${status}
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
    // A short page is the end of the queue. A full one may not be, so it hands
    // back a cursor rather than guessing.
    const nextCursor = disputes.length === limit && last ? last.id : null;
    return { disputes, nextCursor };
  }

  /**
   * One dispute, served to a moderator and stamped like the queue is.
   *
   * Separate from `getDispute` on purpose: a party reading their own dispute is
   * not evidence that moderation is reachable, and counting it as such would
   * make the one honest signal in this file dishonest.
   */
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

  /**
   * What an operator alarm reads.
   *
   * The old backstop made this number invisible: a dispute nobody could reach
   * disappeared into a refund seven days later and the queue looked empty
   * because it was. Nothing disposes of these now, so the backlog is a real
   * number that grows if nobody is on shift — which is the point of measuring
   * it.
   */
  async moderationBacklog(): Promise<{ open: number; overdue: number; escalated: number; neverSeen: number }> {
    const rows = z
      .object({ open: z.string(), overdue: z.string(), escalated: z.string(), never_seen: z.string() })
      .array()
      .parse(
        await this.sql`
      SELECT
        count(*) AS open,
        count(*) FILTER (WHERE deadline_at <= now()) AS overdue,
        count(*) FILTER (WHERE escalated_at IS NOT NULL) AS escalated,
        count(*) FILTER (WHERE last_seen_by_moderator_at IS NULL) AS never_seen
      FROM p2p.p2p_disputes WHERE status = 'open'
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

  /**
   * A moderator rules. Release to the buyer, or refund the seller. There is no
   * third option and no "leave it open" — §6.2's escrow promise is that every
   * dispute terminates.
   *
   * The decision is written to `p2p_disputes` AND `p2p_trades.resolution` in one
   * committed transaction, before any ledger post. §5: the audit trail explains
   * every movement, which means the explanation must exist first.
   */
  async resolveDispute(input: {
    tradeId: string;
    /**
     * A PERSON. The database refuses a `system:` principal here on the trade's
     * terminal write (`p2p_trades_disputed_needs_ruling_trg`), so a future
     * timer cannot quietly become a moderator again.
     */
    moderatorId: string;
    resolution: 'release' | 'refund';
    notes?: string;
    /**
     * When true, `consumeApproval` runs inside this ruling transaction after
     * the rows are written and before commit. A throw rolls the ruling back
     * and `settle` is not called, so escrow does not move. Default false:
     * one moderator, and the dispute row records `four_eyes = false`.
     * Attempts is 1 on this path so a serialization retry cannot consume
     * the approval twice.
     */
    fourEyes?: boolean;
    consumeApproval?: (binding: { disputeId: string; winner: 'buyer' | 'seller'; note: string }) => Promise<void>;
  }): Promise<TradeRecord> {
    // Asked here first for a legible error, and asked again by the database —
    // `p2p.is_natural_person_id`, drizzle/0003. Same rule, two places, the same
    // arrangement `assertOwnerIdentifierSpace` and svc-ledger's §4.2 CHECK use:
    // this one produces a sentence a caller can act on, and the one down there
    // is what makes it TRUE against a psql session, a migration, or a future
    // writer that never came through this method.
    if (!isNaturalPersonId(input.moderatorId)) {
      throw new P2pError(
        `A dispute is ruled on by a person. "${input.moderatorId}" is not a natural-person id — that is a lowercase ` +
          `canonical UUID, the same identifier space the two parties are named in. The backstop timer that used to ` +
          `resolve disputes named itself "system:p2p-backstop"; nothing that is not a person may take its place ` +
          `under a different spelling.`,
        'p2p.ruling_not_attributed',
      );
    }

    // Release path must post; refuse before the ruling transaction if the fee
    // would zero the buyer leg (same dust trap as confirmFiatReceived).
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
        // ONE transaction: the moderator's ruling, the loser's record, and the
        // trade's resolution all commit together or not at all. A ruling that
        // survived without its resolution would be a decision the settlement
        // sweep could never act on. When four-eyes is on, the approval is
        // consumed in this same transaction, after the writes and before
        // commit. settle() — the escrow move — runs only after that commit.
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

            // One reading, used for the dispute row and the trade row below, so
            // the ruling carries a single instant across both.
            const now = await txNow(tx);

            await tx`
              UPDATE p2p.p2p_disputes
                 SET status = 'resolved', moderator_id = ${input.moderatorId}, resolution = ${input.resolution},
                     resolution_notes = ${input.notes ?? null}, resolved_at = ${now},
                     four_eyes = ${fourEyes}
               WHERE id = ${dispute.id}
            `;

            // The party who lost carries it on their record — the signal §6.2
            // sends into the XP graph as a negative.
            const loser = input.resolution === 'release' ? trade.sellerId : trade.buyerId;
            await this.bumpReputation(tx, loser, 'dispute_lost');

            await this.writeDecision(tx, {
              trade,
              to,
              resolution: input.resolution === 'release' ? 'released' : 'refunded',
              reason: `moderator:${input.resolution}`,
              now,
            });

            if (fourEyes && input.consumeApproval) {
              await input.consumeApproval({ disputeId: dispute.id, winner, note });
            }

            return dispute.id;
          },
          { isolation: 'read committed', maxAttempts: fourEyes ? 1 : 5 },
        );

        // Published after the commit, never inside it: an event for a decision
        // that then rolled back is a consumer acting on something that did not
        // happen.
        await this.bus.publish(
          'p2pDisputeResolved',
          {
            disputeId,
            tradeId: input.tradeId,
            moderatorId: input.moderatorId,
            resolution: input.resolution,
            // Always false, and now provably so: nothing in this service can
            // reach `resolveDispute` without a human moderator id, and the
            // database refuses the terminal write if one is missing. The field
            // stays because the event contract declares it and a contract is
            // not this service's to change unilaterally (§15.1).
            automatic: false,
            ...(input.notes ? { notes: input.notes } : {}),
          },
          { idempotencyKey: `p2p.dispute.resolved:${disputeId}` },
        );

        return this.settle(input.tradeId);
      },
    );
  }

  // ── The two phases, in detail ──────────────────────────────────────────────

  /**
   * PHASE 1 — record the decision. Committed before anything moves.
   *
   * Under the trade's row lock, so two concurrent resolutions cannot both pass
   * the transition check. The loser of that race gets `p2p.trade_terminal` and
   * posts nothing at all.
   */
  private async recordDecision(input: {
    tradeId: string;
    to: TradeStatus;
    resolution: TradeResolution;
    /** `<actor>.<what happened>` — carried onto the event and the audit trail. */
    reason: string;
    /**
     * The status the caller decided on, re-checked here under the row lock.
     *
     * Checked AFTER `assertTransition` so a trade that reached a terminal state
     * still reports `p2p.trade_terminal` — "already released" and "moved while
     * you were deciding" are different incidents and a retrying caller needs to
     * tell them apart.
     */
    expectStatus?: TradeStatus;
  }): Promise<void> {
    await transaction(
      this.sql,
      async (tx) => {
        const trade = await this.lockTrade(tx, input.tradeId);
        // RC-p2p-02: a contract order's release and refund are the contract's; this service only reads them (`syncContractDeal`).
        assertLedgerEscrow(trade);
        assertTransition(trade.status, input.to);

        if (input.expectStatus && trade.status !== input.expectStatus) {
          // `escrowed → cancelled` and `fiat_sent → cancelled` are both legal
          // edges, so `assertTransition` cannot tell these apart — which is
          // exactly why the check has to be here. Refunding a trade that has
          // become `fiat_sent` hands the seller their asset back after the buyer
          // has already sent the fiat off-platform, and opens no dispute.
          throw new P2pError(
            `Trade ${input.tradeId} was ${input.expectStatus} when this was decided and is now ${trade.status}`,
            'p2p.trade_moved',
          );
        }

        if (input.resolution !== 'voided' && !holdsEscrow(trade.status)) {
          // Releasing or refunding requires the escrow to provably exist. From
          // `created` it does not, and posting anyway would move value out of
          // the seller's pooled escrow account — value belonging to a different
          // trade.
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

  /**
   * The decision write itself, shared by the plain and the moderator paths.
   *
   * `now` must be `txNow(tx)` — `settled_at` is compared against the
   * `resolved_at` written here, so a caller that reaches for its own clock
   * reopens the skew this service cannot tolerate.
   */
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

    // Liquidity that never traded goes back on the board. Only for a refund or
    // a void — a released trade consumed its inventory for real.
    if (resolution !== 'released') {
      await tx`
        UPDATE p2p.offers
           SET remaining_amt = LEAST(total_amt, remaining_amt + ${formatAmount(trade.amount)}::numeric),
               updated_at = now()
         WHERE id = ${trade.offerId} AND status <> 'closed'
      `;
    }

    // P-ads-merchant-06: the decision that leaves the ad under one order's minimum, with no order open, closes it: a
    // release that took the last of it, or a refund whose amount goes back to an ad whose minimum was raised meanwhile.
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

  /** Initial server-validated terms, not a receipt or a guess that escrow posted. */
  private async requireOriginalTermsClaim(tradeId: string, sql: Queryable = this.sql): Promise<void> {
    const [row] = z
      .object({ original_terms_claimed_at: z.date().nullable() })
      .array()
      .parse(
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

  /**
   * PHASE 2 — act on the recorded decision.
   *
   * Idempotent from end to end: the recipe is keyed on the trade id, so a
   * re-run returns the original transaction rather than moving value again, and
   * `settled_at` is only stamped once the post AND the announcement have
   * succeeded. Everything between the decision and this stamp is the sweeper's
   * responsibility.
   */
  async settle(tradeId: string): Promise<TradeRecord> {
    try {
      return await this.settleOnce(tradeId);
    } catch (err) {
      // Durable reason for late pots — survives process restart; cleared on stamp.
      await this.persistSettleFailure(tradeId, err);
      throw err;
    }
  }

  private async settleOnce(tradeId: string): Promise<TradeRecord> {
    const trade = await this.getTrade(tradeId);

    if (!trade.resolution) throw new P2pError(`Trade ${tradeId} has no recorded resolution to settle`, 'p2p.escrow_missing');
    if (trade.settledAt) return trade;
    // A contract order is stamped settled in the same transaction as its decision; nothing here may post for it.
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
    // `voided` posts nothing: the lock never happened, so there is nothing to
    // move. The row still terminates, which is what stops it being swept again.

    // ANNOUNCED BEFORE THE STAMP, not after.
    //
    // `settled_at` is what takes a trade off `sweepSettlements()`'s work list
    // (`resolved_at IS NOT NULL AND settled_at IS NULL`), and `settle()` returns
    // early on an already-stamped row. So anything that could fail AFTER the
    // stamp was a thing that would never be retried: one refused envelope — a
    // bus outage, a broker restart, a crash between the two statements — and the
    // release event and both parties' XP awards were gone for good. The value
    // had moved and nothing downstream would ever be told, with no work list
    // left holding the trade and no error to find it by.
    //
    // The reverse failure costs a re-publish, and that is the cheap direction:
    // every publish here carries a business idempotency key, JetStream dedupes
    // on it (`msgID`) and consumers dedupe on it again, so a second envelope
    // finds the original award. A lost one has nowhere to be found.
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

  /**
   * Durably record the owed affiliate accrual before `settled_at` is stamped, then attempt fast-path delivery.
   * Recording throws if Postgres fails (leaving `settled_at` NULL so `sweepSettlements` retries); delivery
   * errors never throw so `escrowRelease` is never unwound — `sweepAffiliateAccruals` retries owed rows.
   */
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
      const rows = z
        .object({
          fee_event_id: z.string(),
          trade_id: z.string(),
          user_id: z.string(),
          fee_amount: z.string(),
          fee_asset: z.string(),
        })
        .array()
        .parse(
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
      marked = z
        .object({ fee_event_id: z.string() })
        .array()
        .parse(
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

  /**
   * Retry durable P2P affiliate accruals whose fast-path call failed (identity down, 5xx, timeout) or crashed
   * before marking `accrued_at`. Oldest first; identity dedupes on `fee_event_id`.
   */
  async sweepAffiliateAccruals(limit?: number): Promise<{
    accrued: number;
    handed: string[];
    failures: SweepFailure[];
  }> {
    const lim = assertSweepSettlementsLimit(limit);
    const owed = z
      .object({
        fee_event_id: z.string(),
        trade_id: z.string(),
        user_id: z.string(),
        fee_amount: z.string(),
        fee_asset: z.string(),
      })
      .array()
      .parse(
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

  /**
   * Write the last settle failure onto the late row. Never throws: a secondary
   * write failure must not mask the original settle error the caller needs.
   */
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
    } catch {
      // best-effort — the throw from settle still surfaces
    }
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

    // A dispute the moderator ruled against costs the loser XP. Emitted here so
    // it rides the same idempotency guarantee as the award on the winning side.
    if (trade.resolutionReason?.startsWith('moderator:')) {
      const loser = trade.resolution === 'released' ? trade.sellerId : trade.buyerId;
      await this.awardXp(trade.id, loser, 'dispute.lost');
    }
  }

  /**
   * §6.2 → §4.1: "Reputation events feed the same XP graph."
   *
   * Published, not called: svc-identity is the only writer to `rank_state`, and
   * `intafaced.identity.xp.earned` is the declared way in (§4.1). The key is a
   * business key, so a redelivered event finds the original award.
   */
  private async awardXp(tradeId: string, userId: string, action: P2pXpAction): Promise<void> {
    const xpDelta = xpFor(action, this.xpPolicy);
    if (xpDelta === 0) return;

    await this.bus.publish(
      'xpEarned',
      { userId, sourceModule: 'p2p', action, xpDelta, meta: { tradeId } },
      { idempotencyKey: xpKey(tradeId, userId, action) },
    );
  }

  // ── The sweeps — why a trade cannot sit in escrow forever ──────────────────

  /**
   * TIMEOUT SWEEP.
   *
   * Every live state carries a deadline (the database refuses one without:
   * `p2p_trades_live_has_deadline_ck`), and every deadline maps to an action
   * (`timeoutActionFor`, which is total over the status enum). So this loop is
   * the proof that no trade can sit in escrow indefinitely — there is no live
   * state it cannot pick up and no state it picks up that it leaves unchanged.
   *
   * Trades are processed one at a time and independently. One trade that fails
   * to settle must not stop the sweep reaching the next.
   *
   * `escalated` is counted separately from `swept` because it is the one
   * outcome where nothing was resolved. Folding it into `swept` would let a
   * growing pile of unreachable disputes read on a dashboard as a busy,
   * healthy sweep.
   */
  async sweepDeadlines(now?: Date, limit?: number): Promise<SweepResult> {
    const lim = assertSweepDeadlinesLimit(limit);
    // Every `deadline_at` was derived from the server clock, so the cutoff this
    // compares them against has to come from there too. A caller may still pass
    // its own instant — that is how a test asks "what would be due at T?" — but
    // the default must not reintroduce this process' clock.
    const at = now ?? (await txNow(this.sql));

    const due = z
      .object({ id: z.string(), status: z.enum(TRADE_STATUSES) })
      .array()
      .parse(
        await this.sql`
      SELECT id, status FROM p2p.p2p_trades
       WHERE deadline_at IS NOT NULL AND deadline_at <= ${at} AND resolution IS NULL
         -- RC-p2p-02: past \`created\` a contract order's clock is the contract's; the sweep never touches it.
         AND (escrow_kind = 'ledger' OR status = 'created')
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
        // Left with its deadline in the past, so the next sweep retries it. A
        // trade that cannot be resolved must keep asking, not go quiet.
        //
        // AND IT SAYS WHY. A bare `catch { failed++ }` here would count a number
        // and throw the reason away. The cost of that is not theoretical: the escrow guard's refusal ("a disputed
        // escrow terminates only on a human ruling") reached this line, was
        // discarded, and surfaced three files away as an assertion failure that
        // named nothing. A refusal a human never sees is most of the way back
        // to the problem this service exists to fix.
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
        // RC-p2p-02: a contract order the seller never funded holds nothing anywhere this service can see; it is voided
        // with no ledger call. Coins the seller locked in a deal they never attached stay theirs to refund on the contract.
        if ((await this.getTrade(tradeId)).escrowKind === 'contract') {
          await this.voidUnfundedContractOrder(tradeId);
          await this.publishExpired(tradeId, status, 'voided');
          return 'acted';
        }
        // `created` — the take never finished. Re-drive the lock so we KNOW
        // whether anything is in escrow, then unwind whatever we find.
        const result = await this.unwind(tradeId, 'timeout.escrow_incomplete', status);
        await this.publishExpired(tradeId, status, result.resolution === 'voided' ? 'voided' : 'refunded');
        return 'acted';
      }

      case 'refund': {
        // `escrowed` — the buyer never even claimed to have paid. The seller's
        // asset goes home in full.
        await this.unwind(tradeId, 'timeout.payment_window_elapsed', status);
        await this.publishExpired(tradeId, status, 'refunded');
        return 'acted';
      }

      case 'open_dispute': {
        // `fiat_sent` — the buyer says paid and the seller has not confirmed.
        // That is two people disagreeing, not a stall. Auto-releasing here would
        // hand the asset to anyone willing to click "I paid" and wait.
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
        // `disputed` — the moderator SLA has passed and nobody has ruled.
        //
        // WHAT USED TO HAPPEN HERE: `resolveDispute` with
        // `moderatorId: 'system:p2p-backstop'` and a refund, seven days after
        // the dispute opened. That is an automated resolution of a disputed
        // release, which SPEC-OTC-RFQ-AND-EARN §33 says is the one place in the
        // platform where a human decision is the design rather than the
        // fallback — and it fired while there was no queue to find the dispute
        // in, no way to read its evidence, and no session that could hold
        // `admin:compliance`. A timer that acts because nobody could have
        // looked is not a fallback; it is the only path.
        //
        // It escalates instead. Nothing moves.
        await this.escalateDispute(tradeId);
        return 'escalated';
      }
    }
  }

  /**
   * SLA BREACHED. Re-arm, record, raise. Do not decide.
   *
   * The one real tension is `p2p_trades_live_has_deadline_ck`, which makes "a
   * trade sits in escrow with no clock on it" unrepresentable — and that
   * constraint is right. It is satisfied here without disposing of anything:
   * **the constraint requires a live trade to carry a deadline; it does not
   * require the deadline to dispose of value.** So the trade's deadline moves
   * to the next re-check and the sweeper keeps picking the trade up, forever if
   * that is what it takes.
   *
   * The DISPUTE's own `deadline_at` is deliberately left in the past. It is the
   * SLA, the SLA was missed, and the queue orders by it — moving it would push
   * the most neglected dispute to the bottom of the list a moderator reads.
   */
  /**
   * A moderator escalates an open dispute by hand. Same re-arm as the timeout
   * sweep: `escalated_at` sticks at the first time, `escalations` increments,
   * the trade deadline moves to the re-check, the dispute SLA stays put, and
   * no ledger recipe runs. The actor is recorded. A replay of `clientRequestId`
   * returns the escalated row and does not re-arm again.
   */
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

  /**
   * The sweep and a manual escalation share this write. The dispute SLA
   * (`p2p_disputes.deadline_at`) is not moved. The trade deadline is.
   */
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
    const trades = z
      .object({ deadline_at: z.date() })
      .array()
      .parse(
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

  /**
   * SETTLEMENT SWEEP — the other half of "decide, then post".
   *
   * A trade with a recorded resolution and no `settled_at` is a decision that
   * was made but not yet acted on: the only window in which P2P value can be
   * late. This closes it, and it is self-healing because every recipe is keyed
   * on the trade id.
   */
  async sweepSettlements(limit?: number): Promise<{ settled: number; failed: number; failures: SweepFailure[] }> {
    const lim = assertSweepSettlementsLimit(limit);
    const pending = z
      .object({ id: z.string(), status: z.enum(TRADE_STATUSES) })
      .array()
      .parse(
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
        // The sharpest case in the service. A trade here has a COMMITTED
        // decision and no ledger post: value that is late. Swallowing the
        // reason left it sitting `resolved` and unsettled with nothing but a
        // counter to show for it, and `escrowIntegrity()` counts it as still
        // holding escrow — correctly — so it does not flag either.
        failures.push(describeFailure(row.id, row.status, err));
      }
    }

    return { settled, failed: failures.length, failures };
  }

  /**
   * SURFACE permanently-late settlements (ADR 2026-08-04 agents-may-implement).
   *
   * A trade with `resolved_at` set and `settled_at` null is a committed decision
   * whose ledger post has not landed. Operators must be able to list these
   * without grepping process logs — the sweep already logs failures each tick,
   * but a query is what a dashboard and a human on-call actually use.
   *
   * Does not invent error text for trades that have not yet been re-driven;
   * `ageSeconds` is derived from resolved_at so lateness is checkable.
   */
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
      /** Last settle failure if any attempt ran; null if not yet re-driven. */
      lastSettleError: string | null;
      lastSettleErrorAt: Date | null;
    }>
  > {
    const lim = assertLateSettlementsListLimit(limit);
    const rows = z
      .object({
        id: z.string(),
        status: z.enum(TRADE_STATUSES),
        resolution: z.enum(TRADE_RESOLUTIONS).nullable(),
        resolution_reason: z.string().nullable(),
        resolved_at: z.date(),
        last_settle_error: z.string().nullable(),
        last_settle_error_at: z.date().nullable(),
      })
      .array()
      .parse(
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

  // ── Reads ──────────────────────────────────────────────────────────────────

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

  /**
   * P-trade-orders-13: one keyset page of the caller's orders, newest first,
   * with tab counts from a count query over the same filters (not the page).
   * Read-only. Page size uses the same owner rule as listTrades.
   */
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
      ${
        // Unescaped LIKE is safe only because parseOrderListFilter admits
        // ^[0-9a-f-]{1,36}$: no '%', '_' or backslash can reach the pattern.
        filter.orderId ? sql`AND id::text LIKE ${filter.orderId + '%'}` : sql``
      }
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
             ? // created_at stays bare so an index on (created_at, id) can serve the keyset;
               // the cursor's microseconds are rebuilt into an exact timestamptz.
               sql`AND (created_at, id) < (timestamptz 'epoch' + ${after.createdAtMicros}::bigint * interval '1 microsecond', ${after.id}::uuid)`
             : sql``
         }
       ORDER BY created_at DESC, id DESC
       LIMIT ${lim + 1}
    `,
      );
    const page = rows.slice(0, lim);
    const last = page[page.length - 1];
    const nextCursor = rows.length > lim && last ? encodeTradeCursor(last.created_us, last.id) : null;
    const countRows = z
      .object({ status: z.string(), n: z.number() })
      .array()
      .parse(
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
    const rows = z
      .object({
        trades_total: z.number(),
        completed: z.number(),
        cancelled: z.number(),
        disputed: z.number(),
        disputes_lost: z.number(),
        total_release_secs: z.string(),
        release_samples: z.number(),
      })
      .array()
      .parse(
        await this.sql`
      SELECT trades_total, completed, cancelled, disputed, disputes_lost, total_release_secs, release_samples
        FROM p2p.p2p_reputation WHERE user_id = ${userId}
    `,
      );

    const row = rows[0];
    // No history is an empty record, not a perfect one. Rendering an unknown
    // trader as flawless is how a fresh account borrows a merchant's trust.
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

  /**
   * DOCTRINE §0.6, as a query.
   *
   * "How much is in P2P escrow" has two independent answers: this service's
   * trade terms, and the ledger's per-trade escrow pots. They must agree
   * **per trade**. Aggregating by (seller, asset) first would hide
   * equal-and-opposite cross-trade theft — the pots are purpose-keyed for a
   * reason, and the alarm has to use the same grain.
   *
   * A trade that is decided but not yet settled still holds escrow — the post
   * has not happened — so it counts on this side too.
   *
   * A contract-escrow order holds nothing in the ledger (its coins sit in the
   * contract), so its pot must read zero: any ledger money there is drift.
   */
  async escrowIntegrity(): Promise<
    | { ok: true }
    | {
        ok: false;
        drift: Array<{ tradeId: string; sellerId: string; asset: string; expected: string; actual: string }>;
      }
  > {
    const rows = z
      .object({
        id: z.string(),
        seller_id: z.string(),
        asset: z.string(),
        amount: z.string(),
        escrow_kind: z.enum(['ledger', 'contract']),
      })
      .array()
      .parse(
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

  // ── Customer depth (screens: edit, quote, chat, contacts, mine, export) ──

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
        // Same as create: a new method list for a sell ad is checked again under the maker's instrument key.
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
        // P-ads-merchant-06: counted only for an edit of the person's own open ad; a refusal below rolls the count back.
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
        // P-ads-merchant-02: an edit that widens a buy ad's per-order range must leave it inside the level its takes are
        // capped by (the tier stored at create). Narrowing is always allowed, so an ad listed before the table was
        // published or tightened can be brought down step by step.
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
        // A sell ad that now offers more than before is checked against the free balance, as a new one is at post. The
        // balance is read before the row lock when the edit raises the total; only a concurrent edit reads it here.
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
        // Changed terms are screened as new ones are. Terms the edit leaves as they were are not re-judged, and blank
        // terms carry nothing to screen, so a maker can always clear them.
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
        // An edit that leaves less than one order's minimum, with no order open, closes the ad as sold out.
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

  /**
   * Fee and reservation preview. Does not lock inventory and does not post. Fee comes from the service policy; unset
   * refuses, no estimate. `amount` in the coin, or `fiatAmount` in the ad's fiat (no finer than its minor unit): the coin
   * amount is then the fiat over the price, rounded down to the ledger's precision, so the quoted fiat is the fiat asked.
   */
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
    /** The ad's own price (fiat per coin, or the floating multiplier) the figures came from. */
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
    // The take checks both again under its locks; here they let the review step refuse before a quote is held.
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

  /**
   * P-trade-orders-06: lock a take quote for its window (the escrow window, `P2P_ESCROW_SECONDS`). The quote row holds
   * the price, the fee and both amounts; `trades.take` with this `quoteId` places exactly that or refuses. A retry with
   * the same `quoteId` returns the first row; the same id for another taker, ad or method refuses
   * `p2p.idempotency_conflict`. Nothing is reserved here.
   */
  async lockQuote(
    input: { quoteId: string; offerId: string; takerId: string; method: string; tier?: string; shareToken?: string } & (
      { amount: Amount; fiatAmount?: undefined } | { amount?: undefined; fiatAmount: Amount }
    ),
  ): Promise<LockedQuote> {
    const existing = await readQuote(this.sql, input.quoteId);
    if (existing) return sameQuoteOrConflict(existing, input);
    // Quotes are short-lived: this taker's that ended over a day ago go, so the table holds about a day of them.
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

  /**
   * The reference price a floating ad is priced from, or null when no market feed is wired or it has no price for
   * the pair. The board says which, instead of showing a multiplier as if it were a price.
   */
  async referencePrice(asset: string, fiatCurrency: string): Promise<Amount | null> {
    return (await this.referencePrices?.price(asset, fiatCurrency)) ?? null;
  }

  /** The reference at post or resume: a feed that fails reads as no price, as on the board, so the refusal stays typed. */
  private referenceOrNull(asset: string, fiatCurrency: string): Promise<Amount | null> {
    return this.referencePrice(asset, fiatCurrency).catch(() => null);
  }

  /** P-ads-merchant-03: whether the ad's price sits outside the owner's band around its pair's reference now. */
  private async outsidePriceBand(ad: { asset: string; fiatCurrency: string; priceType: PriceType; price: Amount }): Promise<boolean> {
    if (this.priceMaxDeviationBps === null) return false;
    return adOutsideBand(ad, await this.referenceOrNull(ad.asset, ad.fiatCurrency), this.priceMaxDeviationBps);
  }

  /**
   * P-ads-merchant-03 (J-p2p-03 #3): the price guard sweep. A listed ad whose price now sits outside the owner's band
   * around its pair's reference (the reference moved, or the maker edited the price) is hidden with the reason
   * `price_out_of_range`; an ad hidden for that reason that is back inside comes back on the board. One reference read
   * per pair. Every listed or price-hidden ad is judged on each pass, a page at a time by id. A pair whose reference is
   * withdrawn hides nothing more, and lists again the ads it hid: nothing says their price is out of range any longer.
   * No band published hides nothing. Each write re-checks the status it read, so a maker's own pause,
   * close or edit at the same moment wins, and a rerun changes nothing.
   */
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

  /** P-trade-orders-21: 30-day and total completion rates, recomputed from trades. */
  async completionRatesOf(userId: string): Promise<CompletionRates> {
    return completionRates(this.sql, userId);
  }

  /** P-trade-orders-21: the caller's appeal, or null while it is still available. */
  async myCompletionAppeal(userId: string): Promise<AppealRecord | null> {
    const rows = AppealRow.array().parse(await this.sql`SELECT * FROM p2p.completion_appeals WHERE user_id = ${userId}`);
    return rows[0] ? toAppeal(rows[0]) : null;
  }

  /**
   * P-trade-orders-21: one appeal per user, ever, naming one escrowed,
   * non-completed trade the user was a party to. Replaying the same trade
   * returns the existing appeal (the business key is the user).
   */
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
    // Same set the denominator counts, minus completed: an escrowed order that
    // ended cancelled or went to dispute.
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
      // Lost a race to a concurrent submit: an identical one is a replay.
      const winner = await this.myCompletionAppeal(input.userId);
      if (winner && winner.tradeId === trade.id && winner.reason === reason) return winner;
      throw new P2pError('p2p.appeal_used', 'p2p.appeal_used');
    }
    return toAppeal(inserted[0]);
  }

  /**
   * P-trade-orders-21: support decides a submitted appeal, once. An accepted appeal takes its order out of the person's
   * completion denominator from that moment (`completionRates` reads the status); the decision columns are the audit
   * row: who decided, when and why. The same decision sent again by the same person returns it; any other second
   * decision refuses `p2p.appeal_decided`. Nobody decides their own appeal.
   */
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

  /** P-ads-merchant-21: one review per party. A second leave returns the first. */
  async leaveOrderReview(input: {
    tradeId: string;
    authorId: string;
    rating: ReviewRating;
    comment?: string;
    explanation?: string;
  }): Promise<ReviewRecord> {
    return this.asReview(() => leaveReview(this.sql, input));
  }

  /** P-ads-merchant-21: edit only inside the owner window. Blank window refuses. */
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

  /** P-ads-merchant-21: the person reviewed writes one reply. */
  async replyOrderReview(input: { tradeId: string; subjectId: string; text: string }): Promise<ReviewRecord> {
    return this.asReview(() => replyReview(this.sql, input));
  }

  /** P-ads-merchant-21: hide a review. The audit row commits with the hide. */
  async moderateOrderReview(input: { reviewId: string; actorId: string; reason: string }): Promise<ReviewRecord> {
    // Same rule as resolveDispute and escalateOpenDispute. admin:compliance admits
    // this session at the router; a non-person id must not be written as hidden_by.
    if (!isNaturalPersonId(input.actorId)) {
      throw new P2pError(`A review is hidden by a person. "${input.actorId}" is not a natural-person id.`, 'p2p.ruling_not_attributed');
    }
    return this.asReview(() => moderateReview(this.sql, input));
  }

  /** P-ads-merchant-21: reviews about one person. Hidden rows stay with their author. */
  async listOrderReviews(input: {
    subjectId: string;
    viewerId: string;
    limit?: number;
    cursor?: string | null;
  }): Promise<{ reviews: ReviewRecord[]; nextCursor: string | null }> {
    const limit = assertReviewListLimit(input.limit);
    return this.asReview(() => listReviews(this.sql, { ...input, limit }));
  }

  /** P-ads-merchant-21: this trade's review by the viewer and the visible one about them. Parties only. */
  async orderReviewsForTrade(input: {
    tradeId: string;
    viewerId: string;
  }): Promise<{ mine: ReviewRecord | null; theirs: ReviewRecord | null }> {
    return this.asReview(() => tradeReviews(this.sql, input));
  }

  /** Visible good/bad counts. Null when nothing is visible — not 0 and 0. */
  async reviewRating(subjectId: string): Promise<ReviewRatingCounts | null> {
    return reviewRatingOf(this.sql, subjectId);
  }

  /** P-ads-merchant-20: own performance, recomputed from trades. */
  async ownStats(userId: string): Promise<OwnStats> {
    return ownStats(this.sql, userId);
  }

  /** P-ads-merchant-20: buyer-side escrow-to-paid average. Null with no sample. */
  async payTimingOf(userId: string): Promise<{ avgPaySecs: number | null; paySamples: number }> {
    return payTiming(this.sql, userId);
  }

  /** P-ads-merchant-20: refuses `p2p.blocked` when either side blocked the other. */
  async assertNotBlocked(viewerId: string, subjectId: string): Promise<void> {
    if (viewerId === subjectId) return;
    if (await eitherBlocked(this.sql, viewerId, subjectId)) throw new P2pError('p2p.blocked', 'p2p.blocked');
  }

  /** Read-only. True when this trade has a dispute that is still open. */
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
    // P-ads-merchant-22: a blocked pair cannot chat. Staff on an open dispute still can; the history stays readable.
    // A block cannot be made while an order between the pair is open (`contacts.block`), so an open order between a
    // blocked pair is one blocked before that rule; its parties keep talking until it ends, as the order needs them to.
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

  /**
   * P-trade-orders-14: `trades.export` under owner caps, with an audit row.
   * Only CSV is built; xlsx/pdf refuse `p2p.export_format_unbuilt`. The audit
   * rows are the daily quota's counter: past it the export refuses
   * `p2p.export_quota_reached` with the next UTC midnight.
   */
  async exportTrades(input: {
    userId: string;
    from: string;
    to: string;
    /** Omitted means csv, the format this endpoint has always served. */
    format?: ExportFormat;
    now?: Date;
  }): Promise<{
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
      const counted = z
        .object({ n: z.number() })
        .array()
        .parse(
          await this.sql`
        SELECT count(*)::int AS n FROM p2p.p2p_trades
         WHERE (seller_id = ${input.userId} OR buyer_id = ${input.userId})
           AND created_at >= ${from} AND created_at <= ${to}
      `,
        );
      assertRowsWithinCap(Number(counted[0]?.n ?? 0), maxRows);
      const file = await this.renderTradesCsv({ userId: input.userId, from: input.from, to: input.to });
      // Rows can land between the count and the file query; the cap holds on what is served.
      assertRowsWithinCap(file.rows, maxRows);
      const totals = z
        .object({ asset: z.string(), fiat_currency: z.string(), amount: z.string(), fiat_amount: z.string() })
        .array()
        .parse(
          await this.sql`
        SELECT asset, fiat_currency, sum(amount)::text AS amount, sum(fiat_amount)::text AS fiat_amount
          FROM p2p.p2p_trades
         WHERE (seller_id = ${input.userId} OR buyer_id = ${input.userId})
           AND created_at >= ${from} AND created_at <= ${to}
         GROUP BY asset, fiat_currency ORDER BY asset, fiat_currency
      `,
        );
      await transaction(this.sql, async (tx) => {
        // One user's exports serialise, so two parallel clicks cannot both take the last export of the day.
        await tx`SELECT pg_advisory_xact_lock(${EXPORT_QUOTA_LOCK_CLASS}, hashtext(${input.userId}))`;
        const used = z
          .object({ today: z.number() })
          .array()
          .parse(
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

  /**
   * P-trade-orders-14: receipt for one completed trade, as data (PDF left for
   * later). Party only; no counterparty identity. Daily and per-trade quotas
   * are owner values; each download writes the audit row that is the counter.
   */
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
        // One user's downloads serialise, so two parallel clicks cannot both
        // take the last unit of quota.
        await tx`SELECT pg_advisory_xact_lock(${RECEIPT_QUOTA_LOCK_CLASS}, hashtext(${input.userId}))`;
        const used = z
          .object({ today: z.number(), this_trade: z.number() })
          .array()
          .parse(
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

  /** The CSV file itself. Callers go through `exportTrades`, which applies the owner caps and audits. */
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

  // ── internals ──────────────────────────────────────────────────────────────

  /** With the custody switch off the ledger escrow is offered nowhere: refused by name, before anything is locked. */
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

  /**
   * Reputation counters, updated inside the caller's transaction.
   *
   * Read-modify-write under the trade's row lock rather than a bare UPDATE …
   * SET x = x + 1, because the badge set and the completion rate are derived
   * from the whole row and must be recomputed from the post-increment values,
   * not from whatever a second statement would read back.
   */
  private async bumpReputation(tx: Queryable, userId: string, outcome: TradeOutcome, releaseSecs?: number): Promise<void> {
    const rows = z
      .object({
        trades_total: z.number(),
        completed: z.number(),
        cancelled: z.number(),
        disputed: z.number(),
        disputes_lost: z.number(),
        total_release_secs: z.string(),
        release_samples: z.number(),
      })
      .array()
      .parse(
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

// ── Row mapping ──────────────────────────────────────────────────────────────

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
            disputeWindowSeconds: Number(row.contract_dispute_window_seconds),
            dealId: row.contract_deal_id === null || row.contract_deal_id === undefined ? null : String(row.contract_deal_id),
            sellerWallet: row.contract_seller_wallet ?? null,
          }
        : null,
  };
}

/** The refusal every ledger path gives a contract-escrow order: its coins are in the contract, never the ledger. */
function assertLedgerEscrow(trade: Pick<TradeRecord, 'id' | 'escrowKind'>): void {
  if (trade.escrowKind === 'contract')
    throw new P2pError(
      `Trade ${trade.id} is held by the escrow contract; its parties act on the contract from their own wallets`,
      'p2p.escrow_contract_held',
    );
}

/** An order's coin amount (18-place scaled) in a token's base units; refuses when the token cannot hold it exactly. */
export function contractUnitsOf(amount: Amount, decimals: number): string {
  const drop = 10n ** BigInt(18 - decimals);
  if (decimals < 0 || decimals > 18 || amount <= 0n || amount % drop !== 0n)
    throw new P2pError(`The order amount has more decimal places than the escrow token's ${decimals}`, 'p2p.contract_escrow_unavailable');
  return (amount / drop).toString();
}

const sameAddress = (a: string | null | undefined, b: string | null | undefined) =>
  typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

function toDispute(row: DisputeRow): DisputeRecord {
  return {
    id: row.id,
    tradeId: row.trade_id,
    openedBy: row.opened_by,
    // Pre-0006 rows defaulted to 'party' in the column; treat any unexpected
    // value as party rather than inventing a third origin on the wire.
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

// ── Evidence ─────────────────────────────────────────────────────────────────

interface EvidenceEnvelope {
  seq: number;
  submittedBy: string;
  submittedAt: string;
  item: unknown;
}

/**
 * What the caller sent, checked before a transaction is opened.
 *
 * The caps are here AND on the column, and that is not belt-and-braces: the
 * column's CHECK is the one that survives a migration, a fixture script, or a
 * future append path somebody adds without reading this function.
 */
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
    // Sized as JSON because that is what the column stores. A cap measured on
    // anything else is a cap on the wrong number.
    if (Buffer.byteLength(JSON.stringify(item) ?? '', 'utf8') > MAX_EVIDENCE_ITEM_BYTES) {
      throw new P2pError(`A piece of evidence must be under ${MAX_EVIDENCE_ITEM_BYTES} bytes`, 'p2p.dispute_evidence_rejected');
    }
  }
  return items;
}

/** Wrap raw items in attributed envelopes, numbered on from what is already there. */
function envelopesFor(items: readonly unknown[], submittedBy: string, at: Date, existingCount: number): EvidenceEnvelope[] {
  return items.map((item, i) => ({
    seq: existingCount + i + 1,
    submittedBy,
    submittedAt: at.toISOString(),
    item,
  }));
}

/**
 * Read the column back as entries.
 *
 * An element that is not an envelope is NOT attributed to the dispute's opener
 * on the assumption that it probably was theirs. It is returned with
 * `submittedBy: null` — unattributed, and visibly so. A guess recorded as a
 * fact is how an audit trail starts lying, and this one would be lying about
 * who accused whom.
 */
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

/**
 * What a party is allowed to see of the evidence: their own.
 *
 * The alternative — showing each side the other's submissions — is a product
 * decision with a legal shadow, not a serialisation detail. Evidence is
 * free-form and unmoderated: it carries bank references, names, and whatever
 * else a frightened counterparty pastes into a box, about a person who did not
 * consent to it being handed back to the person they are in dispute with.
 * There is no attachment store, no redaction, and no erase path
 * (`docs/adr/2026-08-04-p2p-escrow-and-dispute-law.md` Decision 5), so a
 * disclosure made here cannot be taken back.
 *
 * So the moderator-scoped read gets everything, and each party gets what they
 * filed. Widening it is one line and an owner's decision.
 */
function evidenceVisibleTo(dispute: DisputeRecord, viewerId: string): readonly EvidenceEntry[] {
  return dispute.evidence.filter((e) => e.submittedBy !== null && e.submittedBy === viewerId);
}

// ── The moderator queue cursor ───────────────────────────────────────────────

/**
 * THE QUEUE CURSOR IS A DISPUTE ID, AND NOTHING ELSE.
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

/**
 * Does this offer accept this payment method?
 *
 * CASE IS NOT MEANING. An offer's `methods` are stored exactly as the maker
 * typed them; a method id is lowercased everywhere it is stored as an
 * instrument. Comparing the two with `===` made `"Bank_Transfer"` and
 * `"bank_transfer"` different methods — a distinction no maker or taker was
 * ever shown, and one that failed on both spellings: the take was refused here,
 * or it passed here and was refused a layer down by `attachToTrade`. Keyed
 * comparison is the same rule on both sides of the door.
 */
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

/** The ads this removal pauses, refused `p2p.method_in_use` unless the person confirmed each of them. */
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

/** A sell ad's methods each have a live destination, read under the maker's instrument key (taken first, per its rules). */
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
  // An offer with no declared methods accepts anything — the maker's terms text
  // is the contract in that case. An offer WITH methods accepts only those.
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
 * Badges as a Postgres array literal.
 *
 * Sent as a string with an explicit `::text[]` cast rather than as a JS array:
 * the driver infers an array's element type from its first element, and the
 * common case here — a new trader with no badges yet — has no first element.
 */
function toPgTextArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
}

export { TradeStateError, PricingError };

/** P-ads-merchant-12: the refusal for one unmet posting check, naming it with both numbers as the checklist shows them. */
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
