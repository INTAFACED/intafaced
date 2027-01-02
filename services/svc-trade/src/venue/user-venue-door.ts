import { logLine } from '@intafaced/feature-kit';
import { PRACTICE_VENUE_ID } from '@intafaced/venue-contracts';
import { isOfAnAlgo, takesSpreads } from './spread.js';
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
import { onlyThePersonLoosens } from '@intafaced/contracts/trpc';
import { isRecord } from '@intafaced/contracts/guards';
import { upcomingMaintenanceFor, type UpcomingMaintenance } from '@intafaced/contracts/market-maintenance';
import type { VenueActionReleased, VenueActionSettled } from '@intafaced/contracts/trade-venue-action-procedures';
import type { VenueOwnActions } from '@intafaced/contracts/trade-venue-own-actions-procedures';
import { readOwnActions } from './own-actions.js';
import { isSessionKeyName, type VenueTickerRow } from '@intafaced/contracts/trade-venue-door';
import { serverAgentKindOf } from './server-agent-approvals.js';
import { closingKeyOf, endsSoon, onlyCloses } from './closing-key.js';
import type { DayLinesReader } from './venue-day-lines.js';
import { venueBoundPrice } from './venue-price.js';
import { perpFactsOf } from './perp-facts.js';
import {
  marketFeeRates,
  annualisedFundingRate,
  OWNER_ONLY_INTENTS,
  REFERRAL_CODE_RE,
  VenueRefusalError,
  hasSubAccountReads,
  assertSignatureMatches,
  encodeVenueWire,
  lastingWire,
  isTestVenue,
  refuseRealVenueOutsideProd,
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
  entryWithExitsOf,
  entryWithExitsProblem,
  exitProtectsNow,
  takesExitsWithEntry,
  takesSeveralTargets,
  takesTriggerEntry,
  trailProblem,
  trailsStops,
  exitsOnFillProblem,
  isTriggerEntry,
  triggerEntryProblem,
  triggerFiresAbove,
  firesAtOnce,
  waitsToEnter,
  type EntryWithExits,
  isReversal,
  cancelsTakenTogether,
  tradesSignedByOf,
  closesAtOnce,
  fastWithdrawalRefusal,
  withdrawalChainOf,
  type PreparedVenueAction,
  type ReplayPlatformFees,
  type UserVenue,
  type UpdateLeverageIntent,
  type UserVenueAccount,
  type UserVenueDescriptor,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenueCircleRoute,
  type UserVenueDepositRoute,
  type UserVenueWithdrawalTerms,
  type WithdrawalRouteChosen,
  type UserVenueMarket,
  type VenueBestPrices,
  type VenuePerpetualPrice,
  type VenueFeeRates,
  type VenueIntent,
  type VenueRefusal,
  type VenueBook,
  type VenueBookFigures,
  type AsOf,
  type VenueBookListener,
  type VenuePrint,
  type VenueSpotNow,
  type VenueTradesListener,
  type VenueSignature,
  type VenueSigner,
  type VenueSubmitOutcome,
  VENUE_CANDLE_INTERVALS,
  type VenueCandleInterval,
  type VenueCandleQuery,
  type MaybeKnown,
  type VenueOpenInterestChange,
  type VenuePastPrices,
  atMost,
  pastPricesOf,
  orderWorthAtMost,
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
import { partOf, withLeadersPart, type DeskAnswer, type LeaderPartNote, type LeaderParts } from '../partner-desk/desk-terms.js';
import { ByItself, TurnedOff, type Decision, type SentBy } from './by-itself.js';
import { paydayAttempt, withdrawalStands } from './payday-attempt.js';
import type { OwnOrderNotes, PlacingKind, PreparedActionStore, RecordedOutcome, StoredVenueAction } from './prepared-action-store.js';
import {
  VenueRouteRefusal,
  type ListedVenueMarket,
  type ShownListing,
  type VenueRouteRefusalCode,
  type VenueRoutingGate,
} from './venue-listing.js';
import { BuilderFeeVersionError, builderFeeOf, highestBuilderFee, type BuilderFeeBook } from './builder-fee-versions.js';
import { mostOfOurs, onlyWaits, ourRate, ratesProblem, type OurRates } from './our-fee.js';
import { requireCloseSlippageBps, stopWorstPrice } from './close-slippage.js';
import {
  VENUE_ORDER_LABEL_RE,
  historyPage,
  orderOriginOf as venueOrderOriginOf,
  parseHistoryQuery,
  VenueHistoryQueryError,
  type VenueHistoryPage,
} from '@intafaced/venue-contracts';
import { AMEND_KEY_PREFIX, amendTrail, type VenueAmendment } from './venue-order-history.js';
import type { FeeSaverSource } from './fee-saver-client.js';
import type { VenueWalletReads } from './http-user-venue.js';
import type { DailyLossGuard, DailyLossWarning } from './daily-loss-limit.js';
import type { DailyLossRecord } from './daily-loss-limit-store.js';
import { ordersOf as ordersIn, type CoolDownGuard, type CoolDownWarning } from './cool-down.js';
import type { CoolDownRecord } from './cool-down-store.js';
import type { TradeLimitGuard, TradeLimitWarning } from './trade-limit.js';
import type { TradeLimitRecord } from './trade-limit-store.js';
import {
  TradingRestrictionUnavailable,
  addsExposure,
  heldInFreeze,
  movesMoneyAway,
  type IdentityOrderGates,
  type TradingRestrictionRead,
} from './trading-restriction.js';
import type { NewOrdersStop } from './new-orders-stop.js';
import type { LiveSignInsRead } from '@intafaced/contracts/identity-live-sign-ins-client';
import { KycGatesUnavailable, type KycGatesRead } from './kyc-gates.js';
import type { Guard } from '@intafaced/contracts/actions/guard';
import type { Ref } from '@intafaced/contracts/actions/ref';
import {
  assertFee,
  assertFresh,
  assertGuardsOrder,
  assertRiskTier,
  assertUnchanged,
  guardOf,
  heldAfter,
  highestFee,
  highestPrice,
  positionRefs,
  readGuard,
  ReviewRefused,
  reviewedOrder,
  reviewTarget,
  sameGuard,
  targetNow,
  type ActionGuards,
  type Held,
  type ReviewCode,
  type TargetNow,
} from './action-guard.js';
import { AccountInUse, CLOSE_PREFIX, type AccountUse } from './account-use.js';
import {
  blockingHolder,
  claimedOrders,
  claimedSymbols,
  fullClosesPass,
  MarketHeld,
  marketHolds,
  mayBeFullClose,
  type MarketClaim,
  type MarketHolder,
} from './market-claim.js';
import { assertNotSentAlready, lastAlike, SameOrderSent, SameOrderUnseen } from './same-order.js';
import { takesStopOff } from './stops-by-key.js';
import { inExitLane, requestLane } from './venue-lane.js';
import { listNaming } from './whole-list.js';

const TOUCHES_STOPS: ReadonlySet<VenueIntent['kind']> = new Set(['cancel_order', 'cancel_orders', 'move_trigger', 'schedule_cancel']);

export function assertInteractive(principal: Principal, kind: VenueIntent['kind']): void {
  if (!OWNER_ONLY_INTENTS.has(kind)) return;
  if (!isInteractive(principal)) {
    throw new AuthError(
      `a venue ${kind} needs the person's own signed-in session and cannot be made from an API key or a sub-account`,
      'scope.interactive_only',
    );
  }
}

export function isInteractive(principal: Principal): boolean {
  return !isApiKeyPrincipal(principal) && !principal.sub_account;
}

export function assertTradingLevel(principal: Principal, kind: VenueIntent['kind']): void {
  if (kind === 'place_order' || kind === 'place_orders' || kind === 'amend_order' || kind === 'replace_order' || kind === 'move_trigger')
    requireTradeTier(principal, 'basic');
}

function assertOwnWalletWithdrawal(principal: Principal, owner: string, intent: VenueIntent): void {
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

function withdrawalRouteOf(sent: unknown): WithdrawalRouteChosen {
  const { chainId, networkFee, openingFee } = isRecord(sent) ? sent : {};
  if (
    typeof chainId !== 'number' ||
    !Number.isSafeInteger(chainId) ||
    typeof networkFee !== 'bigint' ||
    typeof openingFee !== 'bigint' ||
    networkFee < 0n ||
    openingFee < 0n
  )
    return invalid('route must be { chainId, networkFee, openingFee }, the fees as decimal strings');
  return { chainId, networkFee, openingFee };
}

const WITHDRAWAL_ASSET = 'USDC';
const MARKET_KINDS_TTL_MS = 60_000;
const MARKET_MISS_REREAD_MS = 5_000;

const AGENT_ACCOUNT_INTENTS: ReadonlySet<VenueIntent['kind']> = new Set<VenueIntent['kind']>([
  'create_sub_account',
  'sub_account_transfer',
]);

/** Said only by an exchange whose balances and orders are play money. */
const saysPractice = (venue: UserVenue['venue']) => (venue.practice === true ? { practice: true as const } : {});

const published = (value: Amount | undefined): string | null => (value === undefined ? null : formatAmount(value));

function dayMove(price: Amount | undefined, open: Amount | undefined): Pick<VenueTickerRow, 'open' | 'change' | 'changePct'> {
  const change = price === undefined || open === undefined ? undefined : sub(price, open);
  const changePct = change === undefined || open === undefined || open === ZERO ? undefined : div(change, open);
  return { open: published(open), change: published(change), changePct: published(changePct) };
}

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
    ...(p.pricesOf ? { pricesOf: p.pricesOf.toISOString() } : {}),
    ...dayMove(p.markPrice, p.openPrice),
  };
}

function sameFields(a: object, b: object): boolean {
  const [now, before] = [Object.entries(a), Object.entries(b)];
  return now.length === before.length && now.every(([key, value], i) => before[i]?.[0] === key && before[i]?.[1] === value);
}

const sameClose = (a: VenueTickerRow['sinceClose'] | null, b: VenueTickerRow['sinceClose'] | null): boolean =>
  a && b ? a === b || sameFields(a, b) : !a && !b;

/** Two rows that read the same, whatever they were made from. A field nobody thought of here only makes them different. */
function sameTicker(a: VenueTickerRow, b: VenueTickerRow): boolean {
  const { sinceClose: closeA, ...restA } = a;
  const { sinceClose: closeB, ...restB } = b;
  return sameFields(restA, restB) && sameClose(closeA, closeB);
}

type TickerRows = Readonly<Record<string, VenueTickerRow>>;
const NO_PRICES: readonly VenuePerpetualPrice[] = Object.freeze([]);

/** The first market in the list is the one a desk opens on, and it is never left to the venue's own order. */
function bitcoinFirst(markets: readonly ListedVenueMarket[]): ListedVenueMarket[] {
  const lead: ListedVenueMarket[] = [];
  const others: ListedVenueMarket[] = [];
  for (const m of markets) (m.kind === 'perpetual' && m.baseAsset === 'BTC' && !m.listing.delisted ? lead : others).push(m);
  return lead.length === 0 ? others : lead.concat(others);
}

/** What a listing says, field by field. One that comes to the type and not to here doesn't compile, so none goes uncompared. */
const LISTING_SAYS: Readonly<Record<keyof ShownListing, (listing: ShownListing) => unknown>> = {
  version: (l) => l.version,
  opensAt: (l) => l.opensAt.getTime(),
  delistsAt: (l) => l.delistsAt?.getTime(),
  routing: (l) => l.routing,
  open: (l) => l.open,
  delisted: (l) => l.delisted,
  maxOrderQty: (l) => l.maxOrderQty,
  maxOrderNotional: (l) => l.maxOrderNotional,
};
const LISTING_FIELDS = Object.values(LISTING_SAYS);

function sameListing(a: ShownListing, b: ShownListing): boolean {
  if (a === b) return true;
  for (const says of LISTING_FIELDS) if (says(a) !== says(b)) return false;
  return true;
}

function sameMaintenance(a: UpcomingMaintenance | undefined, b: UpcomingMaintenance | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.status !== b.status) return false;
  if (!('noticeId' in a) || !('noticeId' in b)) return !('noticeId' in a) && !('noticeId' in b);
  return a.noticeId === b.noticeId && a.title === b.title && a.startsAt === b.startsAt && a.endsAt === b.endsAt;
}

function marketStateOf(m: ListedVenueMarket) {
  return {
    symbol: m.symbol,
    kind: m.kind,
    baseAsset: m.baseAsset,
    quoteAsset: m.quoteAsset,
    tickSize: m.tickSize,
    priceSignificantFigures: m.priceSignificantFigures ?? null,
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
    ...(m.feeTerms ? { feeTerms: m.feeTerms } : {}),
    ...(m.upcomingMaintenance ? { upcomingMaintenance: m.upcomingMaintenance } : {}),
    ...(m.feed.known && m.feed.value.state === 'stale' ? { pricesOf: m.feed.value.lastOracleUpdateAt } : {}),
    ...(m.kind === 'perpetual' ? { ...perpFactsOf(m), marginModes: m.marginModes } : {}),
  };
}

/** What `make` gives for an object, made once and kept as long as that object is. */
function madeOnce<K extends object, V>(make: (from: K) => V): (from: K) => V {
  const made = new WeakMap<K, V>();
  return (from) => {
    let value = made.get(from);
    if (value === undefined) made.set(from, (value = make(from)));
    return value;
  };
}

export interface DoorCaller {
  readonly agentAccount?: boolean;
  readonly liveRun?: boolean;
  readonly convert?: boolean;
  readonly protectionEngine?: boolean;
  readonly requestDeadline?: string | null;
  readonly beforeFirstSend?: (prepared: PreparedVenueAction, actionKey?: string) => Promise<void>;
  readonly preloadedRow?: StoredVenueAction | null;
  /** It came in through the door that the app itself sends to. Our engines, ideas and agents never say so. */
  readonly pressed?: true;
  /** Whoever sends what our own key signed says so. What opens something and isn't named here is not sent. */
  readonly sentBy?: SentBy;
  /** For a stop that goes on in a frozen account: whether this very action is its sale. Asked at every step, and only where a freeze is in the way. */
  readonly inFreeze?: (action: Pick<PreparedVenueAction, 'account' | 'intent'>) => Promise<boolean>;
  /** Of what a run's person signs about its money: how many moves on its account the figures count that they were shown. */
  readonly movesSeen?: number;
}

const decisionOf = (caller: DoorCaller | undefined): Decision | null =>
  caller?.sentBy === undefined || caller.sentBy === 'hand' ? null : caller.sentBy;

/** Somebody sits there and pressed it. A program's key comes the same way, and is nobody who came back. */
export const isOwnPress = (principal: Principal, caller?: DoorCaller): boolean => caller?.pressed === true && isInteractive(principal);

const LIVE_RUN_KEY_PREFIX = 'algo:';

function assertLiveRunKey(key: string, caller: DoorCaller | undefined): void {
  if (key.startsWith(LIVE_RUN_KEY_PREFIX) && !caller?.liveRun) {
    throw new UserVenueDoorError(`the key ${key} belongs to a live strategy run`, 'trade.venue_live_run_only', 403);
  }
}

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

const OWN_SUB_ACCOUNT_PREFIX = 'own:sub-account:';
export const OWN_MOVE_PREFIX = 'own:move:';

function isOwnSubAccountKey(kind: VenueIntent['kind'], key: string): boolean {
  if (kind === 'create_sub_account') return key.startsWith(OWN_SUB_ACCOUNT_PREFIX);
  if (kind === 'sub_account_transfer') return key.startsWith(OWN_MOVE_PREFIX);
  return false;
}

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

/** Practice accounts beside a person's own are there for the strategies that trade by themselves, and come and go with them. What stands there can always come back. */
function assertAccountsBeside({ venue }: Pick<UserVenue, 'venue'>, intent: VenueIntent, isOn: boolean): void {
  if (isOn || venue.practice !== true) return;
  if (intent.kind !== 'create_sub_account' && !(intent.kind === 'sub_account_transfer' && intent.direction === 'into_sub_account')) return;
  throw new UserVenueDoorError(
    `${venue.displayName} has one account for each person here. Nothing was made or moved`,
    'trade.strategy_runs_off',
    409,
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

export const AGENT_ORDER_PREFIX = 'agent:order:';

function orderOriginOf(businessKey: string): string | null {
  if (!businessKey.startsWith(AGENT_ORDER_PREFIX)) return null;
  const keyId = businessKey.slice(AGENT_ORDER_PREFIX.length).split(':')[0] ?? '';
  return UUID_RE.test(keyId) ? `agent:${keyId.toLowerCase()}` : null;
}

const VENUE_WITHDRAW_STEP_UP_SCOPE = 'trade.step_up.venue.withdraw' as const;

const STEP_UP_REQUEST_ID_MAX = 128;
const BUSINESS_KEY_RE = /^[a-z][a-z0-9.-]*:.+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

interface BookWatch {
  stop: () => void;
  readonly listeners: Set<VenueBookListener>;
  last: { readonly book: AsOf<VenueBook> } | { readonly refusal: VenueRefusal } | null;
}

interface TradesWatch {
  stop: () => void;
  readonly listeners: Set<VenueTradesListener>;
  held: readonly VenuePrint[] | null;
  refusal: VenueRefusal | null;
}

const TRADES_WATCH_HELD = 30;

export type UserVenueDoorCode =
  | 'trade.group_off'
  | 'trade.group_changed'
  | 'trade.group_unread'
  | 'trade.group_refused'
  | 'trade.instant_cap_unset'
  | 'trade.instant_cap_invalid'
  | 'trade.instant_over_cap'
  | 'trade.instant_limit_only'
  | 'trade.instant_worth_unknown'
  | 'trade.slippage_invalid'
  | 'trade.slippage_above_cap'
  | 'trade.user_venue_off'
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
  | 'trade.venue_withdrawal_limit'
  | 'trade.venue_withdrawal_route_closed'
  | 'trade.venue_withdrawal_already_paid'
  | 'trade.venue_withdrawal_on_its_way'
  | 'trade.venue_withdrawal_route_dearer'
  | 'trade.venue_withdrawal_below_fee'
  | 'trade.venue_request_invalid'
  | 'trade.venue_together_owner_only'
  | 'trade.venue_exit_price_changed'
  | 'trade.venue_several_targets_not_offered'
  | 'trade.venue_exits_protect_nothing'
  | 'trade.venue_entry_fires_now'
  | 'trade.entry_exits_not_allowed'
  | 'trade.entry_exits_not_kept'
  | 'trade.venue_order_holds_exits'
  | 'trade.protection_wrong_side'
  | 'trade.venue_order_not_resting'
  | 'trade.venue_order_amount_raise'
  | 'trade.venue_order_price_change'
  | 'trade.replace_not_offered'
  | 'trade.venue_order_is_trigger'
  | 'trade.venue_whole_close_taken'
  | 'trade.venue_market_busy'
  | 'trade.venue_same_order_sent'
  | 'trade.venue_account_in_use'
  | ReviewCode
  | 'trade.venue_stop_left_open'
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
  | 'trade.venue.spread_too_wide'
  | 'trade.venue_agent_account_only'
  | 'trade.strategy_runs_off'
  | 'trade.venue_live_run_only'
  | 'trade.sender_unnamed'
  | 'trade.venue_action_other_venue'
  | 'trade.venue_unknown'
  | 'trade.venue_action_key_reserved'
  | 'trade.venue_session_key_reused'
  | 'trade.venue_session_pending'
  | 'trade.venue_session_places_full'
  | 'trade.venue_permission_places_full'
  | 'trade.venue_session_none'
  | 'trade.venue_session_unavailable'
  | 'trade.public_agent_key_seed'
  | 'trade.venue_session_superseded'
  | 'trade.venue_session_signed_out'
  | 'trade.venue_own_key_misused'
  | 'trade.venue_sub_account_not_own'
  | 'trade.venue_send_not_own'
  | 'trade.pq_account_check_unavailable'
  | 'trade.venue_eligibility_level_unset'
  | 'trade.venue_eligibility_level_insufficient'
  | 'trade.venue_builder_fees_unmounted'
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
  | 'trade.analytics_window_unset'
  | 'trade.analytics_window_invalid'
  | 'trade.daily_loss_limit_reached'
  | 'trade.daily_loss_unreadable'
  | 'trade.cool_down_active'
  | 'trade.trading_done'
  | 'trade.cool_down_unreadable'
  | 'trade.trade_limit_reached'
  | 'trade.trade_limit_unreadable'
  | 'trade.new_orders_stopped'
  | 'trade.account_restricted'
  | 'trade.account_frozen_self'
  | 'trade.account_restriction_unavailable'
  | 'trade.email_proof_required'
  | 'trade.identity_unavailable'
  | 'trade.capability_inactive'
  | 'trade.capability_required'
  | 'trade.kyc_gates_unavailable';

export const SESSION_KEY_PREFIX = 'session-key:';
export const SESSION_KEY_END_PREFIX = 'session-key-end:';
const RESERVED_KEY_PREFIXES = [SESSION_KEY_PREFIX, SESSION_KEY_END_PREFIX] as const;

export interface PrepareOptions extends DoorCaller {
  readonly sessionKey?: boolean;
  readonly ownWorstPrice?: boolean;
  readonly replacesClose?: string | readonly string[];
}

class RiskAdmitted {
  protected readonly admitted = true;
  constructor(readonly warnings: readonly (DailyLossWarning | CoolDownWarning | TradeLimitWarning)[]) {}
}
type DoorActionStore = Omit<PreparedActionStore, 'signOnce'> & {
  signOnce(...signing: [...Required<Parameters<PreparedActionStore['signOnce']>>, RiskAdmitted]): Promise<StoredVenueAction>;
};
type ClaimedAction = Pick<StoredVenueAction, 'userId' | 'businessKey'> & {
  readonly prepared: Pick<PreparedVenueAction, 'account' | 'intent'>;
};

/** What we take, as anybody may read it. */
const ratesIn = (builder: BuilderFeeValue) => {
  const { feeBps, saleFeeBps = feeBps, waitingFeeBps } = builder;
  return {
    feeBps: formatAmount(feeBps),
    saleFeeBps: saleFeeBps === null ? null : formatAmount(saleFeeBps),
    waitingFeeBps: formatAmount(waitingFeeBps ?? feeBps),
    mostFeeBps: formatAmount(mostOfOurs(builder)),
  };
};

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

/** A move of money for an account that belongs to something else right now. `by` null: the run that the money was for is over. */
export class AccountUsedError extends UserVenueDoorError {
  constructor(
    message: string,
    readonly by: AccountUse | null,
  ) {
    super(message, 'trade.venue_account_in_use', 409);
    this.name = 'AccountUsedError';
  }
}

const thrownBeforeSending = new WeakSet<object>();
export function refusedBeforeSending(err: unknown): boolean {
  return typeof err === 'object' && err !== null && thrownBeforeSending.has(err);
}
function markedBeforeSending(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return error;
  const own: object = Object.create(Object.getPrototypeOf(error), Object.getOwnPropertyDescriptors(error));
  thrownBeforeSending.add(own);
  return own;
}

function refusedApproval(row: StoredVenueAction): boolean {
  const o = row.lastOutcome;
  return row.signature !== null && o?.definite === true && !o.accepted;
}
/** The exchange never took this key: it turned the approval down, or the approval was withdrawn before anybody signed it. */
const neverApproved = (row: StoredVenueAction): boolean => refusedApproval(row) || withdrawnOutcome(row) !== null;
const refusedOrder = (row: StoredVenueAction): boolean => refusedApproval(row) || withdrawnOutcome(row) !== null;
const ORDER_RETRY_INFIX = ':retry:';
const tryNumber = (key: string, base: string): number => (key === base ? 1 : Number(key.slice(base.length + ORDER_RETRY_INFIX.length)));
const WEEKLY_PAYMENT = /^pay-yourself:rule:[0-9a-f-]{36}:[0-9]{1,16}$/;
/** It was made ready, and it can't go out any more. */
const neverWent = (row: StoredVenueAction, at: number): boolean =>
  row.signature === null && (withdrawnOutcome(row) !== null || expired(row.prepared, at));
/** The next press of this cancel needs a key of its own: this one went out and wasn't taken, or it can't go out any more. */
const cancelNotTaken = (row: StoredVenueAction, at: number): boolean =>
  row.signature === null ? neverWent(row, at) : !(row.lastOutcome?.definite === true && row.lastOutcome.accepted);
// A withdrawn, unsigned move can never reach the venue. A signed move still needs a definite answer.
const moveAnswered = (row: StoredVenueAction): boolean =>
  row.signature === null ? withdrawnOutcome(row) !== null : row.lastOutcome?.definite === true;
const personPresses = (caller: DoorCaller): boolean =>
  !caller.agentAccount && !caller.liveRun && !caller.convert && !caller.protectionEngine;

/** Nobody is there who could be asked something: a strategy, an assistant or a job of ours sends it, and no sign-in or key of theirs does. */
const tradesByItself = (principal: Principal, caller?: DoorCaller): boolean =>
  caller?.agentAccount === true || caller?.liveRun === true || !(principal.sid || isApiKeyPrincipal(principal));

const approvalBase = (key: string) => key.replace(/:\d+$/, '');

const IDEMPOTENCY_KEY_MAX = 255;
const SIGNED_CANCELS_READ = 1_000;
const SEND_CLAIM_MS = 30_000;
const ORDER_KEYS_PAGE = 500;
const EXITS_SETTLE_MS = 60_000;
/** An open tab, or a schedule of ours, can ask for an order again this long after the machine came back without the record of it. */
const AFTER_COMEBACK_MS = 30 * 24 * 60 * 60_000;
const NONCE_WINDOW_MARGIN_MS = 10 * 60 * 1000;
const LANDS_WITHIN_MS: Readonly<Record<VenueSigner['role'], number>> = { agent: 60_000, owner: 5 * 60_000 };
/**
 * A cancel or a leverage change with no answer keeps its market shut until it can't land any more. Neither one buys or sells
 * anything, and it can be asked for again: so its time is short. A loan that is paid back ends soon as well: the wallet we make
 * signs that in a frozen account too, and it must be worth nothing later.
 */
const SHORT_LANDS_WITHIN_MS: typeof LANDS_WITHIN_MS = { ...LANDS_WITHIN_MS, agent: 20_000 };
/**
 * External: How long after a signed expiry we wait before an order the venue has no record of is read as refused, on our clock
 * and on the one the venue reports with the account's positions. Hyperliquid's HyperCore overview gives an end-to-end
 * order latency of 0.2 s at the median and 0.9 s at the 99th percentile; its blocks carry the time it compares.
 */
const SIGNED_EXPIRY_MARGIN_MS = 60_000;
const NEAR_EXPIRY_MS = 10_000;
const ORDER_INTENTS: ReadonlySet<VenueIntent['kind']> = new Set([
  'place_order',
  'place_orders',
  'amend_order',
  'replace_order',
  'move_trigger',
  'move_position',
]);
const SHORT_INTENTS: ReadonlySet<VenueIntent['kind']> = new Set(['cancel_order', 'cancel_orders', 'update_leverage', 'borrow', 'repay']);
const UNSIGNED_HOLD_MS = 15_000;
/** An action can be given up while it is still being made ready: it is looked for this often, and this long in between. */
const RELEASE_LOOKS = 5;
const RELEASE_LOOK_MS = 400;
const LAPSED: VenueActionSettled = { state: 'lapsed', detail: null };

/** A stop that follows the price, where the exchange takes no name and no fee of ours with it (`trailsStopsUnnamed`). Its own number is its name. */
const goesUnnamed = (venue: UserVenueDescriptor, { trigger }: Pick<PlaceUserOrderIntent, 'trigger'>): boolean =>
  venue.trailsStopsUnnamed === true && trigger?.trail != null;
/** By our name for it, or by the exchange's number where it has none. */
export const goesBy = (order: Pick<UserVenueOrder, 'venueClientOrderId' | 'venueOrderId'>, id: string): boolean =>
  (order.venueClientOrderId ?? order.venueOrderId)?.toLowerCase() === id.toLowerCase();
/** Our clock and the exchange's. */
const CLOCKS_APART_MS = 10_000;
/** External: Hyperliquid takes a signed action until its nonce is two days old. */
const UNNAMED_LANDS_MS = 2 * 24 * 60 * 60_000;

type WithdrawalBook = Extract<VenueSubmitOutcome, { definite: true }> | 'absent' | 'unread' | 'untold';
type AcceptedAction = Extract<VenueSubmitOutcome, { definite: true; accepted: true }>;
/** The exchange can take several orders as one action and refuse some of them. A stop alone isn't the order it was sent with. */
function saidOfOrders(intent: VenueIntent, action: AcceptedAction): Extract<VenueSubmitOutcome, { definite: true }> {
  if (intent.kind !== 'place_orders' || !action.legs) return action;
  const orders = action.legs.filter((_, i) => !intent.orders[i]?.trigger);
  return orders.find((leg) => leg.accepted) ?? orders[0] ?? action;
}

const UNKNOWN_RATES: VenueFeeRates = { makerFeeBps: { known: false }, takerFeeBps: { known: false } };

const earliest = (a: number | null, b: number | null): number | null => (a !== null && b !== null ? Math.min(a, b) : (a ?? b));

const lapsesAt = ({ expiresAtMs, signedExpiryMs }: PreparedVenueAction): number | undefined => {
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) return undefined;
  return signedExpiryMs === undefined ? expiresAtMs + NONCE_WINDOW_MARGIN_MS : signedExpiryMs + SIGNED_EXPIRY_MARGIN_MS;
};

/**
 * The owner's wallet signs this one action itself, and it only closes a trade or pays back a loan: no newer proof that the wallet is theirs is needed than that very signature, which is
 * checked before anything leaves. Only where they proved it before, so nobody asks for another person's. A frozen account couldn't give a new proof.
 */
const provesItself = (
  { signer, owner, intent }: { readonly signer?: VenueSigner; readonly owner: string; readonly intent: VenueIntent },
  why: unknown,
): boolean =>
  why instanceof UserVenueDoorError &&
  why.code === 'trade.wallet_connection_expired' &&
  signer?.role === 'owner' &&
  signer.address.toLowerCase() === owner.toLowerCase() &&
  (closesAtOnce(intent) || intent.kind === 'repay');
const expired = ({ signedExpiryMs }: PreparedVenueAction, at: number): boolean => signedExpiryMs !== undefined && at >= signedExpiryMs;

const withdrawnOutcome = (row: StoredVenueAction): VenueSubmitOutcome | null =>
  row.signature === null && row.lastOutcome?.definite === true && !row.lastOutcome.accepted ? row.lastOutcome : null;
/**
 * External: Hyperliquid removes an agent some seconds after it was revoked or another one took its name, and refuses every approval until
 * then (`agent_removal_pending`). That refusal uses the nonce up, so the same signed approval sent again is only a duplicate and never
 * lands. An approval therefore waits before it is sent. On its test network the removal took 5.5 to 7.1 seconds, seven times over (25 Dec
 * 2026); with this and a slow send the answer still comes before the app's 15-second request timeout.
 */
const REMOVAL_TAKES_MS = 8_000;
const REMOVAL_PENDING_WORDS = 'the venue is still ending your last trading session; nothing was approved: try again in a few seconds';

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

/** A withdrawal the person signed. `lapsed`: the venue never answered, and the signature is too old for it to take now. */
export interface SignedWithdrawal {
  readonly nonce: string;
  readonly askedAt: Date;
  readonly asked: { readonly asset: string; readonly amount: Amount; readonly destination: string; readonly route?: WithdrawalRouteChosen };
  readonly venueSaid: 'accepted' | 'refused' | 'nothing' | 'lapsed';
}

export interface VenueOrderByKey {
  readonly actionKey: string;
  readonly clientOrderKey: string;
  readonly venueClientOrderId: string | null;
  readonly placedAt?: Date;
  readonly origin: string | null;
  readonly state: 'accepted' | 'unknown' | 'refused' | 'not_sent';
  readonly reason?: 'venue_down' | 'not_on_venue_yet';
  readonly order: UserVenueOrder | null;
  readonly refusal?: VenueRefusal;
  readonly asOf: Date | null;
}

export interface VenueOrderPage {
  readonly orders: readonly VenueOrderByKey[];
  readonly nextCursor: string | null;
}

export interface VenueOrderRecordOfOurs {
  readonly venueName: string;
  readonly placedAt: Date | null;
  readonly origin: UserVenueOrder['origin'];
  readonly originRef: string | null;
  readonly label: string | null;
  readonly amendments: readonly VenueAmendment[];
  readonly builderFee: {
    readonly chargedBps: Amount;
    readonly publishedBps: Amount | null;
    readonly discountBps: number | null;
  } | null;
}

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
  } catch {}
  throw new UserVenueDoorError('cursor must be the nextCursor of the previous page', 'trade.invalid_cursor', 400);
}

export interface BuilderFeeValue extends OurRates {
  readonly address: string;
}

function parseFeeBps(name: string, text: string | undefined): Amount | null {
  const f = (text ?? '').trim();
  if (f === '') return null;
  let fee: Amount;
  try {
    fee = parseAmount(f);
  } catch (cause) {
    throw new Error(`${name} must be a decimal number of basis points, got ${JSON.stringify(text)}`, { cause });
  }
  if (fee < 0n) throw new Error(`${name} must not be negative`);
  return fee;
}

/** `other`: our fee on a coin that is sold, and on an order that can only wait. */
export function parseBuilderFee(
  address: string | undefined,
  feeBps: string | undefined,
  other: { readonly sale?: string; readonly waiting?: string } = {},
): BuilderFeeValue | null {
  const a = (address ?? '').trim().toLowerCase();
  const fee = a === '' ? null : parseFeeBps('TRADE_USER_VENUE_BUILDER_FEE_BPS', feeBps);
  if (fee === null) return null;
  if (!ADDRESS_RE.test(a)) throw new Error(`TRADE_USER_VENUE_BUILDER_ADDRESS must be a 0x address, got ${JSON.stringify(address)}`);
  const rates: OurRates = {
    feeBps: fee,
    saleFeeBps: parseFeeBps('TRADE_USER_VENUE_SALE_FEE_BPS', other.sale),
    waitingFeeBps: parseFeeBps('TRADE_USER_VENUE_WAITING_FEE_BPS', other.waiting),
  };
  const problem = ratesProblem(rates);
  if (problem) throw new Error(problem);
  return { address: a, ...rates };
}

export function parseBuilderAddress(address: string | undefined): string | null {
  const a = (address ?? '').trim().toLowerCase();
  if (a === '') return null;
  if (!ADDRESS_RE.test(a)) throw new Error(`TRADE_USER_VENUE_BUILDER_ADDRESS must be a 0x address, got ${JSON.stringify(address)}`);
  return a;
}

export function parseReferralCode(code: string | undefined): string | null {
  const c = (code ?? '').trim();
  if (c === '') return null;
  if (!REFERRAL_CODE_RE.test(c)) throw new Error('TRADE_USER_VENUE_REFERRAL_CODE must be 1 to 20 letters and digits');
  return c;
}

export type ConnectedUserVenue = UserVenue & {
  readonly chainId?: number;
  readonly depositRoute?: UserVenueDepositRoute | null;
  readonly circleDeposit?: () => Promise<UserVenueCircleRoute | null>;
  readonly walletReads?: VenueWalletReads | null;
};

export interface UserVenueDoorDeps {
  /** They sent something themselves, so they aren't away any more (`walk-away.ts`). */
  readonly cameBack?: (who: UserVenueAccount & { readonly userId: string }, at: Date) => Promise<void>;
  readonly stopSpreads?:
    | ((exit: { userId: string; account: UserVenueAccount; symbol: string; at: Date; whole: () => Promise<boolean> }) => Promise<void>)
    | undefined;
  readonly connect: () => Promise<ConnectedUserVenue>;
  readonly appEnv: string | undefined;
  readonly betaPosture?: string;
  readonly agentKeySeed?: string;
  /** `TRADE_CLOSE_WHILE_FROZEN`. Only then somebody whose account is frozen gets a key that closes (`closing-key.ts`) where the wallet can't sign a close itself. */
  readonly closeWhileFrozen?: boolean;
  readonly store: DoorActionStore;
  readonly stepUp: StepUpCheck;
  readonly builder: BuilderFeeValue | null;
  readonly builderAddress?: string | null;
  readonly slippageCapBps: number | null;
  readonly spreadLimitBps?: number | null;
  readonly instantOrderMaxQuote?: Amount | null;
  readonly closeSlippageBps?: number | null;
  readonly builderFeesAt?: (at: Date) => Promise<BuilderFeeBook | null>;
  /** Our referral at the exchange (`TRADE_USER_VENUE_REFERRAL_CODE`). Null: nobody is asked, and nobody can name one here. */
  readonly referralCode?: string | null;
  readonly now: () => Date;
  readonly recoverSigner?: RecoverSigner;
  readonly wait?: (ms: number) => Promise<void>;
  readonly listings: VenueRoutingGate;
  /** What a market's change since its home exchange's last close counts from. */
  readonly sinceClose?: DayLinesReader['sinceClose'];
  readonly ordersPageMax?: number | null;
  readonly feeDiscounts?: BuilderFeeDiscounts;
  readonly scheduledCancelTimeouts?: readonly number[] | null;
  readonly eligibility?: { readonly level: VenueEligibilityLevel | null };
  readonly maintenanceBoard?: MarketMaintenanceBoard;
  readonly dailyLoss?: DailyLossGuard;
  readonly coolDown?: CoolDownGuard;
  readonly tradeLimit?: TradeLimitGuard;
  readonly tradingRestriction?: TradingRestrictionRead;
  readonly newOrders?: NewOrdersStop;
  readonly liveSignIns?: LiveSignInsRead;
  readonly rememberSeconds?: number | null;
  readonly kycGates?: KycGatesRead;
  readonly paidSignatures?: PaidSignatureGate;
  readonly walletConnection?: VenueWalletConnectionGate;
  readonly pqAccounts?: Pick<VenueWalletConnectionGate, 'ownPqAccount'>;
  /** `TRADE_STRATEGY_RUNS`. Only then a person has practice accounts beside their own. */
  readonly strategyRuns?: boolean;
  /** `TRADE_CAME_BACK_AT`: when this database was brought back from its backup, which knows nothing of the last orders before the loss. */
  readonly cameBackAt?: Date | null;
  readonly guards?: ActionGuards;
  /** What a leader's desk has of our fee. Absent: the switch is off (`TRADE_PARTNER_DESK_URL`), and every fee is ours alone. */
  readonly leaderParts?: Pick<LeaderParts, 'of'>;
}

export interface BuilderFeeDiscounts {
  readonly rankBps: (userId: string) => Promise<number | null>;
  readonly coupons: FeeSaverSource | null;
  readonly skipped?: (what: 'rank' | 'coupon', userId: string, orderKey: string) => void;
}

export type BuilderFeeDiscount =
  | { readonly source: 'coupon'; readonly bps: number; readonly code: string; readonly voucherId: string }
  | { readonly source: 'rank'; readonly bps: number }
  | null;

/** How old an answer about somebody's desk may be where it only shows a price. */
const SHOWN_TERMS_MS = 10_000;

/** External: A tenth of a basis point, scaled: the finest builder fee a venue takes (Hyperliquid's `f`). */
const TENTH_BPS = parseAmount('0.1');

export function discountedBuilderFee(feeBps: Amount, discountBps: number): Amount {
  if (!Number.isInteger(discountBps) || discountBps <= 0) return feeBps;
  const off = BigInt(Math.min(discountBps, 10_000));
  const lowered = (feeBps * (10_000n - off)) / 10_000n;
  return lowered - (lowered % TENTH_BPS);
}

export function requireMarketSpreadLimitBps(bps: number | null | undefined): number {
  if (bps == null || !Number.isInteger(bps) || bps < 1 || bps > 5000)
    throw new TradeError(
      'protection not set: the owner spread limit for a market order (TRADE_MARKET_SPREAD_LIMIT_BPS) is unset; place a limit order',
      'trade.spread_limit_unset',
    );
  return bps;
}

export function spreadTooWide(best: Pick<VenueBestPrices, 'bid' | 'ask'>, limitBps: number): boolean {
  if (best.bid === null || best.ask === null || best.bid <= 0n) return false;
  return (best.ask - best.bid) * 10_000n > best.bid * BigInt(limitBps);
}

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
  readonly actionKey?: string | null;
  readonly stepUpApprovalId?: string | null;
  readonly idempotencyKey?: string | null;
  readonly requestDeadline?: string | null;
  readonly retryRefused?: boolean;
  readonly removesStop?: boolean;
  /** The venue's client id of the stop that took the place of the one this cancels. Only when it rests may the old one go. */
  readonly replacedBy?: string | null;
  readonly instant?: boolean | null;
  readonly instantMaxQuote?: string | null;
  readonly slippageBps?: number | null;
  readonly guard?: unknown;
  /** The time of the preview the person confirmed (its `asOf`). The same order sent since then is not sent again. */
  readonly reviewedAt?: string | null;
  readonly acceptedRiskTier?: number | null;
}

interface Confirmed {
  readonly guard: Guard;
  readonly venue: UserVenue;
  readonly userId: string;
  readonly account: UserVenueAccount;
  readonly order: PlaceUserOrderIntent;
  readonly acceptedRiskTier: number | null;
}

export interface PendingAction {
  readonly side: 'buy' | 'sell' | null;
  readonly size: Amount | null;
  readonly startedAt: Date;
  readonly resolvesBy: Date | null;
  readonly blocks: boolean;
}

export interface ReviewedAction {
  readonly order: PlaceUserOrderIntent;
  readonly guard: Guard;
  readonly preview: Awaited<ReturnType<UserVenueDoor['preview']>>;
  readonly price: { readonly best: Amount | null; readonly asOf: Date };
  readonly position: { readonly before: Held | null; readonly after: Held | null };
  readonly pending: PendingAction | null;
}

export interface PreparedAnswer {
  readonly actionKey: string;
  readonly prepared: PreparedVenueAction;
  readonly reused: boolean;
  readonly signed: boolean;
  readonly lastOutcome: VenueSubmitOutcome | null;
  readonly warnings?: readonly (DailyLossWarning | CoolDownWarning | TradeLimitWarning)[];
}

export interface SubmitAnswer {
  readonly actionKey: string;
  readonly outcome: VenueSubmitOutcome;
  readonly readBack:
    { readonly venueClientOrderId: string } | { readonly venueClientOrderIds: readonly string[] } | { readonly nonce: string } | null;
  readonly replayed: boolean;
}

function invalid(message: string): never {
  throw new UserVenueDoorError(message, 'trade.venue_request_invalid', 400);
}

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T/;

function parseRequestDeadline(requestDeadline: string | null | undefined): number | null {
  if (requestDeadline === undefined || requestDeadline === null) return null;
  if (typeof requestDeadline !== 'string' || !ISO_TIMESTAMP_RE.test(requestDeadline)) {
    invalid('requestDeadline must be an ISO-8601 timestamp');
  }
  const at = Date.parse(requestDeadline);
  if (Number.isNaN(at)) invalid('requestDeadline must be an ISO-8601 timestamp');
  return at;
}

function reviewTime(at: string | null | undefined): Date | null {
  if (at === undefined || at === null) return null;
  if (typeof at !== 'string' || !ISO_TIMESTAMP_RE.test(at) || Number.isNaN(Date.parse(at)))
    invalid('reviewedAt must be an ISO-8601 timestamp');
  return new Date(at);
}

/** So long the same order waits for the last one to show at the exchange. */
const SHOWS_WITHIN_MS = 60_000;

const saidOnce = (error: unknown) =>
  error instanceof SameOrderUnseen
    ? new UserVenueDoorError(
        'this same order was sent less than a minute ago and the exchange does not show it yet. Check your positions and open orders first. Nothing was sent',
        'trade.venue_same_order_sent',
        409,
      )
    : error instanceof SameOrderSent
      ? new UserVenueDoorError(
          'this same order was already sent after you opened this review, so it is not sent twice. To place it once more, review it again. Nothing was sent',
          'trade.venue_same_order_sent',
          409,
        )
      : error;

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

function instantOrderCap(ownerMaxQuote: Amount | null | undefined, traderMaxQuote: string | null | undefined): Amount {
  if (ownerMaxQuote === undefined || ownerMaxQuote === null) {
    throw new UserVenueDoorError(
      'the largest instant order is not set by the owner, so no order is sent without its review; review the order to place it',
      'trade.instant_cap_unset',
      503,
    );
  }
  if (traderMaxQuote === undefined || traderMaxQuote === null) return ownerMaxQuote;
  let own: Amount;
  try {
    own = parseAmount(traderMaxQuote);
  } catch {
    own = ZERO;
  }
  if (compare(own, ZERO) <= 0) {
    throw new UserVenueDoorError('your largest instant order is a positive amount; nothing was prepared', 'trade.instant_cap_invalid', 400);
  }
  return compare(own, ownerMaxQuote) < 0 ? own : ownerMaxQuote;
}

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
  const follows = trailProblem(intent);
  if (follows) invalid(follows);
  const brings = exitsOnFillProblem(intent);
  if (brings) invalid(brings);
  if (i.label !== undefined && i.label !== null) {
    if (typeof i.label !== 'string' || !VENUE_ORDER_LABEL_RE.test(i.label)) {
      throw new UserVenueDoorError('A label is up to 36 letters, digits and . _ : - with no spaces.', 'trade.order_label_invalid', 400);
    }
  }
}

function assertTogetherIntent(intent: PlaceUserOrdersIntent, signer: { role?: unknown }, caller: DoorCaller): void {
  if (intent.protectEachFill !== undefined) invalid('the venue decides how to attach exits');
  const orders = (intent as { orders?: unknown }).orders;
  if (!Array.isArray(orders) || orders.length < 2) invalid('orders signed together are a list of at least two orders');
  if (typeof intent.actionKey !== 'string') invalid('actionKey must be the business key of the orders signed together');
  const keys = new Set<string>();
  const checked: PlaceUserOrderIntent[] = [];
  for (const order of orders as PlaceUserOrderIntent[]) {
    if (!order || typeof order !== 'object' || order.kind !== 'place_order') invalid('each order signed together is a place_order');
    assertPlaceIntent(order);
    if (!order.clientOrderKey.startsWith(`${intent.actionKey}:`) || order.clientOrderKey.length <= intent.actionKey.length + 1)
      invalid(`each order signed together is keyed under the action's own key, ${intent.actionKey}:<part>`);
    keys.add(order.clientOrderKey);
    checked.push(order);
  }
  if (keys.size !== orders.length) invalid('each order signed together has its own key');
  const group = entryWithExitsOf(checked);
  // Whether this venue takes several targets is asked once the venue is known (`assertExitsOfEntry`).
  const problem = group && entryWithExitsProblem(group, { severalTargets: true });
  if (problem) invalid(problem);
  const personSigns = group ? !caller.agentAccount : personPresses(caller) && isReversal(checked);
  if (signer.role !== 'owner' && !personSigns) {
    throw new UserVenueDoorError(
      "orders signed together are signed by the account owner's wallet; an agent key signs each order on its own, under its cap",
      'trade.venue_together_owner_only',
      403,
    );
  }
}

function deskOrdersTogether(venue: UserVenueDescriptor): number {
  return tradesSignedByOf(venue) === 'session_key' ? 1 : ordersTakenTogether(venue);
}

const CLIENT_ID_RE = /^\S{1,128}$/;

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

function assertMoveTriggerIntent(intent: VenueIntent): void {
  const i: Record<string, unknown> = { ...intent };
  if (typeof i.symbol !== 'string' || !/^\S{1,64}$/.test(i.symbol)) invalid('symbol must be a venue market symbol');
  if (typeof i.venueClientOrderId !== 'string' || !CLIENT_ID_RE.test(i.venueClientOrderId))
    invalid("venueClientOrderId must be the venue's client id of the stop or take profit to move");
  if (!positive(i.triggerPrice)) invalid('triggerPrice must be a positive decimal string');
  if (!positive(i.price)) invalid('price must be a positive decimal string');
}

function assertCancelsIntent(intent: CancelUserOrdersIntent): void {
  const orders = (intent as { orders?: unknown }).orders;
  if (!Array.isArray(orders) || orders.length < 1) invalid('a batch cancel names at least one order');
  const ids = new Set<string>();
  for (const o of orders as { symbol?: unknown; venueClientOrderId?: unknown }[]) {
    if (!o || typeof o.symbol !== 'string' || !/^\S{1,64}$/.test(o.symbol)) invalid('each order cancelled names its market');
    if (typeof o.venueClientOrderId !== 'string' || !CLIENT_ID_RE.test(o.venueClientOrderId))
      invalid("each order cancelled is named by the venue's client id or its own number");
    ids.add(o.venueClientOrderId);
  }
  if (ids.size !== orders.length) invalid('each order in a batch cancel is named once');
}

/** Run independent checks in parallel while preserving exact first-failure precedence without type assertions. */
function checkAll(promises: readonly Promise<unknown>[]): Promise<void> {
  return Promise.allSettled(promises).then((settled) => {
    for (const item of settled) {
      if (item.status === 'rejected') throw item.reason;
    }
  });
}

async function eachOrder(
  intent: VenueIntent,
  fn: (order: PlaceUserOrderIntent) => Promise<PlaceUserOrderIntent | void>,
): Promise<VenueIntent> {
  if (intent.kind === 'place_order') return (await fn(intent)) ?? intent;
  if (intent.kind === 'replace_order') return { ...intent, order: (await fn(intent.order)) ?? intent.order };
  if (intent.kind !== 'place_orders') return intent;
  const settled = await Promise.allSettled(intent.orders.map((order) => fn(order)));
  const orders: PlaceUserOrderIntent[] = [];
  for (let i = 0; i < settled.length; i += 1) {
    const item = settled[i];
    const order = intent.orders[i];
    if (!item || !order) continue;
    if (item.status === 'rejected') throw item.reason;
    orders.push(item.value ?? order);
  }
  return { ...intent, orders };
}

async function eachOrderSequential(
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

/** External: One signed action carries one builder fee (Hyperliquid's `builder` sits on the action), so an entry's exits and a reversal's open carry the first order's. */
async function eachFee(intent: VenueIntent, fn: Parameters<typeof eachOrder>[1], sequential = false): Promise<VenueIntent> {
  const walk = sequential ? eachOrderSequential : eachOrder;
  if (intent.kind !== 'place_orders') return walk(intent, fn);
  const [first, ...rest] = intent.orders;
  if (!first || !(entryWithExitsOf(intent.orders) || isReversal(intent.orders))) return walk(intent, fn);
  const paid = (await fn(first)) ?? first;
  return { ...intent, orders: [paid, ...rest.map((order) => ({ ...order, builderFee: paid.builderFee }))] };
}

function newOrdersOf(intent: VenueIntent): readonly PlaceUserOrderIntent[] {
  if (intent.kind === 'place_order') return [intent];
  if (intent.kind === 'replace_order') return [intent.order];
  return intent.kind === 'place_orders' ? intent.orders : [];
}

function builderFeeBasesOf(intent: VenueIntent): Record<string, Amount> | null {
  const orders = newOrdersOf(intent);
  const out: Record<string, Amount> = {};
  for (const o of orders) if (o.builderFee) out[o.clientOrderKey] = o.builderFee.feeBps;
  return Object.keys(out).length > 0 ? out : null;
}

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

/** What is signed: an adapter made it, so it has the shape a wallet reads. */
const typedOf = ({ typedData }: PreparedVenueAction) => typedData as TypedDataDefinition;
async function assertSignatureRecovers(
  prepared: PreparedVenueAction,
  signature: VenueSignature,
  recoverSigner: RecoverSigner,
): Promise<void> {
  let recovered: string | null = null;
  try {
    const digest = hashTypedData(typedOf(prepared));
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

const FINISHED_ORDERS_KEPT = 20_000;
const ORDER_LABELS_CACHE_MAX = 20_000;
const SESSION_SIGN_INS_CACHE_MAX = 10_000;
const ORDER_HISTORY_PAGE_CACHE_MS = 5_000;
const ORDER_HISTORY_CACHE_MAX = 256;
const PROTECTION_ORDERS_LIMIT = 500;
const VENUE_ORDER_READ_CONCURRENCY = 8;
const GROUP_HISTORY_THRESHOLD = 24;

interface CachedOrderLabel {
  readonly label: string | null;
  readonly type: VenueOrderType | null;
}

interface PrefetchedRiskRecords {
  readonly dailyLoss?: DailyLossRecord | null;
  readonly coolDown?: CoolDownRecord | null;
  readonly tradeLimit?: TradeLimitRecord | null;
}

interface OrderHistoryCacheEntry {
  readonly at: number;
  readonly read: AsOf<readonly UserVenueOrderRecord[]>;
  readonly lookedUp: Set<string>;
  readonly labels: Map<string, string>;
  readonly types: Map<string, VenueOrderType>;
}

type OneLeg = NonNullable<AcceptedAction['legs']>[number];
const wasTaken = (leg: OneLeg | undefined) => leg?.definite === true && leg.accepted;

interface OpenOrdersSnapshot {
  readonly account: UserVenueAccount;
  readonly generation: string | undefined;
  readonly byId: ReadonlyMap<string, UserVenueOrder>;
  readonly asOf: Date;
}

function sameVenueAccount(a: UserVenueAccount, b: UserVenueAccount): boolean {
  return (
    a.venueId === b.venueId &&
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    (a.subAccount ?? null)?.toLowerCase() === (b.subAccount ?? null)?.toLowerCase()
  );
}

async function mapBounded<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = [];
  const entries = items.entries();
  const worker = async () => {
    for (const [index, item] of entries) results[index] = await fn(item);
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function isProtectionClientKey(owner: string, key: string): boolean {
  return (
    key.startsWith(`protection:${owner}:`) ||
    key.startsWith(`trigger-move:${owner}:`) ||
    (key.startsWith(`order:${owner}:`) && (key.endsWith(':take_profit') || key.endsWith(':stop_loss')))
  );
}

/** It can only make a trade smaller, guard it, or take an order back. */
const getsOut = (intent: VenueIntent): boolean =>
  intent.kind === 'cancel_order' ||
  intent.kind === 'cancel_orders' ||
  intent.kind === 'move_trigger' ||
  (intent.kind === 'place_order' && intent.reduceOnly === true) ||
  (intent.kind === 'place_orders' && Array.isArray(intent.orders) && intent.orders.every((one) => one?.reduceOnly === true));

export class UserVenueDoor {
  private venuePromise: Promise<ConnectedUserVenue> | null = null;
  connectedVenueId: string | null = null;
  private orderHistoryEpoch = 0;

  private readonly finishedOrders = new Map<string, { readonly value: UserVenueOrder; readonly asOf: Date }>();
  private readonly ordersElsewhere = new Set<string>();
  /** The one place that knows what trades by itself, and whether it was turned off. */
  readonly byItself = new ByItself(
    {
      stopsOf: (...asked) => this.deps.store.stopsOf(...asked),
      noteStop: (...asked) => this.deps.store.noteStop(...asked),
      unansweredByItself: (userId) => this.deps.store.unansweredByItself(userId),
    },
    async (userId, actionKey) => {
      const row = await this.deps.store.find(userId, actionKey);
      const { state, order } = row ? await this.orderState(userId, row) : { state: 'refused' as const, order: null };
      if (state === 'refused') return false;
      return state !== 'accepted' || order === null || !VENUE_ORDER_FINAL[order.status];
    },
  );
  private readonly orderLabelCache = new Map<string, CachedOrderLabel>();
  private readonly sessionSignIns = new Map<string, ReadonlySet<string>>();
  private readonly orderHistoryPages = new Map<string, OrderHistoryCacheEntry>();

  private keepSessionSignIns(key: string, fams: ReadonlySet<string>): void {
    this.sessionSignIns.delete(key);
    this.sessionSignIns.set(key, fams);
    const oldest = this.sessionSignIns.keys().next().value;
    if (this.sessionSignIns.size > SESSION_SIGN_INS_CACHE_MAX && oldest !== undefined) this.sessionSignIns.delete(oldest);
  }

  private keepOrderHistory(key: string, entry: OrderHistoryCacheEntry, nowMs: number): void {
    for (const [k, existing] of this.orderHistoryPages) {
      if (nowMs - existing.at >= ORDER_HISTORY_PAGE_CACHE_MS) this.orderHistoryPages.delete(k);
    }
    this.orderHistoryPages.delete(key);
    this.orderHistoryPages.set(key, entry);
    while (this.orderHistoryPages.size > ORDER_HISTORY_CACHE_MAX) {
      const oldest = this.orderHistoryPages.keys().next().value;
      if (oldest === undefined) break;
      this.orderHistoryPages.delete(oldest);
    }
  }

  private forgetOrderHistory(userId: string, account: UserVenueAccount): void {
    this.orderHistoryEpoch += 1;
    this.orderHistoryPages.delete(`${userId}:${account.venueId}:${account.owner.toLowerCase()}:${account.subAccount ?? ''}`);
  }

  // An order the venue took, and doesn't have on the account that stands behind this address now, was sent for another account
  // of that person (a copy they have since left). No account ever gets another one's order, so this one is asked only once.
  private keepElsewhere(key: string, { lastOutcome }: StoredVenueAction): void {
    if (!lastOutcome?.definite || this.deps.now().getTime() - lastOutcome.asOf.getTime() < EXITS_SETTLE_MS) return;
    this.ordersElsewhere.delete(key);
    this.ordersElsewhere.add(key);
    const [oldest] = this.ordersElsewhere;
    if (this.ordersElsewhere.size > FINISHED_ORDERS_KEPT && oldest !== undefined) this.ordersElsewhere.delete(oldest);
  }

  private getFinished(key: string): { readonly value: UserVenueOrder; readonly asOf: Date } | undefined {
    const answer = this.finishedOrders.get(key);
    if (!answer) return undefined;
    this.finishedOrders.delete(key);
    this.finishedOrders.set(key, answer);
    return answer;
  }

  private keepFinished(key: string, answer: { readonly value: UserVenueOrder; readonly asOf: Date }): void {
    this.finishedOrders.delete(key);
    this.finishedOrders.set(key, answer);
    const oldest = this.finishedOrders.keys().next().value;
    if (this.finishedOrders.size > FINISHED_ORDERS_KEPT && oldest !== undefined) this.finishedOrders.delete(oldest);
  }

  private orderLabelCacheKey(userId: string, account: UserVenueAccount, cloid: string): string {
    return `${userId}\u0000${account.venueId}\u0000${account.owner.toLowerCase()}\u0000${(account.subAccount ?? '').toLowerCase()}\u0000${cloid.toLowerCase()}`;
  }

  private getCachedOrderLabel(key: string): CachedOrderLabel | undefined {
    const cached = this.orderLabelCache.get(key);
    if (!cached) return undefined;
    this.orderLabelCache.delete(key);
    this.orderLabelCache.set(key, cached);
    return cached;
  }

  private keepOrderLabel(key: string, entry: CachedOrderLabel): void {
    this.orderLabelCache.delete(key);
    this.orderLabelCache.set(key, entry);
    if (this.orderLabelCache.size > ORDER_LABELS_CACHE_MAX) {
      const oldest = this.orderLabelCache.keys().next().value;
      if (oldest !== undefined) this.orderLabelCache.delete(oldest);
    }
  }

  private async readOrderLabels(userId: string, account: UserVenueAccount, ids: readonly string[]): Promise<OwnOrderNotes> {
    const labels = new Map<string, string>();
    const types = new Map<string, VenueOrderType>();
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const rawId of ids) {
      const id = rawId.toLowerCase();
      if (seen.has(id)) continue;
      seen.add(id);
      const cached = this.getCachedOrderLabel(this.orderLabelCacheKey(userId, account, id));
      if (cached) {
        if (cached.label !== null) labels.set(id, cached.label);
        if (cached.type !== null) types.set(id, cached.type);
      } else {
        missing.push(id);
      }
    }
    if (missing.length === 0) return { labels, types };
    const fetched = await this.deps.store.orderLabels(userId, account, missing);
    for (const id of missing) {
      const label = fetched.labels.get(id) ?? null;
      const type = fetched.types.get(id) ?? null;
      if (label === null && type === null) continue;
      this.keepOrderLabel(this.orderLabelCacheKey(userId, account, id), { label, type });
      if (label !== null) labels.set(id, label);
      if (type !== null) types.set(id, type);
    }
    return { labels, types };
  }

  constructor(private readonly deps: UserVenueDoorDeps) {}

  get sessionDeps(): {
    readonly store: Omit<PreparedActionStore, 'signOnce'>;
    readonly now: () => Date;
    readonly liveSignIns: LiveSignInsRead;
    readonly rememberSeconds: number | null;
    readonly agentKeySeed: string;
  } {
    return {
      store: this.deps.store,
      now: this.deps.now,
      liveSignIns: this.deps.liveSignIns ?? (async () => 'unknown'),
      rememberSeconds: this.deps.rememberSeconds ?? null,
      agentKeySeed: this.deps.agentKeySeed ?? '',
    };
  }

  /** Whether our service closes for somebody whose account is frozen, with a key of a few minutes (`closing-key.ts`). Off: a freeze refuses every key. */
  async givesClosingKeys(): Promise<boolean> {
    if (this.deps.closeWhileFrozen !== true || (this.deps.agentKeySeed ?? '').trim() === '') return false;
    const { venue } = await this.venue();
    return tradesSignedByOf(venue) === 'session_key' && venue.ownerSignsCloses !== true;
  }

  /** Whether the freeze is on. Nobody can say: it throws, and then no key is given. */
  async isFrozen(userId: string): Promise<boolean> {
    return (await this.deps.tradingRestriction?.read(userId))?.selfFrozen === true;
  }

  /** The key that a permission is for, while the switch is on. */
  private async closingKeyOf(userId: string, { account, intent }: Pick<PreparedVenueAction, 'account' | 'intent'>) {
    if (intent.kind !== 'approve_agent' || !(await this.givesClosingKeys())) return null;
    return closingKeyOf(this.deps.agentKeySeed ?? '', userId, account, intent);
  }

  /** Whether what a wallet is asked to sign is this person's permission for such a key, made ready by us and still good. By its hash, so for nothing beside it. */
  async isClosingApproval(userId: string, { owner, digest }: { readonly owner: string; readonly digest: string }): Promise<boolean> {
    const now = this.deps.now();
    for (const { prepared } of await this.deps.store.listByPrefix(userId, SESSION_KEY_PREFIX)) {
      if (prepared.digest.toLowerCase() !== digest.toLowerCase() || prepared.intent.kind !== 'approve_agent') continue;
      if (prepared.account.owner.toLowerCase() !== owner.toLowerCase()) return false;
      return endsSoon(prepared.intent.validUntil, now) && (await this.closingKeyOf(userId, prepared)) !== null;
    }
    return false;
  }

  /** What our service signs for somebody whose account is frozen: with the key their wallet let in, for as long as it lasts, and only what closes. */
  private async signedToClose(principal: Principal, { prepared }: StoredVenueAction): Promise<VenueSignature | null> {
    const { signer, intent, digest } = prepared;
    if (signer.role !== 'agent') return null;
    const same = (a: UserVenueAccount, b: UserVenueAccount) =>
      a.venueId === b.venueId && a.owner.toLowerCase() === b.owner.toLowerCase() && a.subAccount === b.subAccount;
    const given = (await this.deps.store.agentApprovals(principal.userId, signer.address)).find(
      (row) => row.signature !== null && row.businessKey.startsWith(SESSION_KEY_PREFIX),
    );
    const key = given ? await this.closingKeyOf(principal.userId, given.prepared) : null;
    if (!given || !key || !same(given.prepared.account, prepared.account)) return null;
    if (!onlyCloses(intent)) {
      throw new UserVenueDoorError(
        'your account is frozen, so this only closes a trade or takes back an order that waits. Nothing was sent',
        'trade.account_frozen_self',
        423,
      );
    }
    const { intent: gave } = given.prepared;
    if (gave.kind !== 'approve_agent' || !endsSoon(gave.validUntil, this.deps.now())) {
      throw new UserVenueDoorError(
        'the few minutes your wallet confirmed are over. Nothing was sent. Confirm once more to close',
        'trade.venue_session_none',
        409,
      );
    }
    return { digest, signature: await key.signTypedData(typedOf(prepared)), signedBy: signer.address };
  }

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
        refuseRealVenueOutsideProd(v.venue, this.deps.appEnv, this.deps.betaPosture);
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
    const targetsByPart = takesExitsWithEntry(venue.venue) && venue.venue.targetsByPart === true;
    const test = isTestVenue(venue.venue);
    return {
      enabled: true,
      available: true,
      venue: {
        id: venue.venue.id,
        displayName: venue.venue.displayName,
        proofLevel: venue.venue.proofLevel,
        ...saysPractice(venue.venue),
      },
      ordersPerAction: deskOrdersTogether(venue.venue),
      reversesTogether: ordersTakenTogether(venue.venue) >= 2,
      amendsInPlace: venue.venue.amendsInPlace === true,
      replacesCarryBuilderFee: venue.venue.replacesCarryBuilderFee !== false,
      movesTriggersInPlace: venue.venue.movesTriggersInPlace === true,
      trailsStops: trailsStops(venue.venue),
      trailsStopsAlone: venue.venue.trailsStopsUnnamed === true,
      replacedOrdersPostOnly: venue.venue.replacedOrdersPostOnly === true,
      cancelsPerAction: cancelsTakenTogether(venue.venue),
      exitsWithEntry: takesExitsWithEntry(venue.venue) && this.deps.closeSlippageBps != null,
      severalTargets: (takesSeveralTargets(venue.venue) || targetsByPart) && this.deps.closeSlippageBps != null,
      targetsByPart,
      spreads: takesSpreads(venue.venue) && this.deps.stopSpreads !== undefined && this.deps.closeSlippageBps != null,
      spreadStopsByPiece: venue.venue.practice !== true,
      entersOnTrigger: takesTriggerEntry(venue.venue),
      exitsOnTriggerEntry: takesTriggerEntry(venue.venue) && this.deps.closeSlippageBps != null,
      tradesSignedBy: tradesSignedByOf(venue.venue),
      ownerSignsCloses: venue.venue.ownerSignsCloses === true,
      serviceSignsCloses: await this.givesClosingKeys(),
      withdrawalChainId: withdrawalChainOf(venue.venue),
      withdrawalNetworks: venue.venue.withdrawalNetworks ?? [],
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
      deposit: venue.depositRoute ?? null,
      circleDeposit: venue.circleDeposit ? await venue.circleDeposit() : null,
      walletReads: venue.walletReads ?? null,
      builder: this.deps.builder && { address: this.deps.builder.address, ...ratesIn(this.deps.builder) },
      builderAddress: this.publishedBuilderAddress(),
      closeSlippageBps: this.deps.closeSlippageBps ?? null,
      referralCode: venue.referral ? (this.deps.referralCode ?? null) : null,
    };
  }

  private publishedTimeouts(): number[] | null {
    const t = this.deps.scheduledCancelTimeouts;
    return t && t.length > 0 ? [...t] : null;
  }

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

  async withdrawalNonces(principal: Principal, account: UserVenueAccount): Promise<string[]> {
    return (await this.signedWithdrawals(principal, account)).map((w) => w.nonce);
  }

  async signedWithdrawals(principal: Principal, account: UserVenueAccount): Promise<SignedWithdrawal[]> {
    const rows = await this.deps.store.listSignedWithdrawals(principal.userId);
    const now = this.deps.now();
    return rows.flatMap((r): SignedWithdrawal[] => {
      const intent = r.prepared.intent;
      if (
        r.signature === null ||
        intent.kind !== 'withdraw' ||
        r.prepared.account.venueId !== account.venueId ||
        r.prepared.account.owner.toLowerCase() !== account.owner ||
        (r.prepared.account.subAccount ?? null) !== (account.subAccount ?? null)
      )
        return [];
      const said = r.lastOutcome;
      const lapses = lapsesAt(r.prepared);
      return [
        {
          nonce: r.prepared.nonce,
          askedAt: r.createdAt,
          asked: {
            asset: intent.asset,
            amount: intent.amount,
            destination: intent.destination,
            ...(intent.route ? { route: intent.route } : {}),
          },
          venueSaid:
            said?.definite === true
              ? said.accepted
                ? 'accepted'
                : 'refused'
              : lapses !== undefined && now.getTime() >= lapses
                ? 'lapsed'
                : 'nothing',
        },
      ];
    });
  }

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

  async readableAccount(owner: string, subAccount?: string | null): Promise<UserVenueAccount> {
    const account = await this.account(owner, subAccount);
    if (account.subAccount === null) return account;
    const id = account.subAccount.trim().toLowerCase();
    const venue = await this.venue();
    const listed = hasSubAccountReads(venue) ? (await venue.subAccounts({ ...account, subAccount: null }, id)).value : [];
    if (!listed.some((s) => s.subAccount.toLowerCase() === id)) {
      throw new UserVenueDoorError(
        `${id} is not one of the sub-accounts ${venue.venue.displayName} lists under this wallet's main account`,
        'trade.venue_sub_account_not_own',
        403,
      );
    }
    return account;
  }

  private marketList: { at: number; markets: Map<string, UserVenueMarket> } | null = null;
  private marketListReading: Promise<Map<string, UserVenueMarket>> | null = null;

  private async loadMarkets(venue: UserVenue): Promise<Map<string, UserVenueMarket>> {
    if (this.marketListReading) return this.marketListReading;
    const reading = venue.markets(null).then((read) => {
      const markets = new Map<string, UserVenueMarket>(read.value.map((m) => [m.symbol, m]));
      this.marketList = { at: this.deps.now().getTime(), markets };
      return markets;
    });
    this.marketListReading = reading;
    try {
      return await reading;
    } finally {
      if (this.marketListReading === reading) this.marketListReading = null;
    }
  }

  private async market(venue: UserVenue, symbol: string): Promise<UserVenueMarket> {
    const now = this.deps.now().getTime();
    const fresh = this.marketList && now - this.marketList.at < MARKET_KINDS_TTL_MS ? this.marketList : null;
    let market = fresh?.markets.get(symbol);
    const justRead = fresh !== null && now - fresh.at < MARKET_MISS_REREAD_MS;
    if (!market && (!justRead || (await this.listedMissMayReread(venue, symbol, now)))) {
      const markets = await this.loadMarkets(venue);
      market = markets.get(symbol);
    }
    if (!market) {
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'unknown_market', detail: `${symbol} is not listed on this venue` });
    }
    return market;
  }

  private listedMissReread = new Map<string, number>();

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

  async marketWorstPrice(symbol: string, side: 'buy' | 'sell', tighterBps?: number): Promise<Amount> {
    const venue = await this.venue();
    const ceiling = requireMarketSlippageCapBps(this.deps.slippageCapBps);
    const cap = Math.min(ceiling, tighterBps ?? ceiling);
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
   * What one press sends without a review: one order that waits for no trigger, worth at most the largest instant order. One at the market is worth what it
   * makes at the worst price it carries, as a limit order is at its limit. Its own stop and target may come signed with it (`assertTogetherIntent` holds them to that entry), because they can only close it.
   */
  private async assertInstantOrder(asked: PlaceUserOrderIntent | PlaceUserOrdersIntent, traderMaxQuote?: string | null): Promise<void> {
    const group = asked.kind === 'place_orders' ? entryWithExitsOf(asked.orders) : null;
    const intent = asked.kind === 'place_order' ? asked : group && !entryWithExitsProblem(group) ? group.entry : null;
    if (!intent || intent.trigger) {
      throw new UserVenueDoorError(
        'only one order at a time, with its own stop and target, is sent without its review; review this one to place it. Nothing was prepared',
        'trade.instant_limit_only',
        422,
      );
    }
    const cap = instantOrderCap(this.deps.instantOrderMaxQuote, traderMaxQuote);
    const worth = orderWorthAtMost(intent, intent.side === 'sell' ? await this.bidNow(intent.symbol) : null);
    if (worth === null) {
      throw new UserVenueDoorError(
        `${intent.symbol} has no bid to value this sell at now; review it to place it. Nothing was prepared`,
        'trade.instant_worth_unknown',
        503,
      );
    }
    if (compare(worth, cap) > 0) {
      throw new UserVenueDoorError(
        `this order is worth ${formatAmount(worth)}, above the largest instant order of ${formatAmount(cap)}; review it to place it. Nothing was prepared`,
        'trade.instant_over_cap',
        422,
      );
    }
  }

  private async bidNow(symbol: string): Promise<Amount | null> {
    const venue = await this.venue();
    const best = await venue.bestPrices?.(symbol).catch(() => null);
    return best?.value.bid ?? null;
  }

  private async assertMarketProtection(venue: UserVenue, intent: PlaceUserOrderIntent, traderBps?: number | null): Promise<void> {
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

  /**
   * How far past the market an order may still trade, for every order whoever sends it: the wider of the owner's two tolerances,
   * from the venue's mark (at most a minute old) or, past that, from the best price read now. A close gets twice the room and is
   * refused only on a price read now, so a fast market or a venue that doesn't answer never holds one back. A trigger order and
   * our own engine's exits are not judged here. Spot with no price is `assertMarketProtection`'s to refuse.
   */
  private async assertWithinReach(venue: UserVenue, intent: PlaceUserOrderIntent): Promise<void> {
    const reach = Math.max(this.deps.closeSlippageBps ?? 0, this.deps.slippageCapBps ?? 0);
    if (reach <= 0 || intent.trigger || intent.timeInForce === 'ALO' || typeof intent.price !== 'bigint') return;
    const { mark, kind } = await this.market(venue, intent.symbol);
    const lastMark = mark.known && mark.value > 0n ? mark.value : null;
    const limitBps = BigInt(intent.reduceOnly ? reach * 2 : reach);
    const past = (reference: Amount): boolean =>
      intent.side === 'buy'
        ? (intent.price - reference) * 10_000n > reference * limitBps
        : (reference - intent.price) * 10_000n > reference * limitBps;
    if (lastMark !== null && !past(lastMark)) return;
    const read = venue.bestPrices?.(intent.symbol);
    const best = intent.reduceOnly ? await read?.catch(() => null) : await read;
    const readNow = (intent.side === 'buy' ? best?.value.ask : best?.value.bid) ?? null;
    const now = intent.reduceOnly ? readNow : (readNow ?? lastMark);
    if (now === null || now <= 0n) {
      const takesNow = intent.type === 'market' || intent.timeInForce === 'IOC';
      if (kind === 'spot' || !takesNow || intent.reduceOnly) return;
      throw new TradeError(
        `${intent.symbol} has no price now to hold this market ${intent.side} to. Place a limit order instead. Nothing was sent`,
        'trade.no_reference_price',
      );
    }
    if (!past(now)) return;
    throw new UserVenueDoorError(
      `This ${intent.side} could trade at ${formatAmount(intent.price)}, more than ${Number(limitBps) / 100}% ${
        intent.side === 'buy' ? 'above' : 'below'
      } the price now (${formatAmount(now)}). Choose a price closer to the market. Nothing was sent`,
      'trade.venue.price_outside_protection',
      422,
    );
  }

  private builderAddress(): string | null {
    return this.deps.builder?.address ?? null;
  }

  publishedBuilderAddress(): string | null {
    return this.deps.builderAddress ?? this.deps.builder?.address ?? null;
  }

  /** What somebody agrees to once: the most of our fee that any order of theirs carries, a coin they sell among them. Null: we take none. */
  mostOfOurFee(): Amount | null {
    return this.deps.builder ? mostOfOurs(this.deps.builder) : null;
  }

  /**
   * External: Our builder fee on an order: the builder-fee version in force now for its venue and market group, else the boot
   * owner value; blank refuses before the venue is asked to prepare. A spot buy carries none and so never needs it
   * published or approved: the venue charges builder fees only on a spot sell and on both sides of a perp ("builder
   * codes do not apply to the buying side of spot trades", Hyperliquid's builder-codes page, read 9 Nov 2026;
   * project-state #1888).
   */
  private async withBuilderFee(
    venue: UserVenue,
    intent: PlaceUserOrderIntent,
    knownKind?: 'spot' | 'perpetual',
    waits = onlyWaits(intent),
  ): Promise<PlaceUserOrderIntent> {
    if (goesUnnamed(venue.venue, intent)) return { ...intent, builderFee: null };
    const kind = knownKind ?? (await this.marketKind(venue, intent.symbol));
    if (kind === 'spot' && intent.side === 'buy') return { ...intent, builderFee: null };
    const venueId = venue.venue.id;
    const address = this.builderAddress();
    let feeBps: Amount | null;
    try {
      const versioned = builderFeeOf((await this.deps.builderFeesAt?.(this.deps.now())) ?? null, {
        venueId,
        symbol: intent?.symbol ?? '',
        kind,
      });
      feeBps = ourRate(this.deps.builder, { kind, waits, set: versioned?.feeBps ?? null });
    } catch (err) {
      if (!(err instanceof BuilderFeeVersionError)) throw err;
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
   * An exchange refuses an order with a higher fee of ours than its account agreed to. So whoever agreed before our fee rose pays what they agreed,
   * on every way out and on what trades without them, and says yes to the new one with their own next order. Who never agreed to any closes a
   * perpetual without a fee, and is asked first for everything else.
   */
  private async withinAgreed(
    venue: UserVenue,
    account: UserVenueAccount,
    { intent, byItself }: { readonly intent: VenueIntent; readonly byItself: boolean },
  ): Promise<VenueIntent> {
    const paying = newOrdersOf(intent).filter((order) => order.builderFee);
    const [first] = paying;
    if (!first?.builderFee) return intent;
    const closes = paying.every((order) => order.reduceOnly);
    if (!closes && !byItself) {
      const sells = await Promise.all(
        paying.map(async (order) => order.side === 'sell' && (await this.marketKind(venue, order.symbol)) === 'spot'),
      );
      if (!sells.every(Boolean)) return intent;
    }
    // Where it can't be read the exchange decides, as it would have without this.
    const read = await venue.builderFeeApproval(account, first.builderFee.builder).catch(() => null);
    if (read === null) return intent;
    const agreed = read.value - (read.value % TENTH_BPS);
    if (agreed <= ZERO && !closes) return intent;
    if (paying.every((order) => compare(order.builderFee?.feeBps ?? ZERO, agreed) <= 0)) return intent;
    return eachOrder(intent, async (order) => {
      const fee = order.builderFee;
      if (!fee || compare(fee.feeBps, agreed) <= 0) return order;
      return { ...order, builderFee: agreed > ZERO ? { ...fee, feeBps: agreed } : null };
    });
  }

  /**
   * Our fee as the owner's desk has it, and what is still to do about the leader's part. A desk is about perpetuals, and until real money is
   * decided only a test network or a practice exchange carries a part. An action has one fee, so one that mixes coins and perpetuals can't.
   */
  private async forTheLeader(
    venue: UserVenue,
    intent: VenueIntent,
    asked: Promise<DeskAnswer> | null,
  ): Promise<{ intent: VenueIntent; leaderPart: LeaderPartNote | null }> {
    const paying = newOrdersOf(intent).filter((order) => order.builderFee);
    if (!asked || paying.length === 0 || !isTestVenue(venue.venue)) return { intent, leaderPart: null };
    const kinds = await Promise.all(paying.map((order) => this.marketKind(venue, order.symbol)));
    if (!kinds.includes('perpetual')) return { intent, leaderPart: null };
    const answer = await asked;
    const carried = kinds.includes('spot')
      ? intent
      : await eachOrder(intent, async (order) =>
          order.builderFee ? { ...order, builderFee: withLeadersPart(order.builderFee, answer) } : order,
        );
    const fee = newOrdersOf(carried).find((order) => order.builderFee)?.builderFee ?? null;
    return { intent: carried, leaderPart: partOf(fee, answer) };
  }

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
   * Our fee as the next perpetual order of this account carries it: the rate in force, less what its rank takes off, and never above what
   * its desk agreed. A coupon is for one order, so it isn't in it. Null: ours isn't published.
   */
  async perpetualFees(principal: Principal, owner: string): Promise<ReplayPlatformFees | null> {
    const venue = await this.venue();
    const [desk, rank, book] = await Promise.all([
      isTestVenue(venue.venue) ? (this.deps.leaderParts?.of(owner, SHOWN_TERMS_MS) ?? null) : null,
      this.deps.feeDiscounts?.rankBps(principal.userId).catch(() => null) ?? null,
      this.builderFeeFor('', 'buy', 'perpetual').then((ours) => (ours ? (this.deps.builderFeesAt?.(this.deps.now()) ?? null) : null)),
    ]);
    const carried = async (symbol: string): Promise<Amount | null> => {
      const ours = await this.builderFeeFor(symbol, 'buy', 'perpetual');
      if (!ours?.carries) return null;
      const fee = { builder: this.builderAddress() ?? '', feeBps: discountedBuilderFee(ours.feeBps, rank ?? 0) };
      return (desk ? withLeadersPart(fee, desk) : fee).feeBps;
    };
    const feeBps = await carried('');
    if (feeBps === null) return null;
    const markets: { symbol: string; feeBps: Amount }[] = [];
    for (const symbol of book?.get(venue.venue.id)?.marketGroups.keys() ?? []) {
      const own = await carried(symbol);
      if (own !== null && own !== feeBps) markets.push({ symbol, feeBps: own });
    }
    return { feeBps, markets };
  }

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

  async eligibleInstruments(tier: string | null) {
    const venue = await this.venue();
    const listed = await this.markets();
    const value = venueEligibleInstruments(listed.value, this.deps.eligibility?.level ?? null, tier);
    return { venueId: venue.venue.id, value, asOf: listed.asOf };
  }

  private async assertEligible(principal: Principal, venue: UserVenue, intent: VenueIntent): Promise<void> {
    if (!this.deps.eligibility) return;
    const level = this.deps.eligibility.level;
    await eachOrder(intent, async (order) => {
      if (order.reduceOnly || (await this.marketKind(venue, order.symbol)) !== 'perpetual') return;
      const blocker = venueEligibilityBlocker(level, tradeTier(principal));
      if (blocker) throw new UserVenueDoorError(blocker.message, blocker.code, blocker.code === VENUE_ELIGIBILITY_LEVEL_UNSET ? 422 : 403);
    });
  }

  /** The markets of the venue with our listing on them, for as long as the row the venue gave and what we say about it stay the same. */
  private readonly listedMarkets = new WeakMap<UserVenueMarket, ListedVenueMarket>();
  /** The last answer of `markets()`, row by row as the venue gave them (null where we don't list one), and what it was made from. */
  private lastMarkets: {
    readonly rows: readonly UserVenueMarket[];
    readonly shown: ReadonlyMap<string, ShownListing>;
    readonly forAll: UpcomingMaintenance | null;
    readonly each: readonly (ListedVenueMarket | null)[];
    readonly value: readonly ListedVenueMarket[];
  } | null = null;
  private readonly marketState = madeOnce(marketStateOf);
  private readonly perpetualRow = madeOnce(perpetualTicker);

  private lastStates: {
    readonly markets: readonly ListedVenueMarket[];
    readonly venue: UserVenue['venue'];
    readonly value: ReturnType<UserVenueDoor['statesOf']>;
  } | null = null;
  /** The last answer of `publicTickers()` and the two lists it was made from. */
  private lastTickers: {
    readonly markets: readonly ListedVenueMarket[] | null;
    readonly prices: readonly VenuePerpetualPrice[];
    readonly value: TickerRows;
  } = { markets: null, prices: NO_PRICES, value: {} };

  /** The row of the last answer if this one reads the same, for a row that is put together anew each time. */
  private sameAsLast(row: VenueTickerRow): VenueTickerRow {
    const last = this.lastTickers.value[row.symbol];
    return last && sameTicker(row, last) ? last : row;
  }

  private lastPerpetuals: { readonly inOrder: readonly string[]; readonly names: ReadonlySet<string> } = { inOrder: [], names: new Set() };

  /** The names of the listed perpetuals. A price that moves changes none of them, so the last set stands until a name does. */
  private perpetualNames(listed: readonly ListedVenueMarket[]): ReadonlySet<string> {
    const { inOrder, names } = this.lastPerpetuals;
    let found = 0;
    let same = true;
    for (const m of listed) if (m.kind === 'perpetual' && inOrder[found++] !== m.symbol) same = false;
    if (same && found === inOrder.length) return names;
    const now = listed.filter((m) => m.kind === 'perpetual').map((m) => m.symbol);
    this.lastPerpetuals = { inOrder: now, names: new Set(now) };
    return this.lastPerpetuals.names;
  }

  /** Read anew every time: it carries each market's mark and state, and from a 2-second copy the desk refused good orders (#17359). */
  async markets() {
    const venue = await this.venue();
    const now = this.deps.now();
    const [read, shown, board] = await Promise.all([
      venue.markets(null),
      this.deps.listings.shown(venue.venue.id, now),
      this.deps.maintenanceBoard ? this.deps.maintenanceBoard() : Promise.resolve(null),
    ]);
    if (this.marketList) {
      for (const m of read.value) this.marketList.markets.set(m.symbol, m);
    }
    // With nothing planned, or nothing known, every market hears the same.
    const forAll = board === null || board.windows.length === 0 ? upcomingMaintenanceFor('', board, now) : null;
    const last = this.lastMarkets;
    // One word for all of them, and the same as last time: a row that is the object it was then needs no second look.
    const sameForAll = last !== null && last.shown === shown && last.forAll !== null && sameMaintenance(last.forAll, forAll ?? undefined);
    if (sameForAll && last.rows === read.value) return { ...read, value: last.value };
    const each: (ListedVenueMarket | null)[] = [];
    let i = -1;
    for (const m of read.value) {
      i += 1;
      if (sameForAll && last.rows[i] === m) {
        each.push(last.each[i] ?? null);
        continue;
      }
      const listing = shown.get(m.symbol);
      if (!listing) {
        each.push(null);
        continue;
      }
      const upcoming = this.deps.maintenanceBoard ? (forAll ?? upcomingMaintenanceFor(m.symbol, board, now)) : undefined;
      let listed = this.listedMarkets.get(m);
      if (!listed || !sameListing(listed.listing, listing) || !sameMaintenance(listed.upcomingMaintenance, upcoming)) {
        // It lasts, so its text is written once and not for each reader of the list.
        listed = lastingWire({ ...m, listing, ...(upcoming ? { upcomingMaintenance: upcoming } : {}) });
        this.listedMarkets.set(m, listed);
      }
      each.push(listed);
    }
    const value = lastingWire(bitcoinFirst(each.filter((m) => m !== null)));
    // A list that can still change under us would look like itself afterwards, so only a frozen one is kept to compare with.
    this.lastMarkets = Object.isFrozen(read.value) ? { rows: read.value, shown, forAll, each, value } : null;
    return { ...read, value };
  }

  async marketStates() {
    const venue = await this.venue();
    const read = await this.markets();
    if (this.lastStates?.markets !== read.value || this.lastStates.venue !== venue.venue)
      this.lastStates = { markets: read.value, venue: venue.venue, value: lastingWire(this.statesOf(venue.venue, read.value)) };
    return { venueId: read.venueId, value: this.lastStates.value, asOf: read.asOf };
  }

  private statesOf(venue: UserVenue['venue'], markets: readonly ListedVenueMarket[]) {
    const test = isTestVenue(venue);
    return {
      venue: { id: venue.id, displayName: venue.displayName, ...saysPractice(venue) },
      markets: markets.map(this.marketState),
      limits: { marketSlippageBps: this.deps.slippageCapBps, closeSlippageBps: this.deps.closeSlippageBps ?? null },
      test,
      ...(test ? { label: 'TEST' } : {}),
    };
  }

  async publicFees() {
    const venue = await this.venue();
    if (!venue.feeStatus)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no fee tiers' });
    const status = await venue.feeStatus(null);
    const listed = await this.markets();
    const first = status.value.ratesByTier ? (status.value.schedule.tiers?.[0] ?? null) : null;
    const markets = [];
    for (const m of listed.value) {
      const ours = await this.builderFeeFor(m.symbol, 'sell', m.kind);
      const start = first ? marketFeeRates(first[m.kind], m.feeTerms) : null;
      markets.push({
        symbol: m.symbol,
        kind: m.kind,
        makerFeeBps: m.makerFeeBps.known ? m.makerFeeBps : (start?.makerFeeBps ?? m.makerFeeBps),
        takerFeeBps: m.takerFeeBps.known ? m.takerFeeBps : (start?.takerFeeBps ?? m.takerFeeBps),
        builderFeeCapBps: m.builderFeeCapBps ?? { known: false },
        builderFeeBps: ours && ours.carries ? { known: true, value: ours.feeBps } : { known: false },
      });
    }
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
        ours: this.deps.builder && ratesIn(this.deps.builder),
        markets,
        withdrawal,
        test,
        ...(test ? { label: 'TEST' } : {}),
      },
      asOf: status.asOf,
    };
  }

  /** Who brought this account to the exchange, and what that is worth. Only where a referral of ours is set: otherwise nobody is asked anything. */
  async referral(account: UserVenueAccount) {
    const venue = await this.venue();
    if (!venue.referral || !this.deps.referralCode)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail: 'no referral of ours is set (owner value blank)',
      });
    return venue.referral(account);
  }

  async accountFees(account: UserVenueAccount) {
    const venue = await this.venue();
    if (!venue.feeStatus)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue reports no fee tier' });
    const read = await venue.feeStatus(account);
    return { ...read, test: isTestVenue(venue.venue) };
  }

  /** `of`: the asset, or the one market by its whole name, for an asset that several markets trade. */
  async fundingHistory(of: { readonly base: string } | { readonly symbol: string }, since: Date) {
    const venue = await this.venue();
    const perps = (await this.markets()).value.filter((m) => m.kind === 'perpetual');
    const perp =
      'symbol' in of ? perps.find((m) => m.symbol === of.symbol) : perps.find((m) => m.baseAsset.toUpperCase() === of.base.toUpperCase());
    if (!perp)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail:
          'symbol' in of ? `${of.symbol} is not a perpetual we list` : `no perpetual on ${of.base.toUpperCase()} is listed on this venue`,
      });
    if (!venue.fundingHistory)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: `this venue publishes no funding history` });
    const read = await venue.fundingHistory(perp.symbol, since);
    const intervalSeconds = perp.funding.known ? perp.funding.value.intervalSeconds : null;
    return {
      ...read,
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

  async marketBook(symbol: string, depth: number) {
    const venue = await this.listedVenue(symbol);
    return { ...(await venue.book(symbol, depth)), test: isTestVenue(venue.venue) };
  }

  /** What rests far from the price, for looking at: an order is always judged on `marketBook`. */
  async marketWideBook(symbol: string, figures: VenueBookFigures) {
    const venue = await this.listedVenue(symbol);
    if (!venue.wideBook)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue joins its book in no wide steps' });
    return { ...(await venue.wideBook(symbol, figures)), test: isTestVenue(venue.venue) };
  }

  async marketTrades(symbol: string, limit: number) {
    const venue = await this.listedVenue(symbol);
    if (!venue.trades)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no trade prints' });
    return { ...(await venue.trades(symbol, limit)), test: isTestVenue(venue.venue) };
  }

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

  static readonly CHART_CANDLE_DEPTH = 720;

  /** When a person last needed the candles of a market: not who, and only for the listed ones. */
  readonly lookedAt = new Map<string, number>();

  async marketCandles(read: VenueCandleQuery & { readonly symbol: string; readonly interval: VenueCandleInterval }) {
    const venue = await this.listedVenue(read.symbol);
    if (!venue.candles)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no candles' });
    if (requestLane() === 'person') this.lookedAt.set(read.symbol, this.deps.now().getTime());
    const { symbol: _, interval: _interval, ...wish } = read;
    const query = wish.since || wish.openBefore || wish.soFar ? wish : wish.limit;
    const askedAt = this.deps.now();
    const answer = await venue.candles(read.symbol, read.interval, query);
    // The chart uses asOf for its clock. A reply about an earlier window must not move it to the time the reply arrived.
    const held = wish.soFar && answer.reportedAt && answer.reportedAt < askedAt ? answer.reportedAt : null;
    return {
      ...answer,
      ...(held ? { asOf: held, catchingUp: true as const } : {}),
      test: isTestVenue(venue.venue),
    };
  }

  /**
   * The newest candles of several markets in one answer. One that isn't listed or can't be read soon is left out: whoever
   * needs it asks for its own candles and hears why.
   */
  async pastPrices(ask: PastPricesAsk): Promise<{ readonly asOf: Date; readonly value: readonly VenuePastPrices[] }> {
    const venue = await this.venue();
    const now = this.deps.now();
    const shown = await this.deps.listings.shown(venue.venue.id, now);
    const symbols = [...new Set(ask.symbols)].filter((symbol) => shown.has(symbol));
    if (requestLane() === 'person') for (const symbol of symbols) this.lookedAt.set(symbol, now.getTime());
    try {
      if (venue.pastPrices) {
        // after a break in the venue's line this is a while ago, and whoever counts with the last close has to know
        const { asOf, reportedAt, value } = await venue.pastPrices(symbols, ask.every, ask.count);
        return { asOf: reportedAt ?? asOf, value };
      }
    } catch (err) {
      if (!(err instanceof VenueRefusalError)) throw err;
      if (err.refusal.code !== 'not_offered') return { asOf: now, value: [] };
    }
    return pastPricesOneByOne(venue, { ...ask, symbols }, now);
  }

  /** How the open interest of every market we list changed over the last `hours`. Null: this exchange notes none. */
  async openInterestChanges(hours: number): Promise<AsOf<readonly VenueOpenInterestChange[]> | null> {
    const venue = await this.venue();
    if (!venue.openInterestChanges) return null;
    const now = this.deps.now();
    const shown = await this.deps.listings.shown(venue.venue.id, now);
    try {
      const read = await venue.openInterestChanges(hours);
      return { ...read, value: read.value.filter(({ symbol }) => shown.has(symbol)) };
    } catch (err) {
      if (!(err instanceof VenueRefusalError)) throw err;
      return err.refusal.code === 'not_offered' ? null : { venueId: venue.venue.id, asOf: now, value: [] };
    }
  }

  /** The same of one market, for whoever acts on it, such as an alert. Not known is an answer of its own, never a change of zero. */
  async openInterestChange(symbol: string, hours: number): Promise<MaybeKnown<VenueOpenInterestChange>> {
    const read = await this.openInterestChanges(hours);
    const value = read?.value.find((one) => one.symbol === symbol);
    return value ? { known: true, value } : { known: false };
  }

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
        feed: m.feed.known ? { state: m.feed.value.state, lastUpdateAt: m.feed.value.lastOracleUpdateAt } : null,
      })),
    };
  }

  async chartCandles(read: { symbol: string; interval: VenueCandleInterval; limit: number; since?: Date; openBefore?: Date }) {
    const { symbol } = await this.resolveListedSymbol(read.symbol);
    // Like a signed-in chart, the latest page refreshes by itself. A range (including alerts and the stream) needs every bar.
    const soFar = !read.since && !read.openBefore;
    return { ...(await this.marketCandles({ ...read, symbol, soFar })), depth: UserVenueDoor.CHART_CANDLE_DEPTH };
  }

  async publicBook(rawSymbol: string, depth: number) {
    const { venue, symbol } = await this.resolveListedSymbol(rawSymbol);
    if (!venue.book) throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no book' });
    return { ...(await venue.book(symbol, depth)), test: isTestVenue(venue.venue) };
  }

  private readonly bookWatches = new Map<string, BookWatch>();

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

  async publicTrades(rawSymbol: string, limit: number) {
    const { venue, symbol } = await this.resolveListedSymbol(rawSymbol);
    if (!venue.trades)
      throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no trade prints' });
    return { ...(await venue.trades(symbol, limit)), test: isTestVenue(venue.venue) };
  }

  private readonly tradeWatches = new Map<string, TradesWatch>();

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
   * External: Public venue tickers (J-cex-spot-14 #8): every listed spot market's last print and best prices from the venue's own
   * tape and book, all in one read where it gives one (`spotNow`), and its day's figures as the venue publishes them
   * (`spotDays`); every listed perpetual's from the
   * venue's own published prices (`perpetualPrices`); each published read once for all of them. A day's figure is never
   * summed from the tape, which may answer only the newest trades (Hyperliquid's answers 10): a venue that
   * publishes none, or a read that fails, leaves it null. A venue that publishes no perpetual prices leaves the
   * perpetuals out, and their rows show no price.
   */
  async publicTickers() {
    const venue = await this.venue();
    const listed = await this.markets();
    const spots: ListedVenueMarket[] = [];
    const rows: Record<string, VenueTickerRow> = {};
    let asOf = listed.asOf;
    const closed = new Map<string, Date>();
    let perpetuals = false;
    for (const m of listed.value) {
      if (m.kind === 'spot') spots.push(m);
      if (m.kind !== 'perpetual') continue;
      perpetuals = true;
      const at = m.session.known ? m.session.value.schedule?.lastCloseAt : undefined;
      if (at) closed.set(m.symbol, at);
    }
    const [days, now, futures] = await Promise.all([
      spots.length > 0 && venue.spotDays ? venue.spotDays().catch(() => null) : null,
      spots.length > 0 ? spotNow(venue) : NOTHING_TOLD,
      perpetuals && venue.perpetualPrices ? venue.perpetualPrices().catch(() => null) : null,
    ]);
    if (days && days.asOf.getTime() > asOf.getTime()) asOf = days.asOf;
    const dayOf = new Map((days?.value ?? []).map((d) => [d.symbol, d]));
    await Promise.all(
      spots.map(async (m) => {
        const told = now.get(m.symbol);
        const [best, tape] = told
          ? [told, { ...told, value: told.value.newest ? [told.value.newest] : [] }]
          : await Promise.all([
              venue.bestPrices ? venue.bestPrices(m.symbol) : Promise.resolve(null),
              venue.trades ? venue.trades(m.symbol, 1) : Promise.resolve(null),
            ]);
        if (best && best.asOf.getTime() > asOf.getTime()) asOf = best.asOf;
        if (tape && tape.asOf.getTime() > asOf.getTime()) asOf = tape.asOf;
        const bid = best?.value.bid ?? null;
        const ask = best?.value.ask ?? null;
        const spread = bid !== null && ask !== null ? sub(ask, bid) : null;
        const print = tape?.value[0];
        const last = print?.price ?? null;
        const day = dayOf.get(m.symbol);
        rows[m.symbol] = this.sameAsLast({
          symbol: m.symbol,
          last: last === null ? null : formatAmount(last),
          lastAt: print?.tradedAt.toISOString() ?? null,
          high: published(day?.highPrice),
          low: published(day?.lowPrice),
          baseVolume: published(day?.baseVolume),
          quoteVolume: published(day?.volume),
          bid: bid === null ? null : formatAmount(bid),
          ask: ask === null ? null : formatAmount(ask),
          spread: spread === null ? null : formatAmount(spread),
          ...dayMove(last ?? undefined, day?.openPrice),
        });
      }),
    );
    if (futures && futures.asOf.getTime() > asOf.getTime()) asOf = futures.asOf;
    const answer = (value: TickerRows) => ({ venueId: listed.venueId, value, asOf, test: isTestVenue(venue.venue) });
    const sinceCloseOf = (symbol: string) => {
      const closedAt = closed.get(symbol);
      return closedAt && this.deps.sinceClose?.(listed.venueId, symbol, closedAt);
    };
    const prices = futures?.value ?? NO_PRICES;
    const last = this.lastTickers;
    const stands =
      last.markets === listed.value &&
      last.prices === prices &&
      Object.isFrozen(prices) &&
      spots.every((m) => rows[m.symbol] === last.value[m.symbol]) &&
      [...closed.keys()].every((symbol) => {
        const row = last.value[symbol];
        return row === undefined || sameClose(row.sinceClose, sinceCloseOf(symbol));
      });
    if (stands) return answer(last.value);
    const perps = this.perpetualNames(listed.value);
    for (const p of prices) {
      if (!perps.has(p.symbol)) continue;
      const sinceClose = sinceCloseOf(p.symbol);
      const row = this.perpetualRow(p);
      rows[p.symbol] = sinceClose ? this.sameAsLast({ ...row, sinceClose }) : row;
    }
    this.lastTickers = { markets: listed.value, prices, value: lastingWire(rows) };
    return answer(rows);
  }

  async publicSpreads() {
    const venue = await this.venue();
    const listed = await this.markets();
    const spots = listed.value.filter((m) => m.kind === 'spot');
    let asOf = listed.asOf;
    const now = spots.length > 0 ? await spotNow(venue) : NOTHING_TOLD;
    const rows = await Promise.all(
      spots.map(async (m) => {
        const best = now.get(m.symbol) ?? (venue.bestPrices ? await venue.bestPrices(m.symbol) : null);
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
    return this.loadMarkets(venue);
  }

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

  private async listedVenue(symbol: string) {
    return (await this.resolveListedSymbol(symbol)).venue;
  }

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

  async admitNewOrder(intent: PlaceUserOrderIntent): Promise<void> {
    await this.admitPlace((await this.venue()).venue.id, intent);
  }

  assertRequestDeadline(requestDeadline: string | null | undefined): void {
    assertRequestDeadline(requestDeadline, this.deps.now());
  }

  async preview(principal: Principal, owner: string, intent: VenueIntent) {
    if (intent?.kind !== 'place_order') invalid('preview takes an order intent (kind place_order)');
    assertPlaceIntent(intent);
    if (getsOut(intent) && requestLane() !== 'exit') return inExitLane(() => this.previewed(principal, owner, intent));
    return this.previewed(principal, owner, intent);
  }

  private async previewed(principal: Principal, owner: string, intent: PlaceUserOrderIntent) {
    const desk = this.deps.leaderParts?.of(owner, SHOWN_TERMS_MS) ?? null;
    const venue = await this.venue();
    const withFee = await this.withBuilderFee(venue, intent);
    let discountResult: { intent: PlaceUserOrderIntent; discount: BuilderFeeDiscount } | undefined;
    let account: UserVenueAccount | undefined;
    await checkAll([
      this.assertEligible(principal, venue, withFee),
      this.assertTriggerEntry(venue, withFee),
      this.admitPlace(venue.venue.id, withFee),
      this.withFeeDiscount(principal, withFee, intent.clientOrderKey, 'quote').then((r) => {
        discountResult = r;
      }),
      this.account(owner).then((a) => {
        account = a;
      }),
      this.assertMarketProtection(venue, withFee),
      this.assertWithinReach(venue, withFee),
    ]);
    const { intent: discounted, discount } = discountResult ?? { intent: withFee, discount: null };
    const feeOf = async (order: PlaceUserOrderIntent) => {
      const { intent: carried } = await this.forTheLeader(venue, order, desk);
      return carried.kind === 'place_order' ? carried : order;
    };
    const mine = account ?? (await this.account(owner));
    const within = await this.withinAgreed(venue, mine, { intent: discounted, byItself: isApiKeyPrincipal(principal) });
    const agreed = within.kind === 'place_order' ? within : discounted;
    // They agreed to less than even the discounted fee, so that is what it costs and no discount had a part in it.
    const isLess = agreed !== discounted;
    const [priced, undiscounted] = [await feeOf(agreed), await feeOf(isLess ? agreed : withFee)];
    const answered = await venue.preview(mine, priced);
    return {
      ...answered,
      value: {
        ...answered.value,
        builderFeeBps: undiscounted.builderFee ? undiscounted.builderFee.feeBps : null,
        feeDiscount: isLess ? null : discount,
      },
    };
  }

  private async withFeeDiscount(
    principal: Principal,
    intent: PlaceUserOrderIntent,
    orderKey: string,
    mode: 'quote' | 'take' | 'read',
    preReadRankBps?: number,
  ): Promise<{ intent: PlaceUserOrderIntent; discount: BuilderFeeDiscount }> {
    const d = this.deps.feeDiscounts;
    if (!d || !intent.builderFee) return { intent, discount: null };
    const ask = mode === 'take' ? 'quote' : mode;
    const [rank, quotedCoupon] = await Promise.all([
      preReadRankBps !== undefined ? Promise.resolve(preReadRankBps) : d.rankBps(principal.userId).catch(() => null),
      d.coupons ? d.coupons.ask(principal.userId, orderKey, ask) : Promise.resolve(null),
    ]);
    if (rank === null) d.skipped?.('rank', principal.userId, orderKey);
    const rankBps = rank ?? 0;
    let coupon = quotedCoupon;
    if (d.coupons) {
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
        `${waitsToEnter(resting) ? 'an entry that waits for its price is changed by cancelling it and placing it again' : triggerChangeRule(resting.trigger.role)}. Order ${intent.venueClientOrderId} and its lock are untouched`,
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

  private async assertTriggerEntry(venue: UserVenue, order: PlaceUserOrderIntent, traderBps?: number | null): Promise<void> {
    if (!isTriggerEntry(order)) return;
    const market = await this.market(venue, order.symbol);
    if (market.kind !== 'perpetual') return;
    if (!takesTriggerEntry(venue.venue)) {
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail: `an entry that waits for its price is not offered by this venue (${venue.venue.displayName}). Nothing was sent`,
      });
    }
    const { price, source, role } = order.trigger;
    if (role !== 'stop_loss' && role !== 'take_profit') invalid('trigger.role must be stop_loss or take_profit');
    if (source !== 'mark' && source !== 'last') invalid('trigger.source must be mark or last');
    if (!positive(price)) invalid('trigger.price must be a positive decimal string');
    const problem = triggerEntryProblem(order);
    if (problem) invalid(problem);
    if (!market.mark.known) {
      throw new TradeError(
        `${venue.venue.displayName} reports no mark price for ${order.symbol}, so nobody can say whether this order would wait or fire at once. Nothing was sent`,
        'trade.no_reference_price',
      );
    }
    if (order.exitsOnFill) {
      requireCloseSlippageBps(this.deps.closeSlippageBps);
      if (!order.exitsOnFill.every((exit) => (market.triggerSources ?? []).includes(exit.source)))
        invalid(`${venue.venue.displayName} judges no stop or target of ${order.symbol} on that price`);
    }
    const mark = market.mark.value;
    if (firesAtOnce(order, mark)) {
      const above = triggerFiresAbove(order.side, role);
      throw new UserVenueDoorError(
        `the mark price is ${formatAmount(mark)}, already ${above ? 'at or above' : 'at or below'} ${formatAmount(price)}, so this order would fire at once: its price must be ${above ? 'above' : 'below'} the mark price. Nothing was sent`,
        'trade.venue_entry_fires_now',
        409,
      );
    }
    if (order.type !== 'market') return;
    const cap = traderSlippageBps(requireMarketSlippageCapBps(this.deps.slippageCapBps), traderBps);
    const bound = marketProtectionBound(order.side, { bid: price, ask: price }, cap, market.tickSize);
    if (bound === null || (order.side === 'buy' ? order.price > bound : order.price < bound)) {
      throw new UserVenueDoorError(
        `a market ${order.side} at ${formatAmount(order.price)} once the price reaches ${formatAmount(price)} is past the owner's price protection (${cap} bps from the trigger). Nothing was sent`,
        'trade.venue.price_outside_protection',
        422,
      );
    }
  }

  private async assertExitsOfEntry(venue: UserVenue, account: UserVenueAccount, group: EntryWithExits | null): Promise<void> {
    if (!group) return;
    const { entry, exits } = group;
    const problem = entryWithExitsProblem(group, { severalTargets: takesSeveralTargets(venue.venue) });
    if (problem) throw new UserVenueDoorError(`${problem}. Nothing was sent`, 'trade.venue_several_targets_not_offered', 409);
    const market = (await venue.markets(null)).value.find((m) => m.symbol === entry.symbol);
    if (!market || market.kind !== 'perpetual') invalid(`${entry.symbol} is not a perpetual on ${venue.venue.displayName}`);
    const held = (await venue.positions(account)).value.find((p) => p.symbol === entry.symbol && p.size !== ZERO);
    if (held && (held.side === 'long') === (entry.side === 'sell') && held.size >= entry.amount) {
      throw new UserVenueDoorError(
        `this order only makes your ${held.side} smaller, so a take profit or stop loss on it would protect nothing: take them off this order. Nothing was sent`,
        'trade.venue_exits_protect_nothing',
        400,
      );
    }
    const mark = market.mark.known ? market.mark.value : null;
    const pastMark = mark !== null && (entry.side === 'buy' ? entry.price >= mark : entry.price <= mark);
    const rests = entry.type === 'limit' && entry.timeInForce !== 'IOC' && !pastMark;
    const against = rests ? entry.price : mark;
    for (const exit of exits) {
      const trigger = exit.trigger;
      if (!trigger) invalid('every order signed with an entry is a take profit or a stop loss of that entry');
      const kind = trigger.role === 'take_profit' ? 'take profit' : 'stop loss';
      const above = (trigger.role === 'take_profit') === (exit.side === 'sell');
      if (against !== null && (above ? trigger.price <= against : trigger.price >= against)) {
        throw new UserVenueDoorError(
          `the ${kind} is on the wrong side of the ${rests ? "entry's limit price" : 'mark price'} (${formatAmount(against)}): it must be ${above ? 'above' : 'below'} it. Nothing was sent`,
          'trade.protection_wrong_side',
          400,
        );
      }
      const worst = stopWorstPrice(exit.side, {
        from: trigger.price,
        tick: market.tickSize,
        closeSlippageBps: this.deps.closeSlippageBps,
      });
      if (exit.type !== 'market' || exit.price !== worst) {
        throw new UserVenueDoorError(
          `the ${kind}'s worst price is ${formatAmount(worst)} now, and the order you reviewed says ${formatAmount(exit.price)}: review it again. Nothing was sent`,
          'trade.venue_exit_price_changed',
          409,
        );
      }
    }
  }

  private async assertHoldsNoExits(
    venue: UserVenue,
    account: UserVenueAccount,
    { userId, changed }: { userId: string; changed: string },
  ): Promise<void> {
    const cloid = changed.toLowerCase();
    const placed = (await this.deps.store.placedOrder(userId, cloid))?.prepared.intent;
    if (placed?.kind !== 'place_orders') return;
    const group = entryWithExitsOf(placed.orders);
    if (!group || venueClientOrderId(account.venueId, group.entry.clientOrderKey).toLowerCase() !== cloid) return;
    const held = (await venue.openOrders(account)).value.some(
      (o) => (o.waitsForEntry === true || placed.protectEachFill) && o.parentClientOrderId?.toLowerCase() === cloid,
    );
    if (!held) return;
    throw new UserVenueDoorError(
      `${venue.venue.displayName} holds a take profit or stop loss with this order and doesn't say whether a change would keep it: cancel the order, then place it again with its exits. Nothing was changed`,
      'trade.venue_order_holds_exits',
      409,
    );
  }

  private async assertOneWholeClose(
    venue: UserVenue,
    account: UserVenueAccount,
    { intent, replacesClose }: { intent: VenueIntent; replacesClose: readonly string[] },
  ): Promise<void> {
    const orders =
      intent.kind === 'place_order'
        ? [intent]
        : intent.kind === 'place_orders'
          ? entryWithExitsOf(intent.orders)
            ? []
            : intent.orders
          : intent.kind === 'replace_order'
            ? [intent.order]
            : [];
    const closes = orders.filter((o) => o.reduceOnly && (o.trigger != null || o.timeInForce !== 'IOC'));
    if (closes.length === 0) return;
    const positions = (await venue.positions(account)).value;
    let resting: readonly UserVenueOrder[] | null = null;
    const siblings: {
      symbol: string;
      side: string;
      role: 'take_profit' | 'stop_loss' | null;
      remaining: bigint;
      venueClientOrderId: string;
    }[] = [];
    for (const order of closes) {
      const position = positions.find((p) => p.symbol === order.symbol && p.size !== 0n);
      if (!position || (position.side === 'long') === (order.side === 'buy') || order.amount < position.size) continue;
      resting ??= (await venue.openOrders(account)).value;
      const replaced = intent.kind === 'replace_order' ? [intent.venueClientOrderId] : replacesClose;
      const whole = resting.filter(
        (o) =>
          o.symbol === order.symbol &&
          o.reduceOnly &&
          o.side === order.side &&
          !replaced.some((id) => goesBy(o, id)) &&
          (o.status === 'open' || o.status === 'partially_filled') &&
          o.waitsForEntry !== true &&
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

  private async assertStopKept(
    venue: UserVenue,
    account: UserVenueAccount,
    { userId, intent, replacedBy, allStay }: { userId: string; intent: VenueIntent; replacedBy: string | null; allStay: boolean },
  ): Promise<void> {
    const gone = new Set<string>();
    if (intent.kind === 'cancel_orders') for (const o of intent.orders) gone.add(o.venueClientOrderId.toLowerCase());
    if (intent.kind === 'cancel_order') {
      const placed = (await this.deps.store.find(userId, intent.clientOrderKey))?.prepared.intent;
      if (placed?.kind === 'place_order' && (allStay ? !placed.trigger : placed.trigger?.role !== 'stop_loss')) return;
      gone.add(venueClientOrderId(account.venueId, intent.clientOrderKey).toLowerCase());
    }
    if (gone.size === 0) return;
    const [resting, positions] = await Promise.all([
      listNaming({ venue, account }, gone, (id) => this.isOurs(userId, id)),
      venue.positions(account),
    ]);
    for (const position of positions.value) {
      const exits = resting.value.filter(
        (o) =>
          o.symbol === position.symbol &&
          o.reduceOnly &&
          o.trigger &&
          exitProtectsNow(o) &&
          (o.side === 'sell') === (position.side === 'long'),
      );
      const stops = exits.filter((o) => o.trigger?.role === 'stop_loss');
      const idOf = (o: UserVenueOrder) => o.venueClientOrderId?.toLowerCase() ?? null;
      // A cancel may name an order by the venue's own number: a stop is held to this rule whichever name it goes by.
      const leaving = (o: UserVenueOrder) => gone.has(idOf(o) ?? '') || gone.has(o.venueOrderId?.toLowerCase() ?? '');
      if (allStay) {
        if (!exits.some(leaving)) continue;
        throw new UserVenueDoorError(
          'while your account is frozen, or nobody can say whether it is, the stop and target of an open trade stay. Nothing was sent. You can still close the trade, and take back orders that wait',
          'trade.venue_stop_left_open',
          409,
        );
      }
      // A moved stop rests beside the old one for a moment. The two are one stop, so the old one is held against what rested before.
      const newer = replacedBy === null || gone.has(replacedBy) ? null : replacedBy;
      const covered = (orders: readonly UserVenueOrder[]) => {
        const sum = orders.reduce((total, o) => total + o.remaining, 0n);
        return sum < position.size ? sum : position.size;
      };
      if (covered(stops.filter((o) => !leaving(o))) >= covered(stops.filter((o) => newer === null || idOf(o) !== newer))) continue;
      throw new UserVenueDoorError(
        `cancelling this would leave the ${position.side} position on ${position.symbol} with less stop than it has now: place the new stop first, or send removesStop to take it off. Nothing was sent`,
        'trade.venue_stop_left_open',
        409,
      );
    }
  }

  /** When the timer that takes every order back goes off. An answer that got lost leaves open which of ours runs, and then it is the latest that may. */
  private async runningTimer(principal: Principal, venue: UserVenue, account: UserVenueAccount): Promise<Date | null> {
    const rows = await this.deps.store.signedScheduledCancels(principal.userId, { ...account, subAccount: account.subAccount ?? null });
    const mayRun: number[] = [];
    for (const { prepared, lastOutcome } of rows.toReversed()) {
      if (lastOutcome?.definite === true && !lastOutcome.accepted) continue;
      if (prepared.intent.kind === 'schedule_cancel' && prepared.intent.time !== null) mayRun.push(Date.parse(prepared.intent.time));
      if (lastOutcome?.definite === true) break;
    }
    const read = await venue.scheduledCancel?.(account, await this.signedScheduledCancels(principal, account)).catch(() => null);
    const at = read ? (read.value.cancelsAt?.getTime() ?? 0) : Math.max(0, ...mayRun);
    return at > this.deps.now().getTime() ? new Date(at) : null;
  }

  private isOurs = async (userId: string, id: string): Promise<boolean> =>
    (await this.deps.store.placedOrder(userId, id.toLowerCase())) !== null;

  /** A program's key may put a stop closer and take back what waits, but never leave less stop than there is. Saying that it is meant changes nothing. */
  private async assertKeyKeepsStops(
    principal: Principal,
    venue: UserVenue,
    { account, intent }: Pick<PreparedVenueAction, 'account' | 'intent'>,
  ): Promise<void> {
    if (!isApiKeyPrincipal(principal) || !TOUCHES_STOPS.has(intent.kind)) return;
    const named =
      intent.kind === 'cancel_orders'
        ? intent.orders.map((one) => one.venueClientOrderId)
        : intent.kind === 'move_trigger'
          ? [intent.venueClientOrderId]
          : [];
    const [resting, positions] = await Promise.all([
      listNaming({ venue, account }, named, (id) => this.isOurs(principal.userId, id)),
      venue.positions(account),
    ]);
    const looser = await takesStopOff(intent, {
      resting: resting.value,
      positions: positions.value,
      owner: account.owner,
      idOf: (key) => venueClientOrderId(account.venueId, key),
      keyOf: async (id) => {
        const placed = (await this.deps.store.placedOrder(principal.userId, id.toLowerCase()))?.prepared.intent;
        return placed?.kind === 'place_order' ? placed.clientOrderKey : null;
      },
      isSpot: async (symbol) => (await this.marketKind(venue, symbol)) === 'spot',
      timer: () => this.runningTimer(principal, venue, account),
    });
    onlyThePersonLoosens(principal, looser);
  }

  /**
   * Whether a cancel may take no stop and no target of an open trade with it. In a frozen account a yes to that isn't enough: whoever froze it may not be
   * the one who presses. `unread`: what counts where nobody can say whether it is frozen. What our own engine tidies up isn't meant.
   */
  private async exitsStay(
    userId: string,
    intent: VenueIntent,
    { caller, unread }: { readonly caller: DoorCaller; readonly unread: boolean },
  ): Promise<boolean> {
    const read = this.deps.tradingRestriction;
    if (!read || (intent.kind !== 'cancel_order' && intent.kind !== 'cancel_orders') || !personPresses(caller)) return false;
    return read.read(userId).then(
      (gates) => gates.selfFrozen,
      () => unread,
    );
  }

  /** Asked again of what was made ready before: the freeze can have come since, and no yes from before it counts. Without an answer they stay as well. */
  private async assertExitsStay({ userId, prepared }: StoredVenueAction, caller: DoorCaller): Promise<void> {
    if (prepared.intent.kind !== 'cancel_order' && prepared.intent.kind !== 'cancel_orders') return;
    if (await this.exitsStay(userId, prepared.intent, { caller, unread: true }))
      await this.assertStopKept(await this.venue(), prepared.account, { userId, intent: prepared.intent, replacedBy: null, allStay: true });
  }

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
      intent.kind === 'staking_delegate' ||
      intent.kind === 'borrow' ||
      intent.kind === 'repay'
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

  /** The same check that `prepare` makes for the owner's own actions, for a caller that asks the person for something first. */
  async assertOwnerConnected(principal: Principal, owner: string, intent: VenueIntent): Promise<void> {
    await this.assertWalletConnectionLive({ userId: principal.userId, owner, intent });
  }

  private assertWalletConnectionConfigured(intent: VenueIntent, caller?: DoorCaller): void {
    if (!requiresLiveWalletConnection(intent, caller)) return;
    if (!this.deps.walletConnection && !isExplicitDevOrTest(this.deps.appEnv)) {
      throw new UserVenueDoorError(
        'the wallet connection and sanctions check is not configured (PROTOCOL_URL is unset), so nothing was prepared or sent',
        'trade.wallet_connection_unavailable',
        503,
      );
    }
  }

  private async assertWalletConnectionLive(req: {
    userId: string;
    owner: string;
    intent: VenueIntent;
    signer?: VenueSigner;
    caller?: DoorCaller;
  }): Promise<void> {
    if (!requiresLiveWalletConnection(req.intent, req.caller)) return;
    if (this.deps.walletConnection) {
      await this.deps.walletConnection.assertLive(req.userId, req.owner).catch((err: unknown) => {
        if (!provesItself(req, err)) throw err;
      });
      if (req.intent.kind === 'withdraw') {
        const destination = (req.intent.destination ?? '').trim().toLowerCase();
        if (!ADDRESS_RE.test(destination)) invalid('destination must be a wallet address (0x and 40 hex)');
        if (destination !== req.owner.trim().toLowerCase()) {
          await this.deps.walletConnection.screenAddress(destination);
        }
      }
      return;
    }
    this.assertWalletConnectionConfigured(req.intent, req.caller);
  }

  private async withdrawalRouteRefusal(venue: UserVenue, account: UserVenueAccount, intent: VenueIntent) {
    if (intent.kind !== 'withdraw' || intent.route === undefined) return null;
    return fastWithdrawalRefusal(venue.withdrawalTerms ? (await venue.withdrawalTerms(intent.asset, account)).value : {}, intent);
  }

  /**
   * A fast route is open now and costs no more than the person confirmed. Asked again right before the first send: the venue takes the
   * money out of the account first, and a route that closed or grew dearer than the amount would hold it on the way.
   */
  private async assertWithdrawalRouteStands(venue: UserVenue, account: UserVenueAccount, intent: VenueIntent): Promise<void> {
    if (venue.venue.id === PRACTICE_VENUE_ID && intent.kind === 'withdraw') {
      const read = await venue.practiceWithdrawal?.(account, intent.amount).catch(() => null);
      const age = read ? this.deps.now().getTime() - read.asOf.getTime() : Infinity;
      const room = read?.account && read.venueId === account.venueId && Math.abs(age) <= 60_000 ? read.value : null;
      if (room?.allowed !== true)
        throw new UserVenueDoorError(
          room?.most == null
            ? `How much can leave trading is not known.${room?.why ? ` ${room.why}` : ''} Nothing was sent.`
            : `Up to ${formatAmount(room.most)} USDC can leave trading safely.${room.why ? ` ${room.why}` : ''} Nothing was sent.`,
          'trade.venue_withdrawal_limit',
          409,
        );
    }
    switch (await this.withdrawalRouteRefusal(venue, account, intent)) {
      case 'closed':
        throw new UserVenueDoorError(
          'the fast way out is not available now, so nothing was sent; the slower one is open',
          'trade.venue_withdrawal_route_closed',
          409,
        );
      case 'dearer':
        throw new UserVenueDoorError(
          'the fee went up since you confirmed it, so nothing was sent; look at the new fee first',
          'trade.venue_withdrawal_route_dearer',
          409,
        );
      case 'below_fee':
        throw new UserVenueDoorError('the network fee would take all of it, so nothing was sent', 'trade.venue_withdrawal_below_fee', 400);
      case null:
        return;
    }
  }

  private assertTradeCryptoAdmits(state: IdentityOrderGates['tradeCrypto']): void {
    if (state === 'inactive') {
      throw new UserVenueDoorError(
        'trading is switched off on your account, so no new order is placed; your funds stay in your own wallet and venue account',
        'trade.capability_inactive',
        403,
      );
    }
    if (state !== 'active') {
      throw new UserVenueDoorError(
        'trading is not active on your account yet, so no new order is placed; nothing was signed or sent',
        'trade.capability_required',
        403,
      );
    }
  }

  /**
   * New orders are switched off for everybody. What only closes goes on, and so does the sale of a coin somebody holds: on spot an order has no
   * "only closes", and the exchange sells nobody more than they have. A loan, money into a vault and an entry brought closer to the price open
   * something too, and no order says so.
   */
  private async assertNewOrdersAllowed(intent: VenueIntent, account?: UserVenueAccount): Promise<void> {
    const puts = intent.kind === 'borrow' || (intent.kind === 'vault_transfer' && intent.direction === 'deposit');
    if (!this.deps.newOrders || !(addsExposure(intent) || puts || intent.kind === 'move_trigger')) return;
    if (!(await this.deps.newOrders.stands())) return;
    if (intent.kind === 'move_trigger' && account) {
      const moved = (await (await this.venue()).orderByClientId(account, intent.venueClientOrderId)).value;
      if (!moved || !waitsToEnter(moved)) return;
    }
    const opening = ordersIn(intent).filter((order) => !order.reduceOnly);
    const venue = opening.length > 0 && opening.every((order) => order.side === 'sell') ? await this.venue() : null;
    const kinds = venue ? await Promise.all(opening.map((order) => this.marketKind(venue, order.symbol))) : [];
    if (venue && kinds.every((kind) => kind === 'spot')) return;
    throw new UserVenueDoorError(
      'new orders are stopped for everybody at the moment. Nothing was sent. You can close what is open, take orders back and move your money out',
      'trade.new_orders_stopped',
      503,
    );
  }

  private async assertIdentityAdmits(
    userId: string,
    { intent, account }: { readonly intent: VenueIntent; readonly account?: UserVenueAccount },
    caller?: DoorCaller,
  ): Promise<IdentityOrderGates | null> {
    await this.assertNewOrdersAllowed(intent, account);
    const read = this.deps.tradingRestriction;
    const kycGates = this.deps.kycGates;
    const isOrder = addsExposure(intent);
    const isAgentGrant = intent.kind === 'approve_agent';
    const held = heldInFreeze(intent);
    const isMoney = held === 'money';
    if (!isOrder && !isAgentGrant && held === null) return null;
    if (!read && (!isOrder || !kycGates)) return null;
    const gates = read
      ? await read.read(userId).catch(async (err: unknown) => {
          if (!(err instanceof TradingRestrictionUnavailable)) throw err;
          throw new UserVenueDoorError(
            isAgentGrant
              ? 'your account freeze status could not be read just now, so no agent permission is given; nothing was signed or sent'
              : isMoney
                ? 'whether your account is frozen could not be read just now, so no money moves. Nothing was sent. Try again in a minute'
                : held !== null
                  ? 'whether your account is frozen could not be read just now, so nothing changes that could open a trade or weaken one. Nothing was sent. Try again in a minute'
                  : 'your account restriction could not be read just now, so no new order is placed; nothing was signed or sent',
            'trade.account_restriction_unavailable',
            503,
          );
        })
      : null;
    if (gates) {
      if (isOrder && gates.restricted) {
        throw new UserVenueDoorError(
          'your account is restricted from trading, so no new order is placed; your funds stay in your own wallet and venue account',
          'trade.account_restricted',
          403,
        );
      }
      const isToClose = async () =>
        account !== undefined &&
        intent.kind === 'approve_agent' &&
        endsSoon(intent.validUntil, this.deps.now()) &&
        (await this.closingKeyOf(userId, { account, intent })) !== null;
      const goesOn = async () =>
        isAgentGrant ? isToClose() : isOrder && account && (await caller?.inFreeze?.({ account, intent })) === true;
      if (gates.selfFrozen && !(await goesOn())) {
        throw new UserVenueDoorError(
          isAgentGrant
            ? 'your account is frozen, so this browser can’t be allowed to trade. You can still close a trade and take back an order that waits. Your money stays in your wallet and your trading account'
            : isMoney
              ? 'your account is frozen, so no money moves, to any address. Nothing was sent. You can send it again once your account is open'
              : held !== null
                ? 'your account is frozen, so nothing changes that could open a trade or weaken one. Nothing was sent. You can still take orders back and close what is open'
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
    if (isOrder) {
      if (gates?.tradeCrypto !== undefined) {
        this.assertTradeCryptoAdmits(gates.tradeCrypto);
      } else if (kycGates) {
        const caps = await kycGates.read(userId).catch((err: unknown) => {
          if (!(err instanceof KycGatesUnavailable)) throw err;
          throw new UserVenueDoorError(
            'your trading capability could not be checked just now, so no new order is placed; nothing was signed or sent',
            'trade.kyc_gates_unavailable',
            503,
          );
        });
        const tradeCap = caps.capabilities.find((c) => c.capability === 'trade_crypto');
        this.assertTradeCryptoAdmits(tradeCap?.state);
      }
    }
    return gates;
  }

  /** Asked right before it is handed in: the freeze can have come while it was checked and signed. Why it waits, or null. */
  private async heldByFreeze(row: StoredVenueAction, caller: DoorCaller): Promise<unknown> {
    const { userId, prepared } = row;
    const asked = Promise.all([this.assertExitsStay(row, caller), this.assertIdentityAdmits(userId, prepared, caller)]);
    return asked.then(
      () => null,
      (error: unknown) => error,
    );
  }

  private async prepareFeesAndEligibility(principal: Principal, venue: UserVenue, intent: VenueIntent): Promise<VenueIntent> {
    // One signed action carries one fee of ours. Beside an order that may trade at once, one that only waits pays the ordinary fee too.
    const apart =
      intent.kind === 'place_orders' &&
      !(entryWithExitsOf(intent.orders) || isReversal(intent.orders)) &&
      !intent.orders.every((order) => onlyWaits(order));
    const finalIntent = await eachFee(intent, (order) => this.withBuilderFee(venue, order, undefined, apart ? false : onlyWaits(order)));
    if (finalIntent.kind === 'replace_order' && finalIntent.order.builderFee && venue.venue.replacesCarryBuilderFee === false) {
      throw new UserVenueDoorError(
        `${venue.venue.displayName} takes no builder fee on a one-action replacement: cancel the order, then place the new one. Nothing was signed or sent`,
        'trade.replace_not_offered',
        409,
      );
    }
    await this.assertEligible(principal, venue, finalIntent);
    if (finalIntent.kind === 'set_referrer') {
      const ours = this.deps.referralCode ?? null;
      if (!ours)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: 'no referral of ours is set (owner value blank)',
        });
      if (finalIntent.code !== ours) invalid('the referral to name is ours');
    }
    if (finalIntent.kind === 'approve_builder_fee') {
      const builder = compare(finalIntent.maxFeeBps, ZERO) === 0 ? this.publishedBuilderAddress() : this.builderAddress();
      if (!builder) {
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'builder_fee_not_published',
          detail: 'our builder is not published (owner value blank)',
        });
      }
      if (finalIntent.builder.toLowerCase() !== builder) invalid(`the builder to approve is ours, ${builder}`);
      const book = (await this.deps.builderFeesAt?.(this.deps.now())) ?? null;
      const most = highestBuilderFee(book, venue.venue.id, this.deps.builder ? mostOfOurs(this.deps.builder) : null);
      if (most !== null && compare(finalIntent.maxFeeBps, most) > 0)
        invalid(`our fee is at most ${formatAmount(most)} bps, so nobody is asked to agree to more`);
    }
    return finalIntent;
  }

  async prepare(principal: Principal, req: PrepareRequest, opts: PrepareOptions = {}): Promise<PreparedAnswer> {
    let intent = req.intent;
    if (!intent || typeof intent !== 'object' || typeof intent.kind !== 'string') invalid('intent is required');
    if (getsOut(intent) && requestLane() !== 'exit') return inExitLane(() => this.prepare(principal, req, opts));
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
    if (intent.kind === 'place_orders') assertTogetherIntent(intent, req.signer, caller);
    if (req.instant === true && (intent.kind === 'place_order' || intent.kind === 'place_orders'))
      await this.assertInstantOrder(intent, req.instantMaxQuote);
    if (intent.kind === 'amend_order' || intent.kind === 'replace_order') assertChangeIntent(intent);
    if (intent.kind === 'cancel_orders') assertCancelsIntent(intent);
    if (intent.kind === 'move_trigger') assertMoveTriggerIntent(intent);
    const guard = await this.reviewed(() => readGuard(req.guard));
    if (guard && intent.kind !== 'place_order') invalid('a review confirms one order (kind place_order)');
    let key =
      guard && intent.kind === 'place_order'
        ? await this.reviewedOrderKey(principal, this.businessKey(intent, req.actionKey), guard)
        : req.retryRefused === true && intent.kind === 'place_order'
          ? await this.retryOrderKey(principal, this.businessKey(intent, req.actionKey), refusedOrder)
          : (intent.kind === 'cancel_order' || intent.kind === 'cancel_orders') && personPresses(caller)
            ? await this.retryOrderKey(principal, this.businessKey(intent, req.actionKey), (row) =>
                cancelNotTaken(row, this.deps.now().getTime()),
              )
            : intent.kind === 'update_leverage' && personPresses(caller)
              ? await this.retryOrderKey(principal, this.businessKey(intent, req.actionKey), (row) => this.leverageNotTaken(row))
              : intent.kind === 'move_trigger' && personPresses(caller)
                ? await this.retryOrderKey(principal, this.businessKey(intent, req.actionKey), moveAnswered)
                : this.businessKey(intent, req.actionKey);
    if (key.startsWith('pay-yourself:rule:') && (intent.kind !== 'withdraw' || !WEEKLY_PAYMENT.test(key)))
      invalid('Choose the weekly payday from the bank');
    const reviewedAt = reviewTime(req.reviewedAt ?? guard?.quotedAt);
    const deadlineAt = earliest(parseRequestDeadline(req.requestDeadline), parseRequestDeadline(guard?.deadline));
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
    if (key.startsWith('own:') && !isOwnSubAccountKey(intent.kind, key)) {
      throw new UserVenueDoorError(
        `the key ${key} is for opening your own sub-account (${OWN_SUB_ACCOUNT_PREFIX}) or moving into or out of it (${OWN_MOVE_PREFIX})`,
        'trade.venue_own_key_misused',
        400,
      );
    }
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
    if (req.signer.role === 'agent' && OWNER_ONLY_INTENTS.has(intent.kind)) {
      throw new VenueRefusalError({
        venueId: (await this.venue()).venue.id,
        code: 'agent_not_permitted',
        detail: `an agent key cannot sign ${intent.kind}; only the account owner's wallet can`,
      });
    }
    if (intent.kind === 'approve_agent') {
      const address = (intent.agentAddress ?? '').toLowerCase();
      const earlier = await this.deps.store.agentApprovals(principal.userId, address);
      const retry = (row: StoredVenueAction) =>
        !key.startsWith(SESSION_KEY_PREFIX) && neverApproved(row) && approvalBase(row.businessKey) === approvalBase(key);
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
      const { route: chosen, ...standing } = intent;
      intent = { ...standing, destination, ...(chosen == null ? {} : { route: withdrawalRouteOf(chosen) }) };
    }
    this.assertWalletConnectionConfigured(intent, caller);
    const desk = newOrdersOf(intent).length > 0 ? (this.deps.leaderParts?.of(ownerAddress) ?? null) : null;

    const parallelAdmission = intent.kind !== 'withdraw' && intent.kind !== 'usd_send';
    let sessionCheck: Promise<void> | null = null;
    let walletCheck: Promise<void> | null = null;
    let existingRead: Promise<StoredVenueAction | null> | null = null;
    let identityCheck: Promise<IdentityOrderGates | null> | null = null;

    if (!parallelAdmission) {
      if (req.signer.role === 'agent') await this.assertSessionKeyOfThisSignIn(principal, req.signer.address);
      await this.assertWalletConnectionLive({ userId: principal.userId, owner: ownerAddress, intent, signer: req.signer, caller });
      if (intent.kind === 'usd_send') intent = { ...intent, destination: await this.ownPqAccount(ownerAddress, intent.destination) };
      // Before their confirmation is used up. What was signed before may be on its way, and only its own answer says what became of it.
      if (movesMoneyAway(intent) && !(await this.deps.store.find(principal.userId, key))?.signature)
        await this.assertIdentityAdmits(principal.userId, { intent });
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
            owner: ownerAddress,
            subAccount: req.subAccount ?? '',
            asset: intent.asset,
            amount: formatAmount(intent.amount),
            destination: (intent.destination ?? '').toLowerCase(),
          },
          requestId,
        });
      }
    } else {
      sessionCheck = req.signer.role === 'agent' ? this.assertSessionKeyOfThisSignIn(principal, req.signer.address) : null;
      walletCheck = this.assertWalletConnectionLive({ userId: principal.userId, owner: ownerAddress, intent, signer: req.signer, caller });
      existingRead = this.deps.store.find(principal.userId, key);
      // Whether a stop goes on in a freeze is only known with its account, so that is asked below.
      identityCheck = addsExposure(intent) && !caller.inFreeze ? this.assertIdentityAdmits(principal.userId, { intent }) : null;
      sessionCheck?.catch(() => undefined);
      walletCheck.catch(() => undefined);
      existingRead.catch(() => undefined);
      identityCheck?.catch(() => undefined);
    }

    let venue: ConnectedUserVenue;
    try {
      venue = await this.venue();
    } catch (venueErr) {
      if (sessionCheck || walletCheck) await checkAll([sessionCheck ?? Promise.resolve(), walletCheck ?? Promise.resolve()]);
      throw venueErr;
    }
    assertAccountsBeside(venue, intent, this.deps.strategyRuns === true);
    const account: UserVenueAccount = { venueId: venue.venue.id, owner: ownerAddress, subAccount: req.subAccount ?? null };
    const signer: VenueSigner = { role: req.signer.role, address: req.signer.address.toLowerCase() };
    if (intent.kind === 'usd_send') intent = { ...intent, asset: withdrawalAssetOf(venue.venue, intent.asset) };

    const feeAndEligible = parallelAdmission ? this.prepareFeesAndEligibility(principal, venue, intent) : null;
    const triggerCheck = parallelAdmission ? eachOrder(intent, (order) => this.assertTriggerEntry(venue, order, req.slippageBps)) : null;
    const admitPlaceCheck = parallelAdmission ? eachOrder(intent, (order) => this.admitPlace(venue.venue.id, order)) : null;
    const riskPrefetch = parallelAdmission ? this.prefetchRiskGuards({ principal, venue, account, intent, caller }) : null;
    feeAndEligible?.catch(() => undefined);
    triggerCheck?.catch(() => undefined);
    admitPlaceCheck?.catch(() => undefined);
    riskPrefetch?.catch(() => undefined);

    if (sessionCheck || walletCheck) await checkAll([sessionCheck ?? Promise.resolve(), walletCheck ?? Promise.resolve()]);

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
    let finalIntent: VenueIntent = feeAndEligible ? await feeAndEligible : await this.prepareFeesAndEligibility(principal, venue, intent);
    const feeBases = builderFeeBasesOf(finalIntent);

    const confirmed = (order: VenueIntent): Confirmed | null =>
      guard && order.kind === 'place_order'
        ? { guard, venue, userId: principal.userId, account, order, acceptedRiskTier: req.acceptedRiskTier ?? null }
        : null;
    // A second approval may reduce the same weekly withdrawal. Reserve the next immutable
    // attempt only after the original is conclusively withdrawn under the submit claim, or the exchange turned the signed one down for good.
    if (finalIntent.kind === 'withdraw' && venue.venue.id === PRACTICE_VENUE_ID && key.startsWith('pay-yourself:rule:')) {
      const next = finalIntent;
      key = await this.retryOrderKey(principal, key, async (row) => {
        const before = row.prepared;
        const same = sameJson(before.account, account) && sameJson(before.signer, signer) && sameJson(before.intent, next);
        const became = row.signature && !same ? await paydayAttempt(row, venue) : null;
        if (before.intent.kind === 'withdraw' && (became === 'done' || became === 'on_its_way')) {
          const paid = `${formatAmount(before.intent.amount)} ${before.intent.asset}`;
          throw became === 'done'
            ? new UserVenueDoorError(
                `this week’s ${paid} already left trading, so nothing more was sent`,
                'trade.venue_withdrawal_already_paid',
                409,
              )
            : new UserVenueDoorError(
                `this week’s ${paid} is already on its way, so nothing more was sent`,
                'trade.venue_withdrawal_on_its_way',
                409,
              );
        }
        if (
          before.intent.kind !== 'withdraw' ||
          signer.role !== 'owner' ||
          next.amount > before.intent.amount ||
          !sameJson(before.account, account) ||
          !sameJson(before.signer, signer) ||
          !sameJson({ ...before.intent, amount: next.amount }, next)
        )
          return false;
        if (row.signature) {
          if ((became ?? (await paydayAttempt(row, venue))) !== 'refused') return false;
          await this.assertWithdrawalRouteStands(venue, account, next);
          return true;
        }
        if (next.amount === before.intent.amount && !withdrawnOutcome(row)) return false;
        await this.assertWithdrawalRouteStands(venue, account, next);
        const result = await this.withdrawUnsent(principal, row.businessKey);
        return result === 'withdrawn' || result === 'refused';
      });
    }
    const existing = existingRead ? await existingRead : await this.deps.store.find(principal.userId, key);
    // Keep a retry on exactly the terms originally signed, even across a practice venue upgrade.
    if (finalIntent.kind === 'place_orders') {
      const group = entryWithExitsOf(finalIntent.orders);
      const protect = existing
        ? existing.prepared.intent.kind === 'place_orders' && existing.prepared.intent.protectEachFill
        : venue.venue.practice && venue.venue.protectsEachFill && group && group.entry.timeInForce !== 'IOC';
      if (protect) finalIntent = { ...finalIntent, protectEachFill: true };
    }
    // Without an answer only a key of this sign-in goes on, and only where less stop isn't asked for.
    const unread = signer.role === 'owner' || req.removesStop === true || isApiKeyPrincipal(principal);
    const allStay = !existing?.signature && (await this.exitsStay(principal.userId, finalIntent, { caller, unread }));
    if (!existing?.signature && (allStay || (req.removesStop !== true && !opts.agentAccount && !isApiKeyPrincipal(principal))))
      await this.assertStopKept(venue, account, {
        userId: principal.userId,
        intent: finalIntent,
        replacedBy: typeof req.replacedBy === 'string' ? req.replacedBy.toLowerCase() : null,
        allStay,
      });
    if (finalIntent.kind === 'schedule_cancel')
      finalIntent = this.scheduleCancelIntent(venue, finalIntent, existing?.prepared.intent ?? null);
    if (!existing?.signature) await this.assertKeyKeepsStops(principal, venue, { account, intent: finalIntent });
    if (existing) {
      if (existing.signature === null)
        await (identityCheck ?? this.assertIdentityAdmits(principal.userId, { intent: finalIntent, account }, caller));
      finalIntent = await this.storedFees(principal, existing, finalIntent);
      const again = this.reuse(existing, account, signer, finalIntent);
      if (existing.signature !== null) return again;
      const { warnings: warned } = await this.dailyLossAdmits({
        principal,
        venue,
        account,
        intent: finalIntent,
        caller: opts,
        prefetched: riskPrefetch ? await riskPrefetch : undefined,
      });
      if (existing.lastOutcome?.definite !== true) {
        await this.holdMarkets(venue, existing, caller);
        await this.assertConfirmed(confirmed(finalIntent), key);
      }
      return warned.length > 0 ? { ...again, warnings: warned } : again;
    }
    if (finalIntent.kind === 'sub_account_transfer' && (key.startsWith(OWN_MOVE_PREFIX) || key.startsWith(LIVE_FUND_KEY_PREFIX))) {
      await this.assertOwnSubAccount(principal, venue, account, finalIntent.subAccount);
    }
    if (finalIntent.kind === 'move_position') await this.assertOwnSubAccount(principal, venue, account, finalIntent.subAccount);
    if (finalIntent.kind === 'amend_order' || finalIntent.kind === 'replace_order') {
      await this.assertNoRaise(venue, account, finalIntent);
      await this.assertHoldsNoExits(venue, account, { userId: principal.userId, changed: finalIntent.venueClientOrderId });
    }
    if (finalIntent.kind === 'place_orders') await this.assertExitsOfEntry(venue, account, entryWithExitsOf(finalIntent.orders));
    await this.assertOneWholeClose(venue, account, {
      intent: finalIntent,
      replacesClose: finalIntent.kind === 'place_order' ? [opts.replacesClose ?? []].flat() : [],
    });
    let identityGates: Awaited<ReturnType<UserVenueDoor['assertIdentityAdmits']>> = null;
    await checkAll([
      triggerCheck ?? eachOrder(finalIntent, (order) => this.assertTriggerEntry(venue, order, req.slippageBps)),
      (identityCheck ?? this.assertIdentityAdmits(principal.userId, { intent: finalIntent, account }, caller)).then((gates) => {
        identityGates = gates;
      }),
      admitPlaceCheck ?? eachOrder(finalIntent, (order) => this.admitPlace(venue.venue.id, order)),
    ]);
    const { warnings } = await this.dailyLossAdmits({
      principal,
      venue,
      account,
      intent: finalIntent,
      caller: opts,
      prefetched: riskPrefetch ? await riskPrefetch : undefined,
    });

    await this.holdMarkets(venue, { userId: principal.userId, businessKey: key, prepared: { account, intent: finalIntent } }, caller);
    let prepared: PreparedVenueAction;
    let stored: StoredVenueAction;
    try {
      let landBy: Date | undefined;
      await checkAll([
        opts.ownWorstPrice
          ? Promise.resolve()
          : eachOrder(finalIntent, (order) => this.assertMarketProtection(venue, order, req.slippageBps)),
        caller.protectionEngine ? Promise.resolve() : eachOrder(finalIntent, (order) => this.assertWithinReach(venue, order)),
        this.assertWithdrawalRouteStands(venue, account, finalIntent),
        this.landBy(venue, { principal, intent: finalIntent, signer, caller, deadlineAt }).then((by) => {
          landBy = by;
        }),
      ]);
      finalIntent = await eachFee(
        finalIntent,
        async (order) =>
          (await this.withFeeDiscount(principal, order, order.clientOrderKey, 'take', identityGates?.rankFeeDiscountBps)).intent,
        true,
      );
      // A program with a key of theirs can't be asked anything either.
      const byItself = tradesByItself(principal, caller) || isApiKeyPrincipal(principal);
      finalIntent = await this.withinAgreed(venue, account, { intent: finalIntent, byItself });
      const forLeader = await this.forTheLeader(venue, finalIntent, desk);
      finalIntent = forLeader.intent;
      await this.assertConfirmed(confirmed(finalIntent), key);
      if (reviewedAt) {
        const mine = { businessKey: key, prepared: { intent: finalIntent, account, venueId: venue.venue.id } };
        assertNotSentAlready(mine, await this.deps.store.signedSince(principal.userId, reviewedAt));
        await this.assertLastOneShows(venue, principal.userId, mine);
      }
      prepared = await venue.prepare(account, signer, finalIntent, landBy);
      // Behind it, because only what will be signed can show that this is a way out. Nothing is kept or shown before it is allowed.
      if (signer.role === 'owner') await this.deps.paidSignatures?.spend(principal, signer.address, { key, typedData: prepared.typedData });
      stored = await this.deps.store.insertOnce(principal.userId, key, prepared, this.deps.now(), {
        builderFeeBases: feeBases,
        guard,
        reviewedAt,
        leaderPart: forLeader.leaderPart,
      });
    } catch (error) {
      await this.abandon(principal, key);
      throw saidOnce(error);
    }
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

  private async reviewed<T>(check: () => Promise<T> | T): Promise<T> {
    try {
      return await check();
    } catch (error) {
      if (error instanceof ReviewRefused) throw new UserVenueDoorError(error.message, error.code, error.status);
      throw error;
    }
  }

  private get guards(): ActionGuards {
    if (!this.deps.guards) throw new ReviewRefused('trade.venue_review_off', 'orders cannot be reviewed on this deployment yet');
    return this.deps.guards;
  }

  private async positionsOf(userId: string, venue: UserVenue, account: UserVenueAccount) {
    return this.guards.positions(userId, account, await venue.positions(account));
  }

  async positionRefs(principal: Principal, owner: string) {
    return this.reviewed(async () => {
      const held = await this.positionsOf(principal.userId, await this.venue(), await this.account(owner));
      return { account: held.account, asOf: held.read.asOf, positions: positionRefs(held) };
    });
  }

  async review(principal: Principal, asked: { owner: string; target: Ref; order: PlaceUserOrderIntent }): Promise<ReviewedAction> {
    return this.reviewed(async () => {
      const at = this.deps.now();
      const venue = await this.venue();
      const account = await this.account(asked.owner);
      const target = reviewTarget(asked.target);
      if (target.venue !== venue.venue.id || (await this.marketKind(venue, asked.order.symbol)) !== 'perpetual')
        throw new ReviewRefused('trade.venue_review_invalid', `only a perpetual order on ${venue.venue.displayName} is reviewed here`);
      const positions = await this.positionsOf(principal.userId, venue, account);
      if (target.kind === 'position' && target.account !== positions.account)
        throw new ReviewRefused('trade.venue_review_invalid', 'this position is on another account');
      const now = targetNow(target, positions);
      if (now === null) throw new ReviewRefused('trade.venue_target_gone', 'this position is closed');
      const order = reviewedOrder(asked.order, target, now);
      const preview = await this.preview(principal, asked.owner, order);
      if (preview.value.refusal) throw new VenueRefusalError(preview.value.refusal);
      const price = await this.bestPrice(venue, order);
      const maxFee = highestFee({
        order,
        rates: preview.value.rates ?? UNKNOWN_RATES,
        builderFeeBps: preview.value.builderFeeBps ?? ZERO,
        highestPrice: highestPrice(order, price.best),
      });
      const held = now.held[0];
      const before = held ? { side: held.side, size: held.size } : null;
      return {
        order,
        guard: guardOf({ account: positions.account, target: asked.target, version: now.version, order, maxFee, at }),
        preview,
        price,
        position: { before, after: heldAfter(order, before) },
        pending: await this.pendingOn(venue, { userId: principal.userId, account, order }),
      };
    });
  }

  private async bestPrice(venue: UserVenue, order: PlaceUserOrderIntent): Promise<ReviewedAction['price']> {
    const read = venue.bestPrices ? await venue.bestPrices(order.symbol) : null;
    return { best: (order.side === 'buy' ? read?.value.ask : read?.value.bid) ?? null, asOf: read?.asOf ?? this.deps.now() };
  }

  private async pendingOn(
    venue: UserVenue,
    { userId, account, order }: { userId: string; account: UserVenueAccount; order: PlaceUserOrderIntent },
  ): Promise<PendingAction | null> {
    const key = order.clientOrderKey;
    const claim = await this.marketClaim(venue, { userId, businessKey: key, prepared: { account, intent: order } }, undefined);
    if (!claim) return null;
    const at = this.deps.now();
    const thisDraft = (h: MarketHolder) =>
      h.until !== null && (h.until <= at || h.businessKey === key || h.businessKey.startsWith(`${key}${ORDER_RETRY_INFIX}`));
    const live: MarketHolder[] = [];
    for (const holder of await this.deps.store.marketHolders(claim.holds.map((h) => h.market))) {
      if (!thisDraft(holder) && !(await this.settled(holder))) live.push(holder);
    }
    if (live.length === 0) return null;
    const blocker = blockingHolder(await this.pastOthers(venue, account, claim), live, at);
    const holder = blocker ?? live[0];
    const row = holder && (await this.deps.store.find(holder.userId, holder.businessKey));
    if (!holder || !row) return null;
    const { intent } = row.prepared;
    const placed = intent.kind === 'place_order' ? intent : null;
    const resolves = row.signature ? lapsesAt(row.prepared) : holder.until?.getTime();
    return {
      side: placed?.side ?? null,
      size: placed?.amount ?? null,
      startedAt: row.createdAt,
      resolvesBy: resolves === undefined ? null : new Date(resolves),
      blocks: blocker !== null,
    };
  }

  private async reviewedOrderKey(principal: Principal, base: string, guard: Guard): Promise<string> {
    const { key, row: earlier } = await this.retryOrderSlot(principal, base, refusedOrder);
    if (!earlier || earlier.signature !== null || sameGuard(earlier.guard ?? null, guard)) return key;
    if ((await this.withdrawUnsent(principal, key)) === 'busy') {
      throw new UserVenueDoorError(
        `another request with the key ${key} is being sent to the venue now; retry once it has answered`,
        'idempotency.in_progress',
        409,
      );
    }
    return this.retryOrderKey(principal, base, refusedOrder);
  }

  private async assertStands(guard: Guard, venue: UserVenue, of: { userId: string; account: UserVenueAccount }): Promise<TargetNow> {
    assertFresh(guard, this.deps.now());
    return assertUnchanged(guard, targetNow(reviewTarget(guard.target.ref), await this.positionsOf(of.userId, venue, of.account)));
  }

  private async assertConfirmed(confirmed: Confirmed | null, businessKey: string): Promise<void> {
    if (!confirmed) return;
    const { guard, venue, userId, account, order, acceptedRiskTier } = confirmed;
    try {
      await this.reviewed(async () => {
        assertGuardsOrder(guard, this.guards.accountRef(userId, account), order);
        const now = await this.assertStands(guard, venue, { userId, account });
        if (reviewedOrder(order, reviewTarget(guard.target.ref), now).amount !== order.amount)
          throw new ReviewRefused('trade.venue_review_invalid', 'a close is never larger than its position');
        const [preview, price] = await Promise.all([venue.preview(account, order), this.bestPrice(venue, order)]);
        const top = order.side === 'sell' && price.best !== null && price.best > order.price ? price.best : order.price;
        assertFee(guard, {
          order,
          rates: preview.value.rates ?? UNKNOWN_RATES,
          builderFeeBps: order.builderFee?.feeBps ?? ZERO,
          highestPrice: top,
        });
        assertRiskTier(preview.value, acceptedRiskTier);
      });
    } catch (error) {
      await this.deps.store.abandonMarkets({ userId, businessKey });
      throw error;
    }
  }

  private async assertStandsBeforeSending(
    row: StoredVenueAction,
    claim?: { readonly until: Date; cleared: boolean },
  ): Promise<VenueSubmitOutcome | null> {
    const { guard } = row;
    if (!guard) return null;
    try {
      await this.reviewed(async () => this.assertStands(guard, await this.venue(), { userId: row.userId, account: row.prepared.account }));
      return null;
    } catch (error) {
      const recorded = await this.refuseUnsent(
        row,
        error instanceof UserVenueDoorError ? error.message : 'it could not be checked again: nothing was sent',
        claim?.until,
      );
      if (claim && recorded.claimCleared === true) claim.cleared = true;
      if (!recorded.recorded) return recorded.outcome;
      throw markedBeforeSending(error);
    }
  }

  private async stillStands(row: StoredVenueAction): Promise<boolean> {
    const { guard } = row;
    if (!guard) return true;
    try {
      await this.assertStands(guard, await this.venue(), { userId: row.userId, account: row.prepared.account });
      return true;
    } catch (error) {
      if (error instanceof ReviewRefused || error instanceof VenueRefusalError) return false;
      throw error;
    }
  }

  /**
   * The exchange can take an order and show it only later. Until it does, another device of the same person sees no trade and asks for it again, so the
   * same order waits for the first one to show. Everything else goes out: another order, a close, a stop.
   */
  private async assertLastOneShows(venue: UserVenue, userId: string, mine: Parameters<typeof assertNotSentAlready>[0]): Promise<void> {
    const last = lastAlike(mine, await this.deps.store.signedSince(userId, new Date(this.deps.now().getTime() - SHOWS_WITHIN_MS)));
    if (!last) return;
    const { account, venueId } = last.row.prepared;
    const shown = await venue.orderByClientId(account, venueClientOrderId(venueId, last.order.clientOrderKey)).catch(() => null);
    if (!shown?.value) throw new SameOrderUnseen(last.row.businessKey);
  }

  private async marketClaim(venue: UserVenue, action: ClaimedAction, caller: DoorCaller | undefined): Promise<MarketClaim | null> {
    const { userId, businessKey, prepared } = action;
    const { account, intent } = prepared;
    const symbols = claimedSymbols(intent);
    const kinds = await Promise.all(symbols.map((symbol) => this.marketKind(venue, symbol)));
    const perpetuals = new Set(symbols.filter((_, i) => kinds[i] === 'perpetual'));
    const holds = marketHolds({ account, intent, perpetuals, exitOf: caller?.protectionEngine ? businessKey : null });
    return holds.length > 0 ? { userId, businessKey, holds } : null;
  }

  private async pastOthers(venue: UserVenue, account: UserVenueAccount, claim: MarketClaim): Promise<MarketClaim> {
    if (venue.venue.reduceOnly === undefined || !mayBeFullClose(claim)) return claim;
    const positions = await venue.positions(account).catch(() => null);
    return positions ? fullClosesPass(claim, account, positions.value) : claim;
  }

  private async holdMarkets(venue: UserVenue, action: ClaimedAction, caller: DoorCaller): Promise<void> {
    const claim = await this.marketClaim(venue, action, caller);
    if (!claim) return;
    const at = this.deps.now();
    const until = new Date(at.getTime() + UNSIGNED_HOLD_MS);
    await this.onMarkets({ venue, account: action.prepared.account, claim }, (held) => this.deps.store.claimMarkets(held, at, until));
  }

  private async onMarkets<T>(
    of: { readonly venue: UserVenue; readonly account: UserVenueAccount; readonly claim: MarketClaim },
    take: (claim: MarketClaim) => Promise<T>,
  ): Promise<T> {
    const settled = new Set<string>();
    let claim = of.claim;
    let asked = false;
    for (;;) {
      try {
        return await take(claim);
      } catch (error) {
        if (!(error instanceof MarketHeld)) throw error;
        if (!asked) {
          asked = true;
          claim = await this.pastOthers(of.venue, of.account, of.claim);
          if (claim !== of.claim) continue;
        }
        const { holder } = error;
        const id = `${holder.userId} ${holder.businessKey}`;
        if (settled.has(id) || !(await this.settled(holder))) {
          throw new UserVenueDoorError(
            `another order on ${holder.market.split('|').at(-1)} is still waiting for its answer, so a second one could land on top of it. Nothing was sent`,
            'trade.venue_market_busy',
            409,
          );
        }
        settled.add(id);
      }
    }
  }

  private async settled(holder: MarketHolder): Promise<boolean> {
    const row = await this.deps.store.find(holder.userId, holder.businessKey);
    if (!row?.signature) return false;
    if (row.lastOutcome?.definite !== true && !(await this.answered(row))) return false;
    await this.deps.store.releaseMarkets(holder);
    return true;
  }

  private async answered(row: StoredVenueAction): Promise<boolean> {
    if (await this.neverLeft(row)) return true;
    if (row.prepared.intent.kind === 'place_order') {
      const { state } = await this.orderState(row.userId, row);
      return state === 'accepted' || state === 'refused';
    }
    const asked = this.deps.now();
    const over = await this.cannotLand(row.prepared, asked);
    if (over) return true;
    return (await this.actionStands(row.prepared, false)) === true;
  }

  private async landBy(
    venue: UserVenue,
    of: {
      readonly principal: Principal;
      readonly intent: VenueIntent;
      readonly signer: VenueSigner;
      readonly caller: DoorCaller;
      readonly deadlineAt: number | null;
    },
  ): Promise<Date | undefined> {
    const { principal, intent, signer, caller, deadlineAt } = of;
    if (!venue.venue.signsExpiry || caller.protectionEngine) return undefined;
    if (SHORT_INTENTS.has(intent.kind)) {
      // Our engines send the same signed bytes again until they are answered, so theirs keep the venue's full window.
      if (!personPresses(caller) || !(await this.signedByThePerson(principal, { signer }))) return undefined;
      return new Date(Math.min(this.deps.now().getTime() + SHORT_LANDS_WITHIN_MS[signer.role], deadlineAt ?? Number.POSITIVE_INFINITY));
    }
    if (!ORDER_INTENTS.has(intent.kind)) return undefined;
    const symbols = intent.kind === 'place_orders' ? intent.orders.map((o) => o.symbol) : 'symbol' in intent ? [intent.symbol] : [];
    const kinds = await Promise.all([...new Set(symbols)].map((symbol) => this.marketKind(venue, symbol)));
    const ours = kinds.includes('perpetual') ? this.deps.now().getTime() + LANDS_WITHIN_MS[signer.role] : null;
    const at = ours !== null && deadlineAt !== null ? Math.min(ours, deadlineAt) : (ours ?? deadlineAt);
    return at === null ? undefined : new Date(at);
  }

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

  private async prefetchRiskGuards(check: {
    readonly principal: Principal;
    readonly venue: UserVenue;
    readonly account: UserVenueAccount;
    readonly intent: VenueIntent;
    readonly caller: DoorCaller | undefined;
  }): Promise<PrefetchedRiskRecords | null | undefined> {
    const { principal, venue, account, intent, caller } = check;
    if (caller?.agentAccount) return null;
    if (!this.deps.dailyLoss && !this.deps.coolDown && !this.deps.tradeLimit) return null;
    const orders =
      intent.kind === 'place_order'
        ? [intent]
        : intent.kind === 'replace_order'
          ? [intent.order]
          : intent.kind === 'place_orders'
            ? intent.orders
            : [];
    const nonReduce = orders.filter((o) => !o.reduceOnly);
    if (nonReduce.length === 0) return null;
    let opens = false;
    for (const o of nonReduce) {
      if (o.side === 'buy') {
        opens = true;
        break;
      }
      try {
        if ((await this.marketKind(venue, o.symbol)) !== 'spot') {
          opens = true;
          break;
        }
      } catch {
        return undefined;
      }
    }
    if (!opens) return null;
    const key = { userId: principal.userId, venueId: venue.venue.id, owner: account.owner };
    const readsTradeLimit = intent.kind !== 'replace_order';
    const [dailyRes, coolRes, tradeRes] = await Promise.allSettled([
      this.deps.dailyLoss?.read ? this.deps.dailyLoss.read(key) : Promise.resolve(undefined),
      this.deps.coolDown?.read ? this.deps.coolDown.read(key) : Promise.resolve(undefined),
      readsTradeLimit && this.deps.tradeLimit?.read ? this.deps.tradeLimit.read(key) : Promise.resolve(undefined),
    ]);
    return {
      dailyLoss: dailyRes.status === 'fulfilled' ? dailyRes.value : undefined,
      coolDown: coolRes.status === 'fulfilled' ? coolRes.value : undefined,
      tradeLimit: tradeRes.status === 'fulfilled' ? tradeRes.value : undefined,
    };
  }

  private async dailyLossAdmits(check: {
    readonly principal: Principal;
    readonly venue: UserVenue;
    readonly account: UserVenueAccount;
    readonly intent: VenueIntent;
    readonly caller: DoorCaller | undefined;
    readonly prefetched?: PrefetchedRiskRecords | null | undefined;
  }): Promise<RiskAdmitted> {
    const { principal, venue, account, intent, caller } = check;
    if (caller?.agentAccount) {
      // An assistant and an own agent trade on accounts of their own. Where a day counts for the whole person, it counts for them too.
      const { dailyLoss, strategyRuns } = this.deps;
      if (!strategyRuns || !dailyLoss) return new RiskAdmitted([]);
      const kindOf = (symbol: string) => this.marketKind(venue, symbol);
      return new RiskAdmitted(await dailyLoss.admit({ principal, venue, account, intent, kindOf }));
    }
    const prefetched = check.prefetched !== undefined ? check.prefetched : await this.prefetchRiskGuards(check);
    if (prefetched === null) return new RiskAdmitted([]);
    const ask = { principal, venue, account, intent, kindOf: (symbol: string) => this.marketKind(venue, symbol) };
    const daily =
      this.deps.dailyLoss && prefetched?.dailyLoss !== null
        ? await this.deps.dailyLoss.admit({ ...ask, prefetched: prefetched?.dailyLoss })
        : [];
    const cooling =
      this.deps.coolDown && prefetched?.coolDown !== null
        ? await this.deps.coolDown.admit({ ...ask, prefetched: prefetched?.coolDown })
        : [];
    const trades =
      this.deps.tradeLimit && prefetched?.tradeLimit !== null
        ? await this.deps.tradeLimit.admit({ ...ask, prefetched: prefetched?.tradeLimit })
        : [];
    return new RiskAdmitted([...daily, ...cooling, ...trades]);
  }

  /** What `prepare` asks of the person before a new order: whether their account is open, and their own rules. For a step that has to come before it. */
  async assertAdmitsNew(
    principal: Principal,
    { owner, intent }: { readonly owner: string; readonly intent: VenueIntent },
    caller?: DoorCaller,
  ): Promise<void> {
    const [venue, account] = await Promise.all([this.venue(), this.account(owner)]);
    await this.assertIdentityAdmits(principal.userId, { intent });
    await this.dailyLossAdmits({ principal, venue, account, intent, caller });
  }

  private async storedFees(principal: Principal, row: StoredVenueAction, intent: VenueIntent): Promise<VenueIntent> {
    const bases = row.builderFeeBases ?? null;
    if (!bases) {
      return eachFee(intent, async (order) => (await this.withFeeDiscount(principal, order, order.clientOrderKey, 'read')).intent);
    }
    const storedOrders = new Map<string, PlaceUserOrderIntent>();
    await eachOrder(row.prepared.intent, async (order) => {
      storedOrders.set(order.clientOrderKey, order);
    });
    return eachFee(intent, async (order) => {
      const was = storedOrders.get(order.clientOrderKey);
      const base = bases[order.clientOrderKey];
      if (!order.builderFee || !was || base === undefined) return order;
      const unchanged = order.builderFee.feeBps === base && (!was.builderFee || order.builderFee.builder === was.builderFee.builder);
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

  async stored(principal: Principal, actionKey: string): Promise<StoredVenueAction | null> {
    return this.deps.store.find(principal.userId, actionKey);
  }

  /**
   * What became of a move between somebody's accounts that was signed. A second copy only ever hears that it was sent before, so the exchange's own
   * list says it: what stands there was made, and what doesn't when it can't go through any more never will be. The answer is stored, and nothing
   * else frees the account that the move is about (`usesOf`). The permission of a strategy, and the end of one, is asked about in the same way.
   */
  async answerOfMove(principal: Principal, actionKey: string): Promise<'made' | 'refused' | 'open'> {
    const { store, now } = this.deps;
    const row = await store.find(principal.userId, actionKey);
    if (!row?.signature) return 'open';
    const known = row.lastOutcome;
    if (known?.definite) return known.accepted ? 'made' : 'refused';
    if (actionKey.startsWith(CLOSE_PREFIX)) {
      const { state } = await this.orderState(principal.userId, row);
      return state === 'accepted' ? 'made' : state === 'refused' ? 'refused' : 'open';
    }
    const { venueId, account, nonce, intent } = row.prepared;
    if (intent.kind !== 'sub_account_transfer' && intent.kind !== 'approve_agent' && intent.kind !== 'revoke_agent') return 'open';
    const asked = now();
    try {
      const venue = await this.venue();
      if (venueId !== venue.venue.id || !hasSubAccountReads(venue)) return 'open';
      if (intent.kind !== 'sub_account_transfer') {
        const { value: agents, asOf } = await venue.agents(account, true);
        const isListed = agents.some(({ address }) => address.toLowerCase() === intent.agentAddress.toLowerCase());
        if (isListed !== (intent.kind === 'approve_agent'))
          return (await this.lapsedUnanswered(principal.userId, row, asked)) ? 'refused' : 'open';
        const stands = { definite: true, accepted: true, venueRef: null, order: null, asOf } as const;
        await store.recordOutcome(principal.userId, actionKey, stands, asOf);
        return 'made';
      }
      const { value, asOf } = await venue.transfer({ ...account, subAccount: null }, nonce);
      if (value === null) return (await this.lapsedUnanswered(principal.userId, row, asked)) ? 'refused' : 'open';
      const made = { definite: true, accepted: true, venueRef: value.nonce, order: null, asOf } as const;
      await store.recordOutcome(principal.userId, actionKey, made, asOf);
      return 'made';
    } catch (error) {
      if (error instanceof VenueRefusalError) return 'open';
      throw error;
    }
  }

  async abandon(principal: Principal, actionKey: string): Promise<void> {
    await this.deps.store.abandonMarkets({ userId: principal.userId, businessKey: actionKey });
  }

  async withdrawUnsent(principal: Principal, actionKey: string): Promise<'withdrawn' | 'refused' | 'absent' | 'signed' | 'busy'> {
    if (!(await this.deps.store.find(principal.userId, actionKey))) return 'absent';
    const at = this.deps.now();
    const claimUntil = new Date(at.getTime() + SEND_CLAIM_MS);
    if (!(await this.deps.store.claimSend(principal.userId, actionKey, { at, until: claimUntil }))) return 'busy';
    let claimCleared = false;
    try {
      const row = await this.deps.store.find(principal.userId, actionKey);
      if (!row) return 'absent';
      if (row.signature !== null) return 'signed';
      if (row.lastOutcome?.definite === true && !row.lastOutcome.accepted) return 'refused';
      const res = await this.refuseUnsent(row, 'withdrawn before it was signed and sent: nothing reached the venue', claimUntil);
      if (res.claimCleared) claimCleared = true;
      return res.recorded ? 'withdrawn' : 'busy';
    } finally {
      if (!claimCleared) await this.deps.store.releaseSend(principal.userId, actionKey, claimUntil);
    }
  }

  /**
   * Trading stopped between signing and sending. Whoever sends writes that down first (`maySend`), so without that note nothing ever left. It is said
   * under the claim that a send needs: who still has one may be about to send, and who comes back late has none any more and sends nothing.
   * Only of what a person pressed: our engines send the same signed bytes again by themselves. Null: nobody can say that.
   */
  private async neverLeft(row: StoredVenueAction): Promise<(VenueSubmitOutcome & { definite: true; accepted: false }) | null> {
    const { userId, businessKey } = row;
    const { store, cameBackAt } = this.deps;
    if (!row.neverLeft || row.lastOutcome?.definite) return null;
    // A database brought back from its backup may have forgotten the note.
    if (cameBackAt && row.createdAt <= cameBackAt) return null;
    if (!(await this.signedByThePerson({ userId }, row.prepared))) return null;
    const at = this.deps.now();
    const until = new Date(at.getTime() + SEND_CLAIM_MS);
    if (!(await store.claimSend(userId, businessKey, { at, until }))) return null;
    let claimCleared = false;
    try {
      const now = await store.find(userId, businessKey);
      if (!now?.neverLeft || now.lastOutcome?.definite) return null;
      const said = await this.refuseUnsent(now, 'trading stopped before it was sent: nothing reached the venue', until);
      claimCleared = said.claimCleared;
      return said.recorded && said.outcome.definite && !said.outcome.accepted ? said.outcome : null;
    } finally {
      if (!claimCleared) await store.releaseSend(userId, businessKey, until);
    }
  }

  private async refuseUnsent(row: StoredVenueAction, detail: string, releaseClaimUntil?: Date): Promise<RecordedOutcome> {
    const asOf = this.deps.now();
    const refusal: VenueRefusal = { venueId: row.prepared.venueId, code: 'never_sent', detail };
    return this.deps.store.recordOutcome(
      row.userId,
      row.businessKey,
      { definite: true, accepted: false, refusal, asOf },
      asOf,
      releaseClaimUntil,
    );
  }

  async fixedAgentApprovalKey(principal: Principal, agentAddress: string, base: string): Promise<string> {
    const tries = (await this.deps.store.agentApprovals(principal.userId, agentAddress)).filter(
      (row) => approvalBase(row.businessKey) === base,
    );
    const n = (key: string) => (key === base ? 1 : Number(key.slice(base.length + 1)));
    const latest = tries.reduce<StoredVenueAction | null>((a, r) => (a === null || n(r.businessKey) > n(a.businessKey) ? r : a), null);
    if (latest === null) return base;
    return neverApproved(latest) ? `${base}:${n(latest.businessKey) + 1}` : latest.businessKey;
  }

  /**
   * The next press of this leverage change needs a key of its own: this one was refused, or it can't land any more. While it
   * still can, the press sends the same bytes again: a second change beside it could undo a newer one by landing late.
   */
  private async leverageNotTaken(row: StoredVenueAction): Promise<boolean> {
    const at = this.deps.now();
    if (row.signature === null) return neverWent(row, at.getTime());
    if (row.lastOutcome?.definite === true) return !row.lastOutcome.accepted;
    return (await this.neverLeft(row)) !== null || this.cannotLand(row.prepared, at);
  }

  /** Every try of one action, the first one first. */
  private async triesOf(userId: string, base: string): Promise<readonly StoredVenueAction[]> {
    const first = await this.deps.store.find(userId, base);
    if (first === null) return [];
    const later = (await this.deps.store.listByPrefix(userId, `${base}${ORDER_RETRY_INFIX}`))
      .filter((r) => Number.isInteger(tryNumber(r.businessKey, base)))
      .sort((a, b) => tryNumber(a.businessKey, base) - tryNumber(b.businessKey, base));
    return [first, ...later];
  }

  private async retryOrderSlot(
    principal: Principal,
    base: string,
    next: (latest: StoredVenueAction) => boolean | Promise<boolean>,
  ): Promise<{ readonly key: string; readonly row: StoredVenueAction | null }> {
    const latest = (await this.triesOf(principal.userId, base)).at(-1);
    if (!latest) return { key: base, row: null };
    return (await next(latest))
      ? { key: `${base}${ORDER_RETRY_INFIX}${tryNumber(latest.businessKey, base) + 1}`, row: null }
      : { key: latest.businessKey, row: latest };
  }

  /** What became of an order is what became of its last signed try. A try before it was refused, or there would be no later one. */
  private async lastSignedTry(row: StoredVenueAction): Promise<StoredVenueAction> {
    const [base = row.businessKey] = row.businessKey.split(ORDER_RETRY_INFIX);
    if (row.prepared.intent.kind !== 'place_order' || !refusedOrder(row)) return row;
    return (await this.triesOf(row.userId, base)).findLast((one) => one.signature !== null) ?? row;
  }

  /** The key of the try that this signature was made for. One that fits none is judged by the newest. */
  async keyOfSignedTry(principal: Principal, base: string, digest: string | undefined): Promise<string> {
    const tries = await this.triesOf(principal.userId, base);
    return (tries.find((one) => one.prepared.digest === digest) ?? tries.at(-1))?.businessKey ?? base;
  }

  private async retryOrderKey(
    principal: Principal,
    base: string,
    next: (latest: StoredVenueAction) => boolean | Promise<boolean>,
  ): Promise<string> {
    return (await this.retryOrderSlot(principal, base, next)).key;
  }

  async storedByPrefix(principal: Principal, prefix: string): Promise<readonly StoredVenueAction[]> {
    return this.deps.store.listByPrefix(principal.userId, prefix);
  }

  /** The cancels signed for one account in one market since then, whoever pressed them, also those whose answer was lost. */
  async signedCancels(ask: {
    readonly userId: string;
    readonly account: UserVenueAccount;
    readonly symbol: string;
    readonly since: Date;
  }): Promise<readonly StoredVenueAction[]> {
    return this.deps.store.signedInMarket({ ...ask, until: null, kinds: ['cancel_order', 'cancel_orders'], limit: SIGNED_CANCELS_READ });
  }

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

  /** Signed by the person's own wallet or trading session. Our engines sign with keys of their own. */
  private async signedByThePerson(principal: Pick<Principal, 'userId'>, { signer }: Pick<PreparedVenueAction, 'signer'>): Promise<boolean> {
    if (signer.role === 'owner') return true;
    const address = signer.address.toLowerCase();
    const cacheKey = `${principal.userId}\0${address}`;
    const cached = this.sessionSignIns.get(cacheKey);
    if (cached) {
      this.keepSessionSignIns(cacheKey, cached);
      return true;
    }
    const approvals = await this.deps.store.agentApprovals(principal.userId, address);
    const sessionRows = approvals.filter((row) => row.businessKey.startsWith(SESSION_KEY_PREFIX));
    const fams = new Set(
      sessionRows.map((row) => /:([A-Za-z0-9_-]+)\.\d+$/.exec(row.businessKey)?.[1]).filter((s): s is string => s !== undefined),
    );
    if (fams.size > 0) this.keepSessionSignIns(cacheKey, fams);
    return sessionRows.length > 0;
  }

  /**
   * What became of an action whose answer never came back. One that was never sent is withdrawn first, under the same claim
   * as sending, so the answer `never_sent` stays true: a submit that arrives later finds it withdrawn. `ofFormerVenue`: it was
   * signed for a venue that is no longer connected here, so only what our own books say of it counts, and this venue isn't asked.
   */
  async settleUnanswered(principal: Principal, actionKey: string, ofFormerVenue = false): Promise<VenueActionSettled> {
    // Devices keep the bank's weekly reference even when a smaller review replaces an unsigned one.
    const base = (actionKey ?? '').trim();
    const key = WEEKLY_PAYMENT.test(base) ? await this.retryOrderKey(principal, base, () => false) : base;
    const row = key ? await this.deps.store.find(principal.userId, key) : null;
    if (!row || !(await this.signedByThePerson(principal, row.prepared)))
      throw new UserVenueDoorError(`no action of yours under ${JSON.stringify(key)}`, 'trade.venue_action_unknown', 404);
    const unsent = await this.withdrawUnsent(principal, key);
    if (unsent === 'withdrawn' || unsent === 'refused') return { state: 'never_sent', detail: null };
    if (unsent !== 'signed') return { state: 'waiting', detail: null };
    const signed = await this.lastSignedTry((await this.deps.store.find(principal.userId, key)) ?? row);
    const known = signed.lastOutcome;
    if (known?.definite ? !known.accepted && known.refusal.code === 'never_sent' : await this.neverLeft(signed))
      return { state: 'never_sent', detail: null };
    if (row.prepared.intent.kind === 'place_order' && !ofFormerVenue) {
      const { state, refusal } = await this.orderByKey(principal, key);
      if (state === 'refused') return refusal?.code === 'nonce_rejected' ? LAPSED : { state, detail: refusal?.detail ?? null };
      return { state: state === 'accepted' ? state : 'waiting', detail: null };
    }
    if (signed.prepared.intent.kind === 'withdraw' && !ofFormerVenue) {
      const late = await this.cannotLand(signed.prepared, this.deps.now());
      const book = await this.withdrawalBook(signed.prepared);
      const became = this.withdrawalAnswer(signed.lastOutcome, book);
      if (became?.definite) {
        await this.keepPaid(signed, became);
        return became.accepted ? { state: 'accepted', detail: null } : { state: 'refused', detail: became.refusal.detail };
      }
      return late && book !== 'unread' ? LAPSED : { state: 'waiting', detail: null };
    }
    const last = signed.lastOutcome;
    if (last?.definite) {
      const said = last.accepted ? saidOfOrders(signed.prepared.intent, last) : last;
      return said.accepted ? { state: 'accepted', detail: null } : { state: 'refused', detail: said.refusal.detail };
    }
    if (ofFormerVenue) return { state: 'elsewhere', detail: null };
    // Asked for the time first: an order that isn't there after its deadline can't arrive any more.
    const over = await this.cannotLand(signed.prepared, this.deps.now());
    const stands = await this.actionStands(signed.prepared, over);
    if (stands) return { state: 'accepted', detail: null };
    return over && stands !== null ? LAPSED : { state: 'waiting', detail: null };
  }

  /**
   * The person gave this action up, so its market is free at once. Only one that was never signed can give it back: after that
   * the exchange may have it, and only its answer frees the market. Signing one later takes the market again, or is refused.
   */
  async releaseUnsent(principal: Principal, actionKey: string): Promise<VenueActionReleased> {
    const key = (actionKey ?? '').trim();
    const find = () => (key ? this.deps.store.find(principal.userId, key) : null);
    const wait = this.deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    let row = await find();
    for (let look = 1; !row && look < RELEASE_LOOKS; look++) {
      await wait(RELEASE_LOOK_MS);
      row = await find();
    }
    if (!row || !(await this.signedByThePerson(principal, row.prepared)))
      throw new UserVenueDoorError(`no action of yours under ${JSON.stringify(key)}`, 'trade.venue_action_unknown', 404);
    await this.abandon(principal, key);
    return { state: (await find())?.signature ? 'sent' : 'free' };
  }

  /**
   * The exchange's own book of a signed withdrawal, as an answer: it went, or its money came back. `absent`: nothing of it is there.
   * `unread`: nobody can say now. `untold`: this exchange keeps no such book, or it isn't the one that this was signed for.
   */
  private async withdrawalBook(prepared: PreparedVenueAction): Promise<WithdrawalBook> {
    const asOf = this.deps.now();
    try {
      const venue = await this.venue();
      if (venue.venue.id !== prepared.venueId || !venue.withdrawal) return 'untold';
      const stands = await withdrawalStands(prepared, venue);
      if (stands === null) return 'absent';
      if (stands !== 'refused') return { definite: true, accepted: true, venueRef: prepared.nonce, order: null, asOf };
      const detail = 'the exchange did not pay it out and gave the money back';
      return { definite: true, accepted: false, refusal: { venueId: prepared.venueId, code: 'venue_rejected', detail }, asOf };
    } catch (error) {
      if (error instanceof VenueRefusalError && error.refusal.code === 'not_offered') return 'untold';
      return 'unread';
    }
  }

  /**
   * What is believed of a signed withdrawal. A refusal can be about a second copy, sent when the first one had paid long ago, so the book
   * goes before it, and one that can't be held against the book says nothing yet.
   */
  private withdrawalAnswer(said: VenueSubmitOutcome | null, book: WithdrawalBook): VenueSubmitOutcome | null {
    if (typeof book !== 'string') return book;
    return book === 'unread' && said?.definite && !said.accepted ? { definite: false, reason: 'connection_lost' } : said;
  }

  /** The stored answer, as far as it still holds. */
  private async believed(row: StoredVenueAction, said: VenueSubmitOutcome): Promise<Pick<SubmitAnswer, 'outcome' | 'readBack'>> {
    if (row.prepared.intent.kind !== 'withdraw' || row.signature === null) return { outcome: said, readBack: null };
    const outcome = this.withdrawalAnswer(said, await this.withdrawalBook(row.prepared)) ?? said;
    await this.keepPaid(row, outcome);
    return { outcome, readBack: readBackOfOutcome(row.prepared, outcome) };
  }

  /** A withdrawal that stands in the exchange's book is written down as gone, so no list goes on calling it refused. */
  private async keepPaid({ userId, businessKey, lastOutcome }: StoredVenueAction, outcome: VenueSubmitOutcome): Promise<void> {
    if (!outcome.definite || !outcome.accepted || (lastOutcome?.definite && lastOutcome.accepted)) return;
    await this.deps.store.recordOutcome(userId, businessKey, outcome, this.deps.now());
  }

  /** Whether the venue shows the effect of this signed action. Null only when the venue cannot be read (`venue_down`). */
  private async actionStands(prepared: PreparedVenueAction, over: boolean): Promise<boolean | null> {
    const { intent, venueId, account, nonce } = prepared;
    if (intent.kind === 'update_leverage') return over ? this.leverageStands(account, intent) : false;
    try {
      const venue = await this.venue();
      switch (intent.kind) {
        case 'replace_order':
        case 'place_orders': {
          const orders =
            intent.kind === 'replace_order'
              ? [intent.order]
              : (() => {
                  const claimed = claimedOrders(intent);
                  return claimed.length > 0 ? claimed : intent.orders;
                })();
          for (const { clientOrderKey } of orders)
            if ((await venue.orderByClientId(account, venueClientOrderId(venueId, clientOrderKey))).value !== null) return true;
          return false;
        }
        case 'cancel_order': {
          const order = (await venue.orderByClientId(account, venueClientOrderId(venueId, intent.clientOrderKey))).value;
          return order?.status === 'canceled';
        }
        case 'cancel_orders': {
          const orders = await Promise.all(intent.orders.map((o) => venue.orderByClientId(account, o.venueClientOrderId.toLowerCase())));
          const found = orders.map(({ value }) => value).filter((value): value is UserVenueOrder => value !== null);
          if (found.length !== orders.length) return false;
          const isResting = (status: UserVenueOrder['status']) => status === 'open' || status === 'partially_filled';
          if (found.some((o) => isResting(o.status))) return false;
          return found.some((o) => o.status === 'canceled');
        }
        case 'amend_order': {
          const order = (await venue.orderByClientId(account, intent.venueClientOrderId.toLowerCase())).value;
          return (
            order !== null &&
            compare(order.price, intent.price) === 0 &&
            (compare(order.amount, intent.amount) === 0 || compare(order.remaining, intent.amount) === 0)
          );
        }
        case 'move_trigger': {
          const order = (await venue.orderByClientId(account, intent.venueClientOrderId.toLowerCase())).value;
          return (
            order?.trigger != null && compare(order.trigger.price, intent.triggerPrice) === 0 && compare(order.price, intent.price) === 0
          );
        }
        case 'update_isolated_margin': {
          if (!venue.marginChange) return false;
          try {
            return (await venue.marginChange(account, nonce)).value !== null;
          } catch (err) {
            if (err instanceof VenueRefusalError && err.refusal.code === 'not_offered') return false;
            throw err;
          }
        }
        case 'borrow':
        case 'repay': {
          if (!venue.ownMoves) return false;
          const { value: moves } = await venue.ownMoves(account);
          return moves.some((move) => move.with === 'loan' && move.moveId.endsWith(`:${nonce}`));
        }
        default:
          return false;
      }
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'venue_down') return null;
      throw err;
    }
  }

  /** Whether the venue shows the leverage that was asked for, read now and not from what we kept. Null: it can't be asked now. */
  private async leverageStands(account: UserVenueAccount, asked: UpdateLeverageIntent): Promise<boolean | null> {
    try {
      const shown = (await (await this.venue()).leverage(account, asked.symbol, { fresh: true })).value;
      return shown !== null && shown.leverageBps === asked.leverageBps && shown.marginMode === asked.marginMode;
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'venue_down') return null;
      throw err;
    }
  }

  private async assertSessionKeyOfThisSignIn(principal: Principal, signerAddress: string): Promise<void> {
    const address = (signerAddress ?? '').toLowerCase();
    const fam = (principal.fam ?? '').trim();
    const cacheKey = `${principal.userId}\0${address}`;
    const cached = this.sessionSignIns.get(cacheKey);
    if (cached && fam && cached.has(fam)) {
      this.keepSessionSignIns(cacheKey, cached);
      return;
    }
    const signIns = (await this.deps.store.agentApprovals(principal.userId, address))
      .filter((row) => row.businessKey.startsWith(SESSION_KEY_PREFIX))
      .map((row) => /:([A-Za-z0-9_-]+)\.\d+$/.exec(row.businessKey)?.[1]);
    const fams = new Set(signIns.filter((s): s is string => s !== undefined));
    if (fams.size > 0) this.keepSessionSignIns(cacheKey, fams);
    if (signIns.length === 0) return;
    if (!fam || !signIns.includes(fam)) {
      throw new UserVenueDoorError(
        'this trading session ended when its sign-in did: its key signs nothing now; start a new session',
        'trade.venue_session_signed_out',
        403,
      );
    }
  }

  /** An order never waits for it. If it gets lost, they hear one message too many. */
  private backAtTheDesk(userId: string, account: UserVenueAccount): void {
    this.deps.cameBack?.({ ...account, userId }, this.deps.now()).catch((error: unknown) => {
      process.stderr.write(logLine({ level: 'warn', msg: 'trade.walk_away.came_back_failed', message: String(error) }));
    });
  }

  async submit(principal: Principal, actionKey: string, signature: VenueSignature, caller?: DoorCaller): Promise<SubmitAnswer> {
    const deadlineAt = parseRequestDeadline(caller?.requestDeadline);
    const key = (actionKey ?? '').trim();
    const row = caller?.preloadedRow ?? (await this.deps.store.find(principal.userId, key));
    if (!row)
      throw new UserVenueDoorError(`no prepared action under ${JSON.stringify(key)}: prepare it first`, 'trade.venue_action_unknown', 404);
    if (getsOut(row.prepared.intent) && requestLane() !== 'exit')
      return inExitLane(() => this.submit(principal, actionKey, signature, caller));
    assertDoorMay(row.prepared.intent, caller, key);
    assertLiveRunKey(key, caller);
    assertConvertKey(key, caller);
    assertInteractive(principal, row.prepared.intent.kind);
    const here = this.connectedVenueId;
    this.forgetOrderHistory(principal.userId, row.prepared.account);
    if (isOwnPress(principal, caller)) this.backAtTheDesk(principal.userId, row.prepared.account);
    if (here !== null && row.prepared.venueId !== here) {
      throw new UserVenueDoorError(
        `${key} was prepared for ${row.prepared.venueId}, not ${here}; it is sent only to the venue it was prepared for`,
        'trade.venue_action_other_venue',
        409,
      );
    }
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
    if (!row.signature && row.prepared.signer.role === 'agent') {
      await this.assertSessionKeyOfThisSignIn(principal, row.prepared.signer.address);
    }
    // No browser has the key that closes in a freeze, so its page sends no signature, and our service signs.
    if (signature?.signature === '0x' && !row.signature) {
      const ours = await this.signedToClose(principal, row).catch(async (refused: unknown) => {
        // Nothing went out, so its market is free for the close they press next.
        await this.abandon(principal, key).catch(() => undefined);
        throw refused;
      });
      signature = ours ?? signature;
    }
    if (
      !signature ||
      typeof signature.signature !== 'string' ||
      typeof signature.digest !== 'string' ||
      typeof signature.signedBy !== 'string'
    ) {
      invalid('signature must be { digest, signature, signedBy }');
    }
    if (row.signature !== null && row.lastOutcome?.definite === true) {
      return { actionKey: key, ...(await this.believed(row, row.lastOutcome)), replayed: true };
    }
    if (!row.signature) await this.assertSenderNamed(principal, row.prepared, caller);
    const withdrawn = withdrawnOutcome(row);
    if (withdrawn) return { actionKey: key, outcome: withdrawn, readBack: null, replayed: true };
    if (!row.signature && deadlineAt !== null && deadlineAt <= this.deps.now().getTime()) {
      throw new UserVenueDoorError('the request deadline has passed; nothing was sent or locked', 'trade.request_expired', 400);
    }
    const at = this.deps.now();
    const sendClaim = { at, until: new Date(at.getTime() + SEND_CLAIM_MS) };
    let current: StoredVenueAction | null;
    if (this.deps.store.claimSendRow) {
      current = await this.deps.store.claimSendRow(principal.userId, key, sendClaim);
      if (!current) {
        throw new UserVenueDoorError(
          `another request with the key ${key} is being sent to the venue now; retry once it has answered`,
          'idempotency.in_progress',
          409,
        );
      }
    } else {
      if (!(await this.deps.store.claimSend(principal.userId, key, sendClaim))) {
        throw new UserVenueDoorError(
          `another request with the key ${key} is being sent to the venue now; retry once it has answered`,
          'idempotency.in_progress',
          409,
        );
      }
      current = null;
    }
    const heldClaim = { until: sendClaim.until, cleared: false };
    try {
      const loaded = current ?? (await this.deps.store.find(principal.userId, key));
      if (!loaded) {
        throw new UserVenueDoorError(
          `no prepared action under ${JSON.stringify(key)}: prepare it first`,
          'trade.venue_action_unknown',
          404,
        );
      }
      if (loaded.signature !== null && loaded.lastOutcome?.definite === true) {
        return { actionKey: key, ...(await this.believed(loaded, loaded.lastOutcome)), replayed: true };
      }
      const withdrawnSince = withdrawnOutcome(loaded);
      if (withdrawnSince) return { actionKey: key, outcome: withdrawnSince, readBack: null, replayed: true };
      if (loaded.signature === null && expired(loaded.prepared, this.deps.now().getTime())) {
        const recorded = await this.refuseUnsent(
          loaded,
          'it expired before it was signed and sent: nothing reached the venue',
          heldClaim.until,
        );
        if (recorded.claimCleared === true) heldClaim.cleared = true;
        return {
          actionKey: key,
          outcome: recorded.outcome,
          readBack: readBackOfOutcome(loaded.prepared, recorded.outcome),
          replayed: false,
        };
      }
      return { ...(await this.send(principal, { key, row: loaded, signature, caller, claim: heldClaim })), replayed: false };
    } finally {
      if (!heldClaim.cleared) await this.deps.store.releaseSend(principal.userId, key, heldClaim.until);
    }
  }

  /** What our own key signs for a person who isn't there opens nothing before it said what it is, and with that can be turned off. */
  private async assertSenderNamed(principal: Principal, { signer, intent }: PreparedVenueAction, caller?: DoorCaller): Promise<void> {
    if (caller?.sentBy !== undefined || caller?.protectionEngine === true || signer.role !== 'agent') return;
    if (!tradesByItself(principal, caller)) return;
    const venue = await this.venue();
    await eachOrder(intent, async ({ reduceOnly, side, symbol }) => {
      if (reduceOnly || (side === 'sell' && (await this.marketKind(venue, symbol)) === 'spot')) return;
      throw new UserVenueDoorError(
        'an order that opens something by itself has to say what sends it, so that it can be turned off; nothing was sent',
        'trade.sender_unnamed',
        500,
      );
    });
  }

  private async send(
    principal: Principal,
    req: {
      key: string;
      row: StoredVenueAction;
      signature: VenueSignature;
      caller?: DoorCaller;
      claim: { readonly until: Date; cleared: boolean };
    },
  ): Promise<Omit<SubmitAnswer, 'replayed'>> {
    const { key, row, signature, caller, claim } = req;
    const readBackOf = readBackOfOutcome;
    let signed = row;
    if (!row.signature) {
      await this.outlastRemoval(row.prepared);
      try {
        const venue = await this.venue();
        assertAccountsBeside(venue, row.prepared.intent, this.deps.strategyRuns === true);
        const riskPrefetch = this.prefetchRiskGuards({
          principal,
          venue,
          account: row.prepared.account,
          intent: row.prepared.intent,
          caller,
        });
        riskPrefetch.catch(() => undefined);
        await checkAll([
          this.assertWalletConnectionLive({
            userId: principal.userId,
            owner: row.prepared.account.owner,
            intent: row.prepared.intent,
            signer: row.prepared.signer,
            caller,
          }),
          this.assertIdentityAdmits(principal.userId, row.prepared, caller),
          this.assertExitsStay(row, caller ?? {}),
          // Asked again: another stop can have gone, or have been put closer, since this was made ready.
          this.assertKeyKeepsStops(principal, venue, row.prepared),
          eachOrder(row.prepared.intent, (order) => this.admitPlace(row.prepared.venueId, order)),
          Promise.resolve().then(() => assertSignatureMatches(row.prepared, signature)),
          assertSignatureRecovers(row.prepared, signature, this.deps.recoverSigner ?? recoverInThread),
          this.assertWithdrawalRouteStands(venue, row.prepared.account, row.prepared.intent),
        ]);
        const admitted = await this.dailyLossAdmits({
          principal,
          venue,
          account: row.prepared.account,
          intent: row.prepared.intent,
          caller,
          prefetched: await riskPrefetch,
        });
        if (row.prepared.intent.kind === 'place_orders') await this.holdMarkets(venue, row, caller ?? {});
        if (row.prepared.intent.kind === 'place_order' && row.prepared.intent.exitsOnFill && !caller?.beforeFirstSend) {
          throw new UserVenueDoorError(
            'nobody here would set the stop of this order once it fills. Nothing was sent',
            'trade.entry_exits_not_kept',
            409,
          );
        }
        await caller?.beforeFirstSend?.(row.prepared, key);
        const claim = await this.marketClaim(venue, row, caller);
        const sign = (held: MarketClaim | null) =>
          this.deps.store.signOnce(
            principal.userId,
            key,
            signature,
            this.deps.now(),
            held,
            decisionOf(caller),
            caller?.movesSeen ?? null,
            admitted,
          );
        signed = claim ? await this.onMarkets({ venue, account: row.prepared.account, claim }, sign) : await sign(null);
      } catch (error) {
        // It was refused before it was signed, so nothing went out and its market is free. If this fails, the hold ends by itself.
        await this.abandon(principal, key).catch(() => undefined);
        if (error instanceof TurnedOff) {
          const { outcome, claimCleared } = await this.refuseUnsent(row, error.message, claim.until);
          if (claimCleared === true) claim.cleared = true;
          return { actionKey: key, outcome, readBack: readBackOf(row.prepared, outcome) };
        }
        const now = await this.deps.store.find(principal.userId, key);
        if (now?.signature) {
          const outcome = now.lastOutcome ?? { definite: false, reason: 'already_submitted' };
          return { actionKey: key, outcome, readBack: readBackOf(now.prepared, outcome) };
        }
        throw markedBeforeSending(error instanceof AccountInUse ? new AccountUsedError(error.message, error.by) : saidOnce(error));
      }
      const withdrawn = withdrawnOutcome(signed);
      if (withdrawn) return { actionKey: key, outcome: withdrawn, readBack: null };
      if (!signed.signature) {
        const outcome = signed.lastOutcome ?? { definite: false, reason: 'already_submitted' };
        return { actionKey: key, outcome, readBack: readBackOf(signed.prepared, outcome) };
      }
      if (signed.lastOutcome?.definite) {
        return { actionKey: key, ...(await this.believed(signed, signed.lastOutcome)) };
      }
      const stopped = await this.assertStandsBeforeSending(signed, claim);
      if (stopped) return { actionKey: key, outcome: stopped, readBack: readBackOf(signed.prepared, stopped) };
    }
    const p = signed.prepared;
    const earlier = await this.sentBeforeComeback(signed);
    if (earlier === 'venue_down' || earlier === 'exits_settling') {
      const reason = earlier === 'venue_down' ? 'connection_lost' : 'already_submitted';
      const outcome: VenueSubmitOutcome = row.lastOutcome ?? { definite: false, reason };
      return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
    }
    if (earlier) {
      const recorded = await this.deps.store.recordOutcome(principal.userId, key, earlier, this.deps.now(), claim.until);
      if (recorded.claimCleared === true) claim.cleared = true;
      return { actionKey: key, outcome: recorded.outcome, readBack: readBackOf(p, recorded.outcome) };
    }
    if (row.signature && p.intent.kind === 'place_order' && p.venueClientOrderId) {
      const read = await this.orderState(principal.userId, signed);
      if (read.state === 'accepted') {
        const settled = (await this.deps.store.find(principal.userId, key))?.lastOutcome;
        if (settled?.definite) return { actionKey: key, outcome: settled, readBack: null };
      }
    }
    const group = row.signature && p.intent.kind === 'place_orders' ? entryWithExitsOf(p.intent.orders) : null;
    const landed =
      row.signature && p.intent.kind === 'replace_order'
        ? await this.replacementOnVenue(p.venueId, p.account, p.intent)
        : group
          ? await this.entryAndExitsOnVenue(row, group)
          : null;
    if (landed === 'venue_down') {
      const outcome: VenueSubmitOutcome = row.lastOutcome ?? { definite: false, reason: 'connection_lost' };
      return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
    }
    if (landed === 'exits_settling') {
      const outcome: VenueSubmitOutcome = row.lastOutcome ?? { definite: false, reason: 'already_submitted' };
      return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
    }
    if (landed) {
      const recorded = await this.deps.store.recordOutcome(principal.userId, key, landed, this.deps.now(), claim.until);
      if (recorded.claimCleared === true) claim.cleared = true;
      return { actionKey: key, outcome: recorded.outcome, readBack: readBackOf(p, recorded.outcome) };
    }
    if (row.signature && (expired(p, this.deps.now().getTime()) || !(await this.stillStands(signed)))) {
      const outcome = (await this.deps.store.find(principal.userId, key))?.lastOutcome ?? { definite: false, reason: 'connection_lost' };
      return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
    }
    let answered: VenueSubmitOutcome;
    try {
      const venue = await this.venue();
      // Bytes sent before are not sent again into a route that closed since. No refusal: the first send may have gone through.
      if (row.signature && (await this.withdrawalRouteRefusal(venue, p.account, p.intent)) !== null) {
        const outcome: VenueSubmitOutcome = row.lastOutcome ?? { definite: false, reason: 'already_submitted' };
        return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
      }
      const sent = signed.signature as VenueSignature;
      const removes = await this.removesAgent(venue, signed.prepared);
      const held = (await this.heldByFreeze(signed, caller ?? {})) ?? (await this.endsOurs(venue, signed));
      if (held !== null) {
        if (row.signature) {
          // It may have gone through before the freeze, so this is no refusal. It only isn't sent once more.
          const outcome: VenueSubmitOutcome = row.lastOutcome ?? { definite: false, reason: 'already_submitted' };
          return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
        }
        const recorded = await this.refuseUnsent(signed, held instanceof Error ? held.message : 'nothing was sent', claim.until);
        if (recorded.claimCleared === true) claim.cleared = true;
        if (!recorded.recorded) return { actionKey: key, outcome: recorded.outcome, readBack: readBackOf(p, recorded.outcome) };
        throw markedBeforeSending(held);
      }
      // Its answer was lost, and by now something that trades by itself can have this account. It would open beside that.
      if (row.signature && !(await this.deps.store.mayGoAgain(signed, this.deps.now()))) {
        const outcome: VenueSubmitOutcome = row.lastOutcome ?? { definite: false, reason: 'already_submitted' };
        return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
      }
      // Only after this exit has been authorised and recorded. The practice exchange also
      // checks any piece that was signed before the schedule could be turned off.
      const exit = p.intent;
      if (
        this.deps.stopSpreads &&
        takesSpreads(venue.venue) &&
        p.account.subAccount === null &&
        exit.kind === 'place_order' &&
        exit.reduceOnly &&
        exit.type === 'market' &&
        !exit.trigger &&
        !exit.closesEntryKey &&
        !isOfAnAlgo(key)
      ) {
        const closesAll = async () =>
          exit.practiceCloseSpread ??
          (await venue.positions(p.account)).value.some(
            (position) =>
              position.symbol === exit.symbol &&
              position.size > ZERO &&
              position.size <= exit.amount &&
              (position.side === 'long' ? exit.side === 'sell' : exit.side === 'buy'),
          );
        try {
          await this.deps.stopSpreads({
            userId: signed.userId,
            account: p.account,
            symbol: exit.symbol,
            at: signed.createdAt,
            whole: closesAll,
          });
        } catch {
          // Never hold up an exit. An unconfirmed schedule remains visible with its Stop control.
          process.stderr.write('trade.spread.stop_unconfirmed\n');
        }
      }
      // Nothing stands between this and the send. Whoever lost the claim meanwhile sends nothing, and the process that has it now settles this order.
      if ((await this.deps.store.maySend(principal.userId, key, claim.until)) !== 'yes') {
        const outcome = (await this.deps.store.find(principal.userId, key))?.lastOutcome ?? {
          definite: false,
          reason: 'already_submitted',
        };
        return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
      }
      answered = this.notedRemoval(signed.prepared, removes, await venue.submit(signed.prepared, sent));
    } catch (error) {
      const down = error instanceof VenueRefusalError && error.refusal.code === 'venue_down';
      if (down && row.signature) {
        const outcome: VenueSubmitOutcome = row.lastOutcome ?? { definite: false, reason: 'connection_lost' };
        return { actionKey: key, outcome, readBack: readBackOf(p, outcome) };
      }
      throw error;
    }
    // External: A nonce answer to bytes signed before is no answer about the first send: the venue may have applied it and then
    // pruned its nonce (Hyperliquid keeps the newest 100, for two days). It stays not definite, to be read back. Nor is a
    // refusal near the signed expiry: the venue may only be saying that these bytes have expired by now.
    const nearExpiry = expired(p, this.deps.now().getTime() + NEAR_EXPIRY_MS);
    if (row.signature && answered.definite && !answered.accepted && (nearExpiry || answered.refusal.code === 'nonce_rejected')) {
      answered = { definite: false, reason: 'already_submitted' };
    }
    if (p.intent.kind === 'withdraw' && answered.definite && !answered.accepted) {
      const book = await this.withdrawalBook(p);
      // External: Hyperliquid's book names a withdrawal only minutes after it was signed. So a second copy it refuses says nothing until then.
      const tooEarly = book === 'absent' && row.signature !== null && (await this.venue()).venue.practice !== true;
      answered = tooEarly ? { definite: false, reason: 'already_submitted' } : (this.withdrawalAnswer(answered, book) ?? answered);
    }
    const recorded = await this.deps.store.recordOutcome(principal.userId, key, answered, this.deps.now(), claim.until);
    if (recorded.claimCleared === true) claim.cleared = true;
    return { actionKey: key, outcome: recorded.outcome, readBack: readBackOf(p, recorded.outcome) };
  }

  /**
   * A database that came back from its backup has forgotten the last orders before the loss, and an order it doesn't know would go out as a
   * new one. So for a while the exchange is asked for its name first. Null: it isn't there, or this database never came back.
   */
  private async sentBeforeComeback(row: StoredVenueAction): Promise<VenueSubmitOutcome | 'venue_down' | 'exits_settling' | null> {
    const { intent, venueId, account } = row.prepared;
    const back = this.deps.cameBackAt;
    if (!back || this.deps.now().getTime() - back.getTime() > AFTER_COMEBACK_MS) return null;
    if (intent.kind === 'replace_order') return this.replacementOnVenue(venueId, account, intent);
    if (intent.kind !== 'place_order' && intent.kind !== 'place_orders') return null;
    const orders = intent.kind === 'place_order' ? [intent] : intent.orders;
    const entry = intent.kind === 'place_orders' ? entryWithExitsOf(intent.orders) : null;
    let reads: AsOf<UserVenueOrder | null>[];
    try {
      const venue = await this.venue();
      reads = await Promise.all(
        (entry ? [entry.entry] : orders).map((one) => venue.orderByClientId(account, venueClientOrderId(venueId, one.clientOrderKey))),
      );
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'venue_down') return 'venue_down';
      throw err;
    }
    if (reads.every((read) => read.value === null)) return null;
    if (entry) return (await this.entryAndExitsOnVenue(row, entry)) ?? 'venue_down';
    const legs = reads.map(({ value, asOf }) =>
      value
        ? ({ definite: true, accepted: true, venueRef: value.venueOrderId, order: value, asOf } as const)
        : ({
            definite: true,
            accepted: false,
            refusal: {
              venueId,
              code: 'never_sent',
              detail: 'others of these orders are at the exchange already, so this one was not sent',
            },
            asOf,
          } as const),
    );
    const [first] = legs;
    if (!first || intent.kind === 'place_order') return first ?? null;
    return { definite: true, accepted: true, venueRef: null, order: null, legs, asOf: first.asOf };
  }

  private async replacementOnVenue(
    venueId: string,
    account: UserVenueAccount,
    intent: ReplaceUserOrderIntent,
  ): Promise<VenueSubmitOutcome | 'venue_down' | null> {
    let read: AsOf<UserVenueOrder | null>;
    try {
      const venue = await this.venue();
      read = await venue.orderByClientId(account, venueClientOrderId(venueId, intent.order.clientOrderKey));
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'venue_down') return 'venue_down';
      throw err;
    }
    if (read.value === null) return null;
    const order = read.value;
    const venueRef = order.venueOrderId;
    const leg = { definite: true, accepted: true, venueRef, order, asOf: read.asOf } as const;
    return {
      definite: true,
      accepted: true,
      venueRef,
      order,
      legs: [{ definite: true, accepted: true, venueRef: null, order: null, asOf: read.asOf }, leg],
      asOf: read.asOf,
    };
  }

  private async entryAndExitsOnVenue(
    row: StoredVenueAction,
    { entry, exits }: EntryWithExits,
  ): Promise<VenueSubmitOutcome | 'exits_settling' | null> {
    const { venueId, account } = row.prepared;
    const idOf = (order: PlaceUserOrderIntent) => venueClientOrderId(venueId, order.clientOrderKey);
    let entryRead: AsOf<UserVenueOrder | null>;
    let exitReads: AsOf<UserVenueOrder | null>[];
    try {
      const venue = await this.venue();
      entryRead = await venue.orderByClientId(account, idOf(entry));
      if (!entryRead.value) return null;
      exitReads = await Promise.all(exits.map((exit) => venue.orderByClientId(account, idOf(exit))));
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'venue_down') return null;
      throw err;
    }
    const settled = this.deps.now().getTime() - (row.sentAt ?? row.createdAt).getTime() >= EXITS_SETTLE_MS;
    if (!settled && exitReads.some((read) => read.value === null)) return 'exits_settling';
    const asOf = entryRead.asOf;
    const waits =
      !(row.prepared.intent.kind === 'place_orders' && row.prepared.intent.protectEachFill) &&
      (entryRead.value.status === 'open' || entryRead.value.status === 'partially_filled');
    const taken = (order: UserVenueOrder) => ({ definite: true, accepted: true, venueRef: order.venueOrderId, order, asOf }) as const;
    return {
      definite: true,
      accepted: true,
      venueRef: null,
      order: null,
      legs: [
        taken(entryRead.value),
        ...exitReads.map(({ value }) =>
          value
            ? taken(waits ? { ...value, waitsForEntry: true, parentClientOrderId: idOf(entry) } : value)
            : ({
                definite: true,
                accepted: false,
                refusal: { venueId, code: 'unknown_order', detail: 'the venue holds the entry and has no record of this order' },
                asOf,
              } as const),
        ),
      ],
      asOf,
    };
  }

  private readonly removals = new Map<string, number>();

  private removalOf(prepared: PreparedVenueAction): string {
    return `${prepared.venueId}:${prepared.account.owner.toLowerCase()}`;
  }

  /** Only this process knows of the removal it began. For one it doesn't know of, the refusal tells the person to try again, and that try waits. */
  private async outlastRemoval(prepared: PreparedVenueAction): Promise<void> {
    if (prepared.intent.kind !== 'approve_agent' && prepared.intent.kind !== 'revoke_agent') return;
    const left = (this.removals.get(this.removalOf(prepared)) ?? 0) - this.deps.now().getTime();
    if (left <= 0) return;
    const wait = this.deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    await wait(Math.min(left, REMOVAL_TAKES_MS));
  }

  /** Whether this action makes the venue remove an agent: a revocation does, and an approval does when its name is taken. Unread counts as yes. */
  private async removesAgent(venue: ConnectedUserVenue, { intent, account }: PreparedVenueAction): Promise<boolean> {
    if (intent.kind === 'revoke_agent') return true;
    if (intent.kind !== 'approve_agent') return false;
    try {
      return (await venue.agents(account)).value.some((agent) => agent.name === intent.agentName);
    } catch {
      return true;
    }
  }

  /**
   * An approval takes the name of another key away. It was made ready for a browser's, and since then our own service can stand under it: a stop that
   * waits would lose the key that sets it, so that approval isn't sent.
   */
  private async endsOurs(venue: ConnectedUserVenue, { userId, businessKey, prepared }: StoredVenueAction): Promise<Error | null> {
    const { intent, account } = prepared;
    if (intent.kind !== 'approve_agent' || account.subAccount !== null || !isSessionKeyName(intent.agentName)) return null;
    const listed = await venue.agents(account, true).catch(() => null);
    if (!listed) {
      const words = 'the exchange did not say who holds that place, so this was not sent and nothing changed: try again in a moment';
      return new UserVenueDoorError(words, 'trade.venue_permission_places_full', 503);
    }
    const holder = listed.value.find(
      (one) =>
        one.name.replace(/ valid_until \d+$/, '').trim() === intent.agentName &&
        one.address.toLowerCase() !== intent.agentAddress.toLowerCase(),
    );
    if (!holder) return null;
    const kinds = (await this.deps.store.agentApprovals(userId, holder.address.toLowerCase())).map((row) =>
      serverAgentKindOf(row.businessKey),
    );
    const ours = kinds.find((kind) => kind !== null);
    if (!ours || ours === serverAgentKindOf(businessKey)) return null;
    return new UserVenueDoorError(
      'another permission of yours took that place in the meantime, so this was not sent and nothing changed: allow it again',
      'trade.venue_permission_places_full',
      409,
    );
  }

  private notedRemoval(prepared: PreparedVenueAction, removes: boolean, answered: VenueSubmitOutcome): VenueSubmitOutcome {
    const pending = answered.definite && !answered.accepted && answered.refusal.code === 'agent_removal_pending';
    const now = this.deps.now().getTime();
    if (pending || (removes && (!answered.definite || answered.accepted))) {
      for (const [key, until] of this.removals) if (until <= now) this.removals.delete(key);
      this.removals.set(this.removalOf(prepared), now + REMOVAL_TAKES_MS);
    }
    if (!pending || prepared.intent.kind !== 'approve_agent') return answered;
    return {
      ...answered,
      refusal: { ...answered.refusal, detail: `${REMOVAL_PENDING_WORDS} (the venue said: ${answered.refusal.detail})` },
    };
  }

  async orderByKey(principal: Principal, actionKey: string): Promise<VenueOrderByKey> {
    const key = (actionKey ?? '').trim();
    const row = key ? await this.deps.store.find(principal.userId, key) : null;
    // A live run and an order over time send an entry together with its stop, under the key of the entry's action.
    const isOrder =
      row?.prepared.intent.kind === 'place_order' ||
      ((key.startsWith(LIVE_RUN_KEY_PREFIX) || isOfAnAlgo(key)) && row?.prepared.intent.kind === 'place_orders');
    if (!row || !isOrder) {
      throw new UserVenueDoorError(`no order under ${JSON.stringify(key)}`, 'trade.venue_action_unknown', 404);
    }
    return this.orderState(principal.userId, await this.lastSignedTry(row));
  }

  async ownOrderState(userId: string, actionKey: string): Promise<VenueOrderByKey | null> {
    const row = await this.deps.store.find(userId, actionKey);
    if (!row || row.prepared.intent.kind !== 'place_order') return null;
    return this.orderState(userId, await this.lastSignedTry(row));
  }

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
    const open = page.some((row) => this.needsVenueOrderRead(row)) ? await this.openOrdersByClientId(account) : null;
    // An order that was sent again after a refusal is one order: its last try stands for it.
    const orders = await mapBounded(page, VENUE_ORDER_READ_CONCURRENCY, async (row) =>
      (await this.lastSignedTry(row)).businessKey === row.businessKey ? this.orderState(principal.userId, row, open) : null,
    );
    const last = page.at(-1);
    return { orders: orders.filter((one) => one !== null), nextCursor: rows.length > size && last ? encodeCursor(last) : null };
  }

  async placedOrderKeys(
    principal: Principal,
    account: UserVenueAccount,
  ): Promise<readonly { readonly venueClientOrderId: string; readonly clientOrderKey: string }[]> {
    const out: { venueClientOrderId: string; clientOrderKey: string }[] = [];
    for await (const { prepared } of this.signedOrders(principal, account, 'place_order')) {
      if (prepared.intent.kind === 'place_order' && prepared.venueClientOrderId)
        out.push({ venueClientOrderId: prepared.venueClientOrderId, clientOrderKey: prepared.intent.clientOrderKey });
    }
    for await (const { prepared } of this.signedOrders(principal, account, 'place_orders')) {
      if (prepared.intent.kind !== 'place_orders') continue;
      for (const { clientOrderKey } of prepared.intent.orders)
        out.push({ venueClientOrderId: venueClientOrderId(prepared.venueId, clientOrderKey), clientOrderKey });
    }
    // A changed order rests under the key of its change, not under the one that it was placed with.
    for await (const { prepared } of this.signedOrders(principal, account, 'replace_order')) {
      if (prepared.intent.kind !== 'replace_order') continue;
      const { clientOrderKey } = prepared.intent.order;
      out.push({ venueClientOrderId: venueClientOrderId(prepared.venueId, clientOrderKey), clientOrderKey });
    }
    return out;
  }

  private async *signedOrders(principal: Principal, account: UserVenueAccount, kind: PlacingKind) {
    let after: StoredVenueAction | null = null;
    for (;;) {
      const rows: readonly StoredVenueAction[] = await this.deps.store.listSignedOrders(
        principal.userId,
        account,
        after,
        ORDER_KEYS_PAGE,
        kind,
      );
      yield* rows;
      after = rows.at(-1) ?? null;
      if (after === null || rows.length < ORDER_KEYS_PAGE) return;
    }
  }

  private finishedKey(account: UserVenueAccount, cloid: string, generation?: string): string {
    const key = `${account.venueId}|${account.owner.toLowerCase()}|${account.subAccount ?? ''}|${cloid.toLowerCase()}`;
    return generation === undefined ? key : `${key}|${generation}`;
  }

  private needsVenueOrderRead(row: StoredVenueAction): boolean {
    const p = row.prepared;
    const recorded = row.lastOutcome;
    if (!row.signature || !p.venueClientOrderId) return false;
    if (recorded?.definite && !recorded.accepted) return false;
    if (recorded?.definite && recorded.accepted && recorded.order !== null && VENUE_ORDER_FINAL[recorded.order.status]) return false;
    return this.getFinished(this.finishedKey(p.account, p.venueClientOrderId)) === undefined;
  }

  private async openOrdersByClientId(account: UserVenueAccount): Promise<OpenOrdersSnapshot | null> {
    try {
      const read = await (await this.venue()).openOrders(account);
      const byId = new Map<string, UserVenueOrder>();
      for (const order of read.value) {
        const id = order.venueClientOrderId?.toLowerCase() ?? order.venueOrderId;
        if (id) byId.set(id, order);
      }
      return { account, generation: read.account, byId, asOf: read.asOf };
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'venue_down') return null;
      throw err;
    }
  }

  private entryGroupsOf(rows: readonly StoredVenueAction[]): { readonly row: StoredVenueAction; readonly group: EntryWithExits }[] {
    const out: { readonly row: StoredVenueAction; readonly group: EntryWithExits }[] = [];
    for (const row of rows) {
      const p = row.prepared;
      const group = p.intent.kind === 'place_orders' ? entryWithExitsOf(p.intent.orders) : null;
      if (!group || (row.lastOutcome?.definite && !row.lastOutcome.accepted)) continue;
      const acceptedLegs = row.lastOutcome?.definite && row.lastOutcome.accepted ? row.lastOutcome.legs : undefined;
      const entryLeg = acceptedLegs?.[0];
      if (entryLeg?.definite && !entryLeg.accepted && !acceptedLegs?.slice(1).some((l) => l.definite && l.accepted)) continue;
      out.push({ row, group });
    }
    return out;
  }

  private groupNeedsVenueRead({ row, group }: { readonly row: StoredVenueAction; readonly group: EntryWithExits }): boolean {
    const p = row.prepared;
    const acceptedLegs = row.lastOutcome?.definite && row.lastOutcome.accepted ? row.lastOutcome.legs : undefined;
    const entryLeg = acceptedLegs?.[0];
    const entryFinal =
      entryLeg?.definite === true && entryLeg.accepted && entryLeg.order !== null && VENUE_ORDER_FINAL[entryLeg.order.status];
    if (
      !entryFinal &&
      this.getFinished(this.finishedKey(p.account, venueClientOrderId(p.venueId, group.entry.clientOrderKey))) === undefined
    ) {
      return true;
    }
    return group.exits.some(({ clientOrderKey }, index) => {
      const exitLeg = acceptedLegs?.[index + 1];
      if (exitLeg?.definite && !exitLeg.accepted) return false;
      return this.getFinished(this.finishedKey(p.account, venueClientOrderId(p.venueId, clientOrderKey))) === undefined;
    });
  }

  // Practice history uses the same stored orders as a lookup by id. A copy can change which
  // account stands behind the address, so use only this snapshot's account and final rows.
  private async practiceFinals(open: OpenOrdersSnapshot) {
    const venue = await this.venue();
    if (!venue.venue.practice || !venue.orderHistory || !open.generation) return null;
    const history = await venue.orderHistory(open.account, { fresh: true }).catch(() => null);
    if (!history?.account || history.venueId !== open.account.venueId) return null;
    if (history.account !== open.generation)
      throw new VenueRefusalError({
        venueId: open.account.venueId,
        code: 'venue_down',
        detail: 'the account changed while reading its exits',
      });
    if (history.asOf < open.asOf) return null;
    const byId = new Map<string, UserVenueOrder | null>();
    for (const { order } of history.value) {
      const id = order.venueClientOrderId?.toLowerCase();
      if (id) byId.set(id, byId.has(id) || !VENUE_ORDER_FINAL[order.status] ? null : order);
    }
    return { byId, asOf: history.asOf };
  }

  private async resolveExitsSentWithEntries(
    groups: readonly { readonly row: StoredVenueAction; readonly group: EntryWithExits }[],
    open: OpenOrdersSnapshot | null,
  ): Promise<readonly VenueOrderByKey[]> {
    const missing = new Set<string>();
    let history: ReturnType<UserVenueDoor['practiceFinals']> | undefined;
    const lookup = (id: string) => {
      if (!open?.generation) return null;
      missing.add(id);
      if (missing.size < GROUP_HISTORY_THRESHOLD) return null;
      return (history ??= this.practiceFinals(open));
    };
    const readsForAccount = { snapshot: open, lookup };
    const perGroup = await mapBounded(groups, VENUE_ORDER_READ_CONCURRENCY, async ({ row, group }): Promise<VenueOrderByKey[]> => {
      const p = row.prepared;
      const acceptedLegs = row.lastOutcome?.definite && row.lastOutcome.accepted ? row.lastOutcome.legs : undefined;
      const entryLeg = acceptedLegs?.[0];
      const entryFinal =
        entryLeg?.definite === true && entryLeg.accepted && entryLeg.order !== null && VENUE_ORDER_FINAL[entryLeg.order.status];
      if (!entryFinal) {
        const entry = await this.orderOnVenue(row, group.entry, { ...readsForAccount, taken: wasTaken(entryLeg) });
        if (!entry?.value || !VENUE_ORDER_FINAL[entry.value.status]) return [];
      }
      const reads = await Promise.all(
        group.exits.map(async (exit, index): Promise<VenueOrderByKey | null> => {
          const { clientOrderKey } = exit;
          const exitLeg = acceptedLegs?.[index + 1];
          if (exitLeg?.definite && !exitLeg.accepted) return null;
          const read = await this.orderOnVenue(row, exit, { ...readsForAccount, taken: wasTaken(exitLeg) });
          if (!read?.value) return null;
          return {
            actionKey: clientOrderKey,
            clientOrderKey,
            venueClientOrderId: venueClientOrderId(p.venueId, clientOrderKey),
            placedAt: row.createdAt,
            origin: null,
            state: 'accepted',
            order: read.value,
            asOf: read.asOf,
          };
        }),
      );
      return reads.flatMap((one) => (one ? [one] : []));
    });
    return perGroup.flat();
  }

  async venueProtectionOrders(principal: Principal, account: UserVenueAccount): Promise<readonly VenueOrderByKey[]> {
    const [triggerRows, placeOrdersRows] = await Promise.all([
      this.deps.store.listSignedTriggerOrders(principal.userId, account, PROTECTION_ORDERS_LIMIT),
      this.deps.store.listSignedPlaceOrders(principal.userId, account, PROTECTION_ORDERS_LIMIT),
    ]);
    const owner = account.owner.toLowerCase();
    const triggers = triggerRows.filter((row) => {
      const intent = row.prepared.intent;
      if (intent.kind !== 'place_order' || !isProtectionClientKey(owner, intent.clientOrderKey)) return false;
      return !(row.lastOutcome?.definite && !row.lastOutcome.accepted);
    });
    const groups = this.entryGroupsOf(placeOrdersRows);
    const needsOpen = triggers.some((row) => this.needsVenueOrderRead(row)) || groups.some((g) => this.groupNeedsVenueRead(g));
    const open = needsOpen ? await this.openOrdersByClientId(account) : null;
    const [single, grouped] = await Promise.all([
      mapBounded(triggers, VENUE_ORDER_READ_CONCURRENCY, (row) => this.orderState(principal.userId, row, open)),
      this.resolveExitsSentWithEntries(groups, open),
    ]);
    return [...single, ...grouped];
  }

  async exitsSentWithEntries(principal: Principal, account: UserVenueAccount): Promise<readonly VenueOrderByKey[]> {
    const groups = this.entryGroupsOf(await this.deps.store.listSignedPlaceOrders(principal.userId, account, PROTECTION_ORDERS_LIMIT));
    const open = groups.some((g) => this.groupNeedsVenueRead(g)) ? await this.openOrdersByClientId(account) : null;
    return this.resolveExitsSentWithEntries(groups, open);
  }

  private async orderOnVenue(
    row: StoredVenueAction,
    { clientOrderKey, symbol }: PlaceUserOrderIntent,
    {
      snapshot,
      lookup,
      taken,
    }: {
      snapshot: OpenOrdersSnapshot | null;
      lookup: (id: string) => ReturnType<UserVenueDoor['practiceFinals']> | null;
      taken: boolean;
    },
  ): Promise<{ readonly value: UserVenueOrder | null; readonly asOf: Date } | null> {
    const p = row.prepared;
    const cloid = venueClientOrderId(p.venueId, clientOrderKey).toLowerCase();
    const open = snapshot && sameVenueAccount(p.account, snapshot.account) ? snapshot : null;
    const doneKey = this.finishedKey(p.account, cloid, open?.generation);
    const done = this.getFinished(doneKey);
    if (done) return done;
    const resting = open?.byId.get(cloid);
    if (open && resting) {
      if (VENUE_ORDER_FINAL[resting.status]) this.keepFinished(doneKey, { value: resting, asOf: open.asOf });
      return { value: resting, asOf: open.asOf };
    }
    if (open?.generation && this.ordersElsewhere.has(doneKey)) return { value: null, asOf: open.asOf };
    const history = open?.generation ? await lookup(cloid) : null;
    const ordered = history?.byId.get(cloid);
    if (history && ordered && ordered.symbol === symbol) {
      const final = { value: ordered, asOf: history.asOf };
      this.keepFinished(doneKey, final);
      return final;
    }
    let read: AsOf<UserVenueOrder | null>;
    try {
      read = await (await this.venue()).orderByClientId(p.account, cloid);
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'venue_down') return null;
      throw err;
    }
    if (open?.generation && read.account !== open.generation)
      throw new VenueRefusalError({ venueId: p.venueId, code: 'venue_down', detail: 'the account changed while reading its exits' });
    if (read.value && VENUE_ORDER_FINAL[read.value.status])
      this.keepFinished(this.finishedKey(p.account, cloid, read.account), { value: read.value, asOf: read.asOf });
    if (open?.generation && read.value === null && taken) this.keepElsewhere(doneKey, row);
    return read;
  }

  private enrichOrder(order: UserVenueOrder, notes: OwnOrderNotes): UserVenueOrder {
    return withOwnOrderLabel(order, notes.labels, notes.types);
  }

  async openOrders(principal: Principal, account: UserVenueAccount) {
    const venue = await this.venue();
    const read = await venue.openOrders(account);
    if (read.value.length === 0) return read;
    const ids = read.value.flatMap((o) => (o.venueClientOrderId ? [o.venueClientOrderId] : []));
    if (ids.length === 0) return read;
    const labels = await this.readOrderLabels(principal.userId, account, ids);
    return { ...read, value: read.value.map((o) => this.enrichOrder(o, labels)) };
  }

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

  /** What this person signed in one market, whichever device or session of theirs sent it. Rows of anybody else are never read. */
  async ownActionsOf(
    principal: Principal,
    ask: { owner: string; symbol: string; since: string; until?: string | undefined },
  ): Promise<VenueOwnActions> {
    const account = await this.account(ask.owner);
    return readOwnActions(
      this.deps.store,
      { userId: principal.userId, account, symbol: ask.symbol, since: new Date(ask.since), until: ask.until ? new Date(ask.until) : null },
      this.deps.now(),
    );
  }

  async orderByClientId(principal: Principal, account: UserVenueAccount, cloid: string) {
    const venue = await this.venue();
    const [read, labels] = await Promise.all([
      venue.orderByClientId(account, cloid),
      this.readOrderLabels(principal.userId, account, [cloid]),
    ]);
    return { ...read, value: read.value ? this.enrichOrder(read.value, labels) : null };
  }

  private async ensureHistoryLabels(
    userId: string,
    account: UserVenueAccount,
    { entry, records }: { readonly entry: OrderHistoryCacheEntry; readonly records: readonly UserVenueOrderRecord[] },
  ): Promise<void> {
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const { order } of records) {
      const id = order.venueClientOrderId?.toLowerCase();
      if (!id || entry.lookedUp.has(id) || seen.has(id)) continue;
      seen.add(id);
      missing.push(id);
    }
    if (missing.length === 0) return;
    const notes = await this.readOrderLabels(userId, account, missing);
    for (const id of missing) entry.lookedUp.add(id);
    for (const [id, label] of notes.labels) entry.labels.set(id, label);
    for (const [id, type] of notes.types) entry.types.set(id, type);
  }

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
      const cacheKey = `${principal.userId}:${account.venueId}:${account.owner.toLowerCase()}:${account.subAccount ?? ''}`;
      const nowMs = this.deps.now().getTime();
      const cached = this.orderHistoryPages.get(cacheKey);
      let entry: OrderHistoryCacheEntry;
      if (cached && nowMs - cached.at < ORDER_HISTORY_PAGE_CACHE_MS) {
        this.orderHistoryPages.delete(cacheKey);
        this.orderHistoryPages.set(cacheKey, cached);
        entry = cached;
      } else {
        if (cached) this.orderHistoryPages.delete(cacheKey);
        const epoch = this.orderHistoryEpoch;
        const read = await venue.orderHistory(account);
        entry = { at: nowMs, read, lookedUp: new Set(), labels: new Map(), types: new Map() };
        if (this.orderHistoryEpoch === epoch) this.keepOrderHistory(cacheKey, entry, this.deps.now().getTime());
      }
      if (query.label === null) {
        const page = historyPage(entry.read, query, venue.venue.displayName);
        await this.ensureHistoryLabels(principal.userId, account, { entry, records: page.orders });
        return { ...page, orders: page.orders.map((r) => ({ ...r, order: this.enrichOrder(r.order, entry) })) };
      }
      const candidates = entry.read.value.filter(
        ({ order, placedAt }) =>
          (query.side === null || order.side === query.side) &&
          (query.status === null || order.status === query.status) &&
          (query.symbol === null || order.symbol === query.symbol) &&
          (query.origin === null || venueOrderOriginOf(order) === query.origin) &&
          (query.from === null || placedAt.getTime() >= query.from.getTime()) &&
          (query.to === null || placedAt.getTime() < query.to.getTime()),
      );
      await this.ensureHistoryLabels(principal.userId, account, { entry, records: candidates });
      const enriched = {
        ...entry.read,
        value: candidates.map((r) => ({ ...r, order: this.enrichOrder(r.order, entry) })),
      };
      return historyPage(enriched, query, venue.venue.displayName);
    } catch (err) {
      if (err instanceof VenueHistoryQueryError) throw new UserVenueDoorError(err.message, err.code, 400);
      throw err;
    }
  }

  async orderRecord(principal: Principal, account: UserVenueAccount, venueClientOrderId: string): Promise<VenueOrderRecordOfOurs> {
    const cloid = venueClientOrderId.trim().toLowerCase();
    if (!/^0x[0-9a-f]{32}$/.test(cloid)) invalid('clientOrderId is the venue client order id (0x and 32 hex)');
    const venue = await this.venue();
    const placed = venue.orderHistory ? (await venue.orderHistory(account)).value.find((r) => r.order.venueClientOrderId === cloid) : null;
    const rawOrder = placed?.order ?? (await venue.orderByClientId(account, cloid)).value;
    if (!rawOrder) throw new UserVenueDoorError('no such order on this account', 'trade.venue_order_not_found', 404);
    const [labels, rows, sent] = await Promise.all([
      this.readOrderLabels(principal.userId, account, [cloid]),
      this.deps.store.listByPrefix(principal.userId, AMEND_KEY_PREFIX),
      this.deps.store.sentBuilderFeeOrders(account.venueId, account, [cloid]),
    ]);
    const order = this.enrichOrder(rawOrder, labels);
    const charged = sent.has(cloid)
      ? ((await this.deps.store.builderFeeOrders(account.venueId, [cloid], account)).get(cloid) ?? null)
      : null;
    let builderFee: VenueOrderRecordOfOurs['builderFee'] = null;
    if (charged !== null) {
      let published: Amount | null = null;
      try {
        const book = (await this.deps.builderFeesAt?.(placed?.placedAt ?? this.deps.now())) ?? null;
        const kind = await this.marketKind(venue, order.symbol).catch(() => null);
        const versioned = book && kind ? builderFeeOf(book, { venueId: account.venueId, symbol: order.symbol, kind }) : null;
        if (kind) published = ourRate(this.deps.builder, { kind, waits: onlyWaits(order), set: versioned?.feeBps ?? null });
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

  private async orderState(userId: string, row: StoredVenueAction, open?: OpenOrdersSnapshot | null): Promise<VenueOrderByKey> {
    const p = row.prepared;
    const base = {
      actionKey: row.businessKey,
      clientOrderKey: p.intent.kind === 'place_order' ? p.intent.clientOrderKey : row.businessKey,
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
    const doneKey = this.finishedKey(p.account, p.venueClientOrderId, open?.generation);
    const done = this.getFinished(doneKey);
    if (done) return { ...base, state: 'accepted', order: done.value, asOf: done.asOf };
    const recordedFinal = accepted?.order && VENUE_ORDER_FINAL[accepted.order.status] ? accepted : null;
    if (recordedFinal?.order) {
      this.keepFinished(doneKey, { value: recordedFinal.order, asOf: recordedFinal.asOf });
      return { ...base, state: 'accepted', order: recordedFinal.order, asOf: recordedFinal.asOf };
    }
    const unnamed = p.intent.kind === 'place_order' && p.intent.trigger?.trail ? goesUnnamed((await this.venue()).venue, p.intent) : false;
    const name = unnamed ? (accepted?.venueRef ?? null) : p.venueClientOrderId.toLowerCase();
    const resting = open && name !== null && sameVenueAccount(p.account, open.account) ? open.byId.get(name) : undefined;
    if (open && resting) {
      if (!accepted) {
        await this.deps.store.recordOutcome(
          userId,
          row.businessKey,
          { definite: true, accepted: true, venueRef: resting.venueOrderId, order: resting, asOf: open.asOf },
          this.deps.now(),
        );
      }
      if (VENUE_ORDER_FINAL[resting.status]) this.keepFinished(doneKey, { value: resting, asOf: open.asOf });
      return { ...base, state: 'accepted', order: resting, asOf: open.asOf };
    }
    if (accepted && open?.generation && this.ordersElsewhere.has(doneKey))
      return { ...base, state: 'accepted', order: accepted.order, asOf: accepted.asOf };
    const asked = this.deps.now();
    let read: Awaited<ReturnType<UserVenue['orderByClientId']>>;
    try {
      const venue = await this.venue();
      read = name === null ? await this.unnamedStop(venue, p) : await venue.orderByClientId(p.account, name);
    } catch (err) {
      if (!(err instanceof VenueRefusalError && err.refusal.code === 'venue_down')) throw err;
      return accepted
        ? { ...base, state: 'accepted', order: accepted.order, asOf: accepted.asOf }
        : { ...base, state: 'unknown', reason: 'venue_down', order: null, asOf: null };
    }
    if (open?.generation && read.account !== open.generation) {
      return accepted
        ? { ...base, state: 'accepted', order: accepted.order, asOf: accepted.asOf }
        : { ...base, state: 'unknown', reason: 'venue_down', order: null, asOf: null };
    }
    if (read.value) {
      if (!accepted) {
        await this.deps.store.recordOutcome(
          userId,
          row.businessKey,
          { definite: true, accepted: true, venueRef: read.value.venueOrderId, order: read.value, asOf: read.asOf },
          this.deps.now(),
        );
      }
      if (VENUE_ORDER_FINAL[read.value.status]) {
        this.keepFinished(this.finishedKey(p.account, p.venueClientOrderId, read.account), { value: read.value, asOf: read.asOf });
      }
      return { ...base, state: 'accepted', order: read.value, asOf: read.asOf };
    }
    if (accepted) {
      if (open?.generation) this.keepElsewhere(doneKey, row);
      return { ...base, state: 'accepted', order: accepted.order, asOf: accepted.asOf };
    }
    const lapsed = await this.lapsedUnanswered(userId, row, asked);
    if (lapsed) return { ...base, state: 'refused', refusal: lapsed.refusal, order: null, asOf: lapsed.asOf };
    return { ...base, state: 'unknown', reason: 'not_on_venue_yet', order: null, asOf: read.asOf };
  }

  private async venueClock(account: UserVenueAccount): Promise<number> {
    try {
      return (await (await this.venue()).positions(account)).asOf.getTime();
    } catch (error) {
      if (error instanceof VenueRefusalError && error.refusal.code === 'venue_down') return Number.NaN;
      throw error;
    }
  }

  /** Its answer was lost, and the exchange holds it under a number that nobody here has heard: it is found by what it is and when it went out. */
  private async unnamedStop(
    venue: UserVenue,
    { account, intent, preparedAt, signedExpiryMs }: PreparedVenueAction,
  ): Promise<AsOf<UserVenueOrder | null>> {
    const trail = intent.kind === 'place_order' ? intent.trigger?.trail : null;
    if (!venue.trailingStopPlaced || intent.kind !== 'place_order' || !trail)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'venue_down',
        detail: 'a stop without a name cannot be looked up here',
      });
    const madeAt = preparedAt.getTime();
    return venue.trailingStopPlaced(
      account,
      { symbol: intent.symbol, side: intent.side, amount: intent.amount, trail },
      {
        since: new Date(madeAt - CLOCKS_APART_MS),
        until: new Date((signedExpiryMs ?? madeAt + UNNAMED_LANDS_MS) + CLOCKS_APART_MS),
      },
    );
  }

  private async cannotLand(prepared: PreparedVenueAction, at: Date): Promise<boolean> {
    const lapses = lapsesAt(prepared);
    if (lapses === undefined || at.getTime() < lapses) return false;
    return prepared.signedExpiryMs === undefined || (await this.venueClock(prepared.account)) >= lapses;
  }

  private async lapsedUnanswered(
    userId: string,
    row: StoredVenueAction,
    at: Date,
  ): Promise<(VenueSubmitOutcome & { definite: true; accepted: false }) | null> {
    const unsent = await this.neverLeft(row);
    if (unsent) return unsent;
    const { expiresAtMs, signedExpiryMs } = row.prepared;
    if (expiresAtMs === undefined || !(await this.cannotLand(row.prepared, at))) return null;
    const claimUntil = new Date(at.getTime() + SEND_CLAIM_MS);
    if (!(await this.deps.store.claimSend(userId, row.businessKey, { at, until: claimUntil }))) return null;
    let claimCleared = false;
    try {
      const recorded = await this.deps.store.recordOutcome(
        userId,
        row.businessKey,
        {
          definite: true,
          accepted: false,
          refusal: {
            venueId: row.prepared.venueId,
            code: 'nonce_rejected',
            detail: `signed and never answered, and the venue has no record of it; ${
              signedExpiryMs === undefined ? 'its nonce window closed' : 'it expired'
            } at ${new Date(expiresAtMs).toISOString()}, so the venue can never apply it`,
          },
          asOf: at,
        },
        at,
        claimUntil,
      );
      if (recorded.claimCleared) claimCleared = true;
      return recorded.outcome.definite && !recorded.outcome.accepted ? recorded.outcome : null;
    } finally {
      if (!claimCleared) await this.deps.store.releaseSend(userId, row.businessKey, claimUntil);
    }
  }
}

function readBackOfOutcome(p: PreparedVenueAction, o: VenueSubmitOutcome): SubmitAnswer['readBack'] {
  if (o.definite) return null;
  if (p.intent.kind === 'place_orders') {
    return { venueClientOrderIds: p.intent.orders.map((order) => venueClientOrderId(p.venueId, order.clientOrderKey)) };
  }
  if (p.intent.kind === 'cancel_orders') {
    return { venueClientOrderIds: p.intent.orders.map((order) => order.venueClientOrderId) };
  }
  if (p.intent.kind === 'replace_order') {
    return { venueClientOrderIds: [p.intent.venueClientOrderId, venueClientOrderId(p.venueId, p.intent.order.clientOrderKey)] };
  }
  return p.venueClientOrderId ? { venueClientOrderId: p.venueClientOrderId } : { nonce: p.nonce };
}

interface PastPricesAsk {
  readonly symbols: readonly string[];
  readonly every: VenueCandleInterval;
  readonly count: number;
}
/** As many as an exchange is asked for at once. */
const AT_ONCE = 4;
/** What isn't here by then is left out, so that one slow market doesn't keep all the others. */
const ONE_BY_ONE_WAITS_MS = 1_500;
/** The same from an exchange that tells of one market at a time. */
async function pastPricesOneByOne(venue: UserVenue, { symbols, every, count }: PastPricesAsk, now: Date) {
  const left = [...symbols];
  const value: VenuePastPrices[] = [];
  let asOf = now;
  const work = async () => {
    for (let symbol = left.shift(); symbol !== undefined; symbol = left.shift()) {
      try {
        const read = await venue.candles?.(symbol, every, count);
        if (!read) return;
        if (read.asOf < asOf) asOf = read.asOf;
        const bars = read.value.map((c) => ({
          openMs: c.openAt.getTime(),
          open: formatAmount(c.openPrice),
          high: formatAmount(c.highPrice),
          low: formatAmount(c.lowPrice),
          close: formatAmount(c.closePrice),
        }));
        value.push(pastPricesOf(symbol, every, bars));
      } catch (err) {
        if (!(err instanceof VenueRefusalError)) throw err;
      }
    }
  };
  await atMost(ONE_BY_ONE_WAITS_MS, Promise.all(Array.from({ length: AT_ONCE }, work)));
  left.length = 0;
  return { asOf, value: [...value] };
}

const NOTHING_TOLD: ReadonlyMap<string, AsOf<VenueSpotNow>> = new Map();
/** Every coin's best prices and newest trade out of one answer. Empty from a venue that has no such answer: there each coin is asked. */
async function spotNow(venue: UserVenue): Promise<ReadonlyMap<string, AsOf<VenueSpotNow>>> {
  const read = await (venue.spotNow?.() ?? Promise.resolve(null)).catch(() => null);
  return new Map(read?.value.map((one) => [one.symbol, { ...read, value: one }]));
}

function annualised(rate: Amount, intervalSeconds: number | null): Amount | null {
  if (intervalSeconds === null) return null;
  try {
    return annualisedFundingRate({ rate, intervalSeconds });
  } catch {
    return null;
  }
}
