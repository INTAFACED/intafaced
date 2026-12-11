import { AuthError, type AuthErrorCode } from '@intafaced/auth';
import { type ExchangeErrorCode } from '@intafaced/exchange-contract';
import { LedgerError, MoneyError } from '@intafaced/ledger-client';
import { MatchingNoBookError, MatchingUnavailableError, TRADE_QUEUE_UNAVAILABLE } from './spot/matching-client.js';
import { TradeError, type TradeErrorCode } from './spot/types.js';
import { TradingControlError } from './controls/trading-controls.js';
import { POSTING_FROZEN, publicLedgerCode, publicLedgerMessage, SETTLEMENT_PENDING } from './ledger-public-code.js';
import { safeErrorFields } from './trpc-error-log.js';

/**
 * CCXT ERROR TAXONOMY FOR THE PUBLIC REST SURFACE (trade.ccxt-api).
 *
 * A CCXT client does not read our error strings. It branches on the error
 * *class*, and the branch decides whether it retries, re-quotes, drops the
 * symbol, or stops the bot. Returning one shape for every failure — or our own
 * internal `trade.*` codes, which is what this surface did before — makes the
 * contract unusable by exactly the integrators it exists for:
 *
 *   - `InsufficientFunds` must never be retried. Retrying it is a hot loop
 *     against a wall, and on a venue that rate-limits, a ban.
 *   - `ExchangeNotAvailable` / `OnMaintenance` **must** be retried with backoff.
 *     Reported as a permanent error, a bot shuts down over a restart.
 *   - `BadSymbol` means drop the symbol from the rotation permanently.
 *   - `InvalidOrder` means the order was malformed — fix and resubmit, do not
 *     resubmit unchanged.
 *   - `NotSupported` means stop calling this method entirely.
 *
 * Getting this backwards is worse than a 500, because a 500 at least tells the
 * client it does not know what happened. A confidently wrong class makes the
 * client act.
 *
 * `intafacedCode` carries our finer-grained code alongside, so an operator
 * debugging a support ticket loses nothing by us speaking CCXT on the wire.
 *
 * The mapping table below is the documented contract. Every arm is deliberate
 * and the `Record<TradeErrorCode, …>` is exhaustive **by type** — a new
 * TradeErrorCode fails the build here until someone decides how a bot should
 * react to it. That is the point: the reaction is a product decision, not a
 * default.
 */

export interface CcxtErrorBody {
  code: ExchangeErrorCode;
  message: string;
  /** Our own finer-grained code, e.g. 'trade.below_min_notional'. */
  intafacedCode?: string;
  /** Seconds until the caller may retry. Only ever set on RateLimitExceeded. */
  retryAfter?: number;
}

export interface CcxtErrorResponse {
  status: number;
  body: CcxtErrorBody;
}

interface Arm {
  ccxt: ExchangeErrorCode;
  status: number;
}

/**
 * Internal trade errors → CCXT class + HTTP status.
 *
 * The status codes matter almost as much as the class: CCXT's base client
 * inspects the HTTP status before it ever parses a body, and a 5xx is retried
 * by most transport wrappers regardless of payload. So anything a caller must
 * *not* retry stays in the 4xx range even when it is genuinely our fault.
 * Two posting-freeze answers sit outside the table (`toCcxtError`, LedgerError):
 *   - `posting_frozen`, 400 `OnMaintenance`: the order's first hold was refused
 *     before the engine; nothing exists and nothing is held. 4xx, because it IS a
 *     refusal; the class is what tells a CCXT client to back off and retry (it
 *     maps the class name), and a resend under the same clientOrderId is safe.
 *   - `trade.settlement_pending`, 503 `ExchangeNotAvailable`: the freeze stopped a
 *     post after the engine accepted, filled or cancelled the order. The order
 *     exists and its settlement is not confirmed, so this is an unknown outcome,
 *     never a refusal: 5xx, and the caller reads the order before resending.
 */
/**
 * The CCXT class for a ledger code that has one of its own; every other ledger code is `ExchangeError`. Words only,
 * keyed by the ledger's code: whether a post committed is read through `post-outcome.ts`, never here.
 */
const LEDGER_CCXT_CLASS: Partial<Record<string, ExchangeErrorCode>> = {
  'ledger.insufficient_funds': 'InsufficientFunds',
};

const TRADE_ERROR_MAP: Record<TradeErrorCode, Arm> = {
  /** No such listing. A bot should drop it from its rotation. */
  'trade.market_not_found': { ccxt: 'BadSymbol', status: 404 },
  /** An operator halted this listing. Same client action as unknown: stop. */
  'trade.market_not_tradable': { ccxt: 'BadSymbol', status: 403 },
  /** Spot service cannot serve this market kind (futures/options listing). */
  'trade.market_kind_unsupported': { ccxt: 'BadSymbol', status: 403 },
  /**
   * A futures listing this deployment does not take orders on
   * (`TRADE_FUTURES_ENABLED` off).
   *
   * `NotSupported` and not `BadSymbol`: the symbol is real, the ticker and the
   * orderbook answer for it, and `fetchMarkets` should keep returning it. What is
   * unavailable is the METHOD on this market — which is precisely what
   * `NotSupported` means in the header above ("stop calling this method
   * entirely"), and what a `BadSymbol` would get wrong by telling the bot to drop
   * a market it can still watch.
   *
   * 403 and not 501, for the reason stated at the top of this table: CCXT
   * transport wrappers retry 5xx before anything parses the body, and this is not
   * retryable — an operator has to change a variable and restart. Nor is it
   * `OnMaintenance`/503 like `spot_disabled`: nothing here is degraded or coming
   * back on its own. Futures being off is the shipped default, not an incident.
   */
  'trade.futures_disabled': { ccxt: 'NotSupported', status: 403 },

  /**
   * Between sessions (FX weekend, CME break). Deliberately NOT BadSymbol: the
   * identical order is fine on Monday, and a bot that drops EUR/USD every
   * Saturday never trades it again.
   */
  'trade.market_closed': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.mode_limit_only': { ccxt: 'InvalidOrder', status: 400 },
  'trade.opening_window': { ccxt: 'InvalidOrder', status: 400 },
  'trade.higher_risk_zone': { ccxt: 'InvalidOrder', status: 400 },
  'trade.zone_setting_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.zone_cap_exceeded': { ccxt: 'InvalidOrder', status: 400 },
  'trade.rpi_unavailable': { ccxt: 'InvalidOrder', status: 400 },
  'trade.mode_cancel_only': { ccxt: 'InvalidOrder', status: 400 },
  'trade.mode_post_only': { ccxt: 'InvalidOrder', status: 400 },
  'trade.market_halted': { ccxt: 'BadSymbol', status: 403 },
  /**
   * Operator halt of ALL markets. New submits refuse. Cancel stays — not
   * BadSymbol: dropping every symbol would strand rest. Not 5xx: halt-all never
   * expires; resume-all is the only reopen, and CCXT retries 5xx.
   */
  'trade.venue_halted': { ccxt: 'InvalidOrder', status: 403 },
  /**
   * Operator reduce-only of one market. Opens/increases refuse. Reduce, close,
   * and cancel stay — not BadSymbol: dropping the symbol would strand a position.
   */
  'trade.market_reduce_only': { ccxt: 'InvalidOrder', status: 403 },
  /**
   * Operator post-only of one market. Non-post-only submits refuse. Post-only
   * rest and cancel stay — not BadSymbol: dropping the symbol would strand rest.
   */
  'trade.market_post_only': { ccxt: 'InvalidOrder', status: 403 },
  /**
   * Operator prelaunch of one market. Public submits refuse until OPEN. Cancel
   * of nothing is a no-op. Not BadSymbol: dropping the symbol would miss OPEN.
   * Not 5xx: prelaunch never expires; OPEN is the only reopen, and CCXT retries 5xx.
   * Distinct from halt: `open` does not clear halt; `resume` does not clear prelaunch.
   */
  'trade.market_prelaunch': { ccxt: 'InvalidOrder', status: 403 },
  /**
   * Operator expire of one market. New submits refuse. Cancel stays.
   * Not BadSymbol: dropping the symbol would strand rest.
   * Not 5xx: expire never auto-reopens; resume/open do not clear it, and CCXT retries 5xx.
   * Distinct from halt: `resume` does not reopen expire. Distinct from prelaunch: `open` does not clear expire.
   */
  'trade.market_expired': { ccxt: 'InvalidOrder', status: 403 },
  /**
   * Operator delist of one market. New submits refuse. Cancel stays.
   * Not BadSymbol: dropping the symbol would strand rest.
   * Not 5xx: delist never auto-reopens; resume does not clear it, and CCXT retries 5xx.
   * Distinct from expire: expire refuse code stays `market_expired`.
   */
  'trade.market_delisted': { ccxt: 'InvalidOrder', status: 403 },
  'trade.market_suspended': { ccxt: 'BadSymbol', status: 403 },
  'trade.lifecycle_authority_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_dossier_required': { ccxt: 'BadSymbol', status: 403 },
  'trade.lifecycle_dossier_invalid': { ccxt: 'BadSymbol', status: 403 },
  'trade.lifecycle_readiness_socket': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_transition_partial': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_transition_unknown': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_recovery_required': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Hold reply lost and the idempotency read did not answer. Same key retries. Not a cancel. */
  'trade.hold_unknown': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Hold reply lost and the idempotency read showed no hold. Same key may place again. */
  'trade.hold_not_booked': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.product_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.matching_market_missing': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.matching_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** The bracket entry filled but its exit was not placed; the same request retried places it. */
  'trade.bracket_exit_failed': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /**
   * Matching 404 MarketNotFound. Listed here, engine holds no book.
   * Not BadSymbol (do not drop the listing) and not 5xx (engine answered).
   * WS sister is 404 NoBook.
   */
  'trade.no_book': { ccxt: 'ExchangeError', status: 404 },
  'trade.lifecycle_wrong_market': { ccxt: 'BadSymbol', status: 403 },
  'trade.market_status_unknown': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_authority_stale': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_proof_mismatch': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /**
   * Schedule key not in `TRADING_SCHEDULES` — misconfiguration, not a weekend.
   * BadRequest so bots do not retry Monday expecting the same key to work.
   */
  'trade.unknown_schedule': { ccxt: 'BadRequest', status: 400 },
  /** `asset_class` outside the instrument-model authority. */
  'trade.unknown_asset_class': { ccxt: 'BadRequest', status: 400 },
  /**
   * Convert/TWAP on FX. NotSupported 403 — stop calling convert on this symbol;
   * it is not crypto spot. Do not invent an FX mid from the spot book.
   */
  'trade.fx_not_spot': { ccxt: 'NotSupported', status: 403 },
  /**
   * FX holiday calendar unpublished. BadRequest — owner publishes days;
   * empty list is not "no holidays". Not a Monday retry.
   */
  'trade.fx_holiday_calendar_unpublished': { ccxt: 'BadRequest', status: 400 },
  /**
   * FX holiday (venue-local date). 503 like weekend — retry after the holiday.
   * Distinct so bots do not treat it as a generic session close.
   */
  'trade.fx_holiday': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /**
   * Production listing/place of forex/commodity refuse-closed at socket.forex-settlement
   * (D26-P1-T7 / T9 — needs D26-P0-05 + fiat settle rails; never invent settlement).
   * Not a symbol to drop forever if the owner later closes the socket — BadRequest.
   */
  'trade.unsettled_asset_class_listing': { ccxt: 'BadRequest', status: 400 },
  /**
   * Options listing refused: D26-P0-05 settlement asset law unset (SOCKET §13).
   * BadRequest — operator publishes ADR then stamps TRADE_OPTIONS_SETTLEMENT_ASSET_LAW;
   * not a symbol to drop. Never invent live set / settlement asset / refuse matrix.
   */
  'trade.options_settlement_law_unset': { ccxt: 'BadRequest', status: 400 },
  /**
   * Options listing refused: D7 settlement fixing not configured.
   * BadRequest — operator sets TRADE_OPTIONS_SETTLEMENT_FIXING; not a symbol to drop.
   */
  'trade.options_fixing_unconfigured': { ccxt: 'BadRequest', status: 400 },
  /**
   * Options half-list (missing strike/type/expiry) or terms on non-options kind.
   */
  'trade.options_terms_incomplete': { ccxt: 'BadRequest', status: 400 },
  /**
   * Real-money futures list/enable refused: insurance fund empty (DIRECTION:33).
   * BadRequest — operator must capitalise the fund; not a symbol to drop forever.
   */
  'trade.insurance_fund_empty': { ccxt: 'BadRequest', status: 400 },
  /**
   * Dated futures listing/place: no expiry. BadRequest — operator supplies
   * expiry; not a symbol to drop. Never trade it as a perp.
   */
  'trade.dated_futures_expiry_required': { ccxt: 'BadRequest', status: 400 },
  /**
   * Dated futures half-list (expiry on a perp, dated terms on non-futures).
   */
  'trade.dated_futures_terms_incomplete': { ccxt: 'BadRequest', status: 400 },
  /**
   * Dated futures listing/place: TRADE_FUTURES_SETTLEMENT_FIXING empty.
   * BadRequest — operator stamps fixing; not a symbol to drop.
   */
  'trade.dated_futures_fixing_unconfigured': { ccxt: 'BadRequest', status: 400 },
  /**
   * Inverse contract family: no inverse P&L formula is published. NotSupported — stop asking for it.
   */
  'trade.inverse_family_unsupported': { ccxt: 'NotSupported', status: 403 },
  /** Linear listing whose settle asset is not the quote asset. BadRequest — operator fixes the listing. */
  'trade.futures_settle_asset_mismatch': { ccxt: 'BadRequest', status: 400 },
  /** USDC settle asset not configured. BadRequest — owner configures it; not a symbol to drop. */
  'trade.futures_settle_asset_unconfigured': { ccxt: 'BadRequest', status: 400 },
  /** Family or settle asset on a non-futures listing. */
  'trade.futures_family_terms_incomplete': { ccxt: 'BadRequest', status: 400 },
  /** Pre-market params blank. BadRequest — owner publishes the numbers; nothing is invented. */
  'trade.premarket_params_unset': { ccxt: 'BadRequest', status: 400 },
  /**
   * Expiry job: owner settlement price blank. BadRequest — never last trade.
   */
  'trade.dated_futures_settlement_price_unset': { ccxt: 'BadRequest', status: 400 },
  /**
   * Dated contract past listed expiry. InvalidOrder 403 — not operator expire.
   */
  'trade.dated_futures_expired': { ccxt: 'InvalidOrder', status: 403 },
  /** Operator kill-switch across the whole spot plane — venue-wide, retryable. */
  'trade.spot_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.seed_disabled': { ccxt: 'OnMaintenance', status: 503 },
  /** The token buyback's own door (`spot/buyback-door.ts`); svc-token is its only caller. */
  'trade.buyback_house_maker': { ccxt: 'InvalidOrder', status: 409 },
  'trade.buyback_invalid': { ccxt: 'BadRequest', status: 400 },
  'trade.buyback_in_flight': { ccxt: 'InvalidOrder', status: 409 },
  'trade.buyback_conflict': { ccxt: 'InvalidOrder', status: 409 },
  'trade.buyback_book_unreadable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.seed_must_make': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_disabled': { ccxt: 'OnMaintenance', status: 503 },
  /** Cash to a coin through a crypto leg: the two-leg plan is not built (J-cex-spot-11 #11). */
  'trade.convert_two_leg_unbuilt': { ccxt: 'NotSupported', status: 501 },
  'trade.convert_pair_unlisted': { ccxt: 'BadSymbol', status: 400 },
  /** The owner has not set the sweep interval: like the other unset convert settings, retry once it is set. */
  'trade.convert_limit_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.convert_limit_conflict': { ccxt: 'InvalidOrder', status: 409 },
  'trade.convert_limit_not_found': { ccxt: 'OrderNotFound', status: 404 },
  'trade.convert_limit_not_waiting': { ccxt: 'InvalidOrder', status: 409 },
  'trade.standing_instruction_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.convert_quote_missing': { ccxt: 'OrderNotFound', status: 404 },
  'trade.convert_quote_expired': { ccxt: 'InvalidOrder', status: 409 },
  'trade.convert_expiry_missing': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_amounts_missing': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_source_missing': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.convert_not_owner': { ccxt: 'PermissionDenied', status: 403 },
  /** DIRECTION §8 desk law unpublished — refuse-closed, not invent. */
  'trade.otc_desk_law_blank': { ccxt: 'OnMaintenance', status: 503 },
  'trade.otc_settle_refused': { ccxt: 'OnMaintenance', status: 503 },
  'trade.otc_stake_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.otc_stake_gate': { ccxt: 'PermissionDenied', status: 403 },
  'trade.otc_not_owner': { ccxt: 'PermissionDenied', status: 403 },
  'trade.otc_no_reference_price': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.otc_invalid_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.otc_invalid_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.otc_bad_spread': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.otc_quote_expired': { ccxt: 'InvalidOrder', status: 409 },
  'trade.otc_last_look_forbidden': { ccxt: 'InvalidOrder', status: 409 },
  'trade.otc_quote_missing': { ccxt: 'OrderNotFound', status: 404 },
  'trade.otc_already_settled': { ccxt: 'InvalidOrder', status: 409 },
  'trade.rfq_missing_size': { ccxt: 'InvalidOrder', status: 400 },
  'trade.rfq_size_not_set': { ccxt: 'OnMaintenance', status: 503 },
  'trade.rfq_below_minimum': { ccxt: 'InvalidOrder', status: 400 },
  'trade.rfq_missing_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.rfq_already_bound': { ccxt: 'InvalidOrder', status: 409 },
  'trade.rfq_allocation_refused': { ccxt: 'OnMaintenance', status: 503 },
  'trade.rfq_give_up_refused': { ccxt: 'OnMaintenance', status: 503 },

  'trade.order_type_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.request_expired': { ccxt: 'InvalidOrder', status: 400 },
  'trade.stp_mode_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.tag_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_tag': { ccxt: 'InvalidOrder', status: 400 },
  'trade.fee_currency_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.fee_currency_ifc_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.fee_ifc_index_unset': { ccxt: 'InvalidOrder', status: 400 },
  /** svc-token did not answer the stake discount: retry later, nothing was held. */
  'trade.fee_ifc_discount_unavailable': { ccxt: 'OnMaintenance', status: 503 },
  'trade.trigger_source_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_price': { ccxt: 'InvalidOrder', status: 400 },
  /** JSON number on an OCO/bracket leg — decimal string required. */
  'trade.ieee_money': { ccxt: 'InvalidOrder', status: 400 },
  'trade.below_min_notional': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_invalid_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_missing_id': { ccxt: 'BadRequest', status: 400 },
  /** Place without clientOrderId — permanent fix for the request shape. */
  'trade.client_order_id_required': { ccxt: 'InvalidOrder', status: 400 },
  /** Caller reused an idempotency identity for a different order command. */
  'trade.client_order_id_conflict': { ccxt: 'InvalidOrder', status: 409 },
  /**
   * Identity S2S ownership consult failed. Retryable — same posture as
   * `trade.perks_unavailable`: we will not guess ownership while identity is down.
   */
  'trade.sub_account_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Missing or foreign sub-account. Permanent for this id + principal. */
  'trade.sub_account_denied': { ccxt: 'PermissionDenied', status: 403 },
  /** Soft-revoked sub-account — create a new book; do not retry the same id. */
  'trade.sub_account_revoked': { ccxt: 'PermissionDenied', status: 403 },
  /** Email not proved yet (RC-identity-01). Permanent until the user confirms the email. */
  'trade.email_proof_required': { ccxt: 'PermissionDenied', status: 403 },
  /** Identity email-proof read failed or was off-contract. Retryable; fails closed. */
  'trade.identity_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },

  'trade.order_not_found': { ccxt: 'OrderNotFound', status: 404 },
  'trade.invalid_cursor': { ccxt: 'BadRequest', status: 400 },
  /**
   * Cancelling an order that already filled or cancelled. CCXT venues answer
   * InvalidOrder here rather than OrderNotFound, because the order does exist
   * and a client that re-fetches will find it in a terminal state.
   */
  'trade.order_not_open': { ccxt: 'InvalidOrder', status: 409 },
  /** The native L3 queue is not readable now. Retryable; never answered from L2 sizes. */
  'trade.queue_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Someone else's order. Not "not found" — do not leak existence either way. */
  'trade.not_owner': { ccxt: 'PermissionDenied', status: 403 },

  'trade.convert_no_liquidity': { ccxt: 'OrderNotFillable', status: 400 },
  /** House inventory short at settle — customer hold already released; re-quote. */
  'trade.convert_liquidity_unavailable': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.convert_insufficient_depth': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.convert_bad_depth': { ccxt: 'OrderNotFillable', status: 400 },
  /** Quote went stale between quote and accept — re-quote and try again. */
  'trade.convert_price_moved': { ccxt: 'InvalidOrder', status: 409 },

  'trade.convert_spread_too_high': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.convert_bad_spread': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Owner convert spread unpublished — refuse-closed, not invent 10. */
  'trade.convert_spread_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Owner convert quote TTL unpublished — refuse-closed, not invent 15000. */
  'trade.convert_quote_ttl_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Owner market-buy cap unpublished — refuse-closed, not invent 200. */
  'trade.slippage_cap_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.spread_limit_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Owner close tolerance unpublished — a stop or a reduce-only close refuses, never an invented 5%. */
  'trade.close_slippage_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.slippage_tolerance_invalid': { ccxt: 'InvalidOrder', status: 400 },
  /** Owner market-sell / flatten floor unpublished — same cap, not an unbounded sell. */
  'trade.protection_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Operator price band, open-order cap or minimum order value unpublished for the pair — refuse-closed, never a default. */
  'trade.price_band_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.open_orders_cap_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.min_notional_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /**
   * Owner pre-trade limits (#4725). The order is well-formed but breaches a
   * published risk limit: InvalidOrder, 422, not retryable unchanged. Shrink
   * the order (or wait for the position / loss to recover) and resubmit.
   */
  'trade.limit_max_order': { ccxt: 'InvalidOrder', status: 422 },
  'trade.limit_max_position': { ccxt: 'InvalidOrder', status: 422 },
  'trade.limit_max_loss': { ccxt: 'InvalidOrder', status: 422 },
  'trade.limit_max_open_orders': { ccxt: 'InvalidOrder', status: 422 },
  /** TRADE_MAX_OPEN_ORDERS set but not a whole number: refuse new resting orders, not an unbounded book. */
  'trade.max_open_orders_invalid': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Owner MM seed half-spread/step unpublished — refuse-closed, not invent 10. */
  'trade.mm_seed_bps_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /**
   * No price source. This is the honesty rule in error form: we refuse rather
   * than quote a number we cannot source. Retryable — a feed can come back.
   */
  'trade.no_reference_price': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Rank/perk lookup failed; we will not guess a fee tier. Retryable. */
  'trade.perks_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },

  'trade.dust_fill': { ccxt: 'ExchangeError', status: 500 },
  'trade.fee_exceeds_fill': { ccxt: 'ExchangeError', status: 500 },
  /**
   * Owner TRADE_FEE_SCHEDULE unpublished. Place/fill refuse — never listing
   * 10/20. Operator publishes; not a retry loop and not a symbol to drop.
   */
  'trade.fee_schedule_blank': { ccxt: 'BadRequest', status: 400 },
  /** This product has no published rate. The spot rate is not a substitute. */
  'trade.fee_product_unpublished': { ccxt: 'BadRequest', status: 400 },
  'trade.rebate_recipe_unavailable': { ccxt: 'BadRequest', status: 400 },
  'trade.min_fee_recipe_unavailable': { ccxt: 'BadRequest', status: 400 },
  /**
   * Paper markets do not settle. Not a venue fault and not a retry: funding
   * the zero hold to make tradeFill succeed is the bug this refuses.
   */
  'trade.paper_fill_refused': { ccxt: 'NotSupported', status: 403 },
  /** The owner's paper starting amount is blank: refused by name, never a made-up balance. */
  'trade.paper_options_balance_unset': { ccxt: 'BadRequest', status: 400 },
  /** Paper buying power is short. Paper figures only: no real balance was read. */
  'trade.paper_options_buying_power': { ccxt: 'InsufficientFunds', status: 400 },
  'trade.paper_option_no_position': { ccxt: 'InvalidOrder', status: 422 },
  'trade.paper_option_terms_incomplete': { ccxt: 'BadSymbol', status: 400 },
  /** The contract is at or past its expiry: it takes no new paper order. */
  'trade.paper_option_expired': { ccxt: 'InvalidOrder', status: 400 },
  /** An IOC or FOK paper order the contract's quote can't fill now: refused, nothing placed or held. */
  'trade.paper_option_not_marketable': { ccxt: 'InvalidOrder', status: 400 },
  /** A post-only paper order that would fill at once against the quote: refused, nothing placed. */
  'trade.paper_option_post_only': { ccxt: 'InvalidOrder', status: 400 },
  /** The contract's quote asset is not the paper options balance's: the two are never mixed. */
  'trade.paper_option_asset_mismatch': { ccxt: 'BadSymbol', status: 400 },
  'trade.hold_uncovered': { ccxt: 'ExchangeError', status: 500 },
  /** Raised on the bus cancel path only, never on a request: the fill settles first, then the cancel is redelivered. */
  'trade.cancel_ahead_of_fill': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** An amend arrived while an engine-matched fill is not yet in trade.fills; wait for the fill and retry. */
  'trade.amend_ahead_of_fill': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** A close waits for a fill the ledger has not paid; the fill-booking control pays it, then the order closes. */
  'trade.fill_unpaid': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** Raised by the operator reconcile only, never on a request: an engine miss waits for the owner's floor. */
  'trade.engine_miss_unproven': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /**
   * Funded engine-miss whose fills do not prove no fill. Hold stays.
   * Not retryable by the caller — operator break, not a bot backoff loop.
   */
  'trade.reconcile_unknown_engine_miss': { ccxt: 'ExchangeError', status: 500 },
  /**
   * A fill sequence is already owned by a DIFFERENT match, so settling would
   * alias two trades onto one ledger idempotency key.
   *
   * `ExchangeError`/500 rather than `ExchangeNotAvailable`/503, and the
   * difference is the instruction the status carries. A 503 tells every bot in
   * the fleet to back off and try again, and retrying is exactly wrong here:
   * the sequence stays taken until an operator repairs the book's journal, so a
   * retry storm would hammer a venue that cannot answer and bury the one log
   * line that explains why. The order did not happen, its hold is intact, and a
   * human has to look.
   */
  'trade.fill_sequence_conflict': { ccxt: 'ExchangeError', status: 500 },
  'trade.engine_sequence_regressed': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.missing_expire_at': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_expiry': { ccxt: 'InvalidOrder', status: 400 },
  'trade.engine_clock_missing': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_oco_trigger': { ccxt: 'InvalidOrder', status: 400 },
  'trade.oco_stop_limit_required': { ccxt: 'InvalidOrder', status: 400 },
  'trade.oco_price_order': { ccxt: 'InvalidOrder', status: 400 },
  'trade.cancel_all_after_rejected': { ccxt: 'InvalidOrder', status: 400 },
  'trade.cancel_all_after_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.oco_sibling_terminal': { ccxt: 'InvalidOrder', status: 400 },
  'trade.position_flat': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_tif': { ccxt: 'InvalidOrder', status: 400 },
  'trade.min_qty_exceeds_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.iceberg_display_missing': { ccxt: 'InvalidOrder', status: 400 },
  'trade.iceberg_display_not_smaller': { ccxt: 'InvalidOrder', status: 400 },
  'trade.iceberg_display_invalid': { ccxt: 'InvalidOrder', status: 400 },
  'trade.iceberg_symbol_cap': { ccxt: 'InvalidOrder', status: 409 },
  'trade.stop_trigger_invalid': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_strike': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_expiry': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_stop_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_trail': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_mark': { ccxt: 'InvalidOrder', status: 400 },
  'trade.aon_iceberg': { ccxt: 'InvalidOrder', status: 400 },
  'trade.peg_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.midpoint_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.relative_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.auction_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.benchmark_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  /** Matching refused self_trade. Incoming does not rest; rest stays. Not retryable. */
  'trade.self_trade': { ccxt: 'InvalidOrder', status: 400 },
  /**
   * Collar requested without caller min and max. Matching refuses missing_collar.
   * Trade does not invent last or mid. Not retryable.
   */
  'trade.missing_collar': { ccxt: 'InvalidOrder', status: 400 },
  /**
   * Submit price is outside the caller collar. Matching refuses outside_collar.
   * Trade does not invent last or mid. Not retryable.
   */
  'trade.outside_collar': { ccxt: 'InvalidOrder', status: 400 },
  /** Combo without named legs. Matching refuses missing_combo_legs. Not retryable. */
  'trade.missing_combo_legs': { ccxt: 'InvalidOrder', status: 400 },
  /** Combo leg without a ratio. Matching refuses missing_ratio. Not retryable. */
  'trade.missing_ratio': { ccxt: 'InvalidOrder', status: 400 },
  /** Combo take disagrees with the resting combo. Matching refuses combo_disagrees. Not retryable. */
  'trade.combo_disagrees': { ccxt: 'InvalidOrder', status: 400 },
  /** Combo is not independent option legs. Matching refuses combo_unsupported. Not retryable. */
  'trade.combo_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  /** Combo legs would each take a hold. Trade does not post per-leg invented money. Not retryable. */
  'trade.combo_double_hold': { ccxt: 'InvalidOrder', status: 400 },
  /**
   * Place/fill/ledger missing session or API-key id. Not retryable — the
   * credential must carry sid or kid; trade does not invent a session.
   */
  'trade.auth_attribution_missing': { ccxt: 'AuthenticationError', status: 403 },
  /**
   * Chart window is longer than the request's own limit, or that limit is over
   * 720. Not retryable: the same selection fails again, and a 5xx would make a
   * client repeat it.
   */
  'trade.candles_range_point_cap': { ccxt: 'BadRequest', status: 400 },

  'trade.algo_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.algo_invalid_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_invalid_schedule': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_unsupported_kind': { ccxt: 'NotSupported', status: 400 },
  'trade.algo_not_found': { ccxt: 'OrderNotFound', status: 404 },
  'trade.algo_duplicate_id': { ccxt: 'InvalidOrder', status: 409 },
  'trade.algo_bad_state': { ccxt: 'InvalidOrder', status: 409 },
  'trade.algo_no_liquidity': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.algo_no_volume': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.algo_volume_immature': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.algo_price_band': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_mark_unusable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_mark_missing': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_mark_invalid': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_mark_policy_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_insufficient_balance': { ccxt: 'InsufficientFunds', status: 400 },
  'trade.bots_verification_level_not_set': { ccxt: 'PermissionDenied', status: 403 },
  'trade.bots_verification_insufficient': { ccxt: 'PermissionDenied', status: 403 },
  /** The platform paused this bot type or halted this symbol (CB-ops-03): no new bot until two founders resume it. */
  'trade.bots_paused_by_platform': { ccxt: 'PermissionDenied', status: 403 },
  'trade.algo_balance_unreadable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_child_refused': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_kind_not_built': { ccxt: 'NotSupported', status: 400 },
  'trade.algo_params_immutable': { ccxt: 'InvalidOrder', status: 400 },
  /** An algo amend only lowers the quantity. Not retryable unchanged. */
  'trade.amend_qty_up': { ccxt: 'InvalidOrder', status: 400 },
  /** An algo amend to no more than is already scheduled. Cancel instead. */
  'trade.algo_amend_below_placed': { ccxt: 'InvalidOrder', status: 400 },
  /**
   * Child cancel failed and the parent was left non-cancelled. Caller must
   * retry cancel — not treat the algo as dead (a cancel that does not cancel
   * is worse than a refused cancel).
   */
  'trade.algo_child_cancel_failed': { ccxt: 'InvalidOrder', status: 409 },
  // The schedule outlived the session that authorised it — the venue cannot act
  // on the caller's behalf, which is an availability answer, not a bad request.
  'trade.algo_principal_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_market_closed': { ccxt: 'ExchangeNotAvailable', status: 503 },
  /** ADR 2026-08-08: resume would more than double the order's own duration. */
  'trade.algo_resume_extends_too_far': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_cancel_incomplete': { ccxt: 'InvalidOrder', status: 409 },
  'trade.algo_chase_distance_required': { ccxt: 'InvalidOrder', status: 400 },
  /** Operator fat-finger cap. The order is too large. Not retryable unchanged. */
  'trade.operator_fat_finger': { ccxt: 'InvalidOrder', status: 400 },
  /** Operator price band. Not retryable at the same price. */
  'trade.price_band': { ccxt: 'InvalidOrder', status: 400 },
  /** Operator open-order throttle. Cancel one before placing another. Not a timed retry. */
  'trade.operator_throttle': { ccxt: 'InvalidOrder', status: 400 },
  /**
   * A circuit breaker is set and no reference mark exists. The order may be
   * well formed; the venue refuses every order until that reference is real.
   * 400 so a bot does not retry a missing price.
   */
  'trade.circuit_breaker_reference_unset': { ccxt: 'ExchangeError', status: 400 },
  /** Historical book snapshot interval is blank (RC-cex-spot-05); no book dataset is built until set. */
  'trade.history_book_interval_unset': { ccxt: 'NotSupported', status: 400 },
  /** Requested historical dataset id does not exist (RC-cex-spot-05). */
  'trade.history_dataset_not_found': { ccxt: 'OrderNotFound', status: 404 },
  /** A correction names a venue file: it exists, and it is the venue's record as read, never corrected. */
  'trade.history_venue_file_not_corrected': { ccxt: 'NotSupported', status: 409 },
};

/**
 * Auth failures → CCXT class.
 *
 * CCXT distinguishes `AuthenticationError` ("your credentials did not work")
 * from `PermissionDenied` ("they worked, and they are not enough"). A bot
 * re-signs on the first and gives up on the second; collapsing them makes a
 * missing scope look like a broken key and sends integrators hunting the wrong
 * bug for an afternoon.
 */
const AUTH_ERROR_MAP: Record<AuthErrorCode, Arm> = {
  'token.expired': { ccxt: 'AuthenticationError', status: 401 },
  'token.invalid': { ccxt: 'AuthenticationError', status: 401 },
  'token.malformed': { ccxt: 'AuthenticationError', status: 401 },
  /** Step-up required — the credential is valid, the session is not enough. */
  'mfa.required': { ccxt: 'AuthenticationError', status: 401 },
  'scope.denied': { ccxt: 'PermissionDenied', status: 403 },
  /** Held on the token, refused because the credential is an API key. */
  'scope.interactive_only': { ccxt: 'PermissionDenied', status: 403 },
  'tier.insufficient': { ccxt: 'PermissionDenied', status: 403 },
  'ownership.denied': { ccxt: 'PermissionDenied', status: 403 },
};

/** No edge-signed principal at all. */
export const UNAUTHENTICATED: CcxtErrorResponse = {
  status: 401,
  body: { code: 'AuthenticationError', message: 'Authentication required', intafacedCode: 'auth.required' },
};

/** Symbol that resolves to no listing — the single most common bot mistake. */
export function badSymbol(symbol: string): CcxtErrorResponse {
  return {
    status: 404,
    body: { code: 'BadSymbol', message: `market ${symbol} not found`, intafacedCode: 'trade.market_not_found' },
  };
}

/** Malformed query/path parameter that is not itself an order field. */
export function badRequest(message: string, intafacedCode: string): CcxtErrorResponse {
  return { status: 400, body: { code: 'BadRequest', message, intafacedCode } };
}

/** A route we mount on purpose and will not serve in this venue's shape. */
export function notSupported(message: string, intafacedCode: string): CcxtErrorResponse {
  return { status: 501, body: { code: 'NotSupported', message, intafacedCode } };
}

/**
 * Throttled. `retryAfter` is in seconds and is mandatory here — CCXT's
 * throttler reads it, and a RateLimitExceeded without one makes a client guess
 * the backoff, which is how a throttle turns into a ban.
 */
export function rateLimited(retryAfterSeconds: number, message = 'rate limit exceeded'): CcxtErrorResponse {
  return {
    status: 429,
    body: {
      code: 'RateLimitExceeded',
      message,
      intafacedCode: 'trade.rate_limited',
      retryAfter: Math.max(1, Math.ceil(retryAfterSeconds)),
    },
  };
}

/**
 * Jurisdiction / KYC refusal from `checkAccess`. The decision code is ours
 * (`kyc.tier_required`, geo blocks); the class a bot branches on is
 * PermissionDenied — credentials fine, this principal may not trade here.
 */
export function permissionDenied(message: string, intafacedCode: string): CcxtErrorResponse {
  return { status: 403, body: { code: 'PermissionDenied', message, intafacedCode } };
}

/**
 * A create-order body that failed schema validation. `InvalidOrder` rather than
 * `BadRequest`: it is specifically the order that is wrong, and that is the
 * branch a client's order-builder listens on.
 */
export function invalidOrder(message: string, intafacedCode = 'trade.validation_failed'): CcxtErrorResponse {
  return { status: 400, body: { code: 'InvalidOrder', message, intafacedCode } };
}

const MATCHING_UNAVAILABLE_MESSAGES: Readonly<Record<string, string>> = {
  'trade.matching_unavailable': 'Matching engine is temporarily unavailable',
  [TRADE_QUEUE_UNAVAILABLE]: 'Order book queue is temporarily unavailable',
};
const DEFAULT_MATCHING_UNAVAILABLE_MESSAGE = 'Matching engine is temporarily unavailable';

export function logMappedUpstreamError(
  log: { error(obj: Record<string, unknown>, msg: string): void } | undefined,
  err: unknown,
  mapped: CcxtErrorResponse,
): void {
  if (!log) return;
  const upstream =
    err instanceof MatchingUnavailableError
      ? err
      : err instanceof Error && err.cause instanceof MatchingUnavailableError
        ? err.cause
        : null;
  if (!upstream) return;
  log.error(
    {
      err: safeErrorFields(upstream),
      ...(upstream.upstreamDetail ? { upstreamDetail: upstream.upstreamDetail } : {}),
      status: mapped.status,
      code: mapped.body.intafacedCode,
    },
    'upstream matching request failed',
  );
}

/**
 * Map any thrown error to the CCXT wire shape, or `null` when we do not
 * recognise it.
 *
 * Returning `null` rather than a catch-all `ExchangeError` is deliberate: an
 * unrecognised throw is a bug, and it must reach the Fastify error handler and
 * the logs as a 500 rather than be quietly relabelled into something a client
 * will confidently retry forever.
 */
export function toCcxtError(err: unknown): CcxtErrorResponse | null {
  if (err instanceof TradingControlError) {
    let status = 403;
    if (err.code === 'authority.unavailable') status = 503;
    else if (err.code === 'operation.conflict') status = 409;
    return {
      status,
      body: {
        code: err.code === 'authority.unavailable' ? 'ExchangeNotAvailable' : 'PermissionDenied',
        message: err.message,
        intafacedCode: err.code,
      },
    };
  }
  if (err instanceof MatchingNoBookError) {
    // Engine answered: it does not hold this market. Not a live empty book.
    return {
      status: 404,
      body: {
        code: 'ExchangeError',
        message: err.message,
        intafacedCode: 'trade.no_book',
      },
    };
  }

  if (err instanceof MatchingUnavailableError) {
    // Retryable upstream failure (502); fixed message per code so upstream bodies stay in logs only.
    const intafacedCode = err.code || 'trade.matching_unavailable';
    return {
      status: 502,
      body: {
        code: 'ExchangeNotAvailable',
        message: MATCHING_UNAVAILABLE_MESSAGES[intafacedCode] ?? DEFAULT_MATCHING_UNAVAILABLE_MESSAGE,
        intafacedCode,
      },
    };
  }

  if (err instanceof AuthError) {
    const arm = AUTH_ERROR_MAP[err.code];
    return { status: arm.status, body: { code: arm.ccxt, message: err.message, intafacedCode: err.code } };
  }

  if (err instanceof TradeError) {
    const arm = TRADE_ERROR_MAP[err.code];
    // A TradeErrorCode with no arm cannot happen through the type system, but
    // a value crossing a service boundary is not typed. Fall back to the
    // non-retryable generic rather than inventing a retry instruction.
    if (!arm) return { status: 400, body: { code: 'ExchangeError', message: err.message, intafacedCode: err.code } };
    return { status: arm.status, body: { code: arm.ccxt, message: err.message, intafacedCode: err.code } };
  }

  if (err instanceof MoneyError) {
    // A malformed decimal on the wire — the caller's to fix.
    return { status: 400, body: { code: 'BadRequest', message: err.message, intafacedCode: 'money.invalid' } };
  }

  if (err instanceof LedgerError) {
    const intafacedCode = publicLedgerCode(err);
    if (intafacedCode === POSTING_FROZEN) {
      // Refused before the engine (see the status rule above the table).
      return { status: 400, body: { code: 'OnMaintenance', message: publicLedgerMessage(err), intafacedCode } };
    }
    if (intafacedCode === SETTLEMENT_PENDING) {
      // After the engine: the order exists, its settlement is not confirmed. Not a refusal.
      return {
        status: 503,
        body: {
          code: 'ExchangeNotAvailable',
          message: `${publicLedgerMessage(err)}; the ledger refused a later posting, so its settlement is not confirmed: read the order or trade before sending it again`,
          intafacedCode,
        },
      };
    }
    // Any other ledger refusal. A client branches on `intafacedCode`, not on
    // the class name and not on message text.
    return { status: 400, body: { code: LEDGER_CCXT_CLASS[err.code] ?? 'ExchangeError', message: err.message, intafacedCode } };
  }

  return null;
}

/** Read-only view of the mapping, for the contract test and for documentation. */
export const CCXT_ERROR_MAPPING: Readonly<Record<TradeErrorCode, Arm>> = TRADE_ERROR_MAP;
export const CCXT_AUTH_MAPPING: Readonly<Record<AuthErrorCode, Arm>> = AUTH_ERROR_MAP;
