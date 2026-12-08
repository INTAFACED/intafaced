import type { PaidSignatureGate } from './paid-signatures.js';
import { requiresLiveWalletConnection, type VenueWalletConnectionGate } from './wallet-connection.js';
import { isExplicitDevOrTest } from '@intafaced/config';
import { isPublicTestAgentKeySeed } from './agent-key.js';
import { venueGatedList, type VenueGatedBlocker, type VenueGatedContract } from './venue-gated-list.js';
import {
  VENUE_ELIGIBILITY_LEVEL_UNSET,
  venueEligibilityBlocker,
  venueEligibleInstruments,
  type VenueEligibilityLevel,
} from './venue-eligibility.js';
import { createHash } from 'node:crypto';
import { hashTypedData, type Hex, type TypedDataDefinition } from 'viem';
import { recoverInThread, type RecoverSigner } from './signer-recovery.js';
import { compare, div, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { AuthError, isApiKeyPrincipal, requireTradeTier, TIER_ORDER, tradeTier, type Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { upcomingMaintenanceFor } from '@intafaced/contracts/market-maintenance';
import type { VenueTickerRow } from '@intafaced/contracts/trade-venue-door';
import { venueBoundPrice } from './venue-price.js';
import { perpFactsOf } from './perp-facts.js';
import {
  annualisedFundingRate,
  OWNER_ONLY_INTENTS,
  VenueRefusalError,
  hasSubAccountReads,
  assertSignatureMatches,
  encodeVenueWire,
  isTestVenue,
  refuseTestVenueOutsideTest,
  type PlaceUserOrderIntent,
  type PlaceUserOrdersIntent,
  type AmendUserOrderIntent,
  type ReplaceUserOrderIntent,
  type CancelUserOrdersIntent,
  type ScheduleCancelIntent,
  type SignedScheduledCancels,
  signedScheduledCancelsOf,
  type AgentCapPending,
  type PendingAgentOrder,
  venueClientOrderId,
  ordersTakenTogether,
  cancelsTakenTogether,
  tradesSignedByOf,
  withdrawalChainOf,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueDescriptor,
  type UserVenueOrder,
  type UserVenueDepositRoute,
  type UserVenueWithdrawalTerms,
  type UserVenueMarket,
  type VenueBestPrices,
  type VenuePerpetualPrice,
  type VenueIntent,
  type VenueRefusal,
  type VenueBook,
  type AsOf,
  type VenueBookListener,
  type VenuePrint,
  type VenueTradesListener,
  type VenueSignature,
  type VenueSigner,
  type VenueSubmitOutcome,
  VENUE_CANDLE_INTERVALS,
  type VenueCandleInterval,
  withOwnOrderLabel,
  triggerChangeRule,
  type VenueOrderType,
  VENUE_ORDER_FINAL,
  withdrawalAssetOf,
} from '@intafaced/venue-contracts';
import { requireMarketSlippageCapBps } from '../spot/risk.js';
import { TradeError, type PublicTapePrint } from '../spot/types.js';
import { ANALYTICS_MAX_PRINTS, computeAnalytics, parseAnalyticsWindow } from '../spot/market-analytics.js';
import type { MarketMaintenanceBoard } from '../market-maintenance-read.js';
import type { OwnOrderNotes, PreparedActionStore, StoredVenueAction } from './prepared-action-store.js';
import { VenueRouteRefusal, type ListedVenueMarket, type VenueRouteRefusalCode, type VenueRoutingGate } from './venue-listing.js';
import { BuilderFeeVersionError, builderFeeOf, type BuilderFeeBook } from './builder-fee-versions.js';
import { requireCloseSlippageBps } from './close-slippage.js';
import {
  VENUE_ORDER_LABEL_RE,
  historyPage,
  parseHistoryQuery,
  VenueHistoryQueryError,
  type VenueHistoryPage,
} from '@intafaced/venue-contracts';
import { AMEND_KEY_PREFIX, amendTrail, type VenueAmendment } from './venue-order-history.js';
import type { FeeSaverSource } from './fee-saver-client.js';
import type { VenueWalletReads } from './http-user-venue.js';
import type { DailyLossGuard, DailyLossWarning } from './daily-loss-limit.js';
import {
  TradingRestrictionUnavailable,
  addsExposure,
  type IdentityOrderGates,
  type TradingRestrictionRead,
} from './trading-restriction.js';
import { KycGatesUnavailable, type KycGatesRead } from './kyc-gates.js';

/**
 * THE USER-VENUE DOOR (B1; project-state #1789 item 2): the signed-in customer's own account on a user-signed venue,
 * through svc-trade. Off unless `TRADE_USER_VENUE_URL` is set.
 *
 * Prepare → the customer's wallet signs → submit (packages/venue-contracts/src/user-venue.ts). What this door adds:
 *
 *   · ONE PREPARED ACTION PER BUSINESS KEY. The prepared action is stored under its key before it is returned for
 *     signing, the first signature is stored before anything is sent, and a second prepare of the key returns the stored
 *     action (one wallet prompt). A re-submit re-sends the stored bytes. After `definite: false` the caller reads back
 *     (`readBack`) and never prepares a new key for the same intent.
 *   · Withdrawal: identity's step-up (`trade.step_up.venue.withdraw`) is spent before the venue is asked to prepare it.
 *   · Our builder fee comes from the owner's values, never from the request: the builder-fee version in force when the
 *     order is prepared for signing (by venue and market group, builder-fee-versions.ts), else the boot owner value.
 *     Blank, every order refuses `builder_fee_not_published` before the venue is asked (AGENTS.md floor 8). The prepared
 *     order keeps that fee: a version that takes effect later never changes an order already prepared or signed.
 *   · The ledger posts nothing and no event is sent: the venue is the record of balances, locks, fills and withdrawals.
 *   · Only markets two operators listed are shown, and a new order goes only where our listing, routing state, dates
 *     and largest order admit it (venue-listing.ts, J-cex-spot-16), checked at preview, at prepare and at first send.
 *     A cancel is never checked against them.
 */

/**
 * A withdrawal, and every grant of authority over the venue account (builder fee, agent approve or revoke), is the person's
 * own, from an interactive session: never from an API key or a sub-account token. This is the rule `trade:withdraw` keeps
 * on the custodial side (an interactive-only scope no key may hold), so a leaked `trade:write` key can trade but can never
 * send funds out or hand the account to someone else. Checked at prepare and again at submit.
 */
export function assertInteractive(principal: Principal, kind: VenueIntent['kind']): void {
  if (!OWNER_ONLY_INTENTS.has(kind)) return;
  if (!isInteractive(principal)) {
    throw new AuthError(
      `a venue ${kind} needs the person's own signed-in session and cannot be made from an API key or a sub-account`,
      'scope.interactive_only',
    );
  }
}

/** The person's own signed-in session: neither an API key nor a sub-account token, so it may grant authority. */
export function isInteractive(principal: Principal): boolean {
  return !isApiKeyPrincipal(principal) && !principal.sub_account;
}

/**
 * A new or changed order needs `basic`, or the trading checks' clear for trading (`trd`: J-cex-spot-01 #3, OWNER 258
 * (4), read through `tradeTier`), checked before anything is read, prepared or stored. A cancel, a withdrawal and the
 * grants stay open below it: they only reduce what is on the venue, so a held account never strands its own funds there.
 */
export function assertTradingLevel(principal: Principal, kind: VenueIntent['kind']): void {
  if (kind === 'place_order' || kind === 'place_orders' || kind === 'amend_order' || kind === 'replace_order' || kind === 'move_trigger')
    requireTradeTier(principal, 'basic');
}

/**
 * A person cleared by the trading checks alone (no approved level) withdraws only to their own wallet, the venue
 * account's owner (OWNER 298); a withdrawal to any other address keeps the approved level. Refused before anything is
 * stored or asked of the venue.
 */
export function assertOwnWalletWithdrawal(principal: Principal, owner: string, intent: VenueIntent): void {
  if (intent.kind !== 'withdraw' || TIER_ORDER[principal.tier] >= TIER_ORDER.basic) return;
  if (
    String(intent.destination ?? '')
      .trim()
      .toLowerCase() !== owner.trim().toLowerCase()
  ) {
    throw new UserVenueDoorError(
      'until your identity is verified, a withdrawal goes only to your own wallet, the one this venue account belongs to',
      'trade.venue.withdraw_own_wallet_only',
      403,
    );
  }
}

/** The asset a trader withdraws from the venue to their own wallet (J-cex-spot-01 #12), whose terms the fee page lists. */
const WITHDRAWAL_ASSET = 'USDC';
const MARKET_KINDS_TTL_MS = 60_000;
/** On a symbol the list doesn't hold, the list is read again at most this often, so unlisted symbols can't each cost a venue read. */
const MARKET_MISS_REREAD_MS = 5_000;

/**
 * Opening a sub-account and moving funds into or out of one are the agent account's own actions (J-agents-21,
 * agent-account.ts): it checks the person's cap before the wallet is asked to sign a move in, and keeps the count of
 * moves the cap is held to. The plain door refuses them, at prepare and at submit, so no move reaches the venue around
 * that check.
 */
export const AGENT_ACCOUNT_INTENTS: ReadonlySet<VenueIntent['kind']> = new Set<VenueIntent['kind']>([
  'create_sub_account',
  'sub_account_transfer',
]);

/** A figure the venue published, as text; null where it published none. */
const published = (value: Amount | undefined): string | null => (value === undefined ? null : formatAmount(value));

/** The price 24 hours ago and the move since: `price` minus it, and that over it as a ratio; null where either is unknown. */
function dayMove(price: Amount | undefined, open: Amount | undefined): Pick<VenueTickerRow, 'open' | 'change' | 'changePct'> {
  const change = price === undefined || open === undefined ? undefined : sub(price, open);
  const changePct = change === undefined || open === undefined || open === ZERO ? undefined : div(change, open);
  return { open: published(open), change: published(change), changePct: published(changePct) };
}

/**
 * A perpetual's ticker row from the venue's published prices: its mark, its index, its price 24 hours ago and the mark's
 * move since then. It has no last print, high, low, bid or ask here.
 */
function perpetualTicker(p: VenuePerpetualPrice): VenueTickerRow {
  const fmt = published;
  return {
    symbol: p.symbol,
    last: null,
    high: null,
    low: null,
    baseVolume: fmt(p.baseVolume),
    quoteVolume: fmt(p.volume),
    bid: null,
    ask: null,
    spread: null,
    mark: formatAmount(p.markPrice),
    index: fmt(p.indexPrice),
    ...dayMove(p.markPrice, p.openPrice),
  };
}

/** How the agent account (agent-account.ts) calls the door for its own actions. */
export interface DoorCaller {
  readonly agentAccount?: boolean;
  /** Set only by a live strategy run (src/quant/live-run/live-runs.ts): its actions are stored under `algo:` keys. */
  readonly liveRun?: boolean;
  /** Set only by Convert (src/venue/venue-convert.ts): its orders are stored under `convert:` keys. */
  readonly convert?: boolean;
  readonly protectionEngine?: boolean;
  /** Optional ISO-8601 caller deadline (J-cex-spot-04 #7), enforced on first submit before any venue call or lock. */
  readonly requestDeadline?: string | null;
}

/** A live strategy run's keys (`algo:order:`, `algo:liquidate:`, `algo:stop:`, `algo:deploy:`): only the run stores or sends one. */
export const LIVE_RUN_KEY_PREFIX = 'algo:';

function assertLiveRunKey(key: string, caller: DoorCaller | undefined): void {
  if (key.startsWith(LIVE_RUN_KEY_PREFIX) && !caller?.liveRun) {
    throw new UserVenueDoorError(`the key ${key} belongs to a live strategy run`, 'trade.venue_live_run_only', 403);
  }
}

/**
 * A conversion's keys (`convert:<owner>:<quoteId>`, `convert:<owner>:limit:<key>`): only Convert stores or sends one, so a
 * price past its window is never signed through the plain prepare and submit routes (J-cex-spot-11 #4).
 */
export const CONVERT_KEY_PREFIX = 'convert:';

function assertConvertKey(key: string, caller: DoorCaller | undefined): void {
  if (key.startsWith(CONVERT_KEY_PREFIX) && !caller?.convert) {
    throw new UserVenueDoorError(
      `the key ${key} belongs to Convert (/api/v1/venue/convert/...), which checks the price window`,
      'trade.venue_convert_only',
      403,
    );
  }
}

/**
 * THE PERSON'S OWN SUB-ACCOUNT (J-portfolio-04 #2). Besides the agent account, a person may open a plain sub-account of
 * their own under their main venue account and move their own coins into and out of it, each signed by their wallet on the
 * main account. It is stored only under these keys, which only the plain door stores and only for these two intents:
 *
 *   · `own:sub-account:<owner>:<name>` for `create_sub_account`;
 *   · `own:move:<owner>:<id>` for `sub_account_transfer`, and only to or from a sub-account this person opened under an
 *     `own:sub-account:` key: never an agent account's, whose moves are held to the person's cap (agent-account.ts).
 *
 * Nothing leaves the venue and the ledger posts nothing: the coins only move between two accounts the same wallet owns.
 */
export const OWN_SUB_ACCOUNT_PREFIX = 'own:sub-account:';
export const OWN_MOVE_PREFIX = 'own:move:';

function isOwnSubAccountKey(kind: VenueIntent['kind'], key: string): boolean {
  if (kind === 'create_sub_account') return key.startsWith(OWN_SUB_ACCOUNT_PREFIX);
  if (kind === 'sub_account_transfer') return key.startsWith(OWN_MOVE_PREFIX);
  return false;
}

/**
 * A live strategy run's funding move (`algo:fund:<strategy>:<run>:<seq>`, J-algo-dev-06 #8): the person's wallet moves the
 * amount the deploy wizard stated from their main account into the run's own sub-account, once, before the run's agent
 * permission is signed. Only the live run stores one (`assertLiveRunKey`), and only as a move into a sub-account.
 */
const LIVE_FUND_KEY_PREFIX = 'algo:fund:';

function isLiveFundMove(intent: VenueIntent, caller: DoorCaller | undefined, key: string): boolean {
  return (
    intent.kind === 'sub_account_transfer' &&
    intent.direction === 'into_sub_account' &&
    intent.amount > 0n &&
    caller?.liveRun === true &&
    key.startsWith(LIVE_FUND_KEY_PREFIX)
  );
}

function assertDoorMay(intent: VenueIntent, caller: DoorCaller | undefined, key: string): void {
  const kind = intent.kind;
  if (AGENT_ACCOUNT_INTENTS.has(kind) && !caller?.agentAccount && !isOwnSubAccountKey(kind, key) && !isLiveFundMove(intent, caller, key)) {
    throw new UserVenueDoorError(
      `a venue ${kind} is made only through the agent account (/api/v1/venue/agent-accounts), which holds it to the person's cap`,
      'trade.venue_agent_account_only',
      403,
    );
  }
}

/** The key prefix of an order the person's assistant placed through its agent key (agent-orders.ts, J-agents-21 #7). */
export const AGENT_ORDER_PREFIX = 'agent:order:';

/** The origin an order stored under `businessKey` carries: `agent:<keyId>` for the assistant's, else `null` (the person's own). */
export function orderOriginOf(businessKey: string): string | null {
  if (!businessKey.startsWith(AGENT_ORDER_PREFIX)) return null;
  const keyId = businessKey.slice(AGENT_ORDER_PREFIX.length).split(':')[0] ?? '';
  return UUID_RE.test(keyId) ? `agent:${keyId.toLowerCase()}` : null;
}

export const VENUE_WITHDRAW_STEP_UP_SCOPE = 'trade.step_up.venue.withdraw' as const;

/** Identity's step-up request id is at most 128 characters. */
const STEP_UP_REQUEST_ID_MAX = 128;
const BUSINESS_KEY_RE = /^[a-z][a-z0-9.-]*:.+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

/** One venue book watch and everyone reading it (`watchPublicBook`). */
interface BookWatch {
  stop: () => void;
  readonly listeners: Set<VenueBookListener>;
  last: { readonly book: AsOf<VenueBook> } | { readonly refusal: VenueRefusal } | null;
}

/** One venue trades watch and everyone reading it (`watchPublicTrades`): the newest prints heard, oldest first. */
interface TradesWatch {
  stop: () => void;
  readonly listeners: Set<VenueTradesListener>;
  held: readonly VenuePrint[] | null;
  refusal: VenueRefusal | null;
}

/** How many of a market's newest prints a trades watch holds, for a reader who joins it later. */
const TRADES_WATCH_HELD = 30;

export type UserVenueDoorCode =
  | 'trade.instant_cap_unset'
  | 'trade.instant_cap_invalid'
  | 'trade.instant_over_cap'
  | 'trade.slippage_invalid'
  | 'trade.slippage_above_cap'
  | 'trade.user_venue_off'
  /** The venue sends its book only when read, so no reader can be pushed it. Not `not_offered`: it has a book. */
  | 'trade.venue_book_not_pushed'
  | 'trade.venue_trades_not_pushed'
  | 'trade.paid_signatures_spent'
  | 'trade.paid_signature_ceiling_unset'
  | 'trade.paid_signatures_unavailable'
  | 'trade.wallet_sanctioned'
  | 'trade.wallet_sanctions_unset'
  | 'trade.wallet_connection_none'
  | 'trade.wallet_connection_expired'
  | 'trade.wallet_connection_unavailable'
  | 'trade.demo_unavailable'
  | 'trade.request_expired'
  | 'trade.cancel_all_after_rejected'
  | 'trade.cancel_all_after_unset'
  | 'trade.venue.withdraw_own_wallet_only'
  | 'trade.venue_request_invalid'
  | 'trade.venue_together_owner_only'
  | 'trade.venue_order_not_resting'
  | 'trade.venue_order_amount_raise'
  | 'trade.venue_order_price_change'
  | 'trade.replace_not_offered'
  | 'trade.venue_order_is_trigger'
  // J-derivatives-04 #6: a whole-position take profit and stop loss rest, and another whole close was asked for.
  | 'trade.venue_whole_close_taken'
  | 'trade.equity_licence_unset'
  | 'trade.venue_account_mode_unknown'
  | 'trade.venue_action_key_invalid'
  | 'idempotency.conflict'
  | 'idempotency.in_progress'
  | 'idempotency.key_invalid'
  | 'trade.venue_orders_page_max_unset'
  | 'trade.venue_orders_limit_invalid'
  | 'trade.invalid_cursor'
  | 'trade.invalid_filter'
  | 'trade.order_label_invalid'
  | 'trade.venue_order_not_found'
  | 'trade.venue_builder_fee_changed'
  | 'trade.venue_action_unknown'
  | 'trade.venue.price_outside_protection'
  // A venue market order on a book whose spread is wider than the owner's spread limit (J-cex-spot-03 #2).
  | 'trade.venue.spread_too_wide'
  | 'trade.venue_agent_account_only'
  | 'trade.venue_live_run_only'
  | 'trade.venue_action_other_venue'
  | 'trade.venue_unknown'
  | 'trade.venue_action_key_reserved'
  | 'trade.venue_session_key_reused'
  | 'trade.venue_session_pending'
  // Every named-agent place on the main account is held by another named agent, so the venue would refuse the approval.
  | 'trade.venue_session_places_full'
  | 'trade.venue_session_none'
  | 'trade.venue_session_unavailable'
  | 'trade.public_agent_key_seed'
  | 'trade.venue_session_superseded'
  | 'trade.venue_session_signed_out'
  | 'trade.venue_own_key_misused'
  | 'trade.venue_sub_account_not_own'
  | 'trade.venue_send_not_own'
  | 'trade.pq_account_check_unavailable'
  // J-derivatives-12 #4 #5: the eligibility level for the venue's perpetuals (venue-eligibility.ts), and the builder-fee read.
  | 'trade.venue_eligibility_level_unset'
  | 'trade.venue_eligibility_level_insufficient'
  | 'trade.venue_builder_fees_unmounted'
  // Convert's venue sell quotes (venue-sell-quotes.ts, J-cex-spot-17 #8).
  | 'trade.venue_sell_quote_unwired'
  | 'trade.venue_sell_quote_market_unknown'
  | 'trade.venue_sell_quote_not_spot'
  | 'trade.venue_sell_quote_key_reused'
  // Convert on the person's own venue account (venue-convert.ts, J-cex-spot-11).
  | 'trade.venue_convert_only'
  | 'trade.venue_convert_unwired'
  | 'trade.convert_disabled'
  | 'trade.convert_window_unset'
  | 'trade.convert_quote_unknown'
  | 'trade.convert_quote_expired'
  | 'trade.convert_quote_key_reused'
  | 'trade.convert_pair_unlisted'
  | 'trade.convert_cash_not_offered'
  | 'trade.convert_cash_not_enough'
  | 'trade.convert_cash_leg_refused'
  | 'trade.convert_cash_leg_unknown'
  | 'trade.convert_no_price'
  | 'trade.convert_amount_too_small'
  | 'trade.convert_amount_not_on_lot'
  | 'trade.convert_price_not_on_tick'
  | VenueRouteRefusalCode
  // J-derivatives-07 #5: the auto-deleveraging acknowledgement routes are off here, or name a version the venue replaced.
  | 'trade.venue_adl_acks_unmounted'
  | 'trade.venue_adl_version_stale'
  // J-cex-spot-14 #9: venue market analytics window validation.
  | 'trade.analytics_window_unset'
  | 'trade.analytics_window_invalid'
  // The person's own daily loss limit (daily-loss-limit.ts): reached with blocking on, or unreadable while blocking.
  | 'trade.daily_loss_limit_reached'
  | 'trade.daily_loss_unreadable'
  // Identity's trading restriction (trading-restriction.ts, J-support-public-20 #7) and self-freeze: held, self-frozen, or unreadable.
  | 'trade.account_restricted'
  | 'trade.account_frozen_self'
  | 'trade.account_restriction_unavailable'
  // The person's email proof (spot/email-proof.ts, J-identity-01 #8): never proved, or unreadable.
  | 'trade.email_proof_required'
  | 'trade.identity_unavailable'
  | 'trade.capability_inactive'
  | 'trade.capability_required'
  | 'trade.kyc_gates_unavailable';

/**
 * The trading session's keys (J-wallet-22 #8, D-venue-09; src/venue/session-key.ts): the owner's `approve_agent` for a
 * session key is stored under `session-key:<accountId>:<venueId>:<sessionId>`, and its `revoke_agent` under
 * `session-key-end:` with the same tail. Only the session routes prepare under these keys, so the rule "a new session
 * approves a new key, never one used before" cannot be walked around through the plain prepare route.
 */
export const SESSION_KEY_PREFIX = 'session-key:';
export const SESSION_KEY_END_PREFIX = 'session-key-end:';
const RESERVED_KEY_PREFIXES = [SESSION_KEY_PREFIX, SESSION_KEY_END_PREFIX] as const;

export interface PrepareOptions extends DoorCaller {
  /** Set only by the session routes (session-key.ts): lets the action be stored under a reserved session key. */
  readonly sessionKey?: boolean;
  /**
   * Set only by the signal desk (the alert names its own worst price) and an own agent's order (its worst price is the
   * owner's agent bound, own-agent-trading.ts): the owner's spot protection is not applied.
   */
  readonly ownWorstPrice?: boolean;
  /**
   * Set only by a stop move (protections.ts `create` with `replaces`, or `move` on a venue that moves no trigger in place):
   * the venue's client id of the resting stop or take profit the new one replaces, checked there as resting, of the same
   * role, symbol and side. The one-whole-close rule
   * judges the new one without it, as it judges a `replace_order`.
   */
  readonly replacesClose?: string;
}

export class UserVenueDoorError extends Error {
  constructor(
    message: string,
    readonly code: UserVenueDoorCode,
    readonly status: number,
  ) {
    super(message);
    this.name = 'UserVenueDoorError';
  }
}

/**
 * Errors thrown by a submit's checks on an action never sent (`send`, while it has no stored signature): nothing reached
 * the venue, whatever the error's status. The REST reply says so (`sent: false`, user-venue-rest.ts `venueRefusalReply`),
 * so the app reads even a 503 there as a refusal, never as an order that may have been sent.
 */
const thrownBeforeSending = new WeakSet<object>();
export function refusedBeforeSending(err: unknown): boolean {
  return typeof err === 'object' && err !== null && thrownBeforeSending.has(err);
}
/**
 * This request's own copy of the error, marked: an error object several waiting requests share (the one venue connect,
 * `venue()`) is never marked for a request that may have sent its action.
 */
function markedBeforeSending(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return error;
  const own: object = Object.create(Object.getPrototypeOf(error), Object.getOwnPropertyDescriptors(error));
  thrownBeforeSending.add(own);
  return own;
}

/** A sent action the venue definitely refused: it did nothing, and its key only ever replays that refusal. */
function refusedApproval(row: StoredVenueAction): boolean {
  const o = row.lastOutcome;
  return row.signature !== null && o?.definite === true && !o.accepted;
}
/** The same test for a sent order: the venue placed nothing under its client order id. */
const refusedOrder = refusedApproval;
/** A retried order's later tries are stored under `<its key>:retry:<n>` (`retryOrderKey`). */
const ORDER_RETRY_INFIX = ':retry:';
/**
 * A cancel that was signed and is not known to have been taken: its answer was lost, or the venue refused it.
 * A cancel is safe to send twice (the second finds the order gone), so the next press is a new try under its own key,
 * never the stuck one replayed: a lost answer must never leave a stop the person can no longer move or cancel.
 */
const cancelNotTaken = (row: StoredVenueAction): boolean =>
  row.signature !== null && !(row.lastOutcome?.definite === true && row.lastOutcome.accepted);
/**
 * A move of a stop or take profit the venue definitely answered: that move is done. The next press to the same trigger
 * (a stop dragged away and back) is a new move under its own try, never the old one replayed while the venue holds
 * another trigger. An unsigned or unanswered move is still the same action, sent at most once.
 */
const moveAnswered = (row: StoredVenueAction): boolean => row.signature !== null && row.lastOutcome?.definite === true;
/**
 * A press by the person, not one of our own senders (an agent account, a live run, Convert, the protection engine), which
 * prepare and submit a cancel under the key they chose and read its stored answer themselves.
 */
const personPresses = (caller: DoorCaller): boolean =>
  !caller.agentAccount && !caller.liveRun && !caller.convert && !caller.protectionEngine;

/** The key a fixed agent's approval was first prepared under: a retry's `:<n>` taken off (`fixedAgentApprovalKey`). */
const approvalBase = (key: string) => key.replace(/:\d+$/, '');

/** The longest Idempotency-Key header accepted (DV-auth-03). */
export const IDEMPOTENCY_KEY_MAX = 255;
/** How long one request may hold a key's send before another request can take it over (a crashed request). */
const SEND_CLAIM_MS = 30_000;
/**
 * How far past a signed action's nonce window (`PreparedVenueAction.expiresAtMs`, on the venue's clock) our own clock
 * must be before an action with no answer, which the venue has no record of, is read as refused: room for our clock
 * running ahead of the venue's.
 */
const NONCE_WINDOW_MARGIN_MS = 10 * 60 * 1000;

/** An action withdrawn before it was signed (`UserVenueDoor.withdrawUnsent`): never signed, refused for good. */
const withdrawnOutcome = (row: StoredVenueAction): VenueSubmitOutcome | null =>
  row.signature === null && row.lastOutcome?.definite === true && !row.lastOutcome.accepted ? row.lastOutcome : null;
/**
 * An agent approval sent while the venue still removes an agent ended moments before is refused `agent_removal_pending`
 * (Hyperliquid holds the removal a few seconds). The same signed approval is sent again after each pause, at most this
 * many times: 4 pauses of 2 s, well inside the app's 15-second request timeout and this door's send claim.
 */
const REMOVAL_PENDING_RESENDS = 4;
const REMOVAL_PENDING_PAUSE_MS = 2_000;
/** What the person reads when the venue still holds the removal after the last pause. */
const REMOVAL_PENDING_WORDS = 'the venue is still ending your last trading session; nothing was approved: try again in a few seconds';

/**
 * The business key an order sent with an `Idempotency-Key` header is stored and placed under (J-developer-05): the same
 * header always gives the same key, so the venue always sees the same client order id for it and places at most one
 * order. The header is the developer's own API-level key: it is hashed into ours, never used as a ledger key, and the
 * store keeps keys per person, so two people's headers never meet.
 */
export function orderKeyOfIdempotencyKey(header: string | null | undefined): string {
  const k = header ?? '';
  if (k.length < 1 || k.length > IDEMPOTENCY_KEY_MAX || !/^[\x21-\x7e]+$/.test(k)) {
    throw new UserVenueDoorError(
      `the Idempotency-Key must be 1 to ${IDEMPOTENCY_KEY_MAX} visible ASCII characters with no spaces`,
      'idempotency.key_invalid',
      400,
    );
  }
  return `order:api:${createHash('sha256').update(k).digest('hex')}`;
}

/**
 * What we know of one order sent through this door, by its key (J-developer-05 #5). `accepted` carries the venue's
 * record of the order. `unknown` is a send with no definite answer yet: it is never shown as failed or filled, and a
 * retry on the same key re-sends the same signed bytes, so the venue places it at most once. `refused` is the venue's
 * definite refusal; `not_sent` an order prepared and signed nowhere yet.
 */
export interface VenueOrderByKey {
  readonly actionKey: string;
  readonly venueClientOrderId: string | null;
  /** When our record of the order was stored, before it was signed; absent where it was not read from that record. */
  readonly placedAt?: Date;
  /** `agent:<keyId>` when the person's assistant placed it through its agent key (shown "by your assistant"), else `null`. */
  readonly origin: string | null;
  readonly state: 'accepted' | 'unknown' | 'refused' | 'not_sent';
  /** Why the state is unknown: the venue did not answer this read, or it has no record of the order yet. */
  readonly reason?: 'venue_down' | 'not_on_venue_yet';
  readonly order: UserVenueOrder | null;
  readonly refusal?: VenueRefusal;
  /** The venue's as-of time of what is shown, or null when the venue was not reached. */
  readonly asOf: Date | null;
}

export interface VenueOrderPage {
  readonly orders: readonly VenueOrderByKey[];
  /** Pass it as `cursor` for the next page; null on the last page. */
  readonly nextCursor: string | null;
}

/** Our own record of one venue order (`UserVenueDoor.orderRecord`, J-cex-spot-06 #5 #10, J-derivatives-04 #2). */
export interface VenueOrderRecordOfOurs {
  /** The venue's display name for this order. */
  readonly venueName: string;
  /** When the venue says the order was placed; null on a venue that keeps no order history. */
  readonly placedAt: Date | null;
  readonly origin: UserVenueOrder['origin'];
  readonly originRef: string | null;
  readonly label: string | null;
  readonly amendments: readonly VenueAmendment[];
  readonly builderFee: {
    /** The rate the order was signed with, scaled bps. */
    readonly chargedBps: Amount;
    /** The rate published when it was placed; null when that version can't be read. */
    readonly publishedBps: Amount | null;
    /** The discount on our fee, in basis points of it (2500 is a quarter off); null when the published rate is unknown. */
    readonly discountBps: number | null;
  } | null;
}

/** Parse the owner value for the largest page of orders: blank is null (every list refuses); anything else 1 to 1000. */
export function parseOrdersPageMax(raw: string | undefined): number | null {
  const v = (raw ?? '').trim();
  if (v === '') return null;
  if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 1000) {
    throw new Error(`TRADE_USER_VENUE_ORDERS_PAGE_MAX must be a whole number 1 to 1000, got ${JSON.stringify(raw)}`);
  }
  return Number(v);
}

function encodeCursor(row: { createdAt: Date; businessKey: string }): string {
  return Buffer.from(JSON.stringify({ t: row.createdAt.toISOString(), k: row.businessKey })).toString('base64url');
}

function decodeCursor(cursor: string | undefined): { createdAt: Date; businessKey: string } | null {
  if (cursor === undefined || cursor === '') return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { t?: unknown; k?: unknown };
    const at = new Date(typeof v.t === 'string' ? v.t : '');
    if (typeof v.k === 'string' && v.k !== '' && !Number.isNaN(at.getTime())) return { createdAt: at, businessKey: v.k };
  } catch {
    /* refused below */
  }
  throw new UserVenueDoorError('cursor must be the nextCursor of the previous page', 'trade.invalid_cursor', 400);
}

/** The owner values for our builder fee. `null` when either is blank: orders then refuse. */
export interface BuilderFeeValue {
  readonly address: string;
  /** Scaled decimal bps, as `PlaceUserOrderIntent.builderFee.feeBps`. */
  readonly feeBps: Amount;
}

/** Read the two owner values. Both blank, or either blank, is `null`; a set value that is malformed stops the boot. */
export function parseBuilderFee(address: string | undefined, feeBps: string | undefined): BuilderFeeValue | null {
  const a = (address ?? '').trim().toLowerCase();
  const f = (feeBps ?? '').trim();
  if (a === '' || f === '') return null;
  if (!ADDRESS_RE.test(a)) throw new Error(`TRADE_USER_VENUE_BUILDER_ADDRESS must be a 0x address, got ${JSON.stringify(address)}`);
  let fee: Amount;
  try {
    fee = parseAmount(f);
  } catch {
    throw new Error(`TRADE_USER_VENUE_BUILDER_FEE_BPS must be a decimal number of basis points, got ${JSON.stringify(feeBps)}`);
  }
  if (fee < 0n) throw new Error('TRADE_USER_VENUE_BUILDER_FEE_BPS must not be negative');
  return { address: a, feeBps: fee };
}

/**
 * Our builder address alone (TRADE_USER_VENUE_BUILDER_ADDRESS), published even while the fee is blank, so a person can
 * still read and revoke the approval they gave it (J-derivatives-30 #1). Blank is null.
 */
export function parseBuilderAddress(address: string | undefined): string | null {
  const a = (address ?? '').trim().toLowerCase();
  if (a === '') return null;
  if (!ADDRESS_RE.test(a)) throw new Error(`TRADE_USER_VENUE_BUILDER_ADDRESS must be a 0x address, got ${JSON.stringify(address)}`);
  return a;
}

/** A venue the door reaches, with the chain its actions name and its deposit route when it has one. */
export type ConnectedUserVenue = UserVenue & {
  readonly chainId?: number;
  readonly depositRoute?: UserVenueDepositRoute | null;
  /** Where the person's browser makes their own-wallet reads itself (http-user-venue.ts `VenueWalletReads`). */
  readonly walletReads?: VenueWalletReads | null;
};

export interface UserVenueDoorDeps {
  /** Reach the venue. Called until it succeeds; its descriptor is checked against APP_ENV each time it connects. */
  readonly connect: () => Promise<ConnectedUserVenue>;
  /** The RAW `process.env.APP_ENV`. */
  readonly appEnv: string | undefined;
  /** The RAW `process.env.INTAFACED_BETA_POSTURE`: `test-networks` beside APP_ENV `staging` also lets a TEST venue run (the beta posture). */
  readonly betaPosture?: string;
  readonly agentKeySeed?: string;
  readonly store: PreparedActionStore;
  readonly stepUp: StepUpCheck;
  readonly builder: BuilderFeeValue | null;
  /**
   * Our builder address, published on its own even while the fee is blank (`parseBuilderAddress`): where a person's
   * approval is read and revoked (J-derivatives-30). Absent: the address of `builder`, if any.
   */
  readonly builderAddress?: string | null;
  /**
   * The owner's market price protection in basis points (TRADE_MARKET_SLIPPAGE_CAP_BPS), or null when blank. Every spot
   * market order is checked against it here, on preview and on prepare: blank refuses `trade.slippage_cap_unset`, and a
   * worst price past the bound refuses `trade.venue.price_outside_protection`. Never a default.
   */
  readonly slippageCapBps: number | null;
  /**
   * The owner's spread limit for a spot market order in basis points (TRADE_MARKET_SPREAD_LIMIT_BPS), or null/absent when
   * blank: blank refuses `trade.spread_limit_unset`, and a venue spread wider than it refuses `trade.venue.spread_too_wide`,
   * on preview and on prepare, before anything is prepared. Never a default.
   */
  readonly spreadLimitBps?: number | null;
  /**
   * The owner's largest instant order (TRADE_INSTANT_ORDER_MAX_QUOTE), as a value in the market's quote asset, or
   * null/absent when blank: an order sent without its review (`PrepareRequest.instant`) worth more refuses
   * `trade.instant_over_cap`; blank refuses every instant order `trade.instant_cap_unset`. A reviewed order is untouched.
   */
  readonly instantOrderMaxQuote?: Amount | null;
  /**
   * The owner's close tolerance in basis points (TRADE_CLOSE_SLIPPAGE_BPS, close-slippage.ts), or null/absent when blank.
   * `status` publishes it for the desk's closes; blank refuses a perpetual's reduce-only market or IOC order
   * `trade.close_slippage_unset`, on preview and on prepare. Never a default.
   */
  readonly closeSlippageBps?: number | null;
  /** The builder-fee book of the fee schedule version in force at `at` (null: none, the boot `builder` fee applies). */
  readonly builderFeesAt?: (at: Date) => Promise<BuilderFeeBook | null>;
  readonly now: () => Date;
  /** Who a signature over a digest recovers to, lowercase; throws on bytes that recover to no one. Default: this thread. */
  readonly recoverSigner?: RecoverSigner;
  /** Pause this long before sending again (an approval the venue refused while it removes an ended agent). Default: a timer. */
  readonly wait?: (ms: number) => Promise<void>;
  /** Our listings, routing states and largest routed orders (J-cex-spot-16). */
  readonly listings: VenueRoutingGate;
  /** Owner value: the largest page of `GET /api/v1/venue/orders`. Null (blank) refuses every list. */
  readonly ordersPageMax?: number | null;
  /**
   * What lowers our builder fee on one person's order (J-campaigns-09 #2 #3): their rank's `feeDiscountBps` (svc-identity)
   * and a fee-saver coupon (svc-campaigns). Absent: every order carries the builder fee in force.
   */
  readonly feeDiscounts?: BuilderFeeDiscounts;
  /**
   * The owner's published dead-man timeouts in seconds (TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC), or null/absent when blank
   * (J-cex-spot-07): a venue scheduled cancel is armed only with one of them, and blank refuses
   * `trade.cancel_all_after_unset`. Timeout 0 (remove it) is always allowed. Never a default.
   */
  readonly scheduledCancelTimeouts?: readonly number[] | null;
  /**
   * The owner's eligibility level for the venue's perpetuals (TRADE_USER_VENUE_ELIGIBILITY_LEVEL, J-derivatives-12 #5):
   * `{ level: null }` when blank, so no account is eligible and a new perpetual position refuses. The service always
   * wires it (venue/wire.ts); absent only in a unit test that does not exercise it, where no position is checked.
   */
  readonly eligibility?: { readonly level: VenueEligibilityLevel | null };
  /** Published market maintenance windows from svc-notify (J-cex-spot-14 #5); absent in tests without notify. */
  readonly maintenanceBoard?: MarketMaintenanceBoard;
  /**
   * The person's own daily loss limit (daily-loss-limit.ts): at or past it, a fresh opening order the person prepares
   * warns (advisory) or is refused (blocking); a reduce-only order is never held. Absent: no limit is checked.
   */
  readonly dailyLoss?: DailyLossGuard;
  /**
   * Identity's trading restriction (J-support-public-20 #7) and email proof (RC-identity-01, J-identity-01 #8), one read
   * per new order that adds exposure, before the venue is asked to prepare it and again before an order never sent is
   * sent. wire.ts always passes it.
   */
  readonly tradingRestriction?: TradingRestrictionRead;
  /**
   * Identity's KYC capability gates (`kyc.gates.read`, I-kyc-compliance-07): checked per new order that adds exposure,
   * refusing when `trade_crypto` is `inactive` or not `active`, or unreadable (fail closed). wire.ts always passes it.
   */
  readonly kycGates?: KycGatesRead;
  /**
   * The monthly ceiling on signatures at the owner's paid wallet provider (paid-signatures.ts): asked before anything the
   * owner's wallet signs is prepared. Absent, nothing is counted.
   */
  readonly paidSignatures?: PaidSignatureGate;
  /**
   * Live venue-wallet connection and wallet sanctions check (wallet-connection.ts): asked at `prepare` and again at the
   * first `submit` for every non-protective action (exempting cancels, `revoke_agent`, and engine-sent reduce-only
   * stops), before the venue is asked or anything is stored. Outside APP_ENV dev/test, an absent gate fails closed.
   */
  readonly walletConnection?: VenueWalletConnectionGate;
  /**
   * svc-protocol's answer to which post-quantum account a wallet owns: a `usd_send` goes only there (J-wallet-27 #3).
   * Separate from `walletConnection`, so the send's check is on wherever svc-protocol is reachable; absent, every send refuses.
   */
  readonly pqAccounts?: Pick<VenueWalletConnectionGate, 'ownPqAccount'>;
}

/**
 * The two discounts on our builder fee. Each is a fraction OF the fee in basis points (5000 is half of it), never of the
 * venue's fee. `rankBps` answers null when the rank cannot be read (that discount is skipped and logged); `coupons` is
 * null when svc-campaigns is not wired (no coupon is asked for). svc-campaigns unreachable: the whole discount is skipped
 * and logged and the order carries the normal builder fee in force. A discount that cannot be read is never guessed.
 */
export interface BuilderFeeDiscounts {
  readonly rankBps: (userId: string) => Promise<number | null>;
  readonly coupons: FeeSaverSource | null;
  readonly skipped?: (what: 'rank' | 'coupon', userId: string, orderKey: string) => void;
}

/** What priced our builder fee on an order: the winning discount and where it came from (`null`: none applied). */
export type BuilderFeeDiscount =
  | { readonly source: 'coupon'; readonly bps: number; readonly code: string; readonly voucherId: string }
  | { readonly source: 'rank'; readonly bps: number }
  | null;

/** A tenth of a basis point, scaled: the finest builder fee a venue takes (Hyperliquid's `f`). */
const TENTH_BPS = parseAmount('0.1');

/**
 * Our builder fee less `discountBps` of it, floored to a tenth of a basis point: the discount never charges more than it
 * promises, and the venue takes the rate it is given.
 */
export function discountedBuilderFee(feeBps: Amount, discountBps: number): Amount {
  if (!Number.isInteger(discountBps) || discountBps <= 0) return feeBps;
  const off = BigInt(Math.min(discountBps, 10_000));
  const lowered = (feeBps * (10_000n - off)) / 10_000n;
  return lowered - (lowered % TENTH_BPS);
}

/** The owner's spread limit, or `trade.spread_limit_unset` ("protection not set") when blank or not an integer 1–5000. */
export function requireMarketSpreadLimitBps(bps: number | null | undefined): number {
  if (bps == null || !Number.isInteger(bps) || bps < 1 || bps > 5000)
    throw new TradeError(
      'protection not set: the owner spread limit for a market order (TRADE_MARKET_SPREAD_LIMIT_BPS) is unset; place a limit order',
      'trade.spread_limit_unset',
    );
  return bps;
}

/** The venue's best ask is further above its best bid than `limitBps` of the bid. A missing side is never "within". */
export function spreadTooWide(best: Pick<VenueBestPrices, 'bid' | 'ask'>, limitBps: number): boolean {
  if (best.bid === null || best.ask === null || best.bid <= 0n) return false;
  return (best.ask - best.bid) * 10_000n > best.bid * BigInt(limitBps);
}

/**
 * A market order's furthest worst price under the protection: a buy at most the best ask plus `capBps`, a sell at
 * least the best bid less it, on the venue's price rule rounded toward the market (`venueBoundPrice`), as the
 * desk's `slippageLimit`. Null with no price.
 */
export function marketProtectionBound(
  side: 'buy' | 'sell',
  best: Pick<VenueBestPrices, 'bid' | 'ask'>,
  capBps: number,
  tick: Amount,
): Amount | null {
  const reference = side === 'buy' ? best.ask : best.bid;
  if (reference === null || reference <= 0n || tick <= 0n) return null;
  const one = 10_000n;
  const ratio = BigInt(capBps);
  const moved = side === 'buy' ? (reference * (one + ratio)) / one : (reference * (one - ratio)) / one;
  const bound = venueBoundPrice(side, { moved, reference, tick });
  return bound > 0n ? bound : null;
}

export interface PrepareRequest {
  readonly owner: string;
  readonly subAccount?: string | null;
  readonly signer: VenueSigner;
  readonly intent: VenueIntent;
  /** Required for an intent with no key of its own (amend, approvals, leverage); ignored for an order or a withdrawal. */
  readonly actionKey?: string | null;
  /** Withdrawals: the identity step-up approval id the customer confirmed. */
  readonly stepUpApprovalId?: string | null;
  /**
   * The request's `Idempotency-Key` header (J-developer-05). An order sent with one is stored and placed under
   * `orderKeyOfIdempotencyKey(header)`, which becomes its `clientOrderKey`.
   */
  readonly idempotencyKey?: string | null;
  /**
   * Optional ISO-8601 caller deadline (J-cex-spot-04 #7). If already passed when a fresh action is prepared or submitted,
   * the door refuses `trade.request_expired` before asking the venue, spending step-up, or locking anything. Waived on
   * replay of an already-stored action.
   */
  readonly requestDeadline?: string | null;
  /**
   * An order whose signed send the venue definitely refused is prepared afresh, under a try key of its own
   * (`<key>:retry:<n>`) and the same client order key, so the same client order id goes to the venue once more under a
   * new nonce (J-derivatives-33 #5: a failed close retried alone). An order the venue took, or one whose answer is not
   * known, answers its stored action, as without it: it is never sent again by this.
   */
  readonly retryRefused?: boolean;
  /**
   * True when the desk sends this order at once, with instant placement on and no review: it is held to the largest
   * instant order (`UserVenueDoorDeps.instantOrderMaxQuote`, or the trader's own lower `instantMaxQuote`).
   */
  readonly instant?: boolean | null;
  /** The trader's own largest instant order, a positive decimal in the quote asset; it lowers the owner value, never raises it. */
  readonly instantMaxQuote?: string | null;
  /**
   * The trader's own slippage for a market order, in whole bps from 1 to the owner's cap: the worst price is bounded by
   * it instead of the owner's cap. Above the cap refuses `trade.slippage_above_cap`. Absent: the owner's cap.
   */
  readonly slippageBps?: number | null;
}

export interface PreparedAnswer {
  readonly actionKey: string;
  readonly prepared: PreparedVenueAction;
  /** True when this key was already prepared: this is the stored action, not a new one. */
  readonly reused: boolean;
  readonly signed: boolean;
  readonly lastOutcome: VenueSubmitOutcome | null;
  /** An advisory daily loss limit reached (or unreadable) on a fresh opening order: the order is still prepared. */
  readonly warnings?: readonly DailyLossWarning[];
}

export interface SubmitAnswer {
  readonly actionKey: string;
  readonly outcome: VenueSubmitOutcome;
  /** Where to read the action back when `outcome.definite` is false. */
  /** Orders signed together are read back each by its own client id (`venueClientOrderIds`, in the order sent). */
  readonly readBack:
    { readonly venueClientOrderId: string } | { readonly venueClientOrderIds: readonly string[] } | { readonly nonce: string } | null;
  /** True when this is the stored answer of an earlier send: nothing was sent again. */
  readonly replayed: boolean;
}

function invalid(message: string): never {
  throw new UserVenueDoorError(message, 'trade.venue_request_invalid', 400);
}

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T/;

/** Parse an optional ISO-8601 `requestDeadline` to epoch ms, or null when omitted; malformed refuses 400 invalid. */
function parseRequestDeadline(requestDeadline: string | null | undefined): number | null {
  if (requestDeadline === undefined || requestDeadline === null) return null;
  if (typeof requestDeadline !== 'string' || !ISO_TIMESTAMP_RE.test(requestDeadline)) {
    invalid('requestDeadline must be an ISO-8601 timestamp');
  }
  const at = Date.parse(requestDeadline);
  if (Number.isNaN(at)) invalid('requestDeadline must be an ISO-8601 timestamp');
  return at;
}

/** Refuse a caller deadline that has already passed (J-cex-spot-04 #7), before any venue call, hold or step-up. */
function assertRequestDeadline(requestDeadline: string | null | undefined, now: Date): void {
  const at = parseRequestDeadline(requestDeadline);
  if (at !== null && at <= now.getTime()) {
    throw new UserVenueDoorError('the request deadline has passed; nothing was prepared, signed or locked', 'trade.request_expired', 400);
  }
}

const SIDES: ReadonlySet<unknown> = new Set(['buy', 'sell']);
const ORDER_TYPES: ReadonlySet<unknown> = new Set(['limit', 'market']);
const TIMES_IN_FORCE: ReadonlySet<unknown> = new Set(['GTC', 'IOC', 'ALO']);
const positive = (v: unknown): boolean => typeof v === 'bigint' && v > 0n;

/**
 * An order intent's own fields, checked before any listing, venue or store read: a malformed one is this door's typed
 * `trade.venue_request_invalid`, never an error thrown deeper in.
 */
/**
 * The slippage a market order is bounded by: the owner's cap, or the trader's own tighter one. Never looser than the
 * owner's cap, and never a value that is not a whole number of bps of at least 1.
 */
function traderSlippageBps(ownerCapBps: number, traderBps: number | null | undefined): number {
  if (traderBps === undefined || traderBps === null) return ownerCapBps;
  if (typeof traderBps !== 'number' || !Number.isInteger(traderBps) || traderBps < 1) {
    throw new UserVenueDoorError(
      'your slippage is a whole number of basis points, at least 1; nothing was prepared',
      'trade.slippage_invalid',
      400,
    );
  }
  if (traderBps > ownerCapBps) {
    throw new UserVenueDoorError(
      `your slippage of ${traderBps} bps is above the owner's cap of ${ownerCapBps} bps; nothing was prepared`,
      'trade.slippage_above_cap',
      422,
    );
  }
  return traderBps;
}

/**
 * An order sent without its review is held to the largest instant order: the owner value, lowered by the trader's own
 * cap. Its value is its amount at its price (a market order's worst price), in the quote asset. Blank owner value
 * refuses every instant order; a reviewed order is never held to it.
 */
function assertInstantOrderCap(
  intent: PlaceUserOrderIntent,
  ownerMaxQuote: Amount | null | undefined,
  traderMaxQuote: string | null | undefined,
): void {
  if (ownerMaxQuote === undefined || ownerMaxQuote === null) {
    throw new UserVenueDoorError(
      'the largest instant order is not set by the owner, so no order is sent without its review; review the order to place it',
      'trade.instant_cap_unset',
      503,
    );
  }
  let cap = ownerMaxQuote;
  if (traderMaxQuote !== undefined && traderMaxQuote !== null) {
    let own: Amount;
    try {
      own = parseAmount(traderMaxQuote);
    } catch {
      own = ZERO;
    }
    if (compare(own, ZERO) <= 0) {
      throw new UserVenueDoorError(
        'your largest instant order is a positive amount; nothing was prepared',
        'trade.instant_cap_invalid',
        400,
      );
    }
    if (compare(own, cap) < 0) cap = own;
  }
  const value = mul(intent.amount, intent.price, 'ceil');
  if (compare(value, cap) > 0) {
    throw new UserVenueDoorError(
      `this order is worth ${formatAmount(value)}, above the largest instant order of ${formatAmount(cap)}; review it to place it. Nothing was prepared`,
      'trade.instant_over_cap',
      422,
    );
  }
}

/** TRADE_INSTANT_ORDER_MAX_QUOTE at start-up: blank is null (every instant order refuses); anything but a positive decimal stops the boot. */
export function parseInstantOrderMaxQuote(raw: string | null | undefined): Amount | null {
  const text = (raw ?? '').trim();
  if (text === '') return null;
  const value = parseAmount(text);
  if (compare(value, ZERO) <= 0) throw new Error('TRADE_INSTANT_ORDER_MAX_QUOTE must be a positive decimal, or blank');
  return value;
}

function assertPlaceIntent(intent: PlaceUserOrderIntent): void {
  const i = intent as unknown as Record<string, unknown>;
  if (typeof i.symbol !== 'string' || !/^\S{1,64}$/.test(i.symbol)) invalid('symbol must be a venue market symbol');
  if (!SIDES.has(i.side)) invalid('side must be buy or sell');
  if (!ORDER_TYPES.has(i.type)) invalid('type must be limit or market');
  if (!positive(i.amount)) invalid('amount must be a positive decimal string');
  if (!positive(i.price)) invalid('price must be a positive decimal string (on a market order, the worst price accepted)');
  if (!TIMES_IN_FORCE.has(i.timeInForce)) invalid('timeInForce must be GTC, IOC or ALO');
  if (typeof i.reduceOnly !== 'boolean') invalid('reduceOnly must be true or false');
  if (typeof i.clientOrderKey !== 'string') invalid('clientOrderKey must be the business key of this order');
  if (i.label !== undefined && i.label !== null) {
    if (typeof i.label !== 'string' || !VENUE_ORDER_LABEL_RE.test(i.label)) {
      throw new UserVenueDoorError('A label is up to 36 letters, digits and . _ : - with no spaces.', 'trade.order_label_invalid', 400);
    }
  }
}

/**
 * Orders signed together (`place_orders`, J-derivatives-03 #9): at least two orders, each checked as an order alone, each
 * under a key of the action's own (`<actionKey>:<part>`) so a retry of the action is a retry of each order. Who may sign
 * them together is `assertMaySignTogether`.
 */
function assertTogetherIntent(intent: PlaceUserOrdersIntent): void {
  const orders = (intent as { orders?: unknown }).orders;
  if (!Array.isArray(orders) || orders.length < 2) invalid('orders signed together are a list of at least two orders');
  if (typeof intent.actionKey !== 'string') invalid('actionKey must be the business key of the orders signed together');
  const keys = new Set<string>();
  for (const order of orders as PlaceUserOrderIntent[]) {
    if (!order || typeof order !== 'object' || order.kind !== 'place_order') invalid('each order signed together is a place_order');
    assertPlaceIntent(order);
    if (!order.clientOrderKey.startsWith(`${intent.actionKey}:`) || order.clientOrderKey.length <= intent.actionKey.length + 1)
      invalid(`each order signed together is keyed under the action's own key, ${intent.actionKey}:<part>`);
    keys.add(order.clientOrderKey);
  }
  if (keys.size !== orders.length) invalid('each order signed together has its own key');
}

/** A caller that is not the person at their own desk: a server-held key signs for it (an agent, a run, a protection). */
function isServerCaller(caller: DoorCaller | undefined): boolean {
  return caller?.agentAccount === true || caller?.liveRun === true || caller?.convert === true || caller?.protectionEngine === true;
}

/** The sign-in (`fam`) a session key's approval was made in: `session-key:<user>:<venue>:<fam>.<n>`. */
function signInOfSessionKey(businessKey: string): string | undefined {
  return /:([A-Za-z0-9_-]+)\.\d+$/.exec(businessKey)?.[1];
}

const TOGETHER_OWNER_ONLY =
  "orders signed together are signed by the account owner's wallet or this sign-in's own trading session key; an agent's key signs each order on its own, under its cap";

/**
 * How many orders the desk may sign together on `venue` (status `ordersPerAction`): as many as the venue takes in one
 * signed action. On a venue whose orders a trading session's key signs (Hyperliquid), that key signs them together
 * (`assertMaySignTogether`), each order still checked on its own.
 */
function deskOrdersTogether(venue: UserVenueDescriptor): number {
  return ordersTakenTogether(venue);
}

const CLIENT_ID_RE = /^\S{1,128}$/;

/**
 * A change to a resting order (J-cex-spot-05 #2, #4): lowered in place (`amend_order`) or cancelled and replaced in one
 * signed action (`replace_order`), each naming the order by the venue's own client id.
 */
function assertChangeIntent(intent: AmendUserOrderIntent | ReplaceUserOrderIntent): void {
  const i: Record<string, unknown> = { ...intent };
  if (typeof i.symbol !== 'string' || !/^\S{1,64}$/.test(i.symbol)) invalid('symbol must be a venue market symbol');
  if (typeof i.venueClientOrderId !== 'string' || !CLIENT_ID_RE.test(i.venueClientOrderId))
    invalid("venueClientOrderId must be the venue's client id of the order to change");
  if (intent.kind === 'amend_order') {
    if (!positive(i.amount)) invalid('amount must be the positive amount left after the change');
    if (!positive(i.price)) invalid('price must be a positive decimal string');
    return;
  }
  const order = i.order as PlaceUserOrderIntent | undefined;
  if (!order || typeof order !== 'object' || order.kind !== 'place_order') invalid('a replacement is a place_order');
  assertPlaceIntent(order);
  if (order.symbol !== intent.symbol) invalid('the replacement is on the market of the order it replaces');
}

/** A resting stop or take profit moved in place (J-derivatives-32): named by the venue's client id, both prices positive. */
function assertMoveTriggerIntent(intent: VenueIntent): void {
  const i: Record<string, unknown> = { ...intent };
  if (typeof i.symbol !== 'string' || !/^\S{1,64}$/.test(i.symbol)) invalid('symbol must be a venue market symbol');
  if (typeof i.venueClientOrderId !== 'string' || !CLIENT_ID_RE.test(i.venueClientOrderId))
    invalid("venueClientOrderId must be the venue's client id of the stop or take profit to move");
  if (!positive(i.triggerPrice)) invalid('triggerPrice must be a positive decimal string');
  if (!positive(i.price)) invalid('price must be a positive decimal string');
}

/** Several orders cancelled in one signed action (J-cex-spot-05 #5, #6), each named by the venue's client id, once. */
function assertCancelsIntent(intent: CancelUserOrdersIntent): void {
  const orders = (intent as { orders?: unknown }).orders;
  if (!Array.isArray(orders) || orders.length < 1) invalid('a batch cancel names at least one order');
  const ids = new Set<string>();
  for (const o of orders as { symbol?: unknown; venueClientOrderId?: unknown }[]) {
    if (!o || typeof o.symbol !== 'string' || !/^\S{1,64}$/.test(o.symbol)) invalid('each order cancelled names its market');
    if (typeof o.venueClientOrderId !== 'string' || !CLIENT_ID_RE.test(o.venueClientOrderId))
      invalid("each order cancelled is named by the venue's client id");
    ids.add(o.venueClientOrderId);
  }
  if (ids.size !== orders.length) invalid('each order in a batch cancel is named once');
}

/** `fn` over the order an intent places, or over each order it signs together; any other intent as it is. */
async function eachOrder(
  intent: VenueIntent,
  fn: (order: PlaceUserOrderIntent) => Promise<PlaceUserOrderIntent | void>,
): Promise<VenueIntent> {
  if (intent.kind === 'place_order') return (await fn(intent)) ?? intent;
  if (intent.kind === 'replace_order') return { ...intent, order: (await fn(intent.order)) ?? intent.order };
  if (intent.kind !== 'place_orders') return intent;
  const orders: PlaceUserOrderIntent[] = [];
  for (const order of intent.orders) orders.push((await fn(order)) ?? order);
  return { ...intent, orders };
}

/** Our builder fee on each order of `intent` before any discount, by its client key; null when no order carries one. */
function builderFeeBasesOf(intent: VenueIntent): Record<string, Amount> | null {
  const orders =
    intent.kind === 'place_order'
      ? [intent]
      : intent.kind === 'replace_order'
        ? [intent.order]
        : intent.kind === 'place_orders'
          ? intent.orders
          : [];
  const out: Record<string, Amount> = {};
  for (const o of orders) if (o.builderFee) out[o.clientOrderKey] = o.builderFee.feeBps;
  return Object.keys(out).length > 0 ? out : null;
}

/** The wire form with every object's keys sorted: jsonb does not keep key order, so equality never depends on it. */
function canonical(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonical);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value).sort()) out[k] = canonical((value as Record<string, unknown>)[k]);
  return out;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(encodeVenueWire(a))) === JSON.stringify(canonical(encodeVenueWire(b)));
}

/**
 * The signature bytes themselves, checked before the first signature is stored: the prepared typed data must hash to the
 * prepared digest and the bytes must recover to the prepared signer. Bad bytes are refused and never stored, so the key
 * can still complete with a good signature.
 */
async function assertSignatureRecovers(
  prepared: PreparedVenueAction,
  signature: VenueSignature,
  recoverSigner: RecoverSigner,
): Promise<void> {
  let recovered: string | null = null;
  try {
    const digest = hashTypedData(prepared.typedData as TypedDataDefinition);
    if (digest.toLowerCase() === prepared.digest.toLowerCase()) {
      recovered = await recoverSigner(digest, signature.signature as Hex);
    }
  } catch {
    recovered = null;
  }
  if (recovered !== prepared.signer.address.toLowerCase()) {
    throw new VenueRefusalError({
      venueId: prepared.venueId,
      code: 'signature_mismatch',
      detail: 'the signature bytes do not recover to the prepared signer over the prepared payload; nothing was stored or sent',
    });
  }
}

/** How many finished orders' answers one door keeps, the oldest dropped first. */
const FINISHED_ORDERS_KEPT = 20_000;

export class UserVenueDoor {
  private venuePromise: Promise<ConnectedUserVenue> | null = null;
  /** The id of the venue this door last connected to; `null` before the first connect. */
  connectedVenueId: string | null = null;

  /**
   * The venue's answer about an order sent through this door once it is finished (`VENUE_ORDER_FINAL`), by venue, account
   * and client id: a finished order's record never changes, so it is never asked about again. Open desks list every
   * order they sent every 2 s (protections, orders by key), and each open order is still read each time.
   */
  private readonly finishedOrders = new Map<string, { readonly value: UserVenueOrder; readonly asOf: Date }>();

  private keepFinished(key: string, answer: { readonly value: UserVenueOrder; readonly asOf: Date }): void {
    this.finishedOrders.delete(key);
    this.finishedOrders.set(key, answer);
    const oldest = this.finishedOrders.keys().next().value;
    if (this.finishedOrders.size > FINISHED_ORDERS_KEPT && oldest !== undefined) this.finishedOrders.delete(oldest);
  }

  constructor(private readonly deps: UserVenueDoorDeps) {}

  /** The store and clock the trading-session routes read with (session-key.ts). */
  get sessionDeps(): { readonly store: PreparedActionStore; readonly now: () => Date } {
    return { store: this.deps.store, now: this.deps.now };
  }

  /** The connected venue, checked against APP_ENV and the agent key seed. A failed connect is retried on the next call. */
  async venue(): Promise<ConnectedUserVenue> {
    if (!this.venuePromise) {
      this.venuePromise = this.deps.connect().then((v) => {
        refuseTestVenueOutsideTest(v.venue, this.deps.appEnv, this.deps.betaPosture);
        if (isPublicTestAgentKeySeed(this.deps.agentKeySeed) && v.venue.proofLevel !== 'simulator') {
          throw new UserVenueDoorError(
            `${v.venue.displayName} (${v.venue.id}, proof level ${v.venue.proofLevel}) refuses the public TEST TRADE_AGENT_KEY_SEED; mint a per-host secret seed`,
            'trade.public_agent_key_seed',
            500,
          );
        }
        this.connectedVenueId = v.venue.id;
        return v;
      });
      this.venuePromise.catch(() => {
        this.venuePromise = null;
      });
    }
    return this.venuePromise;
  }

  async status() {
    let venue: ConnectedUserVenue;
    try {
      venue = await this.venue();
    } catch (err) {
      if (err instanceof VenueRefusalError) return { enabled: true, available: false, refusal: err.refusal };
      if (err instanceof UserVenueDoorError) return { enabled: true, available: false, refusal: { code: err.code, detail: err.message } };
      return { enabled: true, available: false, refusal: { code: 'venue_down', detail: (err as Error).message } };
    }
    const test = isTestVenue(venue.venue);
    return {
      enabled: true,
      available: true,
      venue: { id: venue.venue.id, displayName: venue.venue.displayName, proofLevel: venue.venue.proofLevel },
      // How many orders the desk may sign together (J-derivatives-03 #9): 1 where a session key signs (`deskOrdersTogether`).
      ordersPerAction: deskOrdersTogether(venue.venue),
      // How the venue changes and cancels resting orders (J-cex-spot-05): in place or by cancel-and-replace signed once,
      // and how many it cancels in one signed action (0: one cancel per signature).
      amendsInPlace: venue.venue.amendsInPlace === true,
      replacesCarryBuilderFee: venue.venue.replacesCarryBuilderFee !== false,
      // Whether a resting stop or target moves in place (J-derivatives-32): dragged on the chart only where it does.
      movesTriggersInPlace: venue.venue.movesTriggersInPlace === true,
      cancelsPerAction: cancelsTakenTogether(venue.venue),
      // Who signs the venue's orders, cancels and changes: the owner's wallet, or a trading session's key it approved once.
      tradesSignedBy: tradesSignedByOf(venue.venue),
      withdrawalChainId: withdrawalChainOf(venue.venue),
      // The venue's own scheduled cancel (J-cex-spot-07), with the owner's published timeouts (null: blank); null where the
      // venue offers none.
      scheduledCancel: venue.venue.scheduledCancel
        ? {
            minLeadMs: venue.venue.scheduledCancel.minLeadMs,
            timeoutsSec: this.publishedTimeouts(),
            ...(venue.venue.scheduledCancel.firesPerDay !== undefined ? { firesPerDay: venue.venue.scheduledCancel.firesPerDay } : {}),
          }
        : null,
      test,
      ...(test ? { label: 'TEST' } : {}),
      chainId: venue.chainId ?? null,
      // Where the customer's own wallet sends a token to fund this venue account: the customer's transfer, never ours.
      deposit: venue.depositRoute ?? null,
      // Where the desk reads the person's own fills, balances and positions from their own browser (the venue's
      // public read endpoint, by address with no key), so they count against the person's IP, not this box's one. Null:
      // every read comes through this door.
      walletReads: venue.walletReads ?? null,
      builder: this.deps.builder ? { address: this.deps.builder.address, feeBps: formatAmount(this.deps.builder.feeBps) } : null,
      // J-derivatives-30 #1: our builder address alone, so an approval stays readable and revocable while the fee is blank.
      builderAddress: this.publishedBuilderAddress(),
      // The owner's close tolerance (TRADE_CLOSE_SLIPPAGE_BPS): how far the desk's reduce-only closes cross from the mark;
      // null is blank, and every such close is refused here by name.
      closeSlippageBps: this.deps.closeSlippageBps ?? null,
    };
  }

  /** The owner's published dead-man timeouts, or null when blank. */
  private publishedTimeouts(): number[] | null {
    const t = this.deps.scheduledCancelTimeouts;
    return t && t.length > 0 ? [...t] : null;
  }

  /**
   * A venue scheduled cancel as it is signed (J-cex-spot-07): offered by this venue, one of the owner's published timeouts
   * (or 0, which removes it), its time `timeoutSec` from now. The same key asked again keeps the time it was prepared with,
   * so a retry re-sends the same bytes.
   */
  private scheduleCancelIntent(venue: ConnectedUserVenue, intent: ScheduleCancelIntent, stored: VenueIntent | null): ScheduleCancelIntent {
    if (!venue.venue.scheduledCancel) {
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail: `${venue.venue.displayName} offers no scheduled cancel`,
      });
    }
    const timeoutSec = intent.timeoutSec;
    if (!Number.isSafeInteger(timeoutSec) || timeoutSec < 0)
      throw new UserVenueDoorError('the timeout must be a whole number of seconds', 'trade.cancel_all_after_rejected', 400);
    if (timeoutSec !== 0) {
      const published = this.publishedTimeouts();
      if (published === null)
        throw new UserVenueDoorError('dead-man timeouts are not published; trade does not invent one', 'trade.cancel_all_after_unset', 503);
      if (!published.includes(timeoutSec))
        throw new UserVenueDoorError(
          `${timeoutSec} seconds is not a published timeout; choose one of ${published.join(', ')}`,
          'trade.cancel_all_after_rejected',
          400,
        );
    }
    if (stored?.kind === 'schedule_cancel' && stored.timeoutSec === timeoutSec) return stored;
    return {
      kind: 'schedule_cancel',
      timeoutSec,
      time: timeoutSec === 0 ? null : new Date(this.deps.now().getTime() + timeoutSec * 1000).toISOString(),
    };
  }

  /**
   * The nonces of this person's withdrawals from `account` signed through this door (J-cex-spot-07 #5: a statement lists
   * each as the venue records it). The venue keeps no list of them; the signed actions are our own record of which exist.
   */
  async withdrawalNonces(principal: Principal, account: UserVenueAccount): Promise<string[]> {
    return (await this.signedWithdrawals(principal, account)).map((w) => w.nonce);
  }

  /**
   * This person's withdrawals from `account` signed through this door, each with the time they asked for it (when it was
   * prepared): the nonce the venue reads it by, and the time an Activity line falls back to where the venue reports none
   * (INTAFACED/intafaced#13167).
   */
  async signedWithdrawals(principal: Principal, account: UserVenueAccount): Promise<{ nonce: string; askedAt: Date }[]> {
    const rows = await this.deps.store.listByPrefix(principal.userId, '');
    return rows
      .filter(
        (r) =>
          r.signature !== null &&
          r.prepared.intent.kind === 'withdraw' &&
          r.prepared.account.venueId === account.venueId &&
          r.prepared.account.owner.toLowerCase() === account.owner &&
          (r.prepared.account.subAccount ?? null) === (account.subAccount ?? null),
      )
      .map((r) => ({ nonce: r.prepared.nonce, askedAt: r.createdAt }));
  }

  /**
   * The scheduled cancels this person signed for `account` through this door, and the venue's answers, from the store
   * (J-cex-spot-07): what a venue that publishes no read of its schedule answers the read from, so a restart or a
   * second instance reads the same schedule.
   */
  async signedScheduledCancels(principal: Principal, account: UserVenueAccount): Promise<SignedScheduledCancels> {
    const rows = await this.deps.store.signedScheduledCancels(principal.userId, {
      venueId: account.venueId,
      owner: account.owner,
      subAccount: account.subAccount ?? null,
    });
    return signedScheduledCancelsOf(
      rows.flatMap((r) =>
        r.prepared.intent.kind === 'schedule_cancel'
          ? [{ preparedAt: r.createdAt, intent: r.prepared.intent, outcome: r.lastOutcome }]
          : [],
      ),
    );
  }

  async account(owner: string, subAccount?: string | null): Promise<UserVenueAccount> {
    const o = (owner ?? '').trim().toLowerCase();
    if (!ADDRESS_RE.test(o)) invalid('owner must be the wallet address of the venue account (0x and 40 hex)');
    const venue = await this.venue();
    return { venueId: venue.venue.id, owner: o, subAccount: subAccount ?? null };
  }

  /**
   * The account a read names, where a sub-account is read only when the venue lists it under this owner's main account
   * (J-derivatives-05 #6): a sibling's id, another wallet's sub-account, is refused, never read as this person's.
   */
  async readableAccount(owner: string, subAccount?: string | null): Promise<UserVenueAccount> {
    const account = await this.account(owner, subAccount);
    if (account.subAccount === null) return account;
    const id = account.subAccount.trim().toLowerCase();
    const venue = await this.venue();
    const listed = hasSubAccountReads(venue) ? (await venue.subAccounts({ ...account, subAccount: null })).value : [];
    if (!listed.some((s) => s.subAccount.toLowerCase() === id)) {
      throw new UserVenueDoorError(
        `${id} is not one of the sub-accounts ${venue.venue.displayName} lists under this wallet's main account`,
        'trade.venue_sub_account_not_own',
        403,
      );
    }
    return account;
  }

  /** Each listed market (its kind and tick), read once a minute, so an order costs no extra venue read. */
  private marketList: { at: number; markets: Map<string, UserVenueMarket> } | null = null;

  private async market(venue: UserVenue, symbol: string): Promise<UserVenueMarket> {
    const now = this.deps.now().getTime();
    const fresh = this.marketList && now - this.marketList.at < MARKET_KINDS_TTL_MS ? this.marketList : null;
    let market = fresh?.markets.get(symbol);
    // A miss re-reads the list, so a market listed since the last read is found within seconds, but not more often than
    // once per MARKET_MISS_REREAD_MS: inside that, an unlisted symbol is refused from the list just read. A symbol with
    // our approved listing re-reads inside that window too (once per symbol per window), so a market listed on the venue
    // and approved by us just after another order's read is found at once, never refused unknown_market.
    const justRead = fresh !== null && now - fresh.at < MARKET_MISS_REREAD_MS;
    if (!market && (!justRead || (await this.listedMissMayReread(venue, symbol, now)))) {
      const markets = new Map((await venue.markets(null)).value.map((m) => [m.symbol, m] as const));
      this.marketList = { at: now, markets };
      market = markets.get(symbol);
    }
    if (!market) {
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'unknown_market', detail: `${symbol} is not listed on this venue` });
    }
    return market;
  }

  /** When each approved-listing symbol last re-read the list inside the miss window; bounded by our listings. */
  private listedMissReread = new Map<string, number>();

  /** True when `symbol` has our approved listing and has not re-read the list in the last MARKET_MISS_REREAD_MS. */
  private async listedMissMayReread(venue: UserVenue, symbol: string, now: number): Promise<boolean> {
    const last = this.listedMissReread.get(symbol);
    if (last !== undefined && now - last < MARKET_MISS_REREAD_MS) return false;
    if (!(await this.deps.listings.shown(venue.venue.id, new Date(now))).has(symbol)) return false;
    this.listedMissReread.set(symbol, now);
    return true;
  }

  private async marketKind(venue: UserVenue, symbol: string): Promise<'spot' | 'perpetual'> {
    return (await this.market(venue, symbol)).kind;
  }

  /** The worst price `assertMarketProtection` allows a market order on `symbol`, with its refusals (Convert's quote). */
  async marketWorstPrice(symbol: string, side: 'buy' | 'sell'): Promise<Amount> {
    const venue = await this.venue();
    const cap = requireMarketSlippageCapBps(this.deps.slippageCapBps);
    const market = await this.market(venue, symbol);
    const best = venue.bestPrices ? (await venue.bestPrices(symbol)).value : null;
    const bound = best ? marketProtectionBound(side, best, cap, market.tickSize) : null;
    if (bound === null) {
      throw new TradeError(
        `${symbol} has no ${side === 'buy' ? 'ask' : 'bid'} on the venue to bound a market ${side} by the price protection; place a limit order`,
        'trade.no_reference_price',
      );
    }
    return bound;
  }

  /**
   * A market order is bounded by the owner's price protection, here and not only in the browser: blank refuses
   * `trade.slippage_cap_unset`; no best price on the side it meets refuses `trade.no_reference_price` (never an
   * unbounded order); a worst price past the bound refuses `trade.venue.price_outside_protection`. A limit order is
   * not touched. On perpetuals, a blank slippage cap refuses market opens (`!reduceOnly`, J-derivatives-02 #5) while
   * reduce-only closes always pass and, with a cap published, the futures ticket's typed worst price goes to the venue.
   */
  private async assertMarketProtection(venue: UserVenue, intent: PlaceUserOrderIntent, traderBps?: number | null): Promise<void> {
    // A reduce-only close that takes the book now (a market order, or an IOC limit at a close's worst price) on a
    // perpetual is priced by the owner's close tolerance (close-slippage.ts): blank refuses before anything is prepared.
    const takesNow = intent.type === 'market' || intent.timeInForce === 'IOC';
    if (intent.reduceOnly && takesNow && (await this.market(venue, intent.symbol)).kind !== 'spot') {
      requireCloseSlippageBps(this.deps.closeSlippageBps);
    }
    if (intent.type !== 'market') return;
    const market = await this.market(venue, intent.symbol);
    if (market.kind !== 'spot') {
      if (!intent.reduceOnly) requireMarketSlippageCapBps(this.deps.slippageCapBps);
      return;
    }
    const cap = traderSlippageBps(requireMarketSlippageCapBps(this.deps.slippageCapBps), traderBps);
    const spreadLimit = requireMarketSpreadLimitBps(this.deps.spreadLimitBps);
    if (typeof intent.price !== 'bigint') invalid('a market order carries its worst price as a decimal string');
    const best = venue.bestPrices ? (await venue.bestPrices(intent.symbol)).value : null;
    if (best && spreadTooWide(best, spreadLimit)) {
      throw new UserVenueDoorError(
        `the venue's spread on ${intent.symbol} (bid ${formatAmount(best.bid!)}, ask ${formatAmount(best.ask!)}) is wider than the owner's spread limit of ${spreadLimit} bps; no market order is prepared, place a limit order`,
        'trade.venue.spread_too_wide',
        422,
      );
    }
    const bound = best ? marketProtectionBound(intent.side, best, cap, market.tickSize) : null;
    if (bound === null) {
      throw new TradeError(
        `${intent.symbol} has no ${intent.side === 'buy' ? 'ask' : 'bid'} on the venue to bound a market ${intent.side} by the price protection; place a limit order`,
        'trade.no_reference_price',
      );
    }
    const outside = intent.side === 'buy' ? intent.price > bound : intent.price < bound;
    if (outside) {
      throw new UserVenueDoorError(
        `a market ${intent.side} at ${formatAmount(intent.price)} is past the owner's price protection (${intent.side === 'buy' ? 'at most' : 'at least'} ${formatAmount(bound)}, ${cap} bps from the venue's best ${intent.side === 'buy' ? 'ask' : 'bid'}); nothing was prepared`,
        'trade.venue.price_outside_protection',
        422,
      );
    }
  }

  /** Our builder address on the venue: the owner value, or null when it is blank. */
  private builderAddress(): string | null {
    return this.deps.builder?.address ?? null;
  }

  /** Our builder address as published on its own (J-derivatives-30): set even while the fee is blank. */
  publishedBuilderAddress(): string | null {
    return this.deps.builderAddress ?? this.deps.builder?.address ?? null;
  }

  /**
   * Our builder fee on an order: the builder-fee version in force now for its venue and market group, else the boot
   * owner value; blank refuses before the venue is asked to prepare. A spot buy carries none and so never needs it
   * published or approved: the venue charges builder fees only on a spot sell and on both sides of a perp ("builder
   * codes do not apply to the buying side of spot trades", Hyperliquid's builder-codes page, read 9 Nov 2026;
   * project-state #1888).
   */
  private async withBuilderFee(
    venue: UserVenue,
    intent: PlaceUserOrderIntent,
    knownKind?: 'spot' | 'perpetual',
  ): Promise<PlaceUserOrderIntent> {
    const kind = knownKind ?? (await this.marketKind(venue, intent.symbol));
    if (kind === 'spot' && intent.side === 'buy') return { ...intent, builderFee: null };
    const venueId = venue.venue.id;
    const address = this.builderAddress();
    let feeBps: Amount | null = this.deps.builder?.feeBps ?? null;
    try {
      const versioned = builderFeeOf((await this.deps.builderFeesAt?.(this.deps.now())) ?? null, {
        venueId,
        symbol: intent?.symbol ?? '',
        kind,
      });
      if (versioned) feeBps = versioned.feeBps;
    } catch (err) {
      if (!(err instanceof BuilderFeeVersionError)) throw err;
      // A stored builder-fee version this door cannot read is never replaced by a guess: no order is prepared.
      throw new VenueRefusalError({
        venueId,
        code: 'builder_fee_not_published',
        detail: `the builder-fee version in force cannot be read (${err.code}: ${err.message}), so no order is prepared`,
      });
    }
    if (!address || feeBps === null) {
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'builder_fee_not_published',
        detail: 'our builder fee is not published (owner value blank), so no order is prepared',
      });
    }
    return { ...intent, builderFee: { builder: address, feeBps } };
  }

  /**
   * Our builder fee on an order of `side` on `symbol` here: `{ carries: false }` for a spot buy, the fee in force when it
   * carries one, or `null` when the owner value is blank (or the version in force can't be read). The venues strip and the
   * route preview read it; an order is still priced by `withBuilderFee` at prepare.
   */
  async builderFeeFor(
    symbol: string,
    side: 'buy' | 'sell',
    kind?: 'spot' | 'perpetual',
  ): Promise<{ carries: false } | { carries: true; feeBps: Amount } | null> {
    const venue = await this.venue();
    try {
      const priced = await this.withBuilderFee(
        venue,
        {
          kind: 'place_order',
          symbol,
          side,
          type: 'limit',
          amount: 1n,
          price: 1n,
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: 'order:builder-fee-read',
          builderFee: null,
        },
        kind,
      );
      return priced.builderFee ? { carries: true, feeBps: priced.builderFee.feeBps } : { carries: false };
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'builder_fee_not_published') return null;
      throw err;
    }
  }

  /**
   * J-derivatives-01 #2: every perpetual we show here, open or blocked for this account with every reason. `account` is
   * the region and level gate's reason, or null. A read: nothing is prepared or sent.
   */
  async gatedList(
    account: VenueGatedBlocker | null,
    tier: string | null = null,
  ): Promise<{ venueId: string; value: VenueGatedContract[]; asOf: Date }> {
    const venue = await this.venue();
    const read = await this.markets();
    const perps = read.value.filter((m) => m.kind === 'perpetual');
    const published = new Map<string, boolean>();
    for (const m of perps) published.set(m.symbol, (await this.builderFeeFor(m.symbol, 'buy')) !== null);
    const value = venueGatedList({
      markets: perps,
      account,
      eligibility: this.deps.eligibility ? venueEligibilityBlocker(this.deps.eligibility.level, tier) : null,
      builderFeePublished: (symbol) => published.get(symbol) === true,
      venueName: venue.venue.displayName,
    });
    return { venueId: venue.venue.id, value, asOf: this.deps.now() };
  }

  /**
   * J-derivatives-12 #5: the perpetuals this account is eligible for here, each with its settle asset, or none with the
   * reason (the owner's level blank, or the account below it). `tier` is the caller's trading level. A read.
   */
  async eligibleInstruments(tier: string | null) {
    const venue = await this.venue();
    const listed = await this.markets();
    const value = venueEligibleInstruments(listed.value, this.deps.eligibility?.level ?? null, tier);
    return { venueId: venue.venue.id, value, asOf: listed.asOf };
  }

  /**
   * A new perpetual position (an order that is not reduce-only, on a perpetual) refuses when the account is not eligible
   * for the venue's perpetuals (J-derivatives-12 #5): the owner's level blank (422) or the account below it (403). Checked
   * at preview and prepare, before anything is stored.
   */
  private async assertEligible(principal: Principal, venue: UserVenue, intent: VenueIntent): Promise<void> {
    if (!this.deps.eligibility) return;
    const level = this.deps.eligibility.level;
    await eachOrder(intent, async (order) => {
      if (order.reduceOnly || (await this.marketKind(venue, order.symbol)) !== 'perpetual') return;
      const blocker = venueEligibilityBlocker(level, tradeTier(principal));
      if (blocker) throw new UserVenueDoorError(blocker.message, blocker.code, blocker.code === VENUE_ELIGIBILITY_LEVEL_UNSET ? 422 : 403);
    });
  }

  /** The venue's markets we show (an approved listing), each with our listing beside the venue's own state. */
  async markets() {
    const venue = await this.venue();
    const now = this.deps.now();
    const [read, shown, board] = await Promise.all([
      venue.markets(null),
      this.deps.listings.shown(venue.venue.id, now),
      this.deps.maintenanceBoard ? this.deps.maintenanceBoard() : Promise.resolve(null),
    ]);
    // Merge newly seen markets into the cached map without advancing `at`: a public `markets()` read (or svc-ws poll)
    // must never reset the miss-reread window and cause a newly added market to fail `unknown_market` in `market()`.
    if (this.marketList) {
      for (const m of read.value) this.marketList.markets.set(m.symbol, m);
    }
    const value: ListedVenueMarket[] = [];
    for (const m of read.value) {
      const listing = shown.get(m.symbol);
      if (listing) {
        value.push({
          ...m,
          listing,
          ...(this.deps.maintenanceBoard ? { upcomingMaintenance: upcomingMaintenanceFor(m.symbol, board, now) } : {}),
        });
      }
    }
    return { ...read, value };
  }

  /**
   * J-cex-spot-14 #1 #2 #5 #6 #7: each market we show, signed in or not, with the venue's own trading state, session,
   * opening window, higher-risk zone, our listing and upcoming maintenance beside them. Read only: nothing is prepared
   * or sent. `asOf` is the venue read's own time.
   */
  async marketStates() {
    const venue = await this.venue();
    const read = await this.markets();
    const test = isTestVenue(venue.venue);
    return {
      venueId: read.venueId,
      value: {
        venue: { id: venue.venue.id, displayName: venue.venue.displayName },
        markets: read.value.map((m) => ({
          symbol: m.symbol,
          kind: m.kind,
          baseAsset: m.baseAsset,
          quoteAsset: m.quoteAsset,
          tickSize: m.tickSize,
          lotSize: m.lotSize,
          status: m.status,
          session: m.session,
          listing: {
            opensAt: m.listing.opensAt,
            delistsAt: m.listing.delistsAt,
            routing: m.listing.routing,
            open: m.listing.open,
            delisted: m.listing.delisted,
          },
          openingWindowEndsAt: m.openingWindowEndsAt ?? null,
          zone: m.zone ?? null,
          zoneOrderCap: m.zoneOrderCap ?? null,
          assetClass: m.assetClass ?? null,
          ...(m.upcomingMaintenance ? { upcomingMaintenance: m.upcomingMaintenance } : {}),
          ...(m.kind === 'perpetual' ? perpFactsOf(m) : {}),
        })),
        test,
        ...(test ? { label: 'TEST' } : {}),
      },
      asOf: read.asOf,
    };
  }

  /**
   * J-cex-spot-10 #2: the public fee page's figures, all read now: the venue's published tiers, and for each market we
   * list its own maker and taker rates, the venue's cap on a builder fee there, and our builder fee on it (`null`: the
   * owner value is blank, shown "not set"; a spot market's fee is on a sell, a buy carries none). Read only: nothing is
   * prepared or sent.
   */
  async publicFees() {
    const venue = await this.venue();
    if (!venue.feeStatus)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no fee tiers' });
    const status = await venue.feeStatus(null);
    const listed = await this.markets();
    // A venue that charges by tier publishes no rate of a market's own: a market read with no account shows the rate a
    // new account pays there, the first tier's for its kind. A venue whose markets carry their own rates keeps a blank one
    // blank ("not set").
    const first = status.value.ratesByTier ? (status.value.schedule.tiers?.[0] ?? null) : null;
    const base = (kind: 'spot' | 'perpetual') => (first ? (kind === 'spot' ? first.spot : first.perpetual) : null);
    const markets = [];
    for (const m of listed.value) {
      // The kind comes from the list just read, so a market listed seconds ago is priced, not refused from an older list.
      const ours = await this.builderFeeFor(m.symbol, 'sell', m.kind);
      markets.push({
        symbol: m.symbol,
        kind: m.kind,
        makerFeeBps: m.makerFeeBps.known ? m.makerFeeBps : (base(m.kind)?.makerFeeBps ?? m.makerFeeBps),
        takerFeeBps: m.takerFeeBps.known ? m.takerFeeBps : (base(m.kind)?.takerFeeBps ?? m.takerFeeBps),
        builderFeeCapBps: m.builderFeeCapBps ?? { known: false },
        builderFeeBps: ours && ours.carries ? { known: true, value: ours.feeBps } : { known: false },
      });
    }
    // What taking USDC out to the trader's own wallet costs, as the venue publishes it (J-cex-spot-01 #12), listed
    // beside the trading fees. A venue that publishes no terms answers null, shown "not published", never as free.
    let withdrawal: UserVenueWithdrawalTerms | null = null;
    if (venue.withdrawalTerms) {
      try {
        withdrawal = (await venue.withdrawalTerms(WITHDRAWAL_ASSET)).value;
      } catch (err) {
        if (!(err instanceof VenueRefusalError && err.refusal.code === 'not_offered')) throw err;
      }
    }
    const test = isTestVenue(venue.venue);
    return {
      venueId: status.venueId,
      value: {
        venue: { id: venue.venue.id, displayName: venue.venue.displayName },
        schedule: status.value.schedule,
        markets,
        withdrawal,
        test,
        ...(test ? { label: 'TEST' } : {}),
      },
      asOf: status.asOf,
    };
  }

  /**
   * J-cex-spot-10 #6: the account's own fee tier as the venue reports it (its tier, counted volume, rates and when it
   * last placed the account), with the published tiers to read the next threshold from. A venue (or adapter) that
   * reads none refuses `not_offered`.
   */
  async accountFees(account: UserVenueAccount) {
    const venue = await this.venue();
    if (!venue.feeStatus)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue reports no fee tier' });
    const read = await venue.feeStatus(account);
    return { ...read, test: isTestVenue(venue.venue) };
  }

  /**
   * The funding the venue published since `since` on the listed perpetual whose base asset is `base` (J-charts-desk-04 #6:
   * a spot chart's funding study reads its asset's perpetual). Refuses `not_offered` when we list no perpetual on that
   * asset or the venue (or its adapter) publishes no funding history; the venue's own refusals pass through.
   */
  async fundingHistory(base: string, since: Date) {
    const venue = await this.venue();
    const wanted = base.toUpperCase();
    const perp = (await this.markets()).value.find((m) => m.kind === 'perpetual' && m.baseAsset.toUpperCase() === wanted);
    if (!perp)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail: `no perpetual on ${wanted} is listed on this venue`,
      });
    if (!venue.fundingHistory)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: `this venue publishes no funding history` });
    const read = await venue.fundingHistory(perp.symbol, since);
    const intervalSeconds = perp.funding.known ? perp.funding.value.intervalSeconds : null;
    return {
      ...read,
      // J-derivatives-08 #6: each row's rate a year at the venue's interval, as `annualisedFundingRate` counts it (null
      // when the venue publishes no interval), beside the venue's premium (null where it publishes none).
      value: read.value.map((row) => ({
        ...row,
        premium: row.premium ?? null,
        annualisedRate: annualised(row.rate, intervalSeconds),
      })),
      symbol: perp.symbol,
      intervalSeconds: perp.funding.known ? perp.funding.value.intervalSeconds : null,
      test: isTestVenue(venue.venue),
    };
  }

  /**
   * The mark or index price the venue published since `since` on a perpetual we list (J-derivatives-08 #6). An index the
   * venue does not publish answers `series: null` with the venue's reason, never a series of ours. Refuses `not_offered`
   * for a market we do not list as a perpetual, or a venue (or adapter) that reads no price history.
   */
  async priceHistory(symbol: string, kind: 'mark' | 'index', since: Date) {
    const venue = await this.venue();
    const perp = (await this.markets()).value.find((m) => m.kind === 'perpetual' && m.symbol === symbol);
    if (!perp)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: `${symbol} is not a perpetual we list` });
    if (!venue.priceHistory)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no price history' });
    const read = await venue.priceHistory(perp.symbol, kind, since);
    return {
      venueId: read.venueId,
      asOf: read.asOf,
      symbol: perp.symbol,
      kind,
      series: read.value.known ? read.value.value : null,
      reason: read.value.known ? null : read.value.reason,
      test: isTestVenue(venue.venue),
    };
  }

  /**
   * A perpetual's open interest and the venue's count of accounts long and short on it, with the ratio of the two
   * (J-derivatives-14 #4): every figure the venue's own, from its positions. A count the venue does not publish is `null`
   * with the venue's reason, never one of ours; the ratio is `null` while no account is short.
   */
  async openInterestStats(symbol: string) {
    const venue = await this.venue();
    const read = await this.markets();
    const perp = read.value.find((m) => m.kind === 'perpetual' && m.symbol === symbol);
    if (!perp)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: `${symbol} is not a perpetual we list` });
    const name = venue.venue.displayName;
    const longShort = perp.longShort?.known ? perp.longShort.value : null;
    return {
      venueId: read.venueId,
      asOf: read.asOf,
      symbol: perp.symbol,
      openInterest: perp.openInterest.known ? perp.openInterest.value : null,
      longAccounts: longShort?.longAccounts ?? null,
      shortAccounts: longShort?.shortAccounts ?? null,
      longShortRatio:
        longShort === null || longShort.shortAccounts === 0
          ? null
          : div(parseAmount(String(longShort.longAccounts)), parseAmount(String(longShort.shortAccounts))),
      reason: longShort === null ? `${name} publishes no long and short count for ${perp.symbol}` : null,
      test: isTestVenue(venue.venue),
    };
  }

  /**
   * The margin rules the venue publishes for the listed perpetual on `base` (J-algo-dev-02 #5: a margin backtest reads
   * them, never sets them): its maximum leverage and its one maintenance rate, each `null` where the venue publishes none
   * (a tiered market publishes no single rate). Refuses `not_offered` when we list no perpetual on that asset.
   */
  async marginRules(base: string) {
    const venue = await this.venue();
    const wanted = base.toUpperCase();
    const read = await this.markets();
    const perp = read.value.find((m) => m.kind === 'perpetual' && m.baseAsset.toUpperCase() === wanted);
    if (!perp)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail: `no perpetual on ${wanted} is listed on this venue`,
      });
    const rate = perp.maintenanceMarginRate;
    return {
      venueId: read.venueId,
      asOf: read.asOf,
      symbol: perp.symbol,
      maxLeverageBps: perp.maxLeverageBps,
      maintenanceRate: rate?.known ? rate.value : null,
      test: isTestVenue(venue.venue),
    };
  }

  /**
   * A perpetual's risk-limit tiers as the venue publishes them, lowest notional first (J-derivatives-14 #4). While the
   * venue publishes no ladder the tiers are `null` with the reason `ladder_unset`, never a ladder of ours.
   */
  async riskLimits(symbol: string) {
    const venue = await this.venue();
    const read = await this.markets();
    const perp = read.value.find((m) => m.kind === 'perpetual' && m.symbol === symbol);
    if (!perp)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: `${symbol} is not a perpetual we list` });
    const tiers = perp.marginTiers?.known ? perp.marginTiers.value : null;
    return {
      venueId: read.venueId,
      asOf: read.asOf,
      symbol: perp.symbol,
      tiers,
      reason: tiers === null ? ('ladder_unset' as const) : null,
      test: isTestVenue(venue.venue),
    };
  }

  /**
   * The venue's public book, prints and candles on a market we list (J-cex-spot-01 #5: the spot desk's book, tape, ticker
   * and chart). A market we do not list is refused `not_offered`, as a venue (or adapter) that does not read its prints or
   * candles is; the venue's own refusals pass through.
   */
  async marketBook(symbol: string, depth: number) {
    const venue = await this.listedVenue(symbol);
    return { ...(await venue.book(symbol, depth)), test: isTestVenue(venue.venue) };
  }

  async marketTrades(symbol: string, limit: number) {
    const venue = await this.listedVenue(symbol);
    if (!venue.trades)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no trade prints' });
    return { ...(await venue.trades(symbol, limit)), test: isTestVenue(venue.venue) };
  }

  /**
   * The candles of the venue's own prints on the spot market we list on `base` (J-algo-dev-04 #2: a paper run prices its
   * fills, position and equity from them, never from a book of ours), with the market's symbol. Refuses `not_offered` when
   * we list no spot market on that asset or the venue publishes no candles.
   */
  async spotCandles(base: string, interval: VenueCandleInterval, limit: number) {
    const venue = await this.venue();
    const wanted = base.toUpperCase();
    const markets = (await this.markets()).value;
    const spot =
      markets.find(
        (m) => m.kind === 'spot' && m.baseAsset.toUpperCase() === wanted && ['USDC', 'USDT', 'USD'].includes(m.quoteAsset.toUpperCase()),
      ) ?? markets.find((m) => m.kind === 'spot' && m.baseAsset.toUpperCase() === wanted);
    if (!spot)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail: `no spot market on ${wanted} is listed on this venue`,
      });
    if (!venue.candles)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no candles' });
    const read = await venue.candles(spot.symbol, interval, limit);
    return { ...read, symbol: spot.symbol, test: isTestVenue(venue.venue) };
  }

  /** The deepest history one candle read answers on the chart workbench (matches HISTORY_DEPTH). */
  static readonly CHART_CANDLE_DEPTH = 720;

  async marketCandles(read: { symbol: string; interval: VenueCandleInterval; limit: number; since?: Date; openBefore?: Date }) {
    const venue = await this.listedVenue(read.symbol);
    if (!venue.candles)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no candles' });
    const { limit, since, openBefore } = read;
    const query = since || openBefore ? { limit, ...(since ? { since } : {}), ...(openBefore ? { openBefore } : {}) } : limit;
    return { ...(await venue.candles(read.symbol, read.interval, query)), test: isTestVenue(venue.venue) };
  }

  /**
   * Public chart markets (J-charts-desk-01): every venue market we list, with its tick and lot sizes, venue status,
   * listing routing and the intervals this venue serves, signed in or signed out.
   */
  async chartMarkets() {
    const venue = await this.venue();
    const read = await this.markets();
    return {
      venueId: read.venueId,
      venueName: venue.venue.displayName,
      test: isTestVenue(venue.venue),
      intervals: Object.keys(VENUE_CANDLE_INTERVALS),
      asOf: read.asOf,
      value: read.value.map((m) => ({
        symbol: m.symbol,
        kind: m.kind,
        baseAsset: m.baseAsset,
        quoteAsset: m.quoteAsset,
        tickSize: m.tickSize,
        lotSize: m.lotSize,
        minOrderNotional: m.minOrderNotional ?? null,
        status: m.status ?? null,
        listing: m.listing,
      })),
    };
  }

  /** Public chart candles (J-charts-desk-01): the venue's own candles on a listed market, signed in or signed out. */
  async chartCandles(read: { symbol: string; interval: VenueCandleInterval; limit: number; since?: Date; openBefore?: Date }) {
    const { symbol } = await this.resolveListedSymbol(read.symbol);
    return { ...(await this.marketCandles({ ...read, symbol })), depth: UserVenueDoor.CHART_CANDLE_DEPTH };
  }

  /** Public depth book for a listed venue market (J-cex-spot-14 #8), signed in or out, with monotonic sequence. */
  async publicBook(rawSymbol: string, depth: number) {
    const { venue, symbol } = await this.resolveListedSymbol(rawSymbol);
    if (!venue.book) throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no book' });
    return { ...(await venue.book(symbol, depth)), test: isTestVenue(venue.venue) };
  }

  /** One venue book watch per market and depth, shared by every stream reader of it. */
  private readonly bookWatches = new Map<string, BookWatch>();

  /**
   * The public depth book pushed as it moves: what `publicBook` answers, now and on each change, with no reader
   * polling. Refuses as `publicBook` does before anything is heard (an unlisted market, `not_offered` for a venue with no
   * push). Every reader of one market and depth shares one watch on the venue; it stops when the last one leaves.
   */
  async watchPublicBook(
    rawSymbol: string,
    depth: number,
    listener: { readonly onBook: (book: AsOf<VenueBook> & { test: boolean }) => void; readonly onRefusal: (r: VenueRefusal) => void },
  ): Promise<() => void> {
    const { venue, symbol } = await this.resolveListedSymbol(rawSymbol);
    if (!venue.book) throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no book' });
    if (!venue.watchBook)
      throw new UserVenueDoorError(
        `${venue.venue.displayName} publishes its book only when read, not as it moves`,
        'trade.venue_book_not_pushed',
        501,
      );
    const test = isTestVenue(venue.venue);
    const own: VenueBookListener = { onBook: (book) => listener.onBook({ ...book, test }), onRefusal: listener.onRefusal };
    const key = `${venue.venue.id}:${symbol}:${depth}`;
    let watch = this.bookWatches.get(key);
    if (!watch) {
      const listeners = new Set<VenueBookListener>();
      const fresh: BookWatch = { stop: () => {}, listeners, last: null };
      this.bookWatches.set(key, fresh);
      fresh.stop = venue.watchBook(symbol, depth, {
        onBook: (book) => {
          fresh.last = { book };
          for (const l of listeners) l.onBook(book);
        },
        onRefusal: (refusal) => {
          fresh.last = { refusal };
          for (const l of listeners) l.onRefusal(refusal);
        },
      });
      watch = fresh;
    } else if (watch.last) {
      if ('book' in watch.last) own.onBook(watch.last.book);
      else own.onRefusal(watch.last.refusal);
    }
    watch.listeners.add(own);
    const held = watch;
    return () => {
      held.listeners.delete(own);
      if (held.listeners.size > 0 || this.bookWatches.get(key) !== held) return;
      this.bookWatches.delete(key);
      held.stop();
    };
  }

  /** One venue trades watch per market, shared by every stream reader of it. */
  private readonly tradeWatches = new Map<string, TradesWatch>();

  /**
   * The venue's public prints on a listed market pushed as they happen: the newest held now (at most
   * `TRADES_WATCH_HELD`, oldest first), then each new print, with no reader polling. Refuses before anything is heard as
   * `publicBook` does: an unlisted market, `not_offered` for a venue with no prints, 501 for one that sends them only when
   * read. Every reader of one market shares one watch on the venue; it stops when the last one leaves.
   */
  async watchPublicTrades(
    rawSymbol: string,
    listener: { readonly onTrades: (prints: readonly VenuePrint[], test: boolean) => void; readonly onRefusal: (r: VenueRefusal) => void },
  ): Promise<() => void> {
    const { venue, symbol } = await this.resolveListedSymbol(rawSymbol);
    if (!venue.trades)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no trade prints' });
    if (!venue.watchTrades)
      throw new UserVenueDoorError(
        `${venue.venue.displayName} publishes its trades only when read, not as they happen`,
        'trade.venue_trades_not_pushed',
        501,
      );
    const test = isTestVenue(venue.venue);
    const own: VenueTradesListener = { onTrades: (prints) => listener.onTrades(prints, test), onRefusal: listener.onRefusal };
    const key = `${venue.venue.id}:${symbol}`;
    let watch = this.tradeWatches.get(key);
    if (!watch) {
      const fresh: TradesWatch = { stop: () => {}, listeners: new Set(), held: null, refusal: null };
      this.tradeWatches.set(key, fresh);
      fresh.stop = venue.watchTrades(symbol, {
        onTrades: (prints) => {
          const known = new Set((fresh.held ?? []).map((p) => p.tradeId));
          const added = prints.filter((p) => !known.has(p.tradeId));
          fresh.held = [...(fresh.held ?? []), ...added].slice(-TRADES_WATCH_HELD);
          const wasRefused = fresh.refusal !== null;
          fresh.refusal = null;
          if (added.length === 0 && !wasRefused && prints.length > 0) return;
          for (const l of fresh.listeners) l.onTrades(added);
        },
        onRefusal: (refusal) => {
          fresh.refusal = refusal;
          for (const l of fresh.listeners) l.onRefusal(refusal);
        },
      });
      watch = fresh;
    } else if (watch.refusal) own.onRefusal(watch.refusal);
    else if (watch.held) own.onTrades(watch.held);
    watch.listeners.add(own);
    const held = watch;
    return () => {
      held.listeners.delete(own);
      if (held.listeners.size > 0 || this.tradeWatches.get(key) !== held) return;
      this.tradeWatches.delete(key);
      held.stop();
    };
  }

  /**
   * Public venue tickers (J-cex-spot-14 #8): every listed spot market's last print and best prices from the venue's own
   * tape and book, and its day's figures as the venue publishes them (`spotDays`); every listed perpetual's from the
   * venue's own published prices (`perpetualPrices`); each published read once for all of them. A day's figure is never
   * summed from the tape, which may answer only the newest trades (Hyperliquid's answers 10): a venue that
   * publishes none, or a read that fails, leaves it null. A venue that publishes no perpetual prices leaves the
   * perpetuals out, and their rows show no price.
   */
  async publicTickers() {
    const venue = await this.venue();
    const listed = await this.markets();
    const spots = listed.value.filter((m) => m.kind === 'spot');
    const rows: Record<string, VenueTickerRow> = {};
    let asOf = listed.asOf;
    const days = spots.length > 0 && venue.spotDays ? await venue.spotDays().catch(() => null) : null;
    if (days && days.asOf.getTime() > asOf.getTime()) asOf = days.asOf;
    const dayOf = new Map((days?.value ?? []).map((d) => [d.symbol, d]));
    await Promise.all(
      spots.map(async (m) => {
        const [best, tape] = await Promise.all([
          venue.bestPrices ? venue.bestPrices(m.symbol) : Promise.resolve(null),
          venue.trades ? venue.trades(m.symbol, 1) : Promise.resolve(null),
        ]);
        if (best && best.asOf.getTime() > asOf.getTime()) asOf = best.asOf;
        if (tape && tape.asOf.getTime() > asOf.getTime()) asOf = tape.asOf;
        const bid = best?.value.bid ?? null;
        const ask = best?.value.ask ?? null;
        const spread = bid !== null && ask !== null ? sub(ask, bid) : null;
        const last = tape?.value[0]?.price ?? null;
        const day = dayOf.get(m.symbol);
        rows[m.symbol] = {
          symbol: m.symbol,
          last: last === null ? null : formatAmount(last),
          high: published(day?.highPrice),
          low: published(day?.lowPrice),
          baseVolume: published(day?.baseVolume),
          quoteVolume: published(day?.volume),
          bid: bid === null ? null : formatAmount(bid),
          ask: ask === null ? null : formatAmount(ask),
          spread: spread === null ? null : formatAmount(spread),
          ...dayMove(last ?? undefined, day?.openPrice),
        };
      }),
    );
    const perps = new Set(listed.value.filter((m) => m.kind === 'perpetual').map((m) => m.symbol));
    if (perps.size > 0 && venue.perpetualPrices) {
      // A failed perpetual read leaves those rows out (each then shows no price) and never takes the spot rows with it.
      const read = await venue.perpetualPrices().catch(() => null);
      if (read && read.asOf.getTime() > asOf.getTime()) asOf = read.asOf;
      for (const p of read?.value ?? []) if (perps.has(p.symbol)) rows[p.symbol] = perpetualTicker(p);
    }
    return { venueId: listed.venueId, value: rows, asOf, test: isTestVenue(venue.venue) };
  }

  /** Public venue spreads for every listed spot market (J-cex-spot-14 #8): exact best ask minus best bid, or null. */
  async publicSpreads() {
    const venue = await this.venue();
    const listed = await this.markets();
    const spots = listed.value.filter((m) => m.kind === 'spot');
    let asOf = listed.asOf;
    const rows = await Promise.all(
      spots.map(async (m) => {
        const best = venue.bestPrices ? await venue.bestPrices(m.symbol) : null;
        if (best && best.asOf.getTime() > asOf.getTime()) asOf = best.asOf;
        const bid = best?.value.bid ?? null;
        const ask = best?.value.ask ?? null;
        const spread = bid !== null && ask !== null ? sub(ask, bid) : null;
        return {
          symbol: m.symbol,
          bid: bid === null ? null : formatAmount(bid),
          ask: ask === null ? null : formatAmount(ask),
          spread: spread === null ? null : formatAmount(spread),
        };
      }),
    );
    return { venueId: listed.venueId, value: rows, asOf, test: isTestVenue(venue.venue) };
  }

  /**
   * Public market analytics from the venue's own trade tape (J-cex-spot-14 #9): aggressor differential and window stats
   * with the window named. A blank window refuses `trade.analytics_window_unset`.
   */
  async publicAnalytics(rawSymbol: string, rawWindow: unknown) {
    const parsed = parseAnalyticsWindow(rawWindow);
    if (!parsed.ok) {
      const code = parsed.code === 'trade.analytics_window_unset' ? 'trade.analytics_window_unset' : 'trade.analytics_window_invalid';
      throw new UserVenueDoorError(parsed.message, code, 400);
    }
    const { venue, symbol } = await this.resolveListedSymbol(rawSymbol);
    if (!venue.trades)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no trades' });
    const read = await venue.trades(symbol, ANALYTICS_MAX_PRINTS);
    const tape: PublicTapePrint[] = [];
    for (const [i, p] of read.value.entries()) {
      if (p.takerSide !== 'buy' && p.takerSide !== 'sell') continue;
      tape.push({
        id: p.tradeId,
        side: p.takerSide,
        price: p.price,
        qty: p.amount,
        quoteAmount: mul(p.price, p.amount, 'floor'),
        sequence: read.value.length - i,
        ts: p.tradedAt,
      });
    }
    const stats = computeAnalytics(symbol, parsed.window, tape, read.asOf.getTime(), read.value.length < ANALYTICS_MAX_PRINTS);
    return { ...stats, venueId: read.venueId, asOf: read.asOf, test: isTestVenue(venue.venue) };
  }

  private async cachedMarkets(venue: UserVenue, nowMs: number): Promise<Map<string, UserVenueMarket>> {
    if (this.marketList && nowMs - this.marketList.at < MARKET_KINDS_TTL_MS) return this.marketList.markets;
    const markets = new Map((await venue.markets(null)).value.map((m) => [m.symbol, m] as const));
    this.marketList = { at: nowMs, markets };
    return markets;
  }

  /**
   * Symbols of spot markets we list on this venue (for background history capture), using the 1-minute market cache
   * instead of re-fetching the full `/markets` payload on every tick.
   */
  async listedSpotSymbols(): Promise<{ venueId: string; symbols: string[] }> {
    const venue = await this.venue();
    const now = this.deps.now();
    const [shown, markets] = await Promise.all([this.deps.listings.shown(venue.venue.id, now), this.cachedMarkets(venue, now.getTime())]);
    const symbols: string[] = [];
    for (const [symbol, m] of markets) {
      if (m.kind === 'spot' && shown.has(symbol)) symbols.push(symbol);
    }
    return { venueId: venue.venue.id, symbols };
  }

  /** Resolve a venue symbol (accepting `BTC-USDC` or slash `BTC/USDC`) against our listed markets, else `not_offered`. */
  private async resolveListedSymbol(rawSymbol: string) {
    const venue = await this.venue();
    const shown = await this.deps.listings.shown(venue.venue.id, this.deps.now());
    const dashed = rawSymbol.replace('/', '-');
    const candidates = shown.has(rawSymbol)
      ? dashed !== rawSymbol && shown.has(dashed)
        ? [rawSymbol, dashed]
        : [rawSymbol]
      : shown.has(dashed)
        ? [dashed]
        : [];
    for (const candidate of candidates) {
      try {
        const match = await this.market(venue, candidate);
        return { venue, symbol: match.symbol };
      } catch (err) {
        if (err instanceof VenueRefusalError && err.refusal.code === 'unknown_market') continue;
        throw err;
      }
    }
    throw new VenueRefusalError({
      venueId: venue.venue.id,
      code: 'not_offered',
      detail: `${rawSymbol} is not a market we list on this venue`,
    });
  }

  /** The venue, once `symbol` is a market we list on it; else `not_offered`. */
  private async listedVenue(symbol: string) {
    return (await this.resolveListedSymbol(symbol)).venue;
  }

  /** A new order our listing, routing state, dates or largest order refuse, as this door's typed refusal. */
  private async admitPlace(venueId: string, intent: PlaceUserOrderIntent): Promise<void> {
    const venue = await this.venue();
    if (venue.venue.id === venueId && (await this.market(venue, intent.symbol)).assetClass === 'equity') {
      throw new UserVenueDoorError(
        `${intent.symbol} is a tokenized equity: not available, licence not named; nothing was prepared, signed or held`,
        'trade.equity_licence_unset',
        422,
      );
    }
    try {
      await this.deps.listings.admitPlace(venueId, intent, this.deps.now());
    } catch (err) {
      if (err instanceof VenueRouteRefusal) throw new UserVenueDoorError(err.message, err.code, 422);
      throw err;
    }
  }

  /**
   * A new order on the venue in use, judged now by our listing, routing state, dates and largest order, with nothing
   * prepared: our engine asks before it takes down an order this one would replace. Throws what `prepare` would.
   */
  async admitNewOrder(intent: PlaceUserOrderIntent): Promise<void> {
    await this.admitPlace((await this.venue()).venue.id, intent);
  }

  /** Refuse an optional ISO-8601 caller deadline that has already passed (J-cex-spot-04 #7). */
  assertRequestDeadline(requestDeadline: string | null | undefined): void {
    assertRequestDeadline(requestDeadline, this.deps.now());
  }

  async preview(principal: Principal, owner: string, intent: VenueIntent) {
    if (intent?.kind !== 'place_order') invalid('preview takes an order intent (kind place_order)');
    assertPlaceIntent(intent);
    const venue = await this.venue();
    // The same order as prepare: the venue's own market list first (a symbol it does not list is its `unknown_market`),
    // then our builder fee, then our listing, routing state, dates and largest order.
    const withFee = await this.withBuilderFee(venue, intent);
    await this.assertEligible(principal, venue, withFee);
    await this.admitPlace(venue.venue.id, withFee);
    // The winning discount as it stands: a coupon is named, never taken, by a preview.
    const { intent: priced, discount } = await this.withFeeDiscount(principal, withFee, intent.clientOrderKey, 'quote');
    const account = await this.account(owner);
    // Unpublished venue rules (such as Hyperliquid's spot price band) are left to the venue without defaulting
    // (J-cex-spot-04 #6); blank owner values still refuse in assertMarketProtection.
    await this.assertMarketProtection(venue, withFee);
    const answered = await venue.preview(account, priced);
    return {
      ...answered,
      value: {
        ...answered.value,
        builderFeeBps: withFee.builderFee ? withFee.builderFee.feeBps : null,
        feeDiscount: discount,
      },
    };
  }

  /**
   * Our builder fee on `intent` less the winning discount (J-campaigns-09 #2 #3): the larger of the person's rank discount
   * and their best fee-saver coupon, never both. `quote` names the coupon and takes nothing; `take` takes one use of it for
   * this order key, only when it beats the rank, once (the same key again is the same use); `read` reprices a stored
   * order with the use it already took. No coupon: the rank's rate. svc-campaigns down (or unwired with none answered):
   * the winning rate cannot be known, so the discount is skipped and logged and the order carries the normal builder fee
   * in force ("if the campaigns service is down the order carries the normal builder fee", J-campaigns-09 #2).
   */
  private async withFeeDiscount(
    principal: Principal,
    intent: PlaceUserOrderIntent,
    orderKey: string,
    mode: 'quote' | 'take' | 'read',
    preReadRankBps?: number,
  ): Promise<{ intent: PlaceUserOrderIntent; discount: BuilderFeeDiscount }> {
    const d = this.deps.feeDiscounts;
    if (!d || !intent.builderFee) return { intent, discount: null };
    const rank = preReadRankBps !== undefined ? preReadRankBps : await d.rankBps(principal.userId).catch(() => null);
    if (rank === null) d.skipped?.('rank', principal.userId, orderKey);
    const rankBps = rank ?? 0;
    let coupon = null as Awaited<ReturnType<FeeSaverSource['ask']>>;
    if (d.coupons) {
      const ask = mode === 'take' ? 'quote' : mode;
      coupon = await d.coupons.ask(principal.userId, orderKey, ask);
      // A coupon that beats the rank is taken for this order; one that does not is left for another.
      if (mode === 'take' && coupon && coupon.discountBps > rankBps) coupon = await d.coupons.ask(principal.userId, orderKey, 'take');
      if (coupon === undefined) {
        d.skipped?.('coupon', principal.userId, orderKey);
        return { intent, discount: null };
      }
    }
    let discount: BuilderFeeDiscount = rankBps > 0 ? { source: 'rank', bps: rankBps } : null;
    if (coupon && coupon.discountBps > rankBps) {
      discount = { source: 'coupon', bps: coupon.discountBps, code: coupon.code, voucherId: coupon.voucherId };
    }
    if (!discount) return { intent, discount };
    const feeBps = discountedBuilderFee(intent.builderFee.feeBps, discount.bps);
    return { intent: { ...intent, builderFee: { ...intent.builderFee, feeBps } }, discount };
  }

  /**
   * A change never raises an order's amount (J-cex-spot-05 #3): the amount left after it is at most what rests on the
   * venue now, read from the venue's own record, and the side is the resting order's. An amend also keeps the
   * resting price: only a replacement gets every new-order check. Refused before the wallet is asked, so the order and its lock are untouched.
   */
  private async assertNoRaise(
    venue: UserVenue,
    account: UserVenueAccount,
    intent: AmendUserOrderIntent | ReplaceUserOrderIntent,
  ): Promise<void> {
    const resting = (await venue.orderByClientId(account, intent.venueClientOrderId)).value;
    if (!resting || resting.symbol !== intent.symbol || (resting.status !== 'open' && resting.status !== 'partially_filled')) {
      throw new UserVenueDoorError(
        `no resting order ${intent.venueClientOrderId} on ${intent.symbol} on ${venue.venue.displayName}: nothing was changed`,
        'trade.venue_order_not_resting',
        409,
      );
    }
    if (resting.trigger) {
      throw new UserVenueDoorError(
        `${triggerChangeRule(resting.trigger.role)}. Order ${intent.venueClientOrderId} and its lock are untouched`,
        'trade.venue_order_is_trigger',
        409,
      );
    }
    const amount = intent.kind === 'amend_order' ? intent.amount : intent.order.amount;
    if (amount > resting.remaining) {
      throw new UserVenueDoorError(
        `raising an order's amount is refused: ${formatAmount(resting.remaining)} rests and ${formatAmount(amount)} was asked; place a new order for more. This order and its lock are untouched`,
        'trade.venue_order_amount_raise',
        409,
      );
    }
    if (intent.kind === 'amend_order' && intent.price !== resting.price) {
      throw new UserVenueDoorError(
        `an order's price is not changed in place: ${formatAmount(resting.price)} rests and ${formatAmount(intent.price)} was asked; cancel and replace the order. This order and its lock are untouched`,
        'trade.venue_order_price_change',
        409,
      );
    }
    if (intent.kind === 'replace_order' && intent.order.side !== resting.side)
      invalid(`the replacement is a ${resting.side}, as the order it replaces`);
  }

  /**
   * J-derivatives-04 #6 (its words of 17 Nov 2026): one take profit and one stop loss for the whole position may rest
   * together; a part one doesn't count. A new resting order that would close the whole position is refused when a
   * whole-position order of its own role already rests, and a resting whole close that is neither (a reduce-only limit)
   * is refused when both rest. An immediate close (IOC, a market close) is never refused here: it rests nothing. A
   * replacement, or a stop move's new stop (`replacesClose`), is judged without the order it replaces. In a batch, each order is judged as if the batch's earlier
   * orders already rest beside what the venue holds. Nothing is prepared or stored when refused.
   */
  private async assertOneWholeClose(
    venue: UserVenue,
    account: UserVenueAccount,
    { intent, replacesClose }: { intent: VenueIntent; replacesClose: string | null },
  ): Promise<void> {
    const orders =
      intent.kind === 'place_order'
        ? [intent]
        : intent.kind === 'place_orders'
          ? intent.orders
          : intent.kind === 'replace_order'
            ? [intent.order]
            : [];
    const closes = orders.filter((o) => o.reduceOnly && (o.trigger != null || o.timeInForce !== 'IOC'));
    if (closes.length === 0) return;
    const positions = (await venue.positions(account)).value;
    let resting: readonly UserVenueOrder[] | null = null;
    // The batch's earlier whole closes, judged as resting beside the venue's own (a batch is one placement).
    const siblings: {
      symbol: string;
      side: string;
      role: 'take_profit' | 'stop_loss' | null;
      remaining: bigint;
      venueClientOrderId: string;
    }[] = [];
    for (const order of closes) {
      const position = positions.find((p) => p.symbol === order.symbol && p.size !== 0n);
      // Closing only: the order is on the other side of the position, and covers all of it.
      if (!position || (position.side === 'long') === (order.side === 'buy') || order.amount < position.size) continue;
      resting ??= (await venue.openOrders(account)).value;
      const replaced = intent.kind === 'replace_order' ? intent.venueClientOrderId : replacesClose;
      const whole = resting.filter(
        (o) =>
          o.symbol === order.symbol &&
          o.reduceOnly &&
          o.side === order.side &&
          o.venueClientOrderId !== replaced &&
          (o.status === 'open' || o.status === 'partially_filled') &&
          o.remaining >= position.size,
      );
      const batched = siblings.filter((o) => o.symbol === order.symbol && o.side === order.side && o.remaining >= position.size);
      const roleOf = (o: { trigger?: { role: 'take_profit' | 'stop_loss' } | null }) => o.trigger?.role ?? null;
      const tp = whole.find((o) => roleOf(o) === 'take_profit') ?? batched.find((o) => o.role === 'take_profit');
      const sl = whole.find((o) => roleOf(o) === 'stop_loss') ?? batched.find((o) => o.role === 'stop_loss');
      const role = roleOf(order);
      const taken = role === 'take_profit' ? tp : role === 'stop_loss' ? sl : tp && sl ? tp : undefined;
      if (!taken) {
        siblings.push({
          symbol: order.symbol,
          side: order.side,
          role,
          remaining: order.amount,
          venueClientOrderId: `${order.clientOrderKey}, earlier in this batch`,
        });
        continue;
      }
      throw new UserVenueDoorError(
        `one take profit and one stop loss for the whole position may rest together on ${order.symbol}, and ${
          role === null ? 'both' : `a ${role === 'take_profit' ? 'take profit' : 'stop loss'} for the whole ${formatAmount(position.size)}`
        } already rest${role === null ? '' : 's'} (${taken.venueClientOrderId ?? 'no client id'}); part take profits and stop losses don't count. Nothing was sent`,
        'trade.venue_whole_close_taken',
        409,
      );
    }
  }

  /** The key the action is stored under: the intent's own business key where it has one. */
  private businessKey(intent: VenueIntent, actionKey: string | null | undefined): string {
    let key: string | null | undefined;
    if (intent.kind === 'place_order') key = intent.clientOrderKey;
    else if (intent.kind === 'place_orders') key = intent.actionKey;
    else if (intent.kind === 'withdraw') key = intent.withdrawalKey;
    else if (intent.kind === 'usd_send') key = intent.sendKey;
    else if (intent.kind === 'cancel_order') key = actionKey ?? `cancel:${intent.clientOrderKey}`;
    else if (intent.kind === 'sub_account_transfer' || intent.kind === 'market_margin_transfer') key = intent.moveKey;
    else if (intent.kind === 'create_sub_account') key = intent.subAccountKey;
    else if (intent.kind === 'update_isolated_margin' || intent.kind === 'set_account_mode' || intent.kind === 'set_position_mode')
      key = intent.changeKey;
    else if (
      intent.kind === 'move_position' ||
      intent.kind === 'spot_perps_transfer' ||
      intent.kind === 'vault_transfer' ||
      intent.kind === 'staking_transfer' ||
      intent.kind === 'staking_delegate'
    )
      key = intent.moveKey;
    else key = actionKey;
    const k = (key ?? '').trim();
    if (k.length < 3 || k.length > 200 || UUID_RE.test(k) || !BUSINESS_KEY_RE.test(k)) {
      throw new UserVenueDoorError(
        `the action key ${JSON.stringify(key ?? null)} is not a business key ("<kind>:<owner>:<intent>", never a random id)`,
        'trade.venue_action_key_invalid',
        400,
      );
    }
    return k;
  }

  /** The send's destination when it is the owner's own post-quantum account; refused otherwise, before anything is prepared. */
  private async ownPqAccount(owner: string, rawDestination: string): Promise<string> {
    const destination = (rawDestination ?? '').trim().toLowerCase();
    if (!ADDRESS_RE.test(destination)) invalid('destination must be the address of your post-quantum account (0x and 40 hex)');
    const gate = this.deps.pqAccounts;
    if (!gate) {
      throw new UserVenueDoorError(
        'the post-quantum account check is not configured (PROTOCOL_PQ_ACCOUNT_URL and PROTOCOL_URL are unset), so nothing was prepared or sent',
        'trade.pq_account_check_unavailable',
        503,
      );
    }
    const own = await gate.ownPqAccount(owner);
    if (own === null || own.toLowerCase() !== destination) {
      throw new UserVenueDoorError(
        own === null
          ? 'this wallet has no post-quantum account, and money is sent only to your own; nothing was prepared or sent'
          : `${destination} is not your post-quantum account (${own.toLowerCase()}); money is sent only to your own, so nothing was prepared or sent`,
        'trade.venue_send_not_own',
        403,
      );
    }
    return destination;
  }

  private async assertWalletConnectionLive(req: {
    userId: string;
    owner: string;
    intent: VenueIntent;
    caller?: DoorCaller;
  }): Promise<void> {
    if (!requiresLiveWalletConnection(req.intent, req.caller)) return;
    if (this.deps.walletConnection) {
      await this.deps.walletConnection.assertLive(req.userId, req.owner);
      if (req.intent.kind === 'withdraw') {
        const destination = (req.intent.destination ?? '').trim().toLowerCase();
        if (!ADDRESS_RE.test(destination)) invalid('destination must be a wallet address (0x and 40 hex)');
        if (destination !== req.owner.trim().toLowerCase()) {
          await this.deps.walletConnection.screenAddress(destination);
        }
      }
      return;
    }
    if (!isExplicitDevOrTest(this.deps.appEnv)) {
      throw new UserVenueDoorError(
        'the wallet connection and sanctions check is not configured (PROTOCOL_URL is unset), so nothing was prepared or sent',
        'trade.wallet_connection_unavailable',
        503,
      );
    }
  }

  /**
   * A new order that adds exposure is refused while identity holds a trading restriction on the person (a support
   * agent's account freeze, J-support-public-20 #7), while the person holds their own open self-freeze
   * (`trade.account_frozen_self`), until the person has proved the account's email (J-identity-01
   * #8: "a plain gate saying the email must be proved first"), and while `trade_crypto` is not `active` on
   * `kyc.gates.read` (I-kyc-compliance-07). An `approve_agent` grant is also refused while the person holds an open
   * self-freeze (`trade.account_frozen_self`, J-wallet-13: "no agent permission or API key can be given"). All checks
   * run per call; while any cannot be read, the action is refused too. Nothing is prepared, stored or sent; cancels,
   * `revoke_agent`, withdrawals and reduce-only orders still go, so the person's own funds on the venue are untouched
   * and nobody is trapped.
   */
  private async assertIdentityAdmits(userId: string, intent: VenueIntent): Promise<IdentityOrderGates | null> {
    const read = this.deps.tradingRestriction;
    const kycGates = this.deps.kycGates;
    const isOrder = addsExposure(intent);
    const isAgentGrant = intent.kind === 'approve_agent';
    if (!isOrder && !isAgentGrant) return null;
    if (!read && (!isOrder || !kycGates)) return null;
    const [gates, caps] = await Promise.all([
      read
        ? read.read(userId).catch((err: unknown) => {
            if (!(err instanceof TradingRestrictionUnavailable)) throw err;
            throw new UserVenueDoorError(
              isAgentGrant
                ? 'your account freeze status could not be read just now, so no agent permission is given; nothing was signed or sent'
                : 'your account restriction could not be read just now, so no new order is placed; nothing was signed or sent',
              'trade.account_restriction_unavailable',
              503,
            );
          })
        : Promise.resolve(null),
      isOrder && kycGates
        ? kycGates.read(userId).catch((err: unknown) => {
            if (!(err instanceof KycGatesUnavailable)) throw err;
            throw new UserVenueDoorError(
              'your trading capability could not be checked just now, so no new order is placed; nothing was signed or sent',
              'trade.kyc_gates_unavailable',
              503,
            );
          })
        : Promise.resolve(null),
    ]);
    if (gates) {
      if (isOrder && gates.restricted) {
        throw new UserVenueDoorError(
          'your account is restricted from trading, so no new order is placed; your funds stay in your own wallet and venue account',
          'trade.account_restricted',
          403,
        );
      }
      if (gates.selfFrozen) {
        throw new UserVenueDoorError(
          isAgentGrant
            ? 'you froze this account, so no agent permission can be given; your funds stay in your own wallet and venue account, which only your wallet controls'
            : 'you froze this account, so no new order is placed; your funds stay in your own wallet and venue account, which only your wallet controls',
          'trade.account_frozen_self',
          423,
        );
      }
      if (isOrder && gates.emailProof !== 'accepted') {
        throw new UserVenueDoorError(
          'prove your email before placing an order; nothing was signed or sent',
          'trade.email_proof_required',
          403,
        );
      }
    }
    if (isOrder && caps) {
      const tradeCap = caps.capabilities.find((c) => c.capability === 'trade_crypto');
      if (tradeCap?.state === 'inactive') {
        throw new UserVenueDoorError(
          'trading is switched off on your account, so no new order is placed; your funds stay in your own wallet and venue account',
          'trade.capability_inactive',
          403,
        );
      }
      if (tradeCap?.state !== 'active') {
        throw new UserVenueDoorError(
          'trading is not active on your account yet, so no new order is placed; nothing was signed or sent',
          'trade.capability_required',
          403,
        );
      }
    }
    return gates;
  }

  async prepare(principal: Principal, req: PrepareRequest, opts: PrepareOptions = {}): Promise<PreparedAnswer> {
    let intent = req.intent;
    if (!intent || typeof intent !== 'object' || typeof intent.kind !== 'string') invalid('intent is required');
    if (req.idempotencyKey !== undefined && req.idempotencyKey !== null) {
      if (intent.kind !== 'place_order') invalid('an Idempotency-Key is taken on an order (kind place_order)');
      const key = orderKeyOfIdempotencyKey(req.idempotencyKey);
      const given = (intent as { clientOrderKey?: unknown }).clientOrderKey;
      if (given !== undefined && given !== null && given !== '' && given !== key) {
        invalid('with an Idempotency-Key, leave clientOrderKey out: the order is placed under the key the header names');
      }
      intent = { ...intent, clientOrderKey: key };
    }
    const caller: DoorCaller = opts;
    if (
      !req.signer ||
      (req.signer.role !== 'owner' && req.signer.role !== 'agent') ||
      !ADDRESS_RE.test(req.signer.address?.toLowerCase() ?? '')
    ) {
      invalid('signer must be { role: owner|agent, address: 0x... }');
    }
    assertInteractive(principal, intent.kind);
    assertTradingLevel(principal, intent.kind);
    assertOwnWalletWithdrawal(principal, req.owner, intent);
    if (intent.kind === 'place_order') assertPlaceIntent(intent);
    if (req.instant === true && intent.kind === 'place_order') {
      assertInstantOrderCap(intent, this.deps.instantOrderMaxQuote, req.instantMaxQuote);
    }
    if (intent.kind === 'place_orders') assertTogetherIntent(intent);
    if (req.instant === true && intent.kind === 'place_orders') {
      for (const order of intent.orders) assertInstantOrderCap(order, this.deps.instantOrderMaxQuote, req.instantMaxQuote);
    }
    if (intent.kind === 'amend_order' || intent.kind === 'replace_order') assertChangeIntent(intent);
    if (intent.kind === 'cancel_orders') assertCancelsIntent(intent);
    if (intent.kind === 'move_trigger') assertMoveTriggerIntent(intent);
    const key =
      req.retryRefused === true && intent.kind === 'place_order'
        ? await this.retryOrderKey(principal, this.businessKey(intent, req.actionKey), refusedOrder)
        : (intent.kind === 'cancel_order' || intent.kind === 'cancel_orders') && personPresses(caller)
          ? await this.retryOrderKey(principal, this.businessKey(intent, req.actionKey), cancelNotTaken)
          : intent.kind === 'move_trigger' && personPresses(caller)
            ? await this.retryOrderKey(principal, this.businessKey(intent, req.actionKey), moveAnswered)
            : this.businessKey(intent, req.actionKey);
    const deadlineAt = parseRequestDeadline(req.requestDeadline);
    // J-cex-spot-04 #7: a fresh action whose request deadline has passed is refused before any step-up, venue call or
    // hold. A replay of an already-stored key is waived so retries still see their stored action.
    if (deadlineAt !== null && deadlineAt <= this.deps.now().getTime()) {
      const existing = await this.deps.store.find(principal.userId, key);
      if (!existing) {
        throw new UserVenueDoorError(
          'the request deadline has passed; nothing was prepared, signed or locked',
          'trade.request_expired',
          400,
        );
      }
    }
    assertDoorMay(intent, caller, key);
    assertLiveRunKey(key, caller);
    assertConvertKey(key, caller);
    // The person's own sub-account keys are for its two intents only, never another action's.
    if (key.startsWith('own:') && !isOwnSubAccountKey(intent.kind, key)) {
      throw new UserVenueDoorError(
        `the key ${key} is for opening your own sub-account (${OWN_SUB_ACCOUNT_PREFIX}) or moving into or out of it (${OWN_MOVE_PREFIX})`,
        'trade.venue_own_key_misused',
        400,
      );
    }
    // The agent account's keys (`agent:account:...`, `agent:move:...`) are its own: the plain door never stores an action
    // under one, so the agent account reads back only what it prepared.
    if (key.startsWith('agent:') && !caller?.agentAccount) {
      throw new UserVenueDoorError(`the key ${key} belongs to the agent account`, 'trade.venue_agent_account_only', 403);
    }
    if (!opts.sessionKey && RESERVED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      throw new UserVenueDoorError(
        `the action key ${JSON.stringify(key)} belongs to the trading session's own routes (/api/v1/venue/session/...)`,
        'trade.venue_action_key_reserved',
        409,
      );
    }
    // An agent key (a session key) never signs a withdrawal or an approval: refused here, before a step-up is spent or
    // the venue is asked, as the venue would refuse it (user-venue.ts `assertSignerMaySign`).
    if (req.signer.role === 'agent' && OWNER_ONLY_INTENTS.has(intent.kind)) {
      throw new VenueRefusalError({
        venueId: (await this.venue()).venue.id,
        code: 'agent_not_permitted',
        detail: `an agent key cannot sign ${intent.kind}; only the account owner's wallet can`,
      });
    }
    if (req.signer.role === 'agent') await this.assertSessionKeyOfThisSignIn(principal, req.signer.address);
    if (intent.kind === 'place_orders') await this.assertMaySignTogether(principal, req.signer, caller);
    // An agent key is approved once, under one business key, and never again, on any venue account and by any route,
    // the session routes included (user-venue.ts:177-180: a venue that prunes nonces could accept a replay of an old
    // key's actions). The same key asked again is the same stored approval (`reuse` below), never a second one.
    if (intent.kind === 'approve_agent') {
      const address = (intent.agentAddress ?? '').toLowerCase();
      const earlier = await this.deps.store.agentApprovals(principal.userId, address);
      // A fixed agent's approval the venue definitely refused approved nothing: it never blocks the next try of
      // the same approval (`fixedAgentApprovalKey`). A session key is never retried: its next Start takes a fresh key.
      const retry = (row: StoredVenueAction) =>
        !key.startsWith(SESSION_KEY_PREFIX) && refusedApproval(row) && approvalBase(row.businessKey) === approvalBase(key);
      if (earlier.some((row) => row.businessKey !== key && !retry(row))) {
        throw new UserVenueDoorError(
          `${address} was approved as an agent before; a key is approved once and never again`,
          'trade.venue_session_key_reused',
          409,
        );
      }
    }

    const ownerAddress = (req.owner ?? '').trim().toLowerCase();
    if (!ADDRESS_RE.test(ownerAddress)) invalid('owner must be the wallet address of the venue account (0x and 40 hex)');
    if (intent.kind === 'withdraw') {
      const destination = (intent.destination ?? '').trim().toLowerCase();
      if (!ADDRESS_RE.test(destination)) invalid('destination must be a wallet address (0x and 40 hex)');
      intent = { ...intent, destination };
    }
    await this.assertWalletConnectionLive({ userId: principal.userId, owner: ownerAddress, intent, caller });
    if (intent.kind === 'usd_send') intent = { ...intent, destination: await this.ownPqAccount(ownerAddress, intent.destination) };

    // A withdrawal spends identity's step-up first: nothing is read, prepared or stored before it passes.
    if (intent.kind === 'withdraw') {
      const requestId = `venue.withdraw:${key}`;
      if (requestId.length > STEP_UP_REQUEST_ID_MAX) {
        throw new UserVenueDoorError('the withdrawal key is too long for a confirmation', 'trade.venue_action_key_invalid', 400);
      }
      if (typeof intent.amount !== 'bigint') invalid('the withdrawal amount must be a decimal string');
      await this.deps.stepUp.require({
        scope: VENUE_WITHDRAW_STEP_UP_SCOPE,
        userId: principal.userId,
        sessionId: principal.sid,
        approvalId: req.stepUpApprovalId,
        fields: {
          withdrawalKey: key,
          // The venue account the funds leave: a step-up proves the account as well as the amount and destination.
          owner: (req.owner ?? '').trim().toLowerCase(),
          subAccount: req.subAccount ?? '',
          asset: intent.asset,
          amount: formatAmount(intent.amount),
          destination: (intent.destination ?? '').toLowerCase(),
        },
        requestId,
      });
    }

    const venue = await this.venue();
    const account = await this.account(req.owner, req.subAccount);
    const signer: VenueSigner = { role: req.signer.role, address: req.signer.address.toLowerCase() };
    if (intent.kind === 'usd_send') intent = { ...intent, asset: withdrawalAssetOf(venue.venue, intent.asset) };
    // A move between spot and perps and a mode switch depend on the account's mode (J-derivatives-29 #11): while the venue
    // does not report it, each is refused here, naming the unknown mode, before anything is signed.
    if (intent.kind === 'spot_perps_transfer' || intent.kind === 'set_account_mode') {
      const reported = venue.accountMode ? (await venue.accountMode(account)).value.mode : null;
      if (reported === null) {
        throw new UserVenueDoorError(
          `${venue.venue.displayName} does not report this account's mode (not known), so ${
            intent.kind === 'set_account_mode' ? 'a mode switch' : 'a move between spot and perps'
          } is refused. Nothing was signed or sent`,
          'trade.venue_account_mode_unknown',
          409,
        );
      }
    }
    let finalIntent: VenueIntent = intent;
    finalIntent = await eachOrder(finalIntent, (order) => this.withBuilderFee(venue, order));
    // Each order's fee before any discount, kept with the key: what a retry tells "our fee changed" by.
    const feeBases = builderFeeBasesOf(finalIntent);
    if (finalIntent.kind === 'replace_order' && finalIntent.order.builderFee && venue.venue.replacesCarryBuilderFee === false) {
      throw new UserVenueDoorError(
        `${venue.venue.displayName} takes no builder fee on a one-action replacement: cancel the order, then place the new one. Nothing was signed or sent`,
        'trade.replace_not_offered',
        409,
      );
    }
    await this.assertEligible(principal, venue, finalIntent);
    if (intent.kind === 'approve_builder_fee') {
      // An approval needs our fee published; a revoke (zero) needs only our address, so a person can always withdraw it.
      const builder = compare(intent.maxFeeBps, ZERO) === 0 ? this.publishedBuilderAddress() : this.builderAddress();
      if (!builder) {
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'builder_fee_not_published',
          detail: 'our builder is not published (owner value blank)',
        });
      }
      if (intent.builder.toLowerCase() !== builder) invalid(`the builder to approve is ours, ${builder}`);
    }

    const existing = await this.deps.store.find(principal.userId, key);
    if (finalIntent.kind === 'schedule_cancel')
      finalIntent = this.scheduleCancelIntent(venue, finalIntent, existing?.prepared.intent ?? null);
    if (existing) {
      if (existing.signature === null && finalIntent.kind === 'approve_agent') {
        await this.assertIdentityAdmits(principal.userId, finalIntent);
      }
      finalIntent = await this.storedFees(principal, existing, finalIntent);
      const again = this.reuse(existing, account, signer, finalIntent);
      if (existing.signature !== null) return again;
      const warned = await this.dailyLossAdmits({ principal, venue, account, intent: finalIntent, caller: opts });
      return warned.length > 0 ? { ...again, warnings: warned } : again;
    }
    // A live run's funding move goes only into a sub-account the person opened as their own, never an agent account's,
    // whose funding is held to the person's cap and counted there (agent-account.ts).
    if (finalIntent.kind === 'sub_account_transfer' && (key.startsWith(OWN_MOVE_PREFIX) || key.startsWith(LIVE_FUND_KEY_PREFIX))) {
      await this.assertOwnSubAccount(principal, venue, account, finalIntent.subAccount);
    }
    // A position moves only to or from a sub-account the person opened as their own (J-derivatives-05 #7), never an agent
    // account's, whose funding is held to the person's cap.
    if (finalIntent.kind === 'move_position') await this.assertOwnSubAccount(principal, venue, account, finalIntent.subAccount);
    if (finalIntent.kind === 'amend_order' || finalIntent.kind === 'replace_order') await this.assertNoRaise(venue, account, finalIntent);
    await this.assertOneWholeClose(venue, account, {
      intent: finalIntent,
      replacesClose: finalIntent.kind === 'place_order' ? (opts.replacesClose ?? null) : null,
    });
    const identityGates = await this.assertIdentityAdmits(principal.userId, finalIntent);
    finalIntent = await eachOrder(finalIntent, (order) => this.admitPlace(venue.venue.id, order));
    // The person's own daily loss limit, on a fresh opening order of theirs. An agent account's orders keep its own
    // daily-loss cap on its own sub-account (agent-orders.ts #18). Refused here, before the venue prepares anything.
    const warnings = await this.dailyLossAdmits({ principal, venue, account, intent: finalIntent, caller: opts });

    // A new market order is bounded before the venue is asked to prepare it. A stored one was bounded when it was
    // prepared, and its retry returns those same bytes, so a moved book never changes the intent sent for a key.
    // Unpublished venue rules are left to the venue without defaulting (J-cex-spot-04 #6).
    if (!opts.ownWorstPrice)
      finalIntent = await eachOrder(finalIntent, (order) => this.assertMarketProtection(venue, order, req.slippageBps));
    // Only an order every check admitted takes a coupon. It keeps the builder fee it is signed with: a coupon used up
    // later never reprices it (J-campaigns-09 #3).
    finalIntent = await eachOrder(
      finalIntent,
      async (order) =>
        (await this.withFeeDiscount(principal, order, order.clientOrderKey, 'take', identityGates?.rankFeeDiscountBps)).intent,
    );

    if (signer.role === 'owner') await this.deps.paidSignatures?.spend(principal, signer.address, key);
    const prepared = await venue.prepare(account, signer, finalIntent);
    const stored = await this.deps.store.insertOnce(principal.userId, key, prepared, this.deps.now(), feeBases);
    // A concurrent prepare of the same key may have won the insert: the stored action is the one.
    if (stored.prepared.digest !== prepared.digest) return this.reuse(stored, account, signer, finalIntent);
    return {
      actionKey: key,
      prepared: stored.prepared,
      reused: false,
      signed: false,
      lastOutcome: null,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * The sub-accounts this person opened as their own on `account` (the main account): each `own:sub-account:` action the
   * venue accepted, by the id it answered, or, for one whose answer was lost, the venue's own sub-account of that name.
   */
  async ownSubAccounts(principal: Principal, account: UserVenueAccount): Promise<ReadonlySet<string>> {
    const rows = await this.deps.store.listByPrefix(principal.userId, OWN_SUB_ACCOUNT_PREFIX);
    const mine = rows.filter(
      (r) =>
        r.prepared.intent.kind === 'create_sub_account' &&
        r.prepared.venueId === account.venueId &&
        r.prepared.account.owner.toLowerCase() === account.owner &&
        r.signature !== null,
    );
    const own = new Set<string>();
    const unanswered = new Set<string>();
    for (const r of mine) {
      const o = r.lastOutcome;
      if (o?.definite && o.accepted && o.venueRef) own.add(o.venueRef.toLowerCase());
      else if (!o?.definite && r.prepared.intent.kind === 'create_sub_account') unanswered.add(r.prepared.intent.name.trim());
    }
    if (unanswered.size > 0) {
      const venue = await this.venue();
      if (hasSubAccountReads(venue)) {
        for (const sub of (await venue.subAccounts(account)).value)
          if (unanswered.has(sub.name.trim())) own.add(sub.subAccount.toLowerCase());
      }
    }
    return own;
  }

  /** A move under an `own:move:` key reaches only a sub-account this person opened as their own, never an agent account. */
  private async assertOwnSubAccount(principal: Principal, venue: UserVenue, account: UserVenueAccount, subAccount: unknown) {
    const id = typeof subAccount === 'string' ? subAccount.trim().toLowerCase() : '';
    if (id === '') invalid('subAccount is the venue id of the sub-account to move into or out of');
    if (account.subAccount !== null) invalid('a move between your accounts is signed on your main account: send no subAccount');
    if (!(await this.ownSubAccounts(principal, account)).has(id)) {
      throw new UserVenueDoorError(
        `${id} is not a sub-account you opened as your own on ${venue.venue.displayName}; an agent account is funded from its own page, under its cap`,
        'trade.venue_sub_account_not_own',
        403,
      );
    }
  }

  /** The person's own daily loss limit, checked on each opening order of theirs until it is signed. */
  private async dailyLossAdmits(check: {
    readonly principal: Principal;
    readonly venue: UserVenue;
    readonly account: UserVenueAccount;
    readonly intent: VenueIntent;
    readonly caller: DoorCaller | undefined;
  }): Promise<readonly DailyLossWarning[]> {
    const { principal, venue, account, intent, caller } = check;
    if (!this.deps.dailyLoss || caller?.agentAccount) return [];
    return this.deps.dailyLoss.admit({ principal, venue, account, intent, kindOf: (symbol) => this.marketKind(venue, symbol) });
  }

  /**
   * The builder fee a retry of a stored key is checked against. The order keeps the fee it was prepared with as
   * long as our fee before discounts is what it was then: the rank discount it took is part of the key, so a rank that
   * changed or cannot be read now never turns the retry into "our builder fee changed". Our fee itself changed: the fee
   * in force now, which `reuse` refuses as `trade.venue_builder_fee_changed`. A row stored before the undiscounted fee
   * was kept is repriced as it was then: with the coupon use it already took and the rank read now.
   */
  private async storedFees(principal: Principal, row: StoredVenueAction, intent: VenueIntent): Promise<VenueIntent> {
    const bases = row.builderFeeBases ?? null;
    if (!bases) {
      return eachOrder(intent, async (order) => (await this.withFeeDiscount(principal, order, order.clientOrderKey, 'read')).intent);
    }
    const storedOrders = new Map<string, PlaceUserOrderIntent>();
    await eachOrder(row.prepared.intent, async (order) => {
      storedOrders.set(order.clientOrderKey, order);
    });
    return eachOrder(intent, async (order) => {
      const was = storedOrders.get(order.clientOrderKey);
      const base = bases[order.clientOrderKey];
      if (!order.builderFee || !was?.builderFee || base === undefined) return order;
      const unchanged = order.builderFee.feeBps === base && order.builderFee.builder === was.builderFee.builder;
      return unchanged ? { ...order, builderFee: was.builderFee } : order;
    });
  }

  private reuse(row: StoredVenueAction, account: UserVenueAccount, signer: VenueSigner, intent: VenueIntent): PreparedAnswer {
    const p = row.prepared;
    if (
      p.intent.kind === 'place_order' &&
      intent.kind === 'place_order' &&
      sameJson(p.account, account) &&
      sameJson(p.signer, signer) &&
      sameJson({ ...p.intent, builderFee: null }, { ...intent, builderFee: null }) &&
      !sameJson(p.intent.builderFee, intent.builderFee)
    ) {
      throw new UserVenueDoorError(
        `our builder fee changed since ${row.businessKey} was prepared; the stored order keeps the fee it was prepared with, so a new order needs a new key`,
        'trade.venue_builder_fee_changed',
        409,
      );
    }
    if (!sameJson(p.account, account) || !sameJson(p.signer, signer) || !sameJson(p.intent, intent)) {
      throw new UserVenueDoorError(
        `the key ${row.businessKey} was already used for a different action; a new action needs a new key`,
        'idempotency.conflict',
        409,
      );
    }
    return { actionKey: row.businessKey, prepared: p, reused: true, signed: row.signature !== null, lastOutcome: row.lastOutcome };
  }

  /**
   * Send the stored action with its stored signature. The first signature given is stored before anything is sent and
   * is the one every re-submit re-sends. A signature that does not claim the stored digest and signer, or whose bytes do
   * not recover to the prepared signer, is refused before it is stored; the venue verifies the bytes again.
   */
  /** The stored action under `actionKey`, or `null`: what the agent account reads back its own actions by. */
  async stored(principal: Principal, actionKey: string): Promise<StoredVenueAction | null> {
    return this.deps.store.find(principal.userId, actionKey);
  }

  /**
   * Withdraws an action prepared under `actionKey` and never signed, so it is never signed and sent later: a definite
   * refusal is recorded on it under the send claim, which a send holds from its last checks until the venue answers, so
   * no send of it is past its checks then. `withdrawn` (or `refused`, already refused for good) once it can
   * never reach the venue; `absent` when nothing is stored under the key; `signed` when it was signed (it may be on the
   * venue: read it by its key); `busy` while a send of it holds the claim.
   */
  async withdrawUnsent(principal: Principal, actionKey: string): Promise<'withdrawn' | 'refused' | 'absent' | 'signed' | 'busy'> {
    // A claim is taken on a stored action only (the store's claim is a column of its row).
    if (!(await this.deps.store.find(principal.userId, actionKey))) return 'absent';
    const at = this.deps.now();
    if (!(await this.deps.store.claimSend(principal.userId, actionKey, at, new Date(at.getTime() + SEND_CLAIM_MS)))) return 'busy';
    try {
      const row = await this.deps.store.find(principal.userId, actionKey);
      if (!row) return 'absent';
      if (row.signature !== null) return 'signed';
      if (row.lastOutcome?.definite === true && !row.lastOutcome.accepted) return 'refused';
      await this.deps.store.recordOutcome(
        principal.userId,
        actionKey,
        {
          definite: true,
          accepted: false,
          refusal: {
            venueId: row.prepared.venueId,
            code: 'order_final',
            detail: 'withdrawn before it was signed and sent: nothing reached the venue',
          },
          asOf: at,
        },
        at,
      );
      return 'withdrawn';
    } finally {
      await this.deps.store.releaseSend(principal.userId, actionKey);
    }
  }

  /**
   * The key a fixed agent's approval (one address per person, derived, never a new one) is prepared under now: `base` the
   * first time; the same key while its approval is unsent, unanswered or accepted, so an accepted approval is never sent
   * twice; and a new key, `base:<n>`, once the venue definitely refused the latest one, which approved nothing (a passing
   * `agent_removal_pending` included). Each try's own key keeps answering its own stored outcome.
   */
  async fixedAgentApprovalKey(principal: Principal, agentAddress: string, base: string): Promise<string> {
    const tries = (await this.deps.store.agentApprovals(principal.userId, agentAddress)).filter(
      (row) => approvalBase(row.businessKey) === base,
    );
    const n = (key: string) => (key === base ? 1 : Number(key.slice(base.length + 1)));
    const latest = tries.reduce<StoredVenueAction | null>((a, r) => (a === null || n(r.businessKey) > n(a.businessKey) ? r : a), null);
    if (latest === null) return base;
    return refusedApproval(latest) ? `${base}:${n(latest.businessKey) + 1}` : latest.businessKey;
  }

  /**
   * The key an order asked to be retried (`retryRefused`) is stored under now, as `fixedAgentApprovalKey` does for an
   * approval: its own key the first time; the latest try's key while that try is unsent, unanswered or taken, so an order
   * the venue took or may have taken is never sent again; and `<key>:retry:<n>` once the venue definitely refused the
   * latest try, which placed nothing. Every try keeps the order's client order key, so the venue sees the same client
   * order id each time (J-derivatives-33 #5), and each try's own row answers its own stored outcome. A cancel takes a new
   * try once the latest is signed and not known to be taken (`cancelNotTaken`): it names the same order each time.
   */
  private async retryOrderKey(principal: Principal, base: string, next: (latest: StoredVenueAction) => boolean): Promise<string> {
    const prefix = `${base}${ORDER_RETRY_INFIX}`;
    const first = await this.deps.store.find(principal.userId, base);
    if (first === null) return base;
    const n = (key: string) => (key === base ? 1 : Number(key.slice(prefix.length)));
    const tries = [first, ...(await this.deps.store.listByPrefix(principal.userId, prefix))].filter((r) =>
      Number.isInteger(n(r.businessKey)),
    );
    const latest = tries.reduce((a, r) => (n(r.businessKey) > n(a.businessKey) ? r : a));
    return next(latest) ? `${prefix}${n(latest.businessKey) + 1}` : latest.businessKey;
  }

  /** Every stored action of this person under keys starting `prefix`: what a revoke reads the assistant's orders by (#12). */
  async storedByPrefix(principal: Principal, prefix: string): Promise<readonly StoredVenueAction[]> {
    return this.deps.store.listByPrefix(principal.userId, prefix);
  }

  /**
   * Stored signed orders and leverage changes on `account` with no definite venue answer yet, in the shape
   * `CappedAgentSigner` holds against the cap. Read before an agent key signs so a process restart never drops
   * an unsettled signed action that can still land or be resent.
   */
  async pendingAgentActions(userId: string, account: UserVenueAccount): Promise<AgentCapPending> {
    const rows = await this.deps.store.unsettledAgentCapActions(userId, account);
    const orders = new Map<string, PendingAgentOrder[]>();
    const leverage: { readonly symbol: string; readonly leverageBps: number }[] = [];
    for (const row of rows) {
      const p = row.prepared;
      const intent = p.intent;
      if (intent.kind === 'update_leverage') {
        leverage.push({ symbol: intent.symbol, leverageBps: intent.leverageBps });
        continue;
      }
      if (intent.kind === 'place_order') {
        const key = p.venueClientOrderId ?? p.nonce;
        const list = orders.get(key) ?? [];
        list.push({
          symbol: intent.symbol,
          side: intent.side,
          reduceOnly: intent.reduceOnly,
          notional: mul(intent.amount, intent.price, 'ceil'),
        });
        orders.set(key, list);
        continue;
      }
      if (intent.kind === 'amend_order') {
        const key = p.venueClientOrderId ?? intent.venueClientOrderId;
        const placed = await this.deps.store.placedOrder(userId, intent.venueClientOrderId);
        const orig = placed?.prepared.intent.kind === 'place_order' ? placed.prepared.intent : null;
        const list = orders.get(key) ?? [];
        list.push({
          symbol: intent.symbol,
          side: orig?.side ?? 'buy',
          reduceOnly: orig?.reduceOnly ?? false,
          notional: mul(intent.amount, intent.price, 'ceil'),
        });
        orders.set(key, list);
      }
    }
    return { orders, leverage };
  }

  /**
   * Who signs orders together (J-derivatives-03 #9): the account owner's wallet, or the person's own trading session key
   * of this sign-in at their own desk (session-key.ts: approved by the owner's wallet under `session-key:` for this
   * sign-in, made on their device). Each order in the action is still checked and counted on its own: the order checks,
   * the largest instant order, the daily loss limit (`dailyLossAdmits` takes every order) and the venue's own count of
   * actions. Every other agent key (an assistant's, an agent account's, a run's or a protection's, all held by us and
   * counted one order at a time against the person's cap, agent-cap.ts) is refused `trade.venue_together_owner_only`.
   * The rule: the desk places the person's orders with their session key, no prompt (J-wallet-22 #8), and a reverse is
   * "signed once where the venue takes them together" (J-derivatives-03 #9).
   */
  private async assertMaySignTogether(
    principal: Principal,
    signer: { role?: unknown; address?: string },
    caller: DoorCaller,
  ): Promise<void> {
    if (signer.role === 'owner') return;
    if (signer.role === 'agent' && !isServerCaller(caller) && (await this.isOwnSessionKeyOfThisSignIn(principal, signer.address ?? '')))
      return;
    throw new UserVenueDoorError(TOGETHER_OWNER_ONLY, 'trade.venue_together_owner_only', 403);
  }

  /** True when `address` is a trading session key the owner's wallet approved in this sign-in, and nothing else. */
  private async isOwnSessionKeyOfThisSignIn(principal: Principal, address: string): Promise<boolean> {
    const fam = (principal.fam ?? '').trim();
    if (!fam) return false;
    const approvals = await this.deps.store.agentApprovals(principal.userId, address.toLowerCase());
    if (approvals.length === 0) return false;
    return approvals.every(
      (row) =>
        row.businessKey.startsWith(SESSION_KEY_PREFIX) &&
        row.signature !== null &&
        row.prepared.signer.role === 'owner' &&
        signInOfSessionKey(row.businessKey) === fam,
    );
  }

  /**
   * A trading session's key signs only in the sign-in that started it (J-wallet-22 #8: the key "ends at its expiry, when
   * you end the session, or when you sign out"). A sign-out cannot revoke it at the venue without the owner's wallet, so
   * the door ends it here: an agent key approved under `session-key:<user>:<venue>:<fam>.<n>` is refused for any other
   * sign-in (`fam`), or a credential with none, before anything is stored or sent. Other agents (a named key the
   * owner approved through the plain door) are not session keys and are not bound to a sign-in.
   */
  private async assertSessionKeyOfThisSignIn(principal: Principal, signerAddress: string): Promise<void> {
    const address = (signerAddress ?? '').toLowerCase();
    const signIns = (await this.deps.store.agentApprovals(principal.userId, address))
      .filter((row) => row.businessKey.startsWith(SESSION_KEY_PREFIX))
      .map((row) => signInOfSessionKey(row.businessKey));
    if (signIns.length === 0) return;
    const fam = (principal.fam ?? '').trim();
    if (!fam || !signIns.includes(fam)) {
      throw new UserVenueDoorError(
        'this trading session ended when its sign-in did: its key signs nothing now; start a new session',
        'trade.venue_session_signed_out',
        403,
      );
    }
  }

  async submit(principal: Principal, actionKey: string, signature: VenueSignature, caller?: DoorCaller): Promise<SubmitAnswer> {
    const deadlineAt = parseRequestDeadline(caller?.requestDeadline);
    const key = (actionKey ?? '').trim();
    const row = await this.deps.store.find(principal.userId, key);
    if (!row)
      throw new UserVenueDoorError(`no prepared action under ${JSON.stringify(key)}: prepare it first`, 'trade.venue_action_unknown', 404);
    assertDoorMay(row.prepared.intent, caller, key);
    assertLiveRunKey(key, caller);
    assertConvertKey(key, caller);
    assertInteractive(principal, row.prepared.intent.kind);
    // An action is only ever sent to the venue it was prepared for: with several venues behind the router, a key stored
    // for another venue is that venue's door's to send (venue-router.ts), never this one's.
    // The id last connected, never a fresh connect: a venue down now still answers a signed key with its read-back below.
    const here = this.connectedVenueId;
    if (here !== null && row.prepared.venueId !== here) {
      throw new UserVenueDoorError(
        `${key} was prepared for ${row.prepared.venueId}, not ${here}; it is sent only to the venue it was prepared for`,
        'trade.venue_action_other_venue',
        409,
      );
    }
    // A trading session's approval that was never signed, and that a later session of the same sign-in on the same venue
    // account has replaced, is abandoned: it is never signed and sent later (a stale tab), where it would take the newer
    // session's slot. A later session on another wallet takes no slot of this one's.
    if (!row.signature && key.startsWith(SESSION_KEY_PREFIX)) {
      const m = /^(.*\.)(\d+)$/.exec(key);
      const later = m
        ? (await this.deps.store.listByPrefix(principal.userId, m[1]!)).some((r) => {
            const n = /\.(\d+)$/.exec(r.businessKey)?.[1];
            return (
              n !== undefined &&
              r.businessKey.slice(0, -n.length) === m[1] &&
              Number(n) > Number(m[2]) &&
              r.prepared.account.owner.toLowerCase() === row.prepared.account.owner.toLowerCase()
            );
          })
        : false;
      if (later) {
        throw new UserVenueDoorError(
          'a newer trading session was started in this sign-in, so this approval is no longer asked for; nothing was sent',
          'trade.venue_session_superseded',
          409,
        );
      }
    }
    // An action a session key was to sign, never sent, and now asked to be sent from another sign-in: refused.
    if (!row.signature && row.prepared.signer.role === 'agent') {
      await this.assertSessionKeyOfThisSignIn(principal, row.prepared.signer.address);
    }
    if (
      !signature ||
      typeof signature.signature !== 'string' ||
      typeof signature.digest !== 'string' ||
      typeof signature.signedBy !== 'string'
    ) {
      invalid('signature must be { digest, signature, signedBy }');
    }
    // A definite answer is already recorded: that answer is the stored response, and nothing goes to the venue again. A
    // signed action is sent once: a venue that has since pruned the nonce answers "nonce too low", which is no
    // answer about the action it already applied.
    if (row.signature !== null && row.lastOutcome?.definite === true) {
      return { actionKey: key, outcome: row.lastOutcome, readBack: null, replayed: true };
    }
    // One withdrawn before it was signed (`withdrawUnsent`) is never signed and sent: its refusal is the answer.
    const withdrawn = withdrawnOutcome(row);
    if (withdrawn) return { actionKey: key, outcome: withdrawn, readBack: null, replayed: true };
    // J-cex-spot-04 #7: an action never sent to the venue whose request deadline has passed is refused before storing
    // the signature or sending to the venue (replays and read-backs of bytes already sent are never refused here).
    if (!row.signature && deadlineAt !== null && deadlineAt <= this.deps.now().getTime()) {
      throw new UserVenueDoorError('the request deadline has passed; nothing was sent or locked', 'trade.request_expired', 400);
    }
    // One request sends a key at a time: a second one at the same moment is told to retry, never raced to the venue.
    const at = this.deps.now();
    if (!(await this.deps.store.claimSend(principal.userId, key, at, new Date(at.getTime() + SEND_CLAIM_MS)))) {
      throw new UserVenueDoorError(
        `another request with the key ${key} is being sent to the venue now; retry once it has answered`,
        'idempotency.in_progress',
        409,
      );
    }
    try {
      const current = await this.deps.store.find(principal.userId, key);
      if (!current) {
        throw new UserVenueDoorError(
          `no prepared action under ${JSON.stringify(key)}: prepare it first`,
          'trade.venue_action_unknown',
          404,
        );
      }
      if (current.signature !== null && current.lastOutcome?.definite === true) {
        return { actionKey: key, outcome: current.lastOutcome, readBack: null, replayed: true };
      }
      const withdrawnSince = withdrawnOutcome(current);
      if (withdrawnSince) return { actionKey: key, outcome: withdrawnSince, readBack: null, replayed: true };
      return { ...(await this.send(principal, { key, row: current, signature, caller })), replayed: false };
    } finally {
      await this.deps.store.releaseSend(principal.userId, key);
    }
  }

  private async send(
    principal: Principal,
    req: { key: string; row: StoredVenueAction; signature: VenueSignature; caller?: DoorCaller },
  ): Promise<Omit<SubmitAnswer, 'replayed'>> {
    const { key, row, signature, caller } = req;
    let signed = row;
    // An action never sent yet is checked again: a wallet disconnected or sanctioned since it was prepared refuses it,
    // a restriction identity set since then refuses it, and a stop or limit approved since then applies to it.
    if (!row.signature) {
      try {
        await this.assertWalletConnectionLive({
          userId: principal.userId,
          owner: row.prepared.account.owner,
          intent: row.prepared.intent,
          caller,
        });
        await this.assertIdentityAdmits(principal.userId, row.prepared.intent);
        await eachOrder(row.prepared.intent, (order) => this.admitPlace(row.prepared.venueId, order));
        const venue = await this.venue();
        await this.dailyLossAdmits({ principal, venue, account: row.prepared.account, intent: row.prepared.intent, caller });
        assertSignatureMatches(row.prepared, signature);
        await assertSignatureRecovers(row.prepared, signature, this.deps.recoverSigner ?? recoverInThread);
        signed = await this.deps.store.signOnce(principal.userId, key, signature, this.deps.now());
      } catch (error) {
        throw markedBeforeSending(error);
      }
    }
    const p = signed.prepared;
    const readBackOf = (o: VenueSubmitOutcome): SubmitAnswer['readBack'] =>
      o.definite
        ? null
        : p.intent.kind === 'place_orders'
          ? { venueClientOrderIds: p.intent.orders.map((order) => venueClientOrderId(p.venueId, order.clientOrderKey)) }
          : p.intent.kind === 'cancel_orders'
            ? { venueClientOrderIds: p.intent.orders.map((order) => order.venueClientOrderId) }
            : p.intent.kind === 'replace_order'
              ? { venueClientOrderIds: [p.intent.venueClientOrderId, venueClientOrderId(p.venueId, p.intent.order.clientOrderKey)] }
              : p.venueClientOrderId
                ? { venueClientOrderId: p.venueClientOrderId }
                : { nonce: p.nonce };
    // These bytes were signed before and have no definite answer: the action may be live. An order the venue can be
    // asked about by its key is read back first, and one the venue has is that answer, never sent again.
    if (row.signature && p.intent.kind === 'place_order' && p.venueClientOrderId) {
      const read = await this.orderState(principal.userId, signed);
      if (read.state === 'accepted') {
        const settled = (await this.deps.store.find(principal.userId, key))?.lastOutcome;
        if (settled?.definite) return { actionKey: key, outcome: settled, readBack: null };
      }
    }
    let answered: VenueSubmitOutcome;
    try {
      const venue = await this.venue();
      const sent = signed.signature as VenueSignature;
      answered = await venue.submit(signed.prepared, sent);
      answered = await this.waitOutRemoval(venue, { prepared: signed.prepared, signature: sent }, answered);
    } catch (error) {
      // The venue is down for this attempt. If these bytes were already sent once, the action may be live: answer with
      // what is recorded (or "not definite") and the read-back, never a bare refusal that invites a new key.
      const down = error instanceof VenueRefusalError && error.refusal.code === 'venue_down';
      if (down && row.signature) {
        const outcome: VenueSubmitOutcome = row.lastOutcome ?? { definite: false, reason: 'connection_lost' };
        return { actionKey: key, outcome, readBack: readBackOf(outcome) };
      }
      throw error;
    }
    // A nonce answer to bytes signed before is no answer about the first send: the venue may have applied it and then
    // pruned its nonce (Hyperliquid keeps the newest 100, for two days). It stays not definite, to be read back.
    if (row.signature && answered.definite && !answered.accepted && answered.refusal.code === 'nonce_rejected') {
      answered = { definite: false, reason: 'already_submitted' };
    }
    // A definite outcome already recorded is never replaced by a not-definite one: that is the answer.
    const outcome = await this.deps.store.recordOutcome(principal.userId, key, answered, this.deps.now());
    return { actionKey: key, outcome, readBack: readBackOf(outcome) };
  }

  /**
   * An agent approval refused while the venue still removes an agent ended moments before: nothing was applied, so the
   * same signed bytes are sent again after a pause, a few times. A later answer stands, except a duplicate-nonce one: it
   * follows a definite refusal of these very bytes, so it means the venue kept the nonce of the refused send, never that
   * it applied the approval, and the refusal stands. Still pending after the last pause: the refusal, in plain words.
   */
  private async waitOutRemoval(
    venue: ConnectedUserVenue,
    { prepared, signature }: { prepared: PreparedVenueAction; signature: VenueSignature },
    first: VenueSubmitOutcome,
  ): Promise<VenueSubmitOutcome> {
    const pending = (o: VenueSubmitOutcome) => o.definite && !o.accepted && o.refusal.code === 'agent_removal_pending';
    if (prepared.intent.kind !== 'approve_agent' || !pending(first)) return first;
    const wait = this.deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    let answered = first;
    for (let i = 0; i < REMOVAL_PENDING_RESENDS && pending(answered); i++) {
      await wait(REMOVAL_PENDING_PAUSE_MS);
      let again: VenueSubmitOutcome;
      try {
        again = await venue.submit(prepared, signature);
      } catch (error) {
        // Down before these bytes went out again: the refusal already in hand is the answer.
        if (error instanceof VenueRefusalError && error.refusal.code === 'venue_down') break;
        throw error;
      }
      if (!again.definite && again.reason === 'already_submitted') break;
      answered = again;
    }
    if (!pending(answered) || answered.definite !== true || answered.accepted) return answered;
    return {
      ...answered,
      refusal: { ...answered.refusal, detail: `${REMOVAL_PENDING_WORDS} (the venue said: ${answered.refusal.detail})` },
    };
  }

  /** One order sent through this door, read by its key: the venue's record, or `unknown` until the venue answers. */
  async orderByKey(principal: Principal, actionKey: string): Promise<VenueOrderByKey> {
    const key = (actionKey ?? '').trim();
    const row = key ? await this.deps.store.find(principal.userId, key) : null;
    if (!row || row.prepared.intent.kind !== 'place_order') {
      throw new UserVenueDoorError(`no order under ${JSON.stringify(key)}`, 'trade.venue_action_unknown', 404);
    }
    return this.orderState(principal.userId, row);
  }

  /**
   * One person's own order sent through this door, by its key, as `orderByKey` reads it: `null` for a key that holds no
   * order of theirs. For svc-support's link read (support/venue-reads.ts), which acts for the ticket's customer, not as them.
   */
  async ownOrderState(userId: string, actionKey: string): Promise<VenueOrderByKey | null> {
    const row = await this.deps.store.find(userId, actionKey);
    if (!row || row.prepared.intent.kind !== 'place_order') return null;
    return this.orderState(userId, row);
  }

  /**
   * One person's orders on one venue account, oldest first, a page at a time (J-developer-05 #6). Each order once,
   * by its key; the next cursor is null on the last page. The largest page is the owner's value: blank refuses.
   */
  async orders(principal: Principal, owner: string, cursor: string | undefined, limit: string | undefined): Promise<VenueOrderPage> {
    const max = this.deps.ordersPageMax ?? null;
    if (max === null) {
      throw new UserVenueDoorError(
        'the largest page of orders is not set (owner value blank), so no list of orders is served',
        'trade.venue_orders_page_max_unset',
        503,
      );
    }
    let size = max;
    if (limit !== undefined && limit !== '') {
      if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > max) {
        throw new UserVenueDoorError(`limit must be a whole number 1 to ${max}`, 'trade.venue_orders_limit_invalid', 400);
      }
      size = Number(limit);
    }
    const after = decodeCursor(cursor);
    const account = await this.account(owner);
    const rows = await this.deps.store.listSignedOrders(principal.userId, account, after, size + 1);
    const page = rows.slice(0, size);
    const orders: VenueOrderByKey[] = [];
    for (const row of page) orders.push(await this.orderState(principal.userId, row));
    return { orders, nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]!) : null };
  }

  /** Attach resolved origin, originRef, this person's own label and the type they placed it as to a venue order. */
  private enrichOrder(order: UserVenueOrder, notes: OwnOrderNotes): UserVenueOrder {
    return withOwnOrderLabel(order, notes.labels, notes.types);
  }

  /** Open orders on `account`, enriched with origin and this person's own order labels (J-derivatives-04 #1 #2). */
  async openOrders(principal: Principal, account: UserVenueAccount) {
    const venue = await this.venue();
    const [read, labels] = await Promise.all([venue.openOrders(account), this.deps.store.orderLabels(principal.userId, account)]);
    return { ...read, value: read.value.map((o) => this.enrichOrder(o, labels)) };
  }

  /**
   * This person's own labels on the orders they signed for `owner`'s main account (J-derivatives-04 #2), from our record
   * only: nothing is read from the venue. A browser that reads its own orders from the venue adds them from this.
   */
  async orderLabelsOf(
    principal: Principal,
    owner: string,
  ): Promise<{ labels: { venueClientOrderId: string; label: string }[]; types: { venueClientOrderId: string; type: VenueOrderType }[] }> {
    const account = await this.account(owner);
    const notes = await this.deps.store.orderLabels(principal.userId, account);
    return {
      labels: [...notes.labels].map(([venueClientOrderId, label]) => ({ venueClientOrderId, label })),
      types: [...notes.types].map(([venueClientOrderId, type]) => ({ venueClientOrderId, type })),
    };
  }

  /** One order by client id on `account`, enriched with origin and this person's own label (J-derivatives-04 #2). */
  async orderByClientId(principal: Principal, account: UserVenueAccount, cloid: string) {
    const venue = await this.venue();
    const [read, labels] = await Promise.all([
      venue.orderByClientId(account, cloid),
      this.deps.store.orderLabels(principal.userId, account),
    ]);
    return { ...read, value: read.value ? this.enrichOrder(read.value, labels) : null };
  }

  /**
   * One page of the account's order history, as the venue keeps it (J-cex-spot-06 #1; J-derivatives-04 #1 #2); a venue
   * that publishes none refuses `not_offered`. A filter or page marker that can't be used is refused 400 in words.
   */
  async orderHistory(principal: Principal, account: UserVenueAccount, raw: Record<string, string | undefined>): Promise<VenueHistoryPage> {
    let query: ReturnType<typeof parseHistoryQuery>;
    try {
      query = parseHistoryQuery(raw);
    } catch (err) {
      if (err instanceof VenueHistoryQueryError) throw new UserVenueDoorError(err.message, err.code, 400);
      throw err;
    }
    const venue = await this.venue();
    if (!venue.orderHistory)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail: `${venue.venue.displayName} publishes no order history`,
      });
    try {
      const [read, labels] = await Promise.all([venue.orderHistory(account), this.deps.store.orderLabels(principal.userId, account)]);
      const enriched = {
        ...read,
        value: read.value.map((r) => ({ ...r, order: this.enrichOrder(r.order, labels) })),
      };
      return historyPage(enriched, query, venue.venue.displayName);
    } catch (err) {
      if (err instanceof VenueHistoryQueryError) throw new UserVenueDoorError(err.message, err.code, 400);
      throw err;
    }
  }

  /**
   * Our own record of one of this person's venue orders (J-cex-spot-06 #5, #10; J-derivatives-04 #2): the amendments the
   * venue accepted on it, oldest first, origin, any label, and our builder fee on it: the rate the order was signed with,
   * the rate published when it was placed, and the discount between them in basis points of our fee (a rank or a fee
   * saver lowers it; `0` when none). `builderFee` is null when the order carries none (a spot buy) or was not placed
   * through our door. An order the venue has no record of on this account is `trade.venue_order_not_found` (404), the
   * same answer for another person's order as for none.
   */
  async orderRecord(principal: Principal, account: UserVenueAccount, venueClientOrderId: string): Promise<VenueOrderRecordOfOurs> {
    const cloid = venueClientOrderId.trim().toLowerCase();
    if (!/^0x[0-9a-f]{32}$/.test(cloid)) invalid('clientOrderId is the venue client order id (0x and 32 hex)');
    const venue = await this.venue();
    const placed = venue.orderHistory ? (await venue.orderHistory(account)).value.find((r) => r.order.venueClientOrderId === cloid) : null;
    const rawOrder = placed?.order ?? (await venue.orderByClientId(account, cloid)).value;
    if (!rawOrder) throw new UserVenueDoorError('no such order on this account', 'trade.venue_order_not_found', 404);
    const labels = await this.deps.store.orderLabels(principal.userId, account);
    const order = this.enrichOrder(rawOrder, labels);
    const rows = await this.deps.store.listByPrefix(principal.userId, AMEND_KEY_PREFIX);
    // Only an order our door sent from this account with our fee: never another account's order under a guessed id.
    const sent = await this.deps.store.sentBuilderFeeOrders(account.venueId, account, [cloid]);
    const charged = sent.has(cloid) ? ((await this.deps.store.builderFeeOrders(account.venueId, [cloid])).get(cloid) ?? null) : null;
    let builderFee: VenueOrderRecordOfOurs['builderFee'] = null;
    if (charged !== null) {
      let published: Amount | null = this.deps.builder?.feeBps ?? null;
      try {
        const book = (await this.deps.builderFeesAt?.(placed?.placedAt ?? this.deps.now())) ?? null;
        // A version may set the perp and spot fees apart: a market no longer listed has no kind to read, so
        // the fee published for it is not known rather than guessed.
        const kind = book ? await this.marketKind(venue, order.symbol).catch(() => null) : null;
        const versioned = book && kind ? builderFeeOf(book, { venueId: account.venueId, symbol: order.symbol, kind }) : null;
        if (book && !kind) published = null;
        if (versioned) published = versioned.feeBps;
      } catch (err) {
        if (!(err instanceof BuilderFeeVersionError)) throw err;
        published = null;
      }
      const discountBps =
        published !== null && published > 0n && charged < published ? Number(((published - charged) * 10_000n) / published) : 0;
      builderFee = { chargedBps: charged, publishedBps: published, discountBps: published === null ? null : discountBps };
    }
    return {
      venueName: venue.venue.displayName,
      placedAt: placed?.placedAt ?? null,
      origin: order.origin,
      originRef: order.originRef ?? null,
      label: order.label ?? null,
      amendments: amendTrail(rows, account, cloid),
      builderFee,
    };
  }

  private async orderState(userId: string, row: StoredVenueAction): Promise<VenueOrderByKey> {
    const p = row.prepared;
    const base = {
      actionKey: row.businessKey,
      venueClientOrderId: p.venueClientOrderId,
      placedAt: row.createdAt,
      origin: orderOriginOf(row.businessKey),
    };
    const recorded = row.lastOutcome;
    if (withdrawnOutcome(row) && recorded?.definite && !recorded.accepted)
      return { ...base, state: 'refused', refusal: recorded.refusal, order: null, asOf: recorded.asOf };
    if (!row.signature) return { ...base, state: 'not_sent', order: null, asOf: null };
    if (recorded?.definite && !recorded.accepted)
      return { ...base, state: 'refused', refusal: recorded.refusal, order: null, asOf: recorded.asOf };
    const accepted = recorded?.definite && recorded.accepted ? recorded : null;
    if (!p.venueClientOrderId) {
      return accepted
        ? { ...base, state: 'accepted', order: accepted.order, asOf: accepted.asOf }
        : { ...base, state: 'unknown', reason: 'not_on_venue_yet', order: null, asOf: null };
    }
    const doneKey = `${p.venueId}|${p.account.owner.toLowerCase()}|${p.account.subAccount ?? ''}|${p.venueClientOrderId.toLowerCase()}`;
    const done = this.finishedOrders.get(doneKey);
    if (done) return { ...base, state: 'accepted', order: done.value, asOf: done.asOf };
    let read: Awaited<ReturnType<UserVenue['orderByClientId']>>;
    try {
      read = await (await this.venue()).orderByClientId(p.account, p.venueClientOrderId);
    } catch (err) {
      if (!(err instanceof VenueRefusalError && err.refusal.code === 'venue_down')) throw err;
      return accepted
        ? { ...base, state: 'accepted', order: accepted.order, asOf: accepted.asOf }
        : { ...base, state: 'unknown', reason: 'venue_down', order: null, asOf: null };
    }
    if (read.value) {
      // The venue has the order: that settles an answer that was not definite, and it is recorded as the venue's.
      if (!accepted) {
        await this.deps.store.recordOutcome(
          userId,
          row.businessKey,
          { definite: true, accepted: true, venueRef: read.value.venueOrderId, order: read.value, asOf: read.asOf },
          this.deps.now(),
        );
      }
      if (VENUE_ORDER_FINAL[read.value.status]) this.keepFinished(doneKey, { value: read.value, asOf: read.asOf });
      return { ...base, state: 'accepted', order: read.value, asOf: read.asOf };
    }
    if (accepted) return { ...base, state: 'accepted', order: accepted.order, asOf: accepted.asOf };
    const lapsed = await this.lapsedUnanswered(userId, row);
    if (lapsed) return { ...base, state: 'refused', refusal: lapsed.refusal, order: null, asOf: lapsed.asOf };
    return { ...base, state: 'unknown', reason: 'not_on_venue_yet', order: null, asOf: read.asOf };
  }

  /**
   * A signed order with no answer, read just now as not on the venue, whose nonce window closed (with our margin) before
   * that read: the venue never applies those bytes now, so they never landed and never will (a pass that
   * crashed after signing, then a cancel). Its refusal is recorded under the send claim, so the key is final and nothing
   * sends it again. `null` while the window is open, where the venue declares none, or while a send of it holds the claim.
   */
  private async lapsedUnanswered(
    userId: string,
    row: StoredVenueAction,
  ): Promise<(VenueSubmitOutcome & { definite: true; accepted: false }) | null> {
    const expiresAtMs = row.prepared.expiresAtMs;
    if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) return null;
    const at = this.deps.now();
    if (at.getTime() < expiresAtMs + NONCE_WINDOW_MARGIN_MS) return null;
    if (!(await this.deps.store.claimSend(userId, row.businessKey, at, new Date(at.getTime() + SEND_CLAIM_MS)))) return null;
    try {
      const outcome = await this.deps.store.recordOutcome(
        userId,
        row.businessKey,
        {
          definite: true,
          accepted: false,
          refusal: {
            venueId: row.prepared.venueId,
            code: 'nonce_rejected',
            detail: `signed and never answered, and the venue has no record of it; its nonce window closed at ${new Date(expiresAtMs).toISOString()}, so the venue can never apply it`,
          },
          asOf: at,
        },
        at,
      );
      return outcome.definite && !outcome.accepted ? outcome : null;
    } finally {
      await this.deps.store.releaseSend(userId, row.businessKey);
    }
  }
}

/** A per-interval funding rate a year at `intervalSeconds`, or `null` when the venue publishes no interval that annualises. */
function annualised(rate: Amount, intervalSeconds: number | null): Amount | null {
  if (intervalSeconds === null) return null;
  try {
    return annualisedFundingRate({ rate, intervalSeconds });
  } catch {
    return null;
  }
}
