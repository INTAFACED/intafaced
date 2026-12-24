import { useSummit } from '../summit/summit-context';
import { widerThanCap, worstPriceSlippageBps } from './order-slippage';
import { leverageFieldId } from './leverage-field';
import { marketMarginId } from './MarketMarginStep';
import { MarginStep, leverageDraftOf, type LeverageDraft } from './MarginStep';
import { lateStop } from './exit-figures';
import { ExitResultRows, exitResultsOf, type ExitResults } from './exit-results';
import { LateStop } from './late-stop';
import { StopsCover, useStopsCoverAfter } from './stops-cover-after';
import { stopPastLiquidation } from './stop-past-liquidation';
import { useCrossAvailable } from './use-cross-available';
import { Fragment, useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { ticketTimeInForce, useBalance, useDeskView } from './desk-view';
import { useAppProduct } from '@intafaced/ui/product';
import { DecimalInput, Disclosure, KeyValue, ListSelect, TextField } from '@intafaced/ui/lit/templates';
import { Button, ButtonLink, Checkbox, Field, Segmented, Select, Switch, useToastIfAny } from '@intafaced/ui/lit';
import { useLocation } from '../../../../app/location';
import { accountSheetHref } from '../perps/account-sheet-address';
import { askedNow } from '../../../../shared/asked-now';
import { displayAmount, displayCents, formatAmount, parseAmount } from '../../../../shared/money';
import { amountAtStep, moneyUnit, priceAtTick } from '../../venue/own-step';
import { useMounted, useTimeout, useWhenSet } from '../../../../shared/outside';
import { STALE_AFTER_MS } from './data';
import { UNKNOWN, fmtPrice } from '../../../../data/format';
import { answerIsYoungerThan, freshAsOfNow, useAccountPollMs, useVenueRead } from '../../venue/shared-read';
import { useVenueBest } from '../../venue/live-reads';
import {
  canonicalDecimal,
  draftId,
  keys,
  leverageTimes,
  onStep,
  sumDecimals,
  type AsOf,
  type KeptSignature,
  type OrderIntent,
  type ProtectionCreated,
  type ProtectionRequest,
  type VenueMarket,
  type VenuePosition,
  type VenuePreview,
  type VenueLegOutcome,
  type VenueIntent,
  type VenueUp,
} from '../../venue-api';
import {
  Known,
  OutcomeLine,
  VENUE_POLL_MS,
  heldKeys,
  heldTags,
  outcomeText,
  useVenueApi,
  useWhenConnected,
  word,
  type ActionResult,
  type RunAction,
  type VenueAccount,
} from '../../venue/VenueKit';
import { SessionOffer } from '../../venue/SessionOffer';
import { ReviewDialog, builderApproved, carriesBuilderFee, requiredBuilderFeeBps } from '../../venue/VenueReview';
import { type AroundSend, keyOf, surelyNotSent, type VenueActions } from '../../venue/send-action';
import { natureOf } from '../../venue/unanswered';
import { becameOf, type WaitInReview } from '../../venue/waited-order';
import { REVIEW_SETTLE_MS } from '../../venue/use-send-review';
import { venueCopy } from '../../venue/venue-copy';
import { refusedText } from '../../venue/venue-words';
import { futuresVenueCopy } from './venue-copy';
import { newOrdersStopped, slippageLimit, valueOf, valuedAt, type NewOrdersStopped } from '../desk/venue-desk';
import { REVIEWED_INSTEAD, bestIsFresh } from '../desk/at-once';
import type { useInstantPlacement } from '../desk/instant';
import { PERP_ONE_CLICK_MAX_QUOTE } from '@intafaced/contracts/trade-instant-preferences';
import { sendsAtOnce } from './one-click';
import { oneClickCopy } from './one-click-copy';
import { OneClickSays, OneClickSwitch } from './OneClickSwitch';
import { betaRooms } from '../../../../app/beta-volt';
import { useEmbeddedWalletAddress } from '../../../protocol';
import { priceStepOf } from '../perps/price-step';
import { NO_STANDING, useStandingOrder } from '../perps/ticket-defaults';
import { useReveal } from '../../../../shared/reveal';
import { keepRowsInRoom } from '../../../../shared/rows-in-room';
import {
  ENTRY_KINDS,
  bookAtTrigger,
  entryAsked,
  firesNow,
  isEntryKind,
  triggerOf,
  type EntryKind,
  type WaitingEntry,
} from '../../venue/waiting-entry';
import { WaitingEntryFields, WaitingEntryRows, firesNowText } from './WaitingEntryParts';
import { waitingEntryCopy } from './waiting-entry-copy';
import { RoutedReview } from './VenueRoutes';
import { ProtectDialog, refusalOf, useApproveProtectionAgent, useExitSigner, useSignPrepared, type Refusal } from './VenueProtect';
import { exitStands, readExitBack } from './exit-read-back';
import {
  entryAnswer,
  entryKeyOf,
  readExitsNow,
  sentTogether,
  signsExitsWithEntry,
  type ExitLeg,
  type SentTogether,
  type TogetherAsked,
} from './exits-with-entry';
import { useEntryExits } from './EntryExits';
import { venueProtectCopy } from './venue-protect-copy';
import { liquidationEstimateOf, openingFeeBps, ticketSummary } from './ticket-summary';
import { feeRows } from './ticket-fee-rows';
import { AccountLastsRow, HomeShutRow } from './HonestLines';
import { WaitingOrdersRow } from './WaitingOrdersRow';
import { useTicketFundingRow } from './TicketFunding';
import { TicketExit } from './TicketExit';
import { TicketSize } from './TicketSize';
import {
  EXIT_UNITS,
  NOTHING_ASKED,
  NO_EXIT,
  TYPED_AS,
  blankDraft,
  handTyped,
  standingSize,
  useHeldWhile,
  useTicketDraft,
  type ExitEntry,
  type SizeUnit,
  type TicketDraft,
} from './ticket-draft';
import { ticketEntryCopy } from './ticket-entry-copy';
import { exitPriceOf, exitResultAt, exitShownIn, type ExitBasis, type ExitKind } from './ticket-exits';
import { fillEstimate, stopRefused, type Quotes } from './typed-trade';
import { roomMargin, roomSize, roomTaken, type RoomFor } from './opening-room';
import { largestSize, nearestStep, shareOfSize, sizeOfShare, toCents, type ShareSize } from './ticket-size';
import { sizeBelowMinimum, sizeFromValue, sizingPrice, type ValueSize } from './value-size';
import { centsUp, marginShortfall, openingShare, openingSize, type OpeningOrder } from './margin-short';
import type { FeeWait } from './own-rates';
import { PointedRefusal, PointedRisk } from './PointedRisk';
import { useAccountSummary } from '../perps/account-summary';
import { isRiskAmount, riskedIn, useRiskAmount } from './risk-amount';
import { lossAtStop, lossInCents, riskFees, sizeFromRisk, type RiskFees, type RiskSize } from './risk-strip';
import { ChecklistSettings, ChecklistTicks } from './PreTradeChecklist';
import { deviceStore, firstUnticked, holdsOrder, readChecklist, type Checklist } from './pre-trade-checklist';
import { VenueSplitReview, type SplitReviewData } from './VenueSplitReview';
import { LadderFields, ladderRefusalText } from './LadderFields';
import { ladderCopy } from './ladder-copy';
import { ladderTotals, planLadder } from './ladder-plan';
import { TierWaits, VenueTierConfirm } from './VenueTierConfirm';
import { DailyLossConfirm, DeskDailyLoss, DailyLossRefused, dailyLossRefusal } from '../../risk/DailyLossParts';
import {
  advisoryReached,
  coolDownRefusal,
  coolDownWarns,
  counted,
  tradeLimitRefusal,
  tradeLimitWarns,
  useCoolDown,
  useDailyLoss,
  useTradeLimit,
} from '../../risk/daily-loss-source';
import { CooldownConfirm, CooldownRefused } from '../../risk/CooldownParts';
import { TradeLimitConfirm, TradeLimitRefused } from '../../risk/TradeLimitParts';
import { orderWords, positionEffect, useStatedEffect } from './position-effect';
import { venueRiskCopy } from './venue-risk-copy';
import {
  bpsToPercent,
  clampToBand,
  marginAssetChoices,
  planSplitOrders,
  projectedVenueTier,
  roomLeft,
  takenAssets,
} from './venue-risk-logic';
import { canonical, exitSource, exitWrongSide, limitRests, protectionClientId } from './venue-protect-logic';
import type { ProtectionKind, RoutePreview } from '../../venue-api';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import { PricesAway } from '../../venue/PricesAway';
import { usePricesAway } from '../../venue/prices-away';
import { deskName } from '../../venue/desk-name';
import { CancelAsked, type CancelAsk } from '../desk/CancelAsked';
import { RenewedNotice, renewedFrom, useReviewRenewal, type PriceShown, type Renewed } from './review-renewal';
import { useTierTick } from './OpeningHolds';

const OFF_STEP_STILL_REFUSED_PRECISION = 18;
/**
 * External: The venue holds these as its own trigger orders (Hyperliquid: `t.trigger` with `tpsl`), or our engine runs
 * them where the venue judges none (a trailing stop). Each closes a position held on the market, so choosing one opens
 * that position's exit orders, set to this kind.
 */
const EXIT_TYPES = [
  'stop_market',
  'stop_limit',
  'take_profit',
  'take_profit_limit',
  'trailing_stop',
] as const satisfies readonly ProtectionKind[];
const isExitType = (x: string): x is (typeof EXIT_TYPES)[number] => (EXIT_TYPES as readonly string[]).includes(x);
const ORDER_LABEL = /^[A-Za-z0-9._:-]{1,36}$/;

const STOPPED_WORDS = {
  delisted_here: 'Stopped delisted here',
  close_only: 'Stopped close only',
  routing_stopped: 'Stopped routing stopped',
  delisted: 'Stopped delisted',
  halted: 'Stopped halted',
} as const satisfies Record<NewOrdersStopped, string>;
const STILL_CLOSES: ReadonlySet<NewOrdersStopped> = new Set(['delisted_here', 'close_only']);

export function percentOf(fraction: string): string {
  const negative = fraction.startsWith('-');
  const [whole = '0', part = ''] = (negative ? fraction.slice(1) : fraction).split('.');
  const padded = part.padEnd(2, '0');
  const int = `${whole}${padded.slice(0, 2)}`.replace(/^0+(?=\d)/, '');
  const rest = padded.slice(2).replace(/0+$/, '');
  const out = rest ? `${int}.${rest}` : int;
  return negative && /[1-9]/.test(out) ? `-${out}` : out;
}

export interface TicketFill {
  size: string;
  price?: string;
  review?: boolean;
  /** `byKey`: Enter on a typed line asked for it, so the next Enter sends it from its review. */
  whole?: { value?: string; plan?: TicketPlan; byKey?: true };
  /** `pointed`: the stop was picked on the chart, so its review has the field to change the risk. */
  take?: { risk: string; stop: string; target: string | null; pointed?: true };
  /** The waiting order this comes from. */
  waited?: WaitInReview | undefined;
}
interface Refused {
  readonly why: string;
  readonly code: string | null;
}
/** The rest of a trade typed in one line. All of it goes in the ticket, or none of the order does. */
export interface TicketPlan {
  readonly risk: string;
  readonly stop: ExitEntry | null;
  readonly target: ExitEntry | null;
}
/** An order that is in the ticket whole and is about to be reviewed. `byRisk`: its size waits for the fees and for what the account is worth. */
interface WholeOrder {
  readonly byRisk?: true;
  readonly plan?: true;
  readonly byKey?: boolean;
}
export interface TicketHandle {
  fill(side: 'buy' | 'sell', fill: TicketFill): void;
  key(side: 'buy' | 'sell', type: 'market' | 'limit'): void;
  focusSize(): void;
  sayMissing?(): void;
  review?(): void;
  sizeKey(at: number): void;
}

type TicketPart = 'size' | 'price' | 'trigger' | ExitKind;
type PressStage = 'checking' | 'sent' | null;
/** One press with one-click trading on: the position it was pressed over, and whether the switch still stands. */
interface OnePressAt {
  readonly held: string;
  readonly stillOn: Promise<boolean>;
}
interface AtOnceAsked {
  readonly press: Pick<OnePressAt, 'held'>;
  readonly exits: boolean;
  readonly sizedFromRisk: boolean;
  readonly priceMoved: boolean;
}

const orderShown = (intent: OrderIntent, route: RoutePreview | null = null): PriceShown => ({
  price: intent.price ?? '',
  size: intent.amount,
  orders: 1,
  venue: route?.chosen?.displayName ?? null,
  fillsAt: route?.chosen?.cost.averagePrice ?? null,
});
const splitShown = (orders: readonly OrderIntent[]): PriceShown => ({
  ...orderShown(orders[0]!),
  size: sumDecimals(orders.map((one) => one.amount)),
  orders: orders.length,
});

function marketDeadline(limit: number | null, asOf: string | null) {
  if (limit === null || asOf === null) return limit;
  const time = Date.parse(asOf);
  return time > Date.now() + STALE_AFTER_MS.strip ? 0 : Math.min(limit, time + STALE_AFTER_MS.strip);
}

export function Ticket({
  status,
  market,
  owner,
  account,
  run: sends,
  resend: sendsAgain,
  side,
  setSide,
  chosenTif,
  chooseTif,
  approval = null,
  feeWait = null,
  oneClick,
  handle,
}: {
  status: VenueUp;
  market: VenueMarket;
  owner: string;
  account: VenueAccount;
  run: RunAction;
  resend: VenueActions['resend'];
  side: 'buy' | 'sell';
  setSide: (s: 'buy' | 'sell') => void;
  chosenTif: VenueTimeInForce | null;
  chooseTif: (tif: VenueTimeInForce) => void;
  approval?: ((cancel: () => void, byKey: boolean) => ReactNode) | null;
  feeWait?: FeeWait | null;
  oneClick: ReturnType<typeof useInstantPlacement>;
  handle?: Ref<TicketHandle>;
}) {
  const summit = useSummit();
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const view = useDeskView();
  const tellRefused = (code: string | undefined, message: string) =>
    view.events?.answered({ kind: 'refused', code, message, beforeWallet: true });
  const here = useLocation();
  const [routed, setRouted] = useState<{
    intent: OrderIntent;
    route: RoutePreview;
    expiresAt: number | null;
    worth: string | null;
    exits: ExitLeg[];
    results: ExitResults | null;
    together: SentTogether | null;
    renewed: Renewed | null;
    byKey: boolean;
  } | null>(null);
  const routedAsked = useRef<TogetherAsked | null>(null);
  const desktop = useAppProduct() === 'desktop';
  const offersLimit = market.orderTypes.includes('limit');
  const [typingAt, setTypingAt] = useState<TicketPart | null>(null);
  const saved = useStandingOrder('perpetual', market.symbol, market.orderTypes);
  const standing = useHeldWhile(typingAt === 'size', desktop ? saved : NO_STANDING);
  const {
    draft,
    typed: ownDraft,
    edit,
    sent,
    touched,
  } = useTicketDraft({
    owner,
    market: `${status.venue.id}:${market.symbol}`,
    blank: blankDraft(offersLimit || !market.orderTypes.includes('market') ? 'limit' : 'market', market.quoteAsset),
    offers: (kept) => market.orderTypes.includes(kept.type) && (!kept.ladder || offersLimit) && (kept.entersOn === null || desktop),
    standing,
  });
  const defaultSize = standingSize(ownDraft, standing);
  const { type, ladder, ladderDraft, fromRisk, risk, priceTyped, adjustPrice, marginAsset, reduceOnly, label, typedIn, exitUnit } = draft;
  const typedSize = draft.size;
  const typedPrice = draft.price;
  const unit = draft.unit ?? (view.orders?.sizeUnit === 'quote' ? 'quote' : 'base');
  const limitTif = ticketTimeInForce(draft.tif ?? chosenTif, view.orders, market.timeInForce);
  const ownTif = limitTif !== ticketTimeInForce(null, view.orders, market.timeInForce);
  useWhenSet(draft.tif !== null && draft.tif !== chosenTif ? draft.tif : null, chooseTif);
  const e = ticketEntryCopy.useCopy().t;
  const [attached, setAttached] = useState<Attached | null>(null);
  const [exitType, setExitType] = useState<(typeof EXIT_TYPES)[number] | null>(null);
  const p = venueProtectCopy.useCopy().t;
  const r = venueRiskCopy.useCopy().t;
  const l = ladderCopy.useCopy().t;
  const w = waitingEntryCopy.useCopy().t;
  const o = oneClickCopy.useCopy().t;
  const signPrepared = useSignPrepared(owner);
  const exitSignatures = useRef(new Map<string, KeptSignature>());
  const attaching = useRef(false);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner);
  const approveAgent = useApproveProtectionAgent(owner);
  const entryExits = useEntryExits(owner);
  const best = useVenueBest(market.symbol);
  const accountPollMs = useAccountPollMs(owner);
  const leverageSet = useVenueRead(
    (signal) => venue.leverage(owner, market.symbol, signal),
    `lev:${owner}:${market.symbol}`,
    accountPollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const roomNow = useVenueRead(
    (signal) => venue.openingRoom(owner, market.symbol, signal),
    `room:${owner}:${market.symbol}`,
    accountPollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [problemCode, setProblemCode] = useState<string | null>(null);
  const [problemAt, setProblemAt] = useState<TicketPart | null>(null);
  const [clears, setClears] = useState(0);
  const exitTyped = useRef<Record<ExitKind, string>>({ take_profit: '', stop_loss: '' });
  const [bandRefusal, setBandRefusal] = useState<string | null>(null);
  const [reviews, setReviews] = useState(0);
  const [priceCorrected, setPriceCorrected] = useState<{ asked: string; applied: string } | null>(null);
  const [splitOffer, setSplitOffer] = useState<{
    parts: string[];
    capLabel: string;
    price: string;
    worth: string | null;
    priceCorrected: { asked: string; applied: string } | null;
    side: 'buy' | 'sell';
    type: 'limit' | 'market';
    request: number;
    expiresAt: number | null;
  } | null>(null);
  const [splitReview, setSplitReview] = useState<
    (Omit<SplitReviewData, 'tier'> & { expiresAt: number | null; worth: string | null; renewed: Renewed | null }) | null
  >(null);
  const [splitResult, setSplitResult] = useState<ActionResult | null>(null);
  const [splitPlaced, setSplitPlaced] = useState<{
    count: number;
    legs: Array<{ size: string; price: string; status: string }>;
  } | null>(null);
  const dailyLossRead = useDailyLoss(owner, { terms: true });
  const dailyLoss = dailyLossRead.status === 'ready' ? counted(dailyLossRead.data) : null;
  const coolDownRead = useCoolDown(owner);
  const coolDown = coolDownRead.status === 'ready' ? coolDownRead.data : null;
  const tradeLimitRead = useTradeLimit(owner);
  const tradeLimit = tradeLimitRead.status === 'ready' ? tradeLimitRead.data : null;
  const [lossAccepted, setLossAccepted] = useState(false);
  const [coolAccepted, setCoolAccepted] = useState(false);
  const [tradesAccepted, setTradesAccepted] = useState(false);
  const [checklist, setChecklist] = useState<Checklist>(() => readChecklist(deviceStore(), owner));
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [checklistWait, setChecklistWait] = useState<string | null>(null);
  const [review, setReview] = useState<{
    request: number;
    intent: OrderIntent;
    preview: AsOf<VenuePreview>;
    expiresAt: number | null;
    priceCorrected: { asked: string; applied: string } | null;
    plan: { risk: string; stop: string; loss: string; now: string | null } | null;
    worth: string | null;
    exits: ExitLeg[];
    results: ExitResults | null;
    together: SentTogether | null;
    meets: string | null;
    renewed: Renewed | null;
    byKey: boolean;
  } | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [last, setLast] = useState<ActionResult | null>(null);
  const [cancelling, setCancelling] = useState<CancelAsk | null>(null);
  const [ring, setRing] = useState<'buy' | 'sell' | null>(null);
  const [, keepRisk] = useRiskAmount();
  /** The stop picked on the chart this review is for. Its risk can be changed in the review; `typed` is an amount not reviewed yet, and
   * `refused` is why the last one has no review: it stays on the screen until the next one is answered. */
  const [pointed, setPointed] = useState<{ stop: string; typed: string | null; changed: boolean; refused: Refused | null } | null>(null);
  const [resized, setResized] = useState<object | null>(null);
  const notices = useToastIfAny();
  /** The waiting order this ticket was filled with, as it was filled. Until it went out, or the ticket is filled or cleared again. */
  const waited = useRef<{ order: WaitInReview; symbol: string; side: 'buy' | 'sell'; fill: TicketFill } | null>(null);
  /** Null once the person made another order of it: that one is their own, and the waiting one still asks in the list. */
  const waitedHere = (): WaitInReview | null => {
    const held = waited.current;
    if (!held || held.symbol !== market.symbol || held.side !== side || reduceOnly || ladder || draft.entersOn !== null) return null;
    const { price, size: coins, whole } = held.fill;
    const sameSize = whole?.value ? typedIn === 'quote' && draft.value === whole.value : typedIn === 'base' && typedSize === coins;
    return sameSize && (price === undefined ? !priceTyped : priceTyped && typedPrice === price) ? held.order : null;
  };
  /** Whatever the ticket sends for it leaves under one name, also when it goes in parts. A cancel or a fee is no part of it. */
  const once = (intent: VenueIntent, name = keyOf(intent, undefined)) => {
    const order = natureOf(intent) === null ? null : waitedHere();
    if (!order) return {};
    const around: AroundSend = (send, proof) => order.send(name, send, becameOf, proof);
    return { around };
  };
  const run: RunAction = (intent, opts) => sends(intent, { ...once(intent, opts?.actionKey), ...opts });
  const resend: VenueActions['resend'] = (intent, opts) => sendsAgain(intent, { ...once(intent), ...opts });
  const answered = (answer: ActionResult, partlySent = false) => {
    if (partlySent || !surelyNotSent(answer)) waited.current = null;
    const accepted = answer.kind === 'outcome' && answer.outcome.accepted;
    if (accepted && !partlySent) {
      writesOfThePress.current = true;
      sent(true);
      noExitTyped();
    } else if (partlySent || answer.kind === 'unknown') sent(false);
    setLast(answer);
    notices?.add({ title: outcomeText(v, answer) });
  };
  const noExitTyped = () => {
    exitTyped.current = { take_profit: '', stop_loss: '' };
    setClears((n) => n + 1);
  };
  const counter = useRef(0);
  const sending = useRef(false);
  const keysHeld = useMemo(() => heldKeys(owner), [owner]);
  const tags = useMemo(() => heldTags(owner), [owner]);
  const hold = (answer: ActionResult, intent: OrderIntent) => {
    if ((answer.kind === 'outcome' || answer.kind === 'unknown') && answer.clientOrderId) {
      keysHeld.set(answer.clientOrderId, intent.clientOrderKey);
      if (label.trim() !== '') tags.set(answer.clientOrderId, label.trim());
    }
  };
  const assets = marginAssetChoices(market, account.balances.data?.value.map((b) => b.asset) ?? null);
  const offered = market.orderTypes.filter((x): x is 'limit' | 'market' => x === 'limit' || x === 'market');
  const band = market.priceBand?.known ? market.priceBand.value : null;
  const slippageCap = best.data?.slippageCapBps ?? null;
  const marketBound = (on: 'buy' | 'sell') =>
    best.data && best.data.slippageCapBps.known
      ? slippageLimit(on, best.data.value, best.data.slippageCapBps.value, market.tickSize)
      : null;
  const bookPrice = (on: 'buy' | 'sell') => {
    const book = best.data?.value;
    const meets = on === 'buy' ? book?.ask : book?.bid;
    const rests = on === 'buy' ? book?.bid : book?.ask;
    return (limitTif === 'ALO' ? rests : meets) ?? null;
  };
  const holdsEntries = status.entersOnTrigger === true && market.kind === 'perpetual' && exitSource(market.triggerSources) === 'mark';
  const waiting: WaitingEntry | null = !ladder && draft.entersOn !== null ? { kind: draft.entersOn, price: draft.triggerPrice } : null;
  const untouched = !priceTyped && typedPrice === '';
  const worstOnceTriggered = (at: string) =>
    slippageCap?.known ? slippageLimit(side, { symbol: market.symbol, ...bookAtTrigger(at) }, slippageCap.value, market.tickSize) : null;
  const price = waiting
    ? type === 'market'
      ? (worstOnceTriggered(waiting.price) ?? '')
      : typedPrice.trim() || waiting.price.trim()
    : untouched
      ? ((type === 'market' ? marketBound(side) : bookPrice(side)) ?? '')
      : typedPrice;
  const resetPrice = (next: string) => edit({ price: next, priceTyped: false });
  const entry = price.trim() || (type === 'limit' || waiting ? null : marketBound(side));
  const heldPosition = account.positions.data?.value.find((x) => x.symbol === market.symbol);
  const inForce = heldPosition ?? leverageSet.data?.value ?? undefined;
  const bookNow: Quotes | null = best.data?.value ?? null;
  const quotes = waiting ? bookAtTrigger(waiting.price) : bookNow;
  const builderFeeBps = status.builder?.feeBps ?? null;
  const feesAtRisk: RiskFees = { ...riskFees(market, status.builder?.feeBps ?? null), venueUnread: feeWait !== null };
  /** A risk typed as a percentage is a part of what the account is worth. */
  const accountWorth = useAccountSummary(fromRisk ? owner : null);
  const risked = riskedIn(risk, accountWorth.data?.value ?? null, market.quoteAsset);
  const worthStillRead = fromRisk && !risked.ok && risked.reason === 'share_unread' && accountWorth.failure === null;
  const riskSized = (on: 'buy' | 'sell', at: string | null, book: Quotes | null = quotes): RiskSize => {
    if (!risked.ok) return risked;
    const stop = exitPriceOf('stop_loss', draft.stopLoss, exitBasis(on, fillEstimate(on, at, book), ''));
    return sizeFromRisk({
      risk: risked.amount,
      entry: at,
      stop: stop.ok ? stop.price : '',
      mark: market.mark.known ? market.mark.value : null,
      lot: market.lotSize,
      side: on,
      fees: feesAtRisk,
      minNotional: market.minOrderNotional ?? null,
    });
  };
  const sized = fromRisk && !ladder ? riskSized(side, entry) : null;
  const riskRefusal = (refused: Extract<RiskSize, { ok: false }>, on: 'buy' | 'sell') =>
    refused.reason !== 'fee_unread'
      ? riskSizeText(t, refused, market, on)
      : feeWait?.detail
        ? t('risk_size_fee_held', { venue: status.venue.displayName, detail: feeWait.detail })
        : t('risk_size_fee_unread', { venue: status.venue.displayName });
  const lossShown = sized?.ok && risked.ok ? lossInCents(sized.lossAtStop, risked.amount) : undefined;
  const sizeOf = (from: typeof sized) => (from ? (from.ok ? from.size : '') : typedSize);
  const value = typedIn === 'quote' && !fromRisk && !ladder ? draft.value : null;
  const share = typedIn === 'share' && !fromRisk && !ladder ? draft.share : null;
  const sizeAt = entry === null ? null : sizingPrice(type, side, entry, quotes?.bid ?? null);
  const bought = value === null ? null : sizeOfValue(value, sizeAt, quotes?.ask ?? null, side);
  const sizeId = useId();
  const shortId = useId();
  const availableId = useId();
  const awayId = useId();
  const stoppedId = useId();
  const away = usePricesAway(market.symbol);
  const exitPosition = heldPosition && parseAmount(heldPosition.size) > 0n ? heldPosition : null;
  const leverageDraft = draft.leverage;
  const setLeverageDraft = (leverage: LeverageDraft) => edit({ leverage });
  const chosenLeverage = leverageDraftOf(market, leverageSet.data?.value ?? null, leverageSet.data !== null, leverageDraft).unsignedSetting;
  const ticketBook = best.data ? { bestBid: best.data.value.bid, bestAsk: best.data.value.ask } : null;
  const { free: crossAvailable } = useCrossAvailable(market, {
    owner,
    wanted: (chosenLeverage ?? inForce)?.marginMode === 'cross',
    heldNow: account.positions.data?.value,
  });
  const inUse = chosenLeverage ?? inForce;
  const figuresOf = (on: 'buy' | 'sell', kind: 'limit' | 'market', amount: string, at: string | null, book: Quotes | null) =>
    ticketSummary({
      crossAvailable,
      market,
      side: on,
      type: kind,
      book: book && { bestBid: book.bid, bestAsk: book.ask },
      size: amount,
      entry: at,
      fillAt: fillEstimate(on, at, book),
      position: inUse,
      held: heldPosition,
      reduceOnly,
      builderFeeBps,
    });
  const ladderPlan = ladder ? planLadder(ladderDraft, typedSize, market, reduceOnly) : null;
  const ladderSums = ladderPlan?.ok
    ? ladderTotals(ladderPlan.rungs, {
        market,
        side,
        book: ticketBook,
        position: inUse,
        held: heldPosition,
        reduceOnly,
        builderFeeBps,
      })
    : null;
  const balances = account.balances.data?.value ?? null;
  const backing = marginAsset === market.quoteAsset ? (market.marginBalance ?? null) : marginAsset;
  const marginAssetTaken = (takenAssets(market) ?? [market.quoteAsset]).includes(marginAsset);
  const emptyAccount = balances !== null && !balances.some((b) => /[1-9]/.test(b.total));
  const exchangeRoom = marginAssetTaken ? (roomNow.data?.value ?? null) : null;
  /** A market with a margin account of its own takes nothing from the main one, so the main balance never stands in for what it holds. */
  const ownMargin = market.marginAccount?.known === true;
  const roomUnread = ownMargin && marginAssetTaken && status.walletReads != null && exchangeRoom === null;
  /** The exchange's own figures for one side. Without them a market on the main account works from the balance, which is never more. */
  const roomFor = (on: 'buy' | 'sell'): RoomFor | null =>
    exchangeRoom && { room: exchangeRoom, side: on, leverageBps: inUse?.leverageBps ?? exchangeRoom.leverageBps, held: heldPosition };
  const ownRoom = roomFor(side);
  const mainFree = balances?.find((b) => b.asset === backing)?.free ?? null;
  const free = ownRoom
    ? roomMargin(ownRoom)
    : ownMargin || !marginAssetTaken || balances === null || backing === null
      ? null
      : (mainFree ?? (emptyAccount ? '0' : null));
  const totalOf = (figures: { margin: string | null; fee: string | null } | null) =>
    figures?.margin != null && figures.fee !== null ? sumDecimals([figures.margin, figures.fee]) : null;
  const largestFor = (on: 'buy' | 'sell', kind: 'limit' | 'market', at: string | null, book: Quotes | null) => {
    const own = reduceOnly ? null : roomFor(on);
    if (own) return roomSize(own, { type: kind, price: at, waits: waiting !== null }, market.lotSize);
    return largestSize({
      free,
      price: at,
      leverage: inUse ? String(inUse.leverageBps / 10_000) : null,
      feeBps: at === null ? null : openingFeeBps(market, kind, on, at, book && { bestBid: book.bid, bestAsk: book.ask }, builderFeeBps),
      lot: market.lotSize,
      reduceOnly,
      against: heldPosition && (heldPosition.side === 'long') !== (on === 'buy') ? heldPosition.size : null,
      costOf: (amount) => totalOf(figuresOf(on, kind, amount, at, book)),
    });
  };
  const hasWait = waiting !== null;
  const hasQuotes = quotes !== null;
  const quoteBid = quotes?.bid ?? null;
  const quoteAsk = quotes?.ask ?? null;
  const largest = useMemo(() => {
    if (ladder) return null;
    const book: Quotes | null = hasQuotes ? { bid: quoteBid, ask: quoteAsk } : null;
    const own: RoomFor | null =
      !reduceOnly && exchangeRoom
        ? { room: exchangeRoom, side, leverageBps: inUse?.leverageBps ?? exchangeRoom.leverageBps, held: heldPosition }
        : null;
    if (own) return roomSize(own, { type, price: sizeAt, waits: hasWait }, market.lotSize);
    return largestSize({
      free,
      price: sizeAt,
      leverage: inUse ? String(inUse.leverageBps / 10_000) : null,
      feeBps:
        sizeAt === null ? null : openingFeeBps(market, type, side, sizeAt, book && { bestBid: book.bid, bestAsk: book.ask }, builderFeeBps),
      lot: market.lotSize,
      reduceOnly,
      against: heldPosition && (heldPosition.side === 'long') !== (side === 'buy') ? heldPosition.size : null,
      costOf: (amount) => {
        const figures = ticketSummary({
          crossAvailable,
          market,
          side,
          type,
          book: book && { bestBid: book.bid, bestAsk: book.ask },
          size: amount,
          entry: sizeAt,
          fillAt: fillEstimate(side, sizeAt, book),
          position: inUse,
          held: heldPosition,
          reduceOnly,
          builderFeeBps,
        });
        return figures?.margin != null && figures.fee !== null ? sumDecimals([figures.margin, figures.fee]) : null;
      },
    });
  }, [
    ladder,
    hasQuotes,
    quoteBid,
    quoteAsk,
    reduceOnly,
    exchangeRoom,
    side,
    inUse,
    heldPosition,
    type,
    sizeAt,
    hasWait,
    market,
    free,
    builderFeeBps,
    crossAvailable,
  ]);
  const shared = share === null ? null : sizeOfShare(share, largest, market.lotSize);
  const size = bought ? (bought.ok ? bought.size : '') : shared ? (shared.ok ? shared.size : '') : sizeOf(sized);
  const summary = ladder ? null : figuresOf(side, type, size, sizeAt, quotes);
  const fillAt = fillEstimate(side, entry, quotes);
  const exits = { basis: exitBasis(side, fillAt, size), take_profit: draft.takeProfit, stop_loss: draft.stopLoss } as const;
  const exitNow = (kind: ExitKind) => exitPriceOf(kind, exits[kind], exits.basis);
  const stopNow = exitNow('stop_loss');
  const stopLoss = stopNow.ok ? stopNow.price : '';
  const fundingRow = useTicketFundingRow(market, side);
  const liquidationEstimate = liquidationEstimateOf(summary);
  const coveredByAccount = side === 'buy' && summary?.liquidationOnAccount != null && parseAmount(summary.liquidationOnAccount) === 0n;
  const stopPast = stopPastLiquidation({ side, stop: stopLoss, liquidation: liquidationEstimate, reduceOnly });
  const quoted = (value: string | null) => (value === null ? t('At review') : `${displayAmount(value)} ${market.quoteAsset}`);
  const inCents = (value: string | null) => (desktop && value !== null ? `${displayCents(value)} ${market.quoteAsset}` : quoted(value));
  const priced = (value: string | null) => (value === null ? t('At review') : fmtPrice(value, market.tickSize));
  const smallSize =
    bought || sized || reduceOnly || sizeAt === null
      ? null
      : sizeBelowMinimum({
          size,
          price: sizeAt,
          worthAt: valuedAt(side, sizeAt, quotes?.ask ?? null),
          lot: market.lotSize,
          minNotional: market.minOrderNotional ?? null,
        });
  const balance = useBalance();
  const ownWallet = useEmbeddedWalletAddress();
  const costs = ladder ? ladderSums : summary;
  const marginPlusOpeningFee = totalOf(costs);
  const roomOrders = ladder
    ? ladderPlan?.ok
      ? ladderPlan.rungs.map((rung) => ({ type: 'limit' as const, price: rung.price, waits: false, size: rung.size }))
      : null
    : [{ type, price: sizeAt, waits: waiting !== null, size }];
  const fits = ownRoom !== null && largest !== null && !isAbove(size, largest);
  const lacks = fits
    ? null
    : marginShortfall({
        cost: ownRoom ? roomOrders && roomTaken(ownRoom, roomOrders) : marginPlusOpeningFee,
        free,
        reduceOnly,
        side,
        size,
        position: heldPosition,
      });
  const short = waiting ? null : lacks;
  const marginUnread = roomUnread && !waiting && !reduceOnly && openingSize({ reduceOnly, side, size, position: heldPosition }) !== 0n;
  const noMargin = short !== null || marginUnread;
  const movesFromMain = ownMargin && short !== null && mainFree !== null && !isAbove(short, mainFree);

  function chooseEntry(kind: EntryKind) {
    clearChecks();
    if (!holdsEntries) {
      setProblemCode('trade.venue.not_offered');
      return setProblem(w('Not offered', { kind: word(v, 'type', kind), venue: status.venue.displayName }));
    }
    const then = waiting || !offered.includes('market') ? type : 'market';
    edit({ entersOn: kind, type: then, ladder: false, reduceOnly: false, fromRisk: false, takeProfit: NO_EXIT, stopLoss: NO_EXIT });
    if (!waiting) resetPrice('');
    noExitTyped();
  }

  function chooseType(x: 'limit' | 'market' | 'ladder') {
    const next = x === 'ladder' ? 'limit' : x;
    if (next !== type || waiting) resetPrice('');
    edit({ type: next, ladder: x === 'ladder', entersOn: null });
    if (x === 'ladder')
      edit({ unit: 'base', typedIn: 'base', size: defaultSize ? '' : size, fromRisk: false, takeProfit: NO_EXIT, stopLoss: NO_EXIT });
    clearChecks();
  }

  function clearTicketKeepingSideAndType() {
    edit(NOTHING_ASKED);
    noExitTyped();
    setResult(null);
    setLast(null);
    clearChecks();
  }

  function clearTicket() {
    waited.current = null;
    clearTicketKeepingSideAndType();
    edit({ fromRisk: false });
  }

  /** The size worked out from the risk becomes one that can be typed over. */
  function ownSize() {
    edit({ fromRisk: false, unit: 'base', typedIn: 'base', size });
    clearChecks();
  }

  function chooseUnit(next: SizeUnit) {
    if (desktop) return edit({ unit: next });
    edit({ unit: next, typedIn: next, size: '', value: '', share: '' });
    clearChecks();
  }

  /** A size typed over the one worked out from the risk is the person's own from there on. */
  function typeSize(as: SizeUnit, text: string) {
    edit({ ...(fromRisk ? { fromRisk: false, unit: as } : {}), typedIn: as, [TYPED_AS[as]]: text });
    clearChecks();
  }

  function typeExit(kind: ExitKind, entry: ExitEntry) {
    edit(kind === 'take_profit' ? { takeProfit: entry } : { stopLoss: entry });
    clearChecks();
  }

  const onTicket = { side, type, price, size, sized, value, share, follows: type === 'market' && untouched, waits: waiting };

  interface TicketTerms {
    readonly side: 'buy' | 'sell';
    readonly draft: TicketDraft;
    readonly price: string;
    readonly priceTyped: boolean;
    readonly limitTif: VenueTimeInForce;
  }
  const sameTerms = (a: TicketTerms, b: TicketTerms): boolean =>
    a.side === b.side &&
    a.price === b.price &&
    a.priceTyped === b.priceTyped &&
    a.limitTif === b.limitTif &&
    a.draft.type === b.draft.type &&
    a.draft.entersOn === b.draft.entersOn &&
    a.draft.triggerPrice === b.draft.triggerPrice &&
    a.draft.ladder === b.draft.ladder &&
    a.draft.ladderDraft.start === b.draft.ladderDraft.start &&
    a.draft.ladderDraft.end === b.draft.ladderDraft.end &&
    a.draft.ladderDraft.count === b.draft.ladderDraft.count &&
    a.draft.typedIn === b.draft.typedIn &&
    a.draft.size === b.draft.size &&
    a.draft.value === b.draft.value &&
    a.draft.share === b.draft.share &&
    a.draft.fromRisk === b.draft.fromRisk &&
    a.draft.risk === b.draft.risk &&
    a.draft.adjustPrice === b.draft.adjustPrice &&
    a.draft.marginAsset === b.draft.marginAsset &&
    a.draft.takeProfit.unit === b.draft.takeProfit.unit &&
    a.draft.takeProfit.text === b.draft.takeProfit.text &&
    a.draft.stopLoss.unit === b.draft.stopLoss.unit &&
    a.draft.stopLoss.text === b.draft.stopLoss.text &&
    a.draft.reduceOnly === b.draft.reduceOnly &&
    a.draft.label === b.draft.label &&
    a.draft.tif === b.draft.tif &&
    a.draft.sizeTyped === b.draft.sizeTyped &&
    a.draft.typeChosen === b.draft.typeChosen;
  const termsOf = (asked: TicketDraft): TicketTerms => ({
    side,
    draft: asked,
    price: priceTyped ? typedPrice : '',
    priceTyped: priceTyped && typedPrice !== '',
    limitTif,
  });
  const ticketNow = termsOf(draft);
  const ownTicketNow = termsOf(ownDraft);
  const request = useRef(0);
  const heldEmpty = useRef(false);
  const initialTicket = useRef(ownTicketNow);
  const ticketSeen = useRef(ticketNow);
  const writesOfThePress = useRef(false);
  if (writesOfThePress.current) {
    writesOfThePress.current = false;
    ticketSeen.current = ticketNow;
  } else if (!sameTerms(ticketNow, ticketSeen.current)) {
    ticketSeen.current = ticketNow;
    request.current++;
  }
  const expiresAt = review?.expiresAt ?? routed?.expiresAt ?? splitReview?.expiresAt ?? null;
  const [expiredAt, setExpiredAt] = useState<number | null>(null);
  const expired = expiresAt !== null && expiredAt === expiresAt;
  useTimeout(() => setExpiredAt(expiresAt), expiresAt === null || expired ? null : Math.max(0, expiresAt - Date.now()));
  function priceExpired() {
    if (expiresAt === null || (!expired && Date.now() < expiresAt)) return false;
    setExpiredAt(expiresAt);
    return true;
  }
  const elsewhere = routed?.route.chosen && routed.route.chosen.venueId !== status.venue.id ? routed.route.chosen.displayName : null;
  const intentReviewed = review?.intent ?? routed?.intent ?? splitReview?.orders[0] ?? null;
  const reviewShown = review ?? routed ?? splitReview;
  const priceShown = splitReview ? splitShown(splitReview.orders) : intentReviewed && orderShown(intentReviewed, routed?.route);
  const orderReviewed = intentReviewed && {
    side: intentReviewed.side,
    size: splitReview ? sumDecimals(splitReview.orders.map((one) => one.amount)) : intentReviewed.amount,
    reduceOnly: intentReviewed.reduceOnly,
  };
  const stated = useStatedEffect(
    reviewShown,
    orderReviewed,
    elsewhere !== null || account.positions.data === null ? 'unread' : (heldPosition ?? 'none'),
  );
  function exitThatWouldFireNow(): string | null {
    const legs = review?.exits ?? routed?.exits ?? [];
    if (!intentReviewed || stated.sent || !market.mark.known || exitSource(market.triggerSources) !== 'mark') return null;
    const waits = entryAsked(intentReviewed);
    if (waits) return entryFiresAt(waits, intentReviewed.side, market.mark.value);
    const { side: on, type: kind, timeInForce, price: at, reduceOnly: reduces } = intentReviewed;
    const crosses = (on === 'buy' ? quotes?.ask : quotes?.bid) ?? market.mark.value;
    if (reduces || (kind === 'limit' && at !== undefined && limitRests(on, timeInForce, at, crosses))) return null;
    const mark = market.mark.value;
    const passed = legs.find(([leg, price]) => exitWrongSide(on, leg, price, mark));
    return passed ? t(`exit_wrong_side_${on}_${passed[0]}`, { price: priceAtTick(mark, market.tickSize), asset: market.quoteAsset }) : null;
  }
  /** Somebody asked for a price that the market is already past: the order goes through at once, or the venue turns it down. */
  function passedEntry(): string | null {
    if (intentReviewed?.type !== 'limit' || intentReviewed.trigger || intentReviewed.price === undefined) return null;
    const { side: on, price: at, timeInForce } = intentReviewed;
    const now = bookNow ? (on === 'buy' ? bookNow.ask : bookNow.bid) : market.mark.known ? market.mark.value : null;
    if (now === null || !(on === 'buy' ? isAbove(at, now) : isAbove(now, at))) return null;
    const said = { price: priceAtTick(at, market.tickSize), now: priceAtTick(now, market.tickSize), asset: market.quoteAsset };
    return t(`entry_passed_${timeInForce === 'ALO' ? 'only_waits' : 'now'}_${on}`, said);
  }
  function entryFiresAt(waits: WaitingEntry, on: 'buy' | 'sell', mark: string | null): string | null {
    return mark !== null && firesNow(on, waits, mark) ? firesNowText(w, waits, { side: on, mark, market }) : null;
  }
  async function markNow(): Promise<string | null> {
    const read = await venue.markets();
    const mark = read.ok ? read.data.value.find((m) => m.symbol === market.symbol)?.mark : undefined;
    return mark?.known ? mark.value : null;
  }
  const exitPassed = exitThatWouldFireNow();
  const exitPassedNow = useRef(exitPassed);
  exitPassedNow.current = exitPassed;
  const outOfDate = () => !renewal.settled || priceExpired() || stated.changedNow() || exitPassedNow.current !== null;
  const said = intentReviewed && orderWords(t, stated.effect, intentReviewed.side, market.symbol);
  function mayBeSentAgain(answer: ActionResult) {
    if (answer.kind === 'rejected' || answer.kind === 'wallet_failed') stated.mayBeSentAgain();
  }
  function matchesMarket(preview: AsOf<VenuePreview>) {
    return preview.value.symbol === market.symbol && preview.value.kind === market.kind;
  }
  const offer = splitOffer && splitOffer.request === request.current ? splitOffer : null;

  function exitBasis(on: 'buy' | 'sell', at: string | null, amount: string, asked = { type, price }): ExitBasis {
    const opens = openingSize({ reduceOnly: false, side: on, size: amount, position: heldPosition });
    const known = feeWait === null;
    const withOurs = (bps: string | null) => (bps === null || !known ? null : sumDecimals([bps, builderFeeBps ?? '0']));
    const basis: ExitBasis = {
      side: on,
      entry: at,
      size: opens === null ? '' : formatAmount(opens),
      entryFeeBps:
        at === null || !known
          ? null
          : openingFeeBps(
              market,
              asked.type,
              on,
              asked.type === 'limit' ? asked.price : at,
              quotes && { bestBid: quotes.bid, bestAsk: quotes.ask },
              builderFeeBps,
            ),
      exitFeeBps: withOurs(market.takerFeeBps.known ? market.takerFeeBps.value : null),
      stepAt: (near) => priceStepOf(market, near),
    };
    if (draft.takeProfit.unit !== 'r') return basis;
    const stop = exitPriceOf('stop_loss', draft.stopLoss, basis);
    return { ...basis, stop: stop.ok ? stop.price : null };
  }

  function offStepText(at: string, key: 'Price off step' | 'exit_off_step') {
    const step = priceStepOf(market, at);
    return e(key, { step, near: nearestStep(at, step, 'near') });
  }

  function shareText(refused: Extract<ShareSize, { ok: false }>) {
    switch (refused.reason) {
      case 'unread':
        return e('share_unread', { base: deskName(market.baseAsset), quote: market.quoteAsset });
      case 'none':
        return reduceOnly ? e('share_none_reduce', { symbol: deskName(market.symbol) }) : e('share_none');
      case 'below_lot':
        return e('share_below_lot', { lot: market.lotSize, base: deskName(market.baseAsset) });
      default:
        return e(`share_${refused.reason}`);
    }
  }

  function sizeOfValue(typed: string, at: string | null, ask: string | null, on: 'buy' | 'sell'): ValueSize {
    const openingOrderMinimum = market.minOrderNotional ?? null;
    return sizeFromValue({
      value: typed,
      price: at,
      lot: market.lotSize,
      minNotional: reduceOnly ? null : openingOrderMinimum,
      worthAt: valuedAt(on, at, ask),
    });
  }

  function clearChecks(renews = false) {
    setProblem(null);
    setProblemAt(null);
    setProblemCode(null);
    setBandRefusal(null);
    setPriceCorrected(null);
    setSplitOffer(null);
    setSplitPlaced(null);
    if (renews) return;
    tierTick.clear();
    setWholeOrder(null);
  }

  const stopped = newOrdersStopped(market);
  const stillCloses = stopped !== null && STILL_CLOSES.has(stopped);
  const orderStopped = stopped !== null && !(stillCloses && reduceOnly);
  const stoppedText =
    stopped === null
      ? null
      : [
          t(STOPPED_WORDS[stopped], { symbol: deskName(market.symbol), venue: status.venue.displayName }),
          ...(stillCloses && !reduceOnly && waiting === null ? [t('Stopped turn on reduce-only')] : []),
        ].join(' ');
  /** The order whose review opens as soon as what it is worked out from is read: once, and only while the person still waits for it. */
  const [wholeOrder, setWholeOrder] = useState<WholeOrder | null>(null);
  const reviewWhole = (whole: WholeOrder) => {
    askedNow(() => setWholeOrder(null));
    setWholeOrder(whole);
  };
  const feesStillRead = feeWait !== null && feeWait.detail === null;
  useWhenSet(wholeOrder?.byRisk && (feesStillRead || worthStillRead) ? null : wholeOrder, (whole) => {
    setWholeOrder(null);
    void openReview({ ...onTicket, plan: whole.plan === true, byKey: whole.byKey === true });
  });
  useWhenSet(worthStillRead ? null : resized, () => {
    setResized(null);
    void resizeReview();
  });
  useImperativeHandle(handle, () => ({
    fill(on, fill) {
      const { size: given, price: at, review: opens = true, whole, take, waited: order } = fill;
      waited.current = order ? { order, symbol: market.symbol, side: on, fill } : null;
      setWholeOrder(null);
      const mine = take?.pointed ? handTyped(ownDraft, side) : null;
      if (take && mine) {
        if (mine.side !== on) return setSide(mine.side);
        if (mine.noStop !== null) return;
        const bySize = mine.size !== null;
        setPointed(bySize ? null : { stop: take.stop, typed: null, changed: false, refused: null });
        exitTyped.current = { ...exitTyped.current, stop_loss: '' };
        edit({
          stopLoss: { unit: 'price', text: take.stop },
          ...(bySize ? {} : { fromRisk: true, risk: take.risk, exitUnit: exitUnit === 'money' ? 'price' : exitUnit }),
        });
        clearChecks();
        return reviewWhole(bySize ? {} : { byRisk: true });
      }
      setPointed(take?.pointed ? { stop: take.stop, typed: null, changed: false, refused: null } : null);
      if (take) {
        clearTicketKeepingSideAndType();
        setSide(on);
        edit({
          ladder: false,
          entersOn: null,
          reduceOnly: false,
          fromRisk: true,
          risk: take.risk,
          type: 'market',
          price: at ?? '',
          priceTyped: at !== undefined,
          exitUnit: 'price',
          stopLoss: { unit: 'price', text: take.stop },
          takeProfit: take.target === null ? NO_EXIT : { unit: 'price', text: take.target },
        });
        return reviewWhole({ byRisk: true });
      }
      if (whole) {
        clearTicketKeepingSideAndType();
        edit({ reduceOnly: false });
      }
      const plan = whole?.plan ?? null;
      const asksWhole: WholeOrder | null =
        whole && (given || whole.value || plan?.risk)
          ? { ...(plan ? { byRisk: true as const, plan: true as const } : {}), byKey: whole.byKey === true }
          : null;
      const typedIn = whole?.value ? 'quote' : 'base';
      setSide(on);
      const keepsSize = given === '' && !whole;
      edit({
        ladder: false,
        entersOn: null,
        fromRisk: Boolean(plan?.risk),
        ...(keepsSize ? {} : { unit: typedIn, typedIn, value: whole?.value ?? '', size: given }),
        ...(plan ? { risk: plan.risk, stopLoss: plan.stop ?? NO_EXIT, takeProfit: plan.target ?? NO_EXIT, exitUnit: 'price' } : {}),
      });
      clearChecks();
      if (at === undefined) {
        if (offered.includes('market')) {
          edit({ type: 'market' });
          resetPrice('');
        } else if (type === 'limit') resetPrice('');
        if (asksWhole) reviewWhole(asksWhole);
        return;
      }
      if (!offered.includes('limit')) {
        setProblemCode('trade.venue.not_offered');
        return setProblem(t('Ladder price no limit', { venue: status.venue.displayName, symbol: deskName(market.symbol), price: at }));
      }
      edit({ type: 'limit', price: at, priceTyped: true });
      if (whole) {
        if (asksWhole) reviewWhole(asksWhole);
        return;
      }
      const sizing = keepsSize ? { size: typedSize, value, share } : { size: given, value: null, share: null };
      if (opens) void openReview({ side: on, type: 'limit', price: at, sized: null, ...sizing });
    },
    key(on, kind) {
      waited.current = null;
      setSide(on);
      edit({ ladder: false, entersOn: null });
      clearChecks();
      if (!offered.includes(kind)) {
        setProblemCode('trade.venue.not_offered');
        return setProblem(
          t('Key not offered', { venue: status.venue.displayName, type: word(v, 'type', kind), symbol: deskName(market.symbol) }),
        );
      }
      edit({ type: kind });
      if (kind === 'market') {
        const bound = marketBound(on) ?? '';
        resetPrice('');
        const from = fromRisk ? riskSized(on, bound || null) : null;
        void openReview({ side: on, type: 'market', price: bound, size: sizeOf(from), sized: from, value, share, follows: true });
        return;
      }
      const at = bookPrice(on);
      edit({ price: at ?? '', priceTyped: at !== null });
      if (at === null) {
        const missing =
          limitTif === 'ALO' ? (on === 'buy' ? 'Key no bid to rest' : 'Key no ask to rest') : on === 'buy' ? 'Key no ask' : 'Key no bid';
        return setProblem(t(missing));
      }
      const from = fromRisk ? riskSized(on, at) : null;
      void openReview({ side: on, type: 'limit', price: at, size: sizeOf(from), sized: from, value, share });
    },
    focusSize() {
      const box = document.getElementById(sizeId);
      if (!(box instanceof HTMLInputElement)) return;
      box.focus();
      box.select();
    },
    review: () => reviewWhole({}),
    sizeKey(at) {
      const amount = standing.keys.amounts[at];
      if (amount === undefined || fromRisk || ladder || (standing.keys.unit === 'share' && largest === null)) return;
      typeSize(standing.keys.unit, amount);
    },
  }));

  const onDesk = useMounted();
  const pressed = useRef<PressStage>(null);
  const [pressStage, showPressStage] = useState<PressStage>(null);
  const setPressStage = (next: PressStage) => {
    pressed.current = next;
    showPressStage(next);
  };
  /** The second half of a double press finds nothing to send. */
  useTimeout(() => setPressStage(null), pressStage === 'sent' ? REVIEW_SETTLE_MS : null);
  const heldNow = heldPosition ? `${heldPosition.side}:${heldPosition.size}` : 'none';
  const mayGoAtOnce = useRef<(order: OrderIntent, said: VenuePreview | null, also: AtOnceAsked) => boolean>(() => false);
  /** While the last order has no answer, the next one is looked at first. */
  const pressSends = desktop && oneClick.on && last?.kind !== 'unknown';

  const pendingReview = useRef<number | null>(null);
  const reviewed = useRef<{ asked: Parameters<typeof previewOrder>[0]; request: number } | null>(null);
  const mayRenew = () =>
    expiresAt !== null && !stated.sent && !stated.changedNow() && !sending.current && reviewed.current?.request === request.current;
  const asking =
    approval && (review || routed || splitReview)
      ? approval(
          () => {
            leaveRenewal();
            setReview(null);
            setRouted(null);
            setSplitReview(null);
          },
          (review ?? routed)?.byKey === true,
        )
      : null;
  const renewal = useReviewRenewal({
    shown: reviewShown,
    onScreen: asking === null,
    endsAt: expiresAt,
    may: mayRenew,
    read: renewReview,
  });
  const renew = useRef(renewal.renew);
  renew.current = renewal.renew;
  const renewNow = () => void renew.current();
  const notRenewed = useRef<string | null>(null);
  if (problem !== null) notRenewed.current = problem;
  function expiredText() {
    if (!mayRenew()) return t('Quote expired');
    const why = renewal.failed ? notRenewed.current : null;
    return why === null ? t('Price renewing') : t('Price not renewed', { why });
  }
  const expiryNotice = stated.sent ? null : stated.changed ? t('Position changed') : expired ? expiredText() : exitPassed;
  const unsettled = expired || renewal.reading || !renewal.settled;
  const enterSaid = stated.sent ? null : unsettled ? 'renewing' : 'read first';
  const bringsStop = !ladder && !waiting && draft.stopLoss.text.trim() !== '';
  const coverAfter = useStopsCoverAfter(owner, heldPosition, { side, size: ladder ? typedSize : size, reduceOnly, bringsStop }, account);
  const stopReviewed = (review?.exits ?? routed?.exits ?? []).some(([kind]) => kind === 'stop_loss');
  const coverReviewed = useStopsCoverAfter(
    owner,
    heldPosition,
    orderReviewed && elsewhere === null && !stated.sent ? { ...orderReviewed, bringsStop: stopReviewed } : null,
    account,
  );
  const entryPassed = priceTyped && !stated.sent ? passedEntry() : null;
  const priceNotice = (
    <>
      {entryPassed ? (
        <p className="lt-callout lt-callout-warn" role="alert" data-testid="entry-passed">
          {entryPassed}
        </p>
      ) : null}
      {reviewShown?.renewed && priceShown && !expired && !stated.sent ? (
        <RenewedNotice was={reviewShown.renewed.was} now={priceShown} market={market} />
      ) : null}
      <StopsCover part={coverReviewed} className="lt-callout lt-callout-warn" />
    </>
  );
  function closedReview() {
    waitedHere()?.left();
  }
  function leaveRenewal() {
    if (renewal.reading) request.current++;
  }
  function refuseAt(at: TicketPart, text: string, code: string | null = null) {
    setProblemAt(at);
    setProblemCode(code);
    setProblem(text);
  }

  async function openReview(asked: Parameters<typeof previewOrder>[0] = onTicket) {
    if (!asked.atOnce) return requestReview((id) => previewOrder(asked, id));
    if (pressed.current) return;
    setPressStage('checking');
    setLast(null);
    let went = false;
    try {
      await requestReview(
        async (id) => {
          went = (await previewOrder(asked, id)) === 'sent';
          if (went) return;
          if (!onDesk.current) notices?.add({ title: o('Not sent left', { symbol: deskName(market.symbol) }) });
          else if (id !== request.current) setProblem(o('Not sent changed'));
        },
        { atOnce: true },
      );
    } finally {
      setPressStage(went ? 'sent' : null);
    }
  }

  /** The order went through every check its review would show. It goes only if nothing is left that a review would still say. */
  async function sendAtOnce(
    intent: OrderIntent,
    preview: AsOf<VenuePreview>,
    asked: AtOnceAsked & { press: OnePressAt; id: number },
  ): Promise<'sent' | 'review' | void> {
    const agreed = await asked.press.stillOn;
    if (!onDesk.current || asked.id !== request.current) return;
    if (!agreed || sending.current || !mayGoAtOnce.current(intent, preview.value, asked)) return 'review';
    sending.current = true;
    const answer = await run(intent, {
      instant: true,
      instantMaxQuote: PERP_ONE_CLICK_MAX_QUOTE,
      reviewedAt: preview.asOf,
    })
      .catch((): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null }))
      .finally(() => {
        sending.current = false;
      });
    if (answer.kind === 'refused' && answer.beforeWallet && REVIEWED_INSTEAD.has(answer.code ?? '')) return 'review';
    hold(answer, intent);
    answered(answer);
    account.reload();
    return 'sent';
  }

  /** An order that was pressed to go at once is not dropped by what is typed after it. */
  async function requestReview(load: (id: number) => Promise<unknown>, { split = false, atOnce = false } = {}) {
    if (orderStopped) return;
    if (review?.request === request.current || routed || splitReview || pendingReview.current === request.current) return;
    setReview(null);
    let id: number | null = null;
    if (!atOnce)
      askedNow(() => {
        if (id !== null && pendingReview.current === id) request.current++;
      });
    // Only now: asking drops the request before it, and the second half of a split order has the same number as its first.
    id = split ? request.current : ++request.current;
    pendingReview.current = id;
    try {
      await load(id);
    } finally {
      if (pendingReview.current === id) pendingReview.current = null;
    }
  }

  function leavePointed() {
    setPointed(null);
    setResized(null);
  }

  function askRisk() {
    const next = pointed?.typed;
    if (!pointed || next == null || stated.sent) return;
    writesOfThePress.current = true;
    setPointed({ ...pointed, refused: pointedWhy });
    edit({ risk: next });
    if (isRiskAmount(next.trim())) keepRisk(next.trim());
    setResized({});
  }

  /** The review for the amount now risked, in place of the one on the screen. When there is none to open, the old one goes too. */
  async function resizeReview() {
    const id = ++request.current;
    pendingReview.current = id;
    try {
      const opened = await previewOrder(onTicket, id);
      if (id !== request.current) return;
      if (opened !== true) setReview(null);
      setPointed((now) => now && { ...now, refused: null, typed: now.typed === risk ? null : now.typed });
    } finally {
      if (pendingReview.current === id) pendingReview.current = null;
    }
  }

  async function renewReview(): Promise<boolean> {
    if (!reviewed.current) return false;
    const { asked } = reviewed.current;
    const id = ++request.current;
    pendingReview.current = id;
    try {
      const opened = await previewOrder(asked, id, true);
      return opened === true || id !== request.current;
    } finally {
      if (pendingReview.current === id) pendingReview.current = null;
    }
  }

  async function previewOrder(
    asked: {
      side: 'buy' | 'sell';
      type: 'limit' | 'market';
      price: string;
      size: string;
      sized: typeof sized;
      value: string | null;
      share: string | null;
      follows?: boolean;
      waits?: WaitingEntry | null;
      /** Pressed on the key that said it sends at once: it goes out without its review if nothing in that review is still to be said. */
      atOnce?: OnePressAt | null;
      /** It came as one typed line, so its stop is held to the same rule here as it was there. */
      plan?: boolean;
      byKey?: boolean;
    },
    id: number,
    sameOrder = false,
  ): Promise<true | 'sent' | void> {
    const { side, type, price, value, share, follows = false, waits = null, atOnce = null, byKey = false } = asked;
    reviewed.current = { asked, request: id };
    let { size, sized } = asked;
    const ticketChangedSincePress = () => id !== request.current;
    clearChecks(sameOrder);
    if (orderStopped) return setProblem(stoppedText);
    if (!sameOrder) {
      writesOfThePress.current = true;
      setReviews((n) => n + 1);
      setResult(null);
      setAttached(null);
      setTicked(new Set());
      setChecklistWait(null);
    }
    const noPrice = () => setProblem(sameOrder ? t('No fresh price', { venue: status.venue.displayName }) : t('Quote expired'));
    const renewed = (now: PriceShown) =>
      sameOrder && reviewShown && priceShown ? renewedFrom({ shows: priceShown, renewed: reviewShown.renewed }, now) : null;
    const sizedAtSend = sized !== null && type === 'market' && follows;
    if (sized && !sized.ok && !(sizedAtSend && hangsOnEntry(sized))) {
      return refuseAt('size', riskRefusal(sized, side), `trade.risk_size.${sized.reason}`);
    }
    const taken = takenAssets(market);
    if (taken && !taken.includes(marginAsset))
      return setProblem(
        r('Margin not taken', {
          venue: status.venue.displayName,
          asset: marginAsset,
          symbol: deskName(market.symbol),
          taken: taken.join(', '),
        }),
      );
    if (!taken && marginAsset !== market.quoteAsset)
      return setProblem(t('Margin mismatch', { symbol: deskName(market.symbol), settle: market.quoteAsset, asset: marginAsset }));
    if (label.trim() !== '' && !ORDER_LABEL.test(label.trim())) return setProblem(t('Label bad'));
    const typedExits = (['stop_loss', 'take_profit'] as const).filter((kind) => exits[kind].text.trim() !== '');
    const unreadExit = (['stop_loss', 'take_profit'] as const).find(
      (kind) => exits[kind].text.trim() === '' && exitTyped.current[kind].trim() !== '',
    );
    if (!ladder && !reduceOnly && unreadExit) return refuseAt(unreadExit, e('exit_not_number'), 'trade.exit.not_number');
    if (!reduceOnly && typedExits[0] && exitSource(market.triggerSources) === null)
      return refuseAt(typedExits[0], exitsNotRested, 'trade.trigger_source_unset');
    if (!sizedAtSend && !(value ?? share ?? size).trim()) return refuseAt('size', v('Enter amount'));
    if (waits && !holdsEntries) return chooseEntry(waits.kind);
    if (waits && !isAbove(waits.price, '0')) return refuseAt('trigger', w('Enter trigger'));
    if (waits && !onStep(waits.price, priceStepOf(market, waits.price)))
      return refuseAt('trigger', offStepText(waits.price, 'Price off step'));
    const fillsNow = type === 'market' && !waits;
    const liveBest =
      best.live === true &&
      best.data &&
      best.data.value.symbol === market.symbol &&
      best.data.value.bid !== null &&
      best.data.value.ask !== null &&
      answerIsYoungerThan(best.data, 1_000)
        ? ({ ok: true as const, data: best.data } as const)
        : null;
    const now = fillsNow ? (liveBest ?? (await venue.bestPrices(market.symbol))) : null;
    if (ticketChangedSincePress()) return;
    if (now?.ok && now.data.value.symbol !== market.symbol) return setProblem(t('Review another market'));
    const automaticBound = fillsNow && (follows || !price.trim());
    if (automaticBound && !now?.ok) return noPrice();
    const receivedAt = Date.now();
    const expiresAt = fillsNow ? marketDeadline(receivedAt + STALE_AFTER_MS.strip, now?.ok ? freshAsOfNow(now.data) : null) : null;
    if (expiresAt !== null && !(expiresAt > receivedAt)) return noPrice();
    const freshBound =
      now?.ok && now.data.slippageCapBps.known ? slippageLimit(side, now.data.value, now.data.slippageCapBps.value, market.tickSize) : null;
    const typed = automaticBound ? (freshBound ?? '') : price;
    if (fillsNow && !follows && typed !== typedPrice) {
      writesOfThePress.current = true;
      edit({ price: typed });
    }
    if (!typed.trim()) return refuseAt('price', v('Enter price'));
    if (sized && sizedAtSend) {
      sized = riskSized(side, typed, now?.ok ? now.data.value : quotes);
      size = sizeOf(sized);
      if (!sized.ok) {
        return refuseAt('size', riskRefusal(sized, side), `trade.risk_size.${sized.reason}`);
      }
    }
    const typedAsBase = value === null && share === null;
    if (typedAsBase && notAboveZero(size)) return refuseAt('size', v('Amount not above zero'));
    if (typedAsBase && !onStep(size, market.lotSize))
      return refuseAt('size', v('Not a step', { field: v('Amount'), step: market.lotSize }));
    if (notAboveZero(typed)) return refuseAt('price', v('Price not above zero'));
    if (!onStep(typed, priceStepOf(market, typed)))
      return refuseAt('price', v('Not a step', { field: v('Price'), step: priceStepOf(market, typed) }));

    const askedPrice = canonicalDecimal(typed);
    const meets = now?.ok ? (side === 'buy' ? now.data.value.ask : now.data.value.bid) : null;
    if (meets && (side === 'buy' ? parseAmount(askedPrice) < parseAmount(meets) : parseAmount(askedPrice) > parseAmount(meets))) {
      return refuseAt(
        'price',
        t(side === 'buy' ? 'Worst price wrong side buy' : 'Worst price wrong side sell', {
          price: displayAmount(askedPrice),
          best: displayAmount(meets),
          quote: market.quoteAsset,
        }),
        'trade.venue.worst_price_wrong_side',
      );
    }
    let effectivePrice = askedPrice;
    let corrected: { asked: string; applied: string } | null = null;
    let outsideBand: string | null = null;

    if (type === 'limit' && band && !waits) {
      const check = clampToBand(askedPrice, band, market.tickSize);
      if (check.outside) {
        if (adjustPrice) {
          effectivePrice = check.adjusted;
          corrected = { asked: askedPrice, applied: effectivePrice };
          setPriceCorrected(corrected);
        } else {
          outsideBand = r('Price outside band', {
            price: askedPrice,
            quote: market.quoteAsset,
            venue: status.venue.displayName,
            low: priceAtTick(band.bandLow, market.tickSize),
            high: priceAtTick(band.bandHigh, market.tickSize),
            width: bpsToPercent(band.widthBps),
          });
          setBandRefusal(outsideBand);
        }
      }
    }

    const bookThen: Quotes | null = now?.ok ? now.data.value : waits ? bookAtTrigger(waits.price) : bookNow;
    const sizedAt = sizingPrice(type, side, effectivePrice, bookThen?.bid ?? null);
    const askNow = bookThen?.ask ?? null;
    const boughtNow = value === null ? null : sizeOfValue(value, sizedAt, askNow, side);
    if (boughtNow && !boughtNow.ok) {
      if (boughtNow.reason !== 'below_minimum')
        return boughtNow.reason === 'no_value' ? refuseAt('size', v('Enter amount')) : refuseAt('price', v('Enter price'));
      return refuseAt('size', `${belowMinimumText(t, boughtNow, market)} ${t('Nothing sent')}`, 'trade.below_min_notional');
    }
    const sharedNow = share === null ? null : sizeOfShare(share, largestFor(side, type, sizedAt, bookThen), market.lotSize);
    if (sharedNow && !sharedNow.ok) return refuseAt('size', shareText(sharedNow), `trade.share_size.${sharedNow.reason}`);
    const askedSize = boughtNow ? boughtNow.size : sharedNow ? sharedNow.size : canonicalDecimal(size);
    const smallNow =
      boughtNow || sized || reduceOnly
        ? null
        : sizeBelowMinimum({
            size: askedSize,
            price: sizedAt,
            worthAt: valuedAt(side, sizedAt, askNow),
            lot: market.lotSize,
            minNotional: market.minOrderNotional ?? null,
          });
    if (smallNow) {
      return refuseAt('size', `${belowMinimumText(t, smallNow, market)} ${t('Nothing sent')}`, 'trade.below_min_notional');
    }
    const exitBasisNow = exitBasis(side, fillEstimate(side, effectivePrice, bookThen), askedSize, { type, price: effectivePrice });
    const exitLegs: ExitLeg[] = [];
    for (const kind of typedExits) {
      const at = exitPriceOf(kind, exits[kind], exitBasisNow);
      if (at.ok && (reduceOnly || onStep(at.price, priceStepOf(market, at.price)))) exitLegs.push([kind, at.price]);
      else if (!reduceOnly)
        return at.ok
          ? refuseAt(kind, `${offStepText(at.price, 'exit_off_step')} ${t('Nothing sent')}`, 'trade.exit.off_step')
          : refuseAt(kind, e(at.reason === 'blank' ? 'exit_not_number' : `exit_${at.reason}`), `trade.exit.${at.reason}`);
    }
    const typedStop = asked.plan && !reduceOnly ? exitLegs.find(([kind]) => kind === 'stop_loss')?.[1] : undefined;
    const typedFrom = typedStop === undefined ? null : exitBasisNow.entry;
    const stopWhy =
      typedStop === undefined || typedFrom === null
        ? null
        : stopRefused(
            { side, entry: typedFrom, stop: typedStop, mark: market.mark.known ? market.mark.value : null },
            { market, builderBps: builderFeeBps },
          );
    if (stopWhy) {
      const near = stopWhy.nearest === null ? null : fmtPrice(stopWhy.nearest, market.tickSize);
      return refuseAt(
        'stop_loss',
        `${e(near === null ? 'exit_stop_close_none' : `exit_${stopWhy.reason}`, { near: near ?? '' })} ${t('Nothing sent')}`,
        `trade.exit.${stopWhy.reason}`,
      );
    }
    if (!reduceOnly && exitLegs.length > 0) {
      const [mark, bookRead] = await Promise.all([
        exitSource(market.triggerSources) === 'mark' ? markNow() : null,
        type === 'limit' && limitTif === 'GTC' ? (liveBest ?? venue.bestPrices(market.symbol)) : null,
      ]);
      if (ticketChangedSincePress()) return;
      const crosses = bookRead?.ok ? (side === 'buy' ? bookRead.data.value.ask : bookRead.data.value.bid) : mark;
      const rests = type === 'limit' && limitRests(side, limitTif, effectivePrice, crosses);
      const against = rests ? effectivePrice : mark;
      const wrong = against === null ? undefined : exitLegs.find(([leg, at]) => exitWrongSide(side, leg, at, against));
      if (wrong && against !== null) {
        return refuseAt(
          wrong[0],
          t(`exit_wrong_${rests ? 'entry' : 'side'}_${side}_${wrong[0]}`, {
            price: priceAtTick(against, market.tickSize),
            asset: market.quoteAsset,
          }),
          'trade.protection_wrong_side',
        );
      }
    }

    // Without a builder there is no fee of ours to pay, as the exits' own lines in the ticket count it.
    const paid = { ...feesAtRisk, builderBps: feesAtRisk.builderBps ?? '0' };
    const results = exitResultsOf({ exits: exitLegs, basis: exitBasisNow, worst: effectivePrice, fees: paid, reduceOnly });

    if (waits) {
      const mark = await markNow();
      if (ticketChangedSincePress()) return;
      if (mark === null) return refuseAt('trigger', `${w('Mark not read')} ${t('Nothing sent')}`, 'trade.no_reference_price');
      const fires = entryFiresAt(waits, side, mark);
      if (fires) return refuseAt('trigger', `${fires} ${t('Nothing sent')}`, 'trade.venue_entry_fires_now');
    }

    const worth = valueOf(askedSize, sizedAt);

    const split = planSplitOrders(askedSize, effectivePrice, market);
    if (split && waits) return refuseAt('size', w('Too large', { cap: split.capLabel }), 'trade.venue.order_above_venue_max');
    if (split) {
      if (!split.splitable) {
        setProblemCode('trade.venue.order_above_venue_max');
        setProblem(r('Order above cap unsplit', { venue: status.venue.displayName, cap: split.capLabel }));
      } else if (!reduceOnly && exitLegs.length > 0) {
        setProblemCode('trade.venue.order_above_venue_max');
        setProblem(r('Split exits refused', { venue: status.venue.displayName, cap: split.capLabel, count: String(split.parts.length) }));
      } else {
        const offered = {
          parts: split.parts,
          capLabel: split.capLabel,
          price: effectivePrice,
          worth,
          priceCorrected: corrected,
          side,
          type,
          request: id,
          expiresAt,
        };
        if (sameOrder && splitReview && !(await openSplitReview(offered, renewed))) return;
        if (ticketChangedSincePress()) return;
        setProblemCode('trade.venue.order_above_venue_max');
        setProblem(r('Order above cap', { venue: status.venue.displayName, cap: split.capLabel, count: String(split.parts.length) }));
        setSplitOffer(offered);
        return sameOrder && splitReview ? true : undefined;
      }
      return;
    }
    if (outsideBand) return;

    const trimmedLabel = label.trim();
    const offer = { status, market };
    const orderKey = keys.order(owner, market.symbol, draftId(Date.now(), counter.current++));
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: market.symbol,
      side,
      type,
      amount: askedSize,
      price: effectivePrice,
      timeInForce: type === 'market' ? 'IOC' : waits ? 'GTC' : limitTif,
      ...(waits ? { trigger: triggerOf(waits) } : {}),
      reduceOnly,
      clientOrderKey: signsExitsWithEntry(offer, reduceOnly, exitLegs) ? entryKeyOf(orderKey) : orderKey,
      builderFee: null,
      ...(trimmedLabel !== '' ? { label: trimmedLabel } : {}),
    };
    if (status.routes && !sized && !waits) {
      const route = await venue.routePreview(owner, intent);
      if (ticketChangedSincePress()) return;
      if (!route.ok) {
        if (!sameOrder) tellRefused(route.code, route.message);
        setProblemCode(route.code ?? null);
        return setProblem(refusedText(v, route.code, route.message));
      }
      const { chosen } = route.data;
      if (
        route.data.side !== intent.side ||
        canonicalDecimal(route.data.amount) !== canonicalDecimal(intent.amount) ||
        (chosen && chosen.preview.venueId !== chosen.venueId)
      )
        return setProblem(t('Review another order'));
      if (route.data.symbol !== intent.symbol || (chosen && !matchesMarket(chosen.preview))) return setProblem(t('Review another market'));
      const deadline = marketDeadline(expiresAt, chosen?.preview.asOf ?? null);
      if (deadline !== null && !(deadline > Date.now())) return noPrice();
      if (sameOrder && stated.changedNow()) return;
      setAttached(null);
      setSplitReview(null);
      const here = chosen?.venueId === status.venue.id;
      setRouted({
        intent,
        route: route.data,
        expiresAt: deadline,
        worth,
        exits: exitLegs,
        results,
        together: here ? sentTogether(intent, exitLegs, offer) : null,
        renewed: renewed(orderShown(intent, route.data)),
        byKey,
      });
      return true;
    }
    const preview = await venue.preview(owner, intent);
    if (ticketChangedSincePress()) return;
    if (!preview.ok) {
      if (!sameOrder) tellRefused(preview.code, preview.message);
      const fresh = preview.code === 'trade.venue.open_interest_above_cap' ? await venue.markets() : null;
      if (ticketChangedSincePress()) return;
      const now = fresh?.ok ? fresh.data.value.find((m) => m.symbol === market.symbol) : undefined;
      const room = now ? roomLeft(now) : null;
      const refused = refusedText(v, preview.code, preview.message);
      setProblemCode(preview.code ?? null);
      return setProblem(
        room === null ? refused : `${refused}. ${r('Room left', { room: displayAmount(room), base: deskName(market.baseAsset) })}`,
      );
    }
    if (!matchesMarket(preview.data)) return setProblem(t('Review another market'));
    const deadline = marketDeadline(expiresAt, preview.data.asOf);
    if (deadline !== null && !(deadline > Date.now())) return noPrice();
    if (sameOrder && stated.changedNow()) return;
    if (atOnce && !sameOrder) {
      const went = await sendAtOnce(intent, preview.data, {
        press: atOnce,
        exits: typedExits.length > 0,
        sizedFromRisk: sized !== null,
        priceMoved: corrected !== null,
        id,
      });
      if (went !== 'review') return went;
      if (ticketChangedSincePress()) return;
    }
    setSplitReview(null);
    const plannedStop = sized?.ok ? canonicalDecimal(exitLegs.find(([kind]) => kind === 'stop_loss')?.[1] ?? stopLoss) : null;
    setReview({
      request: id,
      intent,
      expiresAt: deadline,
      preview: preview.data,
      priceCorrected: corrected,
      plan:
        sized?.ok && plannedStop !== null
          ? {
              risk: risked.ok ? risked.amount : canonicalDecimal(risk),
              stop: plannedStop,
              loss: sized.lossAtStop,
              now: meets === null ? null : lossAtStop({ size: askedSize, entry: meets, stop: plannedStop, side, fees: feesAtRisk }),
            }
          : null,
      worth,
      exits: exitLegs,
      results,
      together: sentTogether(intent, exitLegs, offer),
      meets,
      renewed: renewed(orderShown(intent)),
      byKey,
    });
    return true;
  }

  async function openSplitReview(splitOffer = offer, renewed: ((now: PriceShown) => Renewed | null) | null = null): Promise<true | void> {
    if (!splitOffer || bandRefusal) return;
    const noPrice = () => setProblem(renewed ? t('No fresh price', { venue: status.venue.displayName }) : t('Quote expired'));
    const { side, type } = splitOffer;
    let deadline = splitOffer.expiresAt;
    if (deadline !== null && Date.now() >= deadline) {
      setSplitOffer(null);
      return noPrice();
    }
    const ticketChangedSincePress = () => splitOffer.request !== request.current;
    const most = status.ordersPerAction ?? 1;
    if (splitOffer.parts.length > most) {
      setProblemCode('trade.venue.not_offered');
      return setProblem(
        r('Split too many', {
          parts: r('Split order count', { count: splitOffer.parts.length }),
          venue: status.venue.displayName,
          max: r('Split order count', { count: most }),
        }),
      );
    }
    const actionKey = keys.split(owner, market.symbol, draftId(Date.now(), counter.current++));
    const trimmedLabel = label.trim();
    const orders: OrderIntent[] = splitOffer.parts.map((part, i) => ({
      kind: 'place_order',
      symbol: market.symbol,
      side,
      type,
      amount: part,
      price: splitOffer.price,
      timeInForce: type === 'market' ? 'IOC' : limitTif,
      reduceOnly,
      clientOrderKey: `${actionKey}:${i + 1}`,
      builderFee: null,
      ...(trimmedLabel !== '' ? { label: trimmedLabel } : {}),
    }));
    const previews: AsOf<VenuePreview>[] = [];
    for (const order of orders) {
      const answered = await venue.preview(owner, order);
      if (ticketChangedSincePress()) return;
      if (!answered.ok) {
        if (!renewed) tellRefused(answered.code, answered.message);
        setProblemCode(answered.code ?? null);
        return setProblem(refusedText(v, answered.code, answered.message));
      }
      if (!matchesMarket(answered.data)) return setProblem(t('Review another market'));
      deadline = marketDeadline(deadline, answered.data.asOf);
      if (deadline !== null && !(deadline > Date.now())) {
        setSplitOffer(null);
        return noPrice();
      }
      previews.push(answered.data);
    }
    if (renewed && stated.changedNow()) return;
    if (!renewed) setSplitResult(null);
    setSplitReview({
      actionKey,
      orders,
      previews,
      expiresAt: deadline,
      priceCorrected: splitOffer.priceCorrected,
      worth: splitOffer.worth,
      renewed: renewed?.(splitShown(orders)) ?? null,
    });
    return true;
  }

  async function openLadderReview(id: number) {
    writesOfThePress.current = true;
    const ticketChangedSincePress = () => id !== request.current;
    clearChecks();
    setReviews((n) => n + 1);
    setResult(null);
    setAttached(null);
    setTicked(new Set());
    setChecklistWait(null);
    const taken = takenAssets(market);
    if (taken && !taken.includes(marginAsset))
      return setProblem(
        r('Margin not taken', {
          venue: status.venue.displayName,
          asset: marginAsset,
          symbol: deskName(market.symbol),
          taken: taken.join(', '),
        }),
      );
    if (!taken && marginAsset !== market.quoteAsset)
      return setProblem(t('Margin mismatch', { symbol: deskName(market.symbol), settle: market.quoteAsset, asset: marginAsset }));
    const trimmedLabel = label.trim();
    if (trimmedLabel !== '' && !ORDER_LABEL.test(trimmedLabel)) return setProblem(t('Label bad'));
    const plan = planLadder(ladderDraft, typedSize, market, reduceOnly);
    if (!plan.ok) {
      setProblemCode(`trade.ladder.${plan.reason}`);
      return setProblem(ladderRefusalText(l, plan, market));
    }
    const most = status.ordersPerAction ?? 1;
    if (status.tradesSignedBy !== 'session_key' && plan.rungs.length > most) {
      setProblemCode('trade.venue.not_offered');
      return setProblem(l('Ladder too many', { venue: status.venue.displayName, most: String(most), count: String(plan.rungs.length) }));
    }
    const outside = band ? plan.rungs.find((rung) => clampToBand(rung.price, band, market.tickSize).outside) : undefined;
    if (band && outside) {
      setProblemCode('trade.venue.price_outside_venue_band');
      return setProblem(
        l('Ladder outside band', {
          price: displayAmount(outside.price),
          quote: market.quoteAsset,
          venue: status.venue.displayName,
          low: priceAtTick(band.bandLow, market.tickSize),
          high: priceAtTick(band.bandHigh, market.tickSize),
        }),
      );
    }
    const actionKey = keys.ladder(owner, market.symbol, draftId(Date.now(), counter.current++));
    const orders: OrderIntent[] = plan.rungs.map((rung, i) => ({
      kind: 'place_order',
      symbol: market.symbol,
      side,
      type: 'limit',
      amount: rung.size,
      price: rung.price,
      timeInForce: limitTif,
      reduceOnly,
      clientOrderKey: `${actionKey}:${i + 1}`,
      builderFee: null,
      ...(trimmedLabel !== '' ? { label: trimmedLabel } : {}),
    }));
    const previews: AsOf<VenuePreview>[] = [];
    for (const order of orders) {
      const answered = await venue.preview(owner, order);
      if (ticketChangedSincePress()) return;
      if (!answered.ok) {
        tellRefused(answered.code, answered.message);
        setProblemCode(answered.code ?? null);
        return setProblem(refusedText(v, answered.code, answered.message));
      }
      if (!matchesMarket(answered.data)) return setProblem(t('Review another market'));
      previews.push(answered.data);
    }
    setSplitResult(null);
    setSplitReview({ actionKey, orders, previews, expiresAt: null, priceCorrected: null, worth: null, renewed: null });
  }

  async function sendReviewed(sent: Omit<SplitReviewData, 'tier'>): Promise<{ answer: ActionResult; legs: VenueLegOutcome[] }> {
    const most = Math.max(1, status.ordersPerAction ?? 1);
    const legs: VenueLegOutcome[] = [];
    let answer: ActionResult = { kind: 'waiting' };
    for (let at = 0; at < sent.orders.length; at += most) {
      const chunk = sent.orders.slice(at, at + most);
      const whole = chunk.length === sent.orders.length;
      const key = whole ? sent.actionKey : `${sent.actionKey}:part-${at / most + 1}`;
      answer =
        chunk.length === 1 && !whole
          ? await run(chunk[0]!, once(chunk[0]!, sent.actionKey))
          : await run(
              { kind: 'place_orders', actionKey: key, orders: chunk },
              { actionKey: key, ...once({ kind: 'place_orders', actionKey: key, orders: chunk }, sent.actionKey) },
            );
      if (answer.kind !== 'outcome' || !answer.outcome.accepted) break;
      const { venueRef, order, asOf } = answer.outcome;
      legs.push(
        ...(answer.outcome.legs ?? (chunk.length === 1 ? [{ definite: true, accepted: true, venueRef, order, asOf } as const] : [])),
      );
    }
    return { answer, legs };
  }

  async function confirmSplit() {
    if (!splitReview || sending.current || outOfDate()) return;
    sending.current = true;
    stated.sends();
    const { answer, legs } = await sendReviewed(splitReview);
    sending.current = false;
    setSplitResult(answer);
    if (legs.length === 0) mayBeSentAgain(answer);
    const accepted = answer.kind === 'outcome' && answer.outcome.accepted;
    answered(answer, legs.length > 0 && !(accepted && legs.every((leg) => leg.accepted)));
    account.reload();
    if (!accepted && legs.length === 0) return;
    const placed = (accepted ? splitReview.orders.slice(0, legs.length) : splitReview.orders).map((ord, i) => {
      const leg = legs[i];
      if (leg?.accepted && leg.order?.venueClientOrderId) {
        keysHeld.set(leg.order.venueClientOrderId, ord.clientOrderKey);
        if (ord.label) tags.set(leg.order.venueClientOrderId, ord.label);
      }
      return {
        size: ord.amount,
        price: ord.price,
        status: !leg
          ? i === legs.length && !accepted
            ? outcomeText(v, answer)
            : l('Not sent')
          : leg.accepted
            ? word(v, 'status', leg.order?.status ?? 'open')
            : leg.refusal.detail,
      };
    });
    setSplitReview(null);
    setSplitOffer(null);
    setProblem(null);
    setProblemCode(null);
    setSplitPlaced({ count: splitReview.orders.length, legs: placed });
  }

  async function confirm() {
    if (!review || sending.current || renewal.reading || outOfDate()) return;
    const waits = holdsOrder(checklist, review.intent) ? firstUnticked(checklist, ticked) : null;
    setChecklistWait(waits);
    if (waits !== null) return;
    sending.current = true;
    stated.sends();
    setRing(review.intent.side);
    const { together } = review;
    const whole = await run(together?.intent ?? review.intent, { reviewedAt: review.preview.asOf });
    const sentAt = Date.now();
    const answer = together ? entryAnswer(whole) : whole;
    sending.current = false;
    hold(answer, review.intent);
    setResult(answer);
    mayBeSentAgain(answer);
    answered(answer);
    account.reload();
    setTicked(new Set());
    if (together) return readTogether({ sent: together, answer: whole, sentAt }, review);
    if (answer.kind === 'outcome' && answer.outcome.accepted) {
      const order = answer.outcome.order;
      const rests = order?.status === 'open' || order?.status === 'partially_filled';
      await attach(review.intent, review.exits, order?.filled ?? '0', order?.venueClientOrderId ?? answer.clientOrderId, rests);
    }
  }

  async function readTogether(asked: TogetherAsked, order: SignedOrder) {
    const said = entryAnswer(asked.answer);
    if (said.kind !== 'unknown' && !(said.kind === 'outcome' && said.outcome.accepted)) return;
    setAttached({ state: 'reading' });
    const now = await readExitsNow(asked, (id) => venue.orderByClientId(owner, id));
    if (now.is === 'nothing') return setAttached({ state: 'nothing' });
    if (now.is === 'unread') return setAttached({ state: 'unsaid', what: now.what, asked, order });
    const { set, filled } = now;
    if (now.is === 'standing') return setAttached({ state: 'done', filled, set });
    if (now.is === 'missing') {
      const { missing, refusal, waits: linking } = now;
      const legs = [...set, ...missing].flatMap((kind) => order.exits.filter(([one]) => one === kind));
      const quantity = linking ? canonical(order.intent.amount) : filled;
      const job = { entry: order.intent, legs, quantity, filled, linking, set, held: false };
      const why = refusal === null ? 'gone' : 'refused';
      return setAttached({ state: 'missing', kind: missing[0]!, filled: quantity, set, linking, why, refusal, again: null, job });
    }
    entryExits.reload();
    const agent = await venue.protectionAgent(owner);
    setAttached({ state: 'whole', set, covered: agent.ok && agent.data.approved });
  }

  async function sendRouted(sent: SentTogether, send: (intent: SentTogether['intent']) => Promise<ActionResult>) {
    const answer = await send(sent.intent);
    routedAsked.current = { sent, answer, sentAt: Date.now() };
    return entryAnswer(answer);
  }

  async function coverParts(held: Extract<Attached, { state: 'whole' }>) {
    if (await approveAgent()) return;
    setAttached({ ...held, covered: true });
    entryExits.reload();
  }

  async function attach(entry: OrderIntent, legs: ExitLeg[], filledRaw: string, entryCloid: string | null, rests: boolean) {
    if (entry.reduceOnly || legs.length === 0) return;
    const filled = canonical(filledRaw);
    const resting = parseAmount(filled) <= 0n;
    if (resting && entryCloid === null) return setAttached({ state: 'nothing' });
    const linking = entryCloid !== null && (resting || rests);
    const quantity = linking ? canonical(entry.amount) : filled;
    await attachLegs({ entry, legs, quantity, filled, linking, set: [], held: false }, null);
  }

  async function attachLegs(job: AttachJob, again: LegAgain | null) {
    const { linking, filled, set, quantity } = job;
    setAttached({ state: 'working' });
    let resume = again;
    for (const [kind, price] of job.legs.slice(set.length)) {
      const placed = await placeLeg(job, [kind, price], resume);
      resume = null;
      if (placed.is === 'refused') return setAttached({ state: 'failed', kind, filled: quantity, set, refusal: placed.refusal });
      if (placed.is === 'missing')
        return setAttached({ state: 'missing', kind, filled: quantity, set, linking, why: placed.why, again: placed.again, job });
      job.held ||= placed.held;
      set.push(kind);
    }
    if (!job.held) return setAttached(linking ? { state: 'linked', set } : { state: 'done', filled, set });
    setAttached({ state: 'waiting' });
    entryExits.reload();
    const agent = await venue.protectionAgent(owner);
    if (agent.ok && !agent.data.approved) await approveAgent();
  }

  async function placeLeg({ entry, quantity }: AttachJob, [kind, price]: ExitLeg, again: LegAgain | null): Promise<LegPlaced> {
    let request = again?.request;
    if (!request) {
      const chosen = exitSigner();
      if ('refusal' in chosen) return { is: 'refused', refusal: chosen.refusal };
      request = {
        owner,
        symbol: entry.symbol,
        kind,
        side: entry.side === 'buy' ? 'sell' : 'buy',
        quantity,
        triggerPrice: canonical(price),
        triggerSource: exitSource(market.triggerSources) ?? 'mark',
        clientOrderId: protectionClientId(Date.now(), counter.current++),
        attachTo: entry.clientOrderKey,
        signer: chosen.signer,
      };
    }
    let prepared = again?.prepared;
    if (!prepared) {
      const asked = request;
      const created = await connected(() => venue.createProtection(asked));
      if (!created.ok)
        return created.reason === 'uncertain'
          ? { is: 'missing', why: 'unprepared', again: { request } }
          : { is: 'refused', refusal: { message: created.message, code: created.code ?? null } };
      if (created.data.restsOn !== 'venue') return { is: 'set', held: created.data.restsOn === 'entry' };
      prepared = created.data;
    }
    const answer = await signPrepared(prepared, { intent: null, signatures: exitSignatures.current });
    const firstSendInDoubt = again?.prepared !== undefined;
    if (answer.kind === 'outcome' || (answer.kind !== 'unknown' && !firstSendInDoubt)) {
      const refusal = refusalOf(answer, (r) => outcomeText(v, r));
      if (refusal) return { is: 'refused', refusal };
      const order = answer.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.order : null;
      return !order || exitStands(order) ? { is: 'set', held: false } : { is: 'missing', why: 'gone', again: null };
    }
    setAttached({ state: 'checking', kind });
    const id = prepared.prepared.venueClientOrderId;
    const back = id === null ? 'unread' : await readExitBack(() => venue.orderByClientId(owner, id));
    if (back === 'set') return { is: 'set', held: false };
    const sameSignedOrder = { request, prepared };
    return { is: 'missing', why: back, again: back === 'gone' ? null : sameSignedOrder };
  }

  function setMissingExit(missing: Extract<Attached, { state: 'missing' }>) {
    if (attaching.current) return;
    attaching.current = true;
    void attachLegs(missing.job, missing.again).finally(() => {
      attaching.current = false;
      account.reload();
    });
  }

  const attachedKeys = {
    onSetMissing: setMissingExit,
    onReadAgain: ({ asked, order }: Extract<Attached, { state: 'unsaid' }>) => void readTogether(asked, order).finally(account.reload),
    onCoverParts: (held: Extract<Attached, { state: 'whole' }>) => void coverParts(held),
  };
  const perp = review?.preview.value.perpetual ?? null;
  const reviewWaits = review && entryAsked(review.intent);
  const honestRows = (intent: OrderIntent, amount: string, terms: VenuePreview['perpetual'] | null, exits: readonly ExitLeg[] = []) => (
    <>
      {stated.sent || elsewhere !== null ? null : (
        <WaitingOrdersRow
          asked={{ symbol: intent.symbol, side: intent.side, reduceOnly: intent.reduceOnly, size: amount }}
          asset={market.baseAsset}
          account={account}
          onCancel={
            (status.cancelsPerAction ?? 0) < 1 ? null : (ids) => setCancelling({ kind: 'cancel', name: deskName(market.symbol), ids })
          }
        />
      )}
      <HomeShutRow session={market.session} />
      {terms ? (
        <AccountLastsRow
          owner={owner}
          account={account}
          order={{ intent, amount, terms }}
          bringsStop={!intent.reduceOnly && exits.some(([kind]) => kind === 'stop_loss')}
        />
      ) : null}
    </>
  );
  /** The stop that goes with this order, against the liquidation of the position it leaves: the exchange's own, or else the ticket's. */
  const stopOf = (intent: OrderIntent, exits: readonly ExitLeg[], terms: VenuePreview['perpetual'] | null | undefined) => {
    const { side, amount: size, reduceOnly } = intent;
    const stop = exits.find(([kind]) => kind === 'stop_loss')?.[1];
    if (!stop || !openingSize({ reduceOnly, side, size, position: heldPosition })) return null;
    const said = terms?.liquidationPrice ?? { known: false as const };
    const unsaid = !said.known && !said.none && liquidationEstimate !== null;
    const liquidationPrice = unsaid ? { known: true as const, value: liquidationEstimate } : said;
    return { held: { side: side === 'buy' ? ('long' as const) : ('short' as const), liquidationPrice }, stop };
  };
  const lateStopOf = (...order: Parameters<typeof stopOf>) => {
    const sent = stopOf(...order);
    return sent && <LateStop {...sent} tick={market.tickSize} />;
  };
  const isLate = (...order: Parameters<typeof stopOf>) => {
    const sent = stopOf(...order);
    return sent !== null && lateStop(sent.held, sent.stop);
  };
  const stopComesLate = review !== null && isLate(review.intent, review.exits, perp);
  const exitsAsked: readonly ExitKind[] = waiting ? [] : ['take_profit', 'stop_loss'];
  const liquidationReviewed = desktop && perp?.liquidationPrice.known ? perp.liquidationPrice.value : null;
  const reviewOpens: OpeningOrder | null = review
    ? { reduceOnly: review.intent.reduceOnly, side: review.intent.side, size: review.intent.amount, position: heldPosition }
    : null;
  const tierOf = (order: Pick<OrderIntent, 'side' | 'price' | 'reduceOnly'>, size: string) =>
    projectedVenueTier(market, account.positions.data?.value ?? null, order.side, size, order.price, order.reduceOnly);
  const projected = perp?.riskTier ?? (review ? tierOf(review.intent, review.intent.amount) : null);
  const tierWaits = projected === 'unread';
  const reviewTier = projected === 'unread' ? null : projected;
  const tierTick = useTierTick(reviewTier, perp?.leverageBps ?? null);
  const limitReached = advisoryReached(dailyLoss) !== null || coolDownWarns(coolDown) !== null || tradeLimitWarns(tradeLimit) !== null;
  /** A limit that is set and couldn't be counted isn't known to be free. */
  const limitUnread =
    [dailyLossRead, coolDownRead, tradeLimitRead].some((read) => read.status !== 'ready' && read.status !== 'empty') ||
    (dailyLossRead.status === 'ready' && dailyLossRead.data.active !== null && dailyLoss === null) ||
    (tradeLimit !== null && tradeLimit.active !== null && tradeLimit.counted === null);
  const feeNotAllowed = (said: VenuePreview | null) =>
    (said ? carriesBuilderFee(said) : status.builder !== null) &&
    builderApproved(account, status, requiredBuilderFeeBps(status, said)) !== true;
  const goesAtOnce = (
    order: Pick<OrderIntent, 'type' | 'side' | 'amount' | 'price' | 'trigger' | 'reduceOnly'>,
    said: VenuePreview | null,
    also: AtOnceAsked,
  ): boolean => {
    const tier = said?.perpetual?.riskTier ?? tierOf(order, order.amount);
    return (
      !orderStopped &&
      sendsAtOnce({
        order,
        best: { bid: best.data?.value.bid ?? null, fresh: bestIsFresh(best.data) },
        review: {
          routed: status.routes === true,
          pricesAway: away !== null,
          sessionNeeded: approval !== null,
          feeNotAllowed: feeNotAllowed(said),
          positionUnread: account.positions.data === null,
          positionChanged: heldNow !== also.press.held,
          leverageNotSet: chosenLeverage !== null,
          marginNotCovered: noMargin,
          termsUnread: tier === 'unread' || (said !== null && !said.perpetual),
          tierToAccept: tier !== null && tier !== 'unread' && tier.confirmRequired,
          limitReached: !order.reduceOnly && limitReached,
          limitUnread: !order.reduceOnly && limitUnread,
          checklist: holdsOrder(checklist, order),
          exits: also.exits,
          sizedFromRisk: also.sizedFromRisk,
          priceMoved: also.priceMoved,
        },
      })
    );
  };
  mayGoAtOnce.current = goesAtOnce;
  const needsTierConfirm = reviewTier?.confirmRequired === true;
  const routedTier = routed
    ? (routed.route.chosen?.preview.value.perpetual?.riskTier ??
      (routed.route.chosen && routed.route.chosen.venueId !== status.venue.id ? null : tierOf(routed.intent, routed.intent.amount)))
    : null;
  const needsLossConfirm = review !== null && !review.intent.reduceOnly && advisoryReached(dailyLoss) !== null;
  const coolWarn = review !== null && !review.intent.reduceOnly ? coolDownWarns(coolDown) : null;
  const tradesWarn = review !== null && !review.intent.reduceOnly ? tradeLimitWarns(tradeLimit) : null;
  const showsChecklist = review !== null && holdsOrder(checklist, review.intent);
  const feeCame = problemCode === 'trade.risk_size.fee_unread' && feeWait === null;
  const pointedWhy: Refused | null = problem !== null && !feeCame ? { why: problem, code: problemCode } : (pointed?.refused ?? null);
  const riskRefused = problemCode?.startsWith('trade.risk_size.') === true && !feeCame;
  useWhenSet(pointed && feeCame ? problem : null, () => void resizeReview());
  const lossRefused = result?.kind === 'refused' ? dailyLossRefusal(result.code) : null;
  const orderSlippage =
    review?.intent.type === 'market' && review.intent.price !== undefined
      ? worstPriceSlippageBps(review.intent.side, review.intent.price, review.meets)
      : null;
  const refusedAt = desktop && problem !== null && !feeCame ? problemAt : null;
  const worth = sizeAt === null || size === '' ? null : valueOf(size, sizeAt);
  const heldShare = shareOfSize(size, largest);
  const sizeShown = { base: size, quote: worth === null ? '' : toCents(worth), share: heldShare ?? '' };
  const overPosition = reduceOnly && !ladder && largest !== null && isAbove(size, largest) && isAbove(largest, '0');
  const opensNow = openingSize({ reduceOnly, side, size, position: heldPosition });
  const closesFirst =
    desktop &&
    !ladder &&
    !overPosition &&
    opensNow !== null &&
    heldPosition &&
    isAbove(heldPosition.size, '0') &&
    (heldPosition.side === 'long') !== (side === 'buy')
      ? e(`${opensNow > 0n ? 'Turns' : isAbove(heldPosition.size, size) ? 'Closes part' : 'Closes whole'} ${heldPosition.side}`, {
          size,
          held: heldPosition.size,
          opens: formatAmount(opensNow),
          base: deskName(market.baseAsset),
        })
      : null;
  const postOnlyMeets =
    type === 'limit' && limitTif === 'ALO' && !waiting && priceTyped && quotes ? (side === 'buy' ? quotes.ask : quotes.bid) : null;
  const wouldTake = postOnlyMeets !== null && (side === 'buy' ? !isAbove(postOnlyMeets, price) : !isAbove(price, postOnlyMeets));
  const tierNow =
    summary === null || reduceOnly || inUse === undefined || sizeAt === null
      ? null
      : projectedVenueTier(market, account.positions.data?.value ?? null, side, size, sizeAt, reduceOnly);
  const tierBelow = tierNow !== null && tierNow !== 'unread' && inUse && inUse.leverageBps > tierNow.maxLeverageBps ? tierNow : null;
  const exitsNotRested = r('Exits not rested', { venue: status.venue.displayName, symbol: deskName(market.symbol) });
  function exitFault(kind: ExitKind): string | null {
    if (!reduceOnly && exits[kind].text.trim() !== '' && exitSource(market.triggerSources) === null) return exitsNotRested;
    const at = exitNow(kind);
    if (!at.ok) return at.reason === 'blank' ? null : e(`exit_${at.reason}`);
    if (!isAbove(at.price, '0')) return null;
    if (reduceOnly) return e('Exits reduce-only');
    if (exits[kind].unit === 'price' && !onStep(at.price, priceStepOf(market, at.price))) return offStepText(at.price, 'exit_off_step');
    if (typingAt === kind || fillAt === null || !exitWrongSide(side, kind, at.price, fillAt)) return null;
    return e(`exit_side_${side}_${kind}`, { price: fmtPrice(fillAt, market.tickSize) });
  }
  function faultNow(at: TicketPart): string | null {
    if (!desktop || ladder) return null;
    if (at === 'size') {
      if (fromRisk) return null;
      if (typedIn === 'base' && isAbove(size, '0') && !onStep(size, market.lotSize))
        return e('Size off step', {
          base: deskName(market.baseAsset),
          lot: market.lotSize,
          near: nearestStep(size, market.lotSize, 'down'),
        });
      const waitsForReads = defaultSize !== null && shared?.ok === false && (shared.reason === 'unread' || shared.reason === 'none');
      if (shared && !shared.ok && shared.reason !== 'no_share' && !waitsForReads) return shareText(shared);
      if (overPosition) return e('Size over position', { held: largest ?? '', base: deskName(market.baseAsset) });
      return tierBelow && inUse
        ? e('Tier leverage', {
            max: String(leverageTimes(tierBelow.maxLeverageBps)),
            symbol: deskName(market.symbol),
            times: String(leverageTimes(inUse.leverageBps)),
          })
        : null;
    }
    if (at === 'trigger') {
      if (!waiting || !isAbove(waiting.price, '0')) return null;
      if (!onStep(waiting.price, priceStepOf(market, waiting.price))) return offStepText(waiting.price, 'Price off step');
      return typingAt === 'trigger' ? null : entryFiresAt(waiting, side, market.mark.known ? market.mark.value : null);
    }
    if (at !== 'price') return exitFault(at);
    if (!priceTyped || !isAbove(price, '0')) return null;
    if (!onStep(price, priceStepOf(market, price))) return offStepText(price, 'Price off step');
    return wouldTake && typingAt !== 'price' && postOnlyMeets !== null
      ? e(side === 'buy' ? 'Price would take buy' : 'Price would take sell', { price: displayAmount(postOnlyMeets) })
      : null;
  }
  const faultId = (at: TicketPart) => `${sizeId}-fault-${at}`;
  const errorAt = (at: TicketPart) => (refusedAt === at || (refusedAt === null && faultNow(at) !== null) ? faultId(at) : undefined);
  function beside(at: TicketPart) {
    if (refusedAt === at)
      return (
        <Refusal id={faultId(at)} code={problemCode} review={reviews}>
          {problem}
        </Refusal>
      );
    const fault = refusedAt === null ? faultNow(at) : null;
    return fault === null ? null : (
      <p className="lt-note lt-note-bad" role="status" id={faultId(at)} data-testid={`venue-ticket-fault-${at}`}>
        {fault}
      </p>
    );
  }
  const says = { size, base: deskName(market.baseAsset), value: displayCents(worth), quote: market.quoteAsset };
  const room = largest === null || !isAbove(largest, '0') ? null : { size: largest, base: deskName(market.baseAsset) };
  const sizeSays =
    worth !== null
      ? heldShare === null
        ? e('Size says', says)
        : e(reduceOnly ? 'Size says position' : 'Size says share', { ...says, share: heldShare })
      : largest === null
        ? e('Size blank unread')
        : room === null
          ? shareText({ ok: false, reason: 'none' })
          : e(reduceOnly ? 'Size blank position' : 'Size blank', room);
  const saysId = `${sizeId}-says`;
  const oneClickWaits =
    approval !== null ? 'session' : feeNotAllowed(null) ? 'fee' : !reduceOnly && (limitReached || limitUnread) ? 'limits' : null;
  const armed =
    pressSends &&
    !ladder &&
    !waiting &&
    isAbove(size, '0') &&
    isAbove(price, '0') &&
    goesAtOnce({ type, side, amount: size, price, reduceOnly }, null, {
      press: { held: heldNow },
      exits: draft.takeProfit.text.trim() !== '' || draft.stopLoss.text.trim() !== '',
      sizedFromRisk: sized !== null,
      priceMoved: false,
    });
  const doesNow = armed
    ? o('Key now', {
        does: orderWords(t, positionEffect({ side, size, reduceOnly }, heldPosition ?? 'none'), side, market.symbol).confirm,
      })
    : null;
  const pressKey = () => {
    if (pressed.current === 'sent') return;
    void (ladder
      ? requestReview(openLadderReview)
      : openReview(armed ? { ...onTicket, atOnce: { held: heldNow, stillOn: oneClick.stillOn() } } : onTicket));
  };
  const reviewWithEnter = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const box = event.target;
    if (!desktop || event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat) return;
    if (!(box instanceof HTMLInputElement) || box.getAttribute('inputmode') !== 'decimal' || box.closest('[data-lit-part="leverage-step"]'))
      return;
    event.preventDefault();
    if (!noMargin && away === null && !orderStopped && !addFunds) pressKey();
  };
  const riskShareSays =
    risked.ok && risked.share !== null && risked.of !== null
      ? t('Risk share says', {
          share: risked.share,
          equity: balance(displayAmount(risked.of)),
          amount: balance(displayAmount(risked.amount)),
          asset: market.quoteAsset,
        })
      : null;
  const riskFields = (
    <>
      <div className="xd-switch-row">
        <span aria-hidden="true">{t('Size from my risk')}</span>
        <Switch
          label={t('Size from my risk')}
          checked={fromRisk}
          onChange={(on) => {
            const stop = draft.stopLoss.unit === 'money' ? { unit: 'price' as const, text: stopLoss } : draft.stopLoss;
            edit(on ? { fromRisk: on, stopLoss: stop, exitUnit: exitUnit === 'money' ? 'price' : exitUnit } : { fromRisk: on });
            clearChecks();
          }}
        />
      </div>
      {fromRisk ? (
        <Field
          label={t('Risk amount', { asset: market.quoteAsset })}
          hint={riskShareSays ?? undefined}
          inputMode="decimal"
          value={risk}
          onChange={(event) => {
            const next = event.target.value;
            edit({ risk: next });
            if (isRiskAmount(next.trim())) keepRisk(next.trim());
            clearChecks();
          }}
        />
      ) : null}
    </>
  );
  const pointedRisk = pointed ? (
    <PointedRisk
      asset={market.quoteAsset}
      value={pointed.typed ?? risk}
      reviewed={risk}
      fresh={!pointed.changed}
      says={riskShareSays}
      onType={(typed) => setPointed({ ...pointed, typed, changed: true })}
      onAsk={askRisk}
    />
  ) : null;
  const riskNotReviewed = pointed !== null && pointed.typed !== null;
  /** Until these answer, nobody knows whether the account can pay or a limit is reached. One that fails says no more, and stops nobody. */
  const stillRead =
    !reduceOnly &&
    ([dailyLossRead, coolDownRead, tradeLimitRead].some(({ status }) => status === 'loading') ||
      [account.balances, leverageSet].some(({ data, failure }) => data === null && failure === null));
  const marginShort = (id?: string) =>
    short !== null ? (
      <p className="lt-note lt-note-bad" role="alert" id={id} data-testid="venue-margin-short" data-short={short}>
        {t('Margin short', { short: balance(`${displayAmount(centsUp(short), 2)} ${marginAsset}`) })}{' '}
        {movesFromMain ? (
          <>
            {t('Margin short apart')}{' '}
            {id === undefined ? null : (
              <Button tone="quiet" size="sm" data-testid="venue-go-to-market-margin" onClick={() => goToMarketMargin(market.symbol)}>
                {t('Go to market margin')}
              </Button>
            )}
          </>
        ) : (
          <a className="lt-link" href={accountSheetHref(here, true)}>
            {t('Add money')}
          </a>
        )}
      </p>
    ) : null;
  const cantPay = noMargin && elsewhere === null && !stated.sent;
  const cantPayNote = cantPay ? (
    <>
      {marginShort()}
      {marginUnread ? <p role="alert">{t('Margin available unread')}</p> : null}
    </>
  ) : null;
  const slippageNote =
    !reduceOnly && slippageCap !== null ? (
      <p className="lt-note" data-testid="venue-slippage-cap" data-code={slippageCap.known ? undefined : 'trade.slippage_cap_unset'}>
        <strong>{r('Slippage cap')}:</strong>{' '}
        {slippageCap.known ? r('Slippage cap bps', { bps: slippageCap.value }) : r('Slippage cap unset')}
      </p>
    ) : null;
  const addFunds =
    (desktop || !betaRooms()) &&
    emptyAccount &&
    heldPosition === undefined &&
    ownDraft.size.trim() === '' &&
    ownDraft.value.trim() === '' &&
    ownDraft.share.trim() === '' &&
    risk.trim() === '';
  const reviewKey = addFunds ? (
    <ButtonLink
      tone="primary"
      href={
        betaRooms() ? accountSheetHref(here, true) : ownWallet?.toLowerCase() === owner.toLowerCase() ? '/wallet/embedded' : '/wallet/venue'
      }
      data-testid="venue-ticket-add-funds"
    >
      {t('Add funds')}
    </ButtonLink>
  ) : (
    <Button
      tone="primary"
      data-lit-order-side={side}
      disabled={noMargin || away !== null || orderStopped || pressStage === 'sent'}
      busy={armed && pressStage === 'checking'}
      aria-describedby={
        orderStopped ? stoppedId : away !== null ? awayId : short !== null ? shortId : marginUnread ? availableId : undefined
      }
      data-sends={armed ? 'at-once' : undefined}
      onKeyDown={(event) => {
        if (armed && event.repeat) event.preventDefault();
      }}
      onClick={pressKey}
    >
      {ladder
        ? l(side === 'buy' ? 'Review ladder long' : 'Review ladder short')
        : (doesNow ?? (side === 'buy' ? t('Review long') : t('Review short')))}
    </Button>
  );
  const reduceOnlyBox = waiting ? null : (
    <Checkbox
      checked={reduceOnly}
      onCheckedChange={(on) => {
        edit({ reduceOnly: on });
        clearChecks();
      }}
      data-pdt-least="exits"
    >
      {p('Reduce-only')}
    </Checkbox>
  );
  const orderExtras = (
    <>
      <TextField label={t('Label optional')} aria-label={t('Label optional')} value={label} onChange={(next) => edit({ label: next })} />
      <Select
        label={t('Margin asset')}
        aria-label={t('Margin asset')}
        value={marginAsset}
        options={assets}
        onChange={(next) => edit({ marginAsset: next })}
      />
      <ChecklistSettings
        owner={owner}
        checklist={checklist}
        onSaved={(next) => {
          setChecklist(next);
          setTicked(new Set());
        }}
      />
    </>
  );
  const leverageLine = <LeverageInForce symbol={market.symbol} inForce={inForce ?? null} read={leverageSet.data !== null} />;
  const sides = (
    <Segmented
      options={[
        { value: 'buy', label: t('Long') },
        { value: 'sell', label: t('Short') },
      ]}
      value={side}
      onChange={(s) => {
        setSide(s as 'buy' | 'sell');
        if (type === 'market') resetPrice('');
        clearChecks();
      }}
      label={t('Ticket')}
      marks={{ 'data-lit-part': 'sides' }}
    />
  );
  const summaryRows =
    summary && (desktop || !summit || !review || asking) ? (
      <div data-testid="venue-ticket-summary">
        <KeyValue
          rows={[
            fundingRow,
            {
              label: type === 'market' && side === 'buy' ? e('Value at worst') : t('Order value'),
              value: inCents(summary.value),
            },
            {
              label: summary.leverage ? t(chosenLeverage ? 'Margin at unsigned' : 'Margin at', { times: summary.leverage }) : t('Margin'),
              value: summary.margin === null ? quoted(null) : balance(inCents(desktop ? centsUp(summary.margin) : summary.margin)),
            },
            ...feeRows(summary, t, market.quoteAsset, summary.feeRole === null ? t('At review') : t('Not published')),
            {
              label: t('Line liquidation'),
              value:
                liquidationReviewed !== null
                  ? priced(liquidationReviewed)
                  : summary.liquidationGap !== null
                    ? t(`Liquidation gap ${summary.liquidationGap}`)
                    : coveredByAccount
                      ? t('Liquidation none')
                      : priced(liquidationEstimate),
              note:
                liquidationReviewed !== null
                  ? t('Liquidation as reviewed')
                  : summary.liquidationOnAccount !== null
                    ? t('Liquidation on account')
                    : summary.liquidation !== null && heldPosition?.side === (side === 'buy' ? 'long' : 'short')
                      ? t('Liquidation after adding')
                      : chosenLeverage && summary.leverage && summary.liquidationGap === null
                        ? t('Liquidation at unsigned', { times: summary.leverage })
                        : undefined,
            },
          ]}
        />
      </div>
    ) : desktop && !ladder ? (
      <div data-testid="venue-ticket-summary-blank">
        <KeyValue
          rows={[
            fundingRow,
            { label: t('Order value'), value: UNKNOWN },
            { label: inUse ? t('Margin at', { times: String(leverageTimes(inUse.leverageBps)) }) : t('Margin'), value: UNKNOWN },
            { label: t('Venue fee'), value: UNKNOWN },
            { label: t('Builder fee unset'), value: UNKNOWN },
            { label: t('Line liquidation'), value: UNKNOWN },
          ]}
        />
      </div>
    ) : null;
  const marginStep = (
    <MarginStep
      market={market}
      owner={owner}
      run={run}
      disabled={false}
      held={heldPosition !== undefined}
      draft={leverageDraft}
      onDraft={setLeverageDraft}
      round={reviews}
    />
  );
  return (
    <section
      className="lt-panel"
      aria-label={t('Ticket')}
      data-testid="venue-ticket"
      data-lit-part="ticket"
      data-market-held={
        !sameTerms(ownTicketNow, initialTicket.current) || touched || review || routed || splitOffer || splitReview || attached || exitType
          ? 'true'
          : undefined
      }
    >
      <h2 className="lt-panel-title">{t('Ticket')}</h2>
      {desktop ? <SessionOffer /> : null}
      <TicketFields onKeyDown={reviewWithEnter}>
        {desktop ? (
          <div className="pdt-head">
            {sides}
            {leverageLine}
          </div>
        ) : (
          leverageLine
        )}
        {!review && attached ? <AttachedLine attached={attached} {...attachedKeys} /> : null}
        <DeskDailyLoss view={dailyLoss} />
        {desktop ? null : sides}
        <div
          role="group"
          aria-label={t('Order types')}
          data-testid="venue-order-types"
          data-lit-part="types"
          data-value={ladder ? 'ladder' : (waiting?.kind ?? type)}
        >
          {summit ? (
            offered.map((kind) => (
              <Button
                tone="bare"
                key={kind}
                type="button"
                className="sm-switch"
                aria-pressed={!exitType && !ladder && !waiting && type === kind}
                onClick={() => {
                  setExitType(null);
                  chooseType(kind);
                }}
              >
                {word(v, 'type', kind)}
              </Button>
            ))
          ) : (
            <span className="pdt-types-words" aria-hidden="true">
              {t('Order type')}
            </span>
          )}
          <ListSelect
            label={t('Order type')}
            size="sm"
            value={ladder ? 'ladder' : (waiting?.kind ?? (summit ? '' : type))}
            placeholder={summit ? t('More types') : undefined}
            options={[
              ...(['limit', 'market'] as const)
                .filter((x) => offered.includes(x))
                .map((x) => ({ value: x, label: word(v, 'type', x), data: { 'data-type': x } })),
              ...(offered.includes('limit') ? [{ value: 'ladder', label: l('Ladder'), data: { 'data-type': 'ladder' } }] : []),
              ...(desktop && market.kind === 'perpetual' ? ENTRY_KINDS : []).map((x) => ({
                value: x,
                label: holdsEntries ? word(v, 'type', x) : `${word(v, 'type', x)}: ${v('Not offered')}`,
                data: { 'data-entry-kind': x },
              })),
              ...EXIT_TYPES.map((x) => ({
                value: x,
                label:
                  account.positions.data !== null && !exitPosition
                    ? `${p(`kind_${x}`)}: ${p('Exit type none held', { symbol: deskName(market.symbol) })}`
                    : p(`kind_${x}`),
                data: { 'data-exit-type': x },
              })),
            ]}
            onChange={(next) => {
              if (isExitType(next)) return setExitType(next);
              setExitType(null);
              if (isEntryKind(next)) return chooseEntry(next);
              chooseType(next as 'limit' | 'market' | 'ladder');
            }}
          />
          {exitType !== null && !exitPosition ? (
            <p role="status" className="lt-quiet" data-testid="venue-exit-type-needs-position" data-exit-type={exitType}>
              {account.positions.data === null
                ? p('Exit type unread', { kind: p(`kind_${exitType}`), venue: status.venue.displayName })
                : p('Exit type no position', { kind: p(`kind_${exitType}`), symbol: deskName(market.symbol) })}
            </p>
          ) : null}
        </div>
        {exitType !== null && exitPosition ? (
          <ProtectDialog
            market={market}
            position={exitPosition}
            side={exitPosition.side}
            owner={owner}
            venueName={status.venue.displayName}
            run={run}
            initialKind={exitType}
            onClose={() => setExitType(null)}
            fills={account.fills.data?.value ?? null}
            resting={account.openOrders.data?.value ?? null}
          />
        ) : null}
        {ladder && ladderPlan ? (
          <LadderFields
            market={market}
            draft={ladderDraft}
            onDraft={(next) => {
              edit({ ladderDraft: next });
              clearChecks();
            }}
            size={typedSize}
            sizeId={sizeId}
            onSize={(next) => typeSize('base', next)}
            plan={ladderPlan}
            totals={ladderSums}
            quoted={(x) => (x === null ? quoted(null) : balance(quoted(x)))}
          />
        ) : (
          <>
            {desktop ? (
              <TicketSize
                id={sizeId}
                market={market}
                unit={fromRisk ? 'base' : unit}
                typedIn={typedIn}
                typed={draft[TYPED_AS[typedIn]]}
                shown={sizeShown}
                share={share}
                keys={standing.keys}
                standing={defaultSize !== null}
                sharesReady={largest !== null}
                reduceOnly={reduceOnly}
                worked={fromRisk}
                errorId={errorAt('size')}
                saysId={saysId}
                onUnit={chooseUnit}
                onType={typeSize}
                onFocusChange={(inside) => setTypingAt(inside ? 'size' : null)}
              />
            ) : (
              <>
                {!fromRisk ? (
                  <Select
                    label={t('Size in')}
                    aria-label={t('Size in')}
                    value={value === null ? 'base' : 'quote'}
                    options={[
                      { value: 'base', label: deskName(market.baseAsset) },
                      { value: 'quote', label: market.quoteAsset },
                    ]}
                    data-testid="perps-ticket-unit"
                    onChange={(next) => chooseUnit(next === 'quote' ? 'quote' : 'base')}
                  />
                ) : null}
                <DecimalInput
                  id={sizeId}
                  label={t('Size', { asset: value === null ? deskName(market.baseAsset) : market.quoteAsset })}
                  value={value ?? size}
                  precision={OFF_STEP_STILL_REFUSED_PRECISION}
                  tick={value === null ? market.lotSize : '1'}
                  min={value === null ? market.lotSize : undefined}
                  stepLabels={{ up: t('Size up'), down: t('Size down') }}
                  data-testid="perps-ticket-size"
                  onValueChange={(next) => typeSize(value === null ? 'base' : 'quote', next)}
                />
              </>
            )}
            {beside('size')}
            {desktop && !fromRisk ? (
              <p
                className="lt-note pdt-size-says"
                id={saysId}
                data-testid={bought?.ok ? 'perps-ticket-value-size' : 'perps-ticket-size-says'}
                data-size={size || undefined}
                data-default={defaultSize ? '' : undefined}
              >
                {defaultSize ? (
                  <>
                    <strong>{e('Size is default')}</strong>
                    {' · '}
                  </>
                ) : null}
                {sizeSays}
              </p>
            ) : null}
            {closesFirst !== null ? (
              <p className="lt-note pdt-size-says" data-testid="perps-ticket-closes-first">
                {closesFirst}
              </p>
            ) : null}
            {bought?.ok && !desktop ? (
              <p className="lt-note" data-testid="perps-ticket-value-size" data-size={bought.size}>
                {t('Sized from value', { size: bought.size, base: deskName(market.baseAsset), lot: market.lotSize })}
              </p>
            ) : null}
            {bought && !bought.ok && bought.reason === 'below_minimum' && problemCode !== 'trade.below_min_notional' ? (
              <p className="lt-note" data-testid="perps-ticket-value-size">
                {belowMinimumText(t, bought, market)}
              </p>
            ) : null}
            {smallSize && problemCode !== 'trade.below_min_notional' ? (
              <p className="lt-note" role="status" data-testid="venue-ticket-below-minimum">
                {belowMinimumText(t, smallSize, market)}
              </p>
            ) : null}
            {sized && !riskRefused ? (
              <p
                className="lt-note"
                data-testid="venue-risk-size"
                data-size={sized.ok ? sized.size : undefined}
                data-loss={sized.ok ? sized.lossAtStop : undefined}
                data-reason={sized.ok ? undefined : sized.reason}
              >
                {sized.ok
                  ? t('Sized from risk', {
                      size: sized.size,
                      base: deskName(market.baseAsset),
                      risk: displayAmount(risked.ok ? risked.amount : risk),
                      asset: market.quoteAsset,
                      stop: displayAmount(canonicalDecimal(stopLoss)),
                      lot: market.lotSize,
                      loss: displayCents(lossShown),
                    })
                  : riskRefusal(sized, side)}
              </p>
            ) : null}
            {fromRisk && !ladder ? (
              <div className="lt-row">
                <Button tone="secondary" size="sm" onClick={ownSize} data-testid="venue-risk-own-size">
                  {t('Own size key')}
                </Button>
              </div>
            ) : null}
            {waiting ? (
              <WaitingEntryFields
                entry={waiting}
                side={side}
                market={market}
                sends={type}
                sendsOffered={offered}
                price={price}
                capSet={slippageCap?.known === true}
                short={lacks === null ? null : balance(`${displayAmount(centsUp(lacks), 2)} ${marginAsset}`)}
                refusals={{
                  trigger: { id: errorAt('trigger'), says: beside('trigger') },
                  price: { id: errorAt('price'), says: beside('price') },
                }}
                onChange={(next) => {
                  if (next.kind) edit({ entersOn: next.kind });
                  if (next.trigger !== undefined) edit({ triggerPrice: next.trigger });
                  if (next.sends) edit({ type: next.sends, price: '', priceTyped: false });
                  if (next.limit !== undefined) edit({ price: next.limit, priceTyped: true });
                  clearChecks();
                }}
                onFocusChange={setTypingAt}
              />
            ) : (
              <DecimalInput
                label={type === 'market' ? t('Worst price') : t('Price')}
                value={price}
                precision={OFF_STEP_STILL_REFUSED_PRECISION}
                tick={priceStepOf(market, price)}
                min={market.tickSize}
                stepLabels={{ up: t('Price up'), down: t('Price down') }}
                data-testid="perps-ticket-price"
                hint={
                  quotes
                    ? t('Best bid ask', {
                        bid: quotes.bid === null ? t('Side empty') : displayAmount(quotes.bid),
                        ask: quotes.ask === null ? t('Side empty') : displayAmount(quotes.ask),
                      })
                    : t('Best unread')
                }
                aria-invalid={errorAt('price') ? true : undefined}
                aria-describedby={errorAt('price')}
                onFocus={() => {
                  setTypingAt('price');
                  if (!untouched) return;
                  if (price !== '') return edit({ price });
                  heldEmpty.current = true;
                  edit({ priceTyped: true });
                }}
                onBlur={() => {
                  setTypingAt(null);
                  if (!priceTyped || (heldEmpty.current && typedPrice === '')) resetPrice('');
                  heldEmpty.current = false;
                }}
                onValueChange={(next) => {
                  heldEmpty.current = false;
                  edit({ price: next, priceTyped: true });
                  clearChecks();
                }}
              />
            )}
            {waiting ? null : beside('price')}
            {desktop && bandRefusal ? (
              <Refusal code="trade.venue.price_outside_venue_band" review={reviews}>
                {bandRefusal}
              </Refusal>
            ) : null}
            {desktop && !waiting ? (
              <div className="pdt-exit-unit">
                <span aria-hidden="true">{e('Exit unit short')}</span>
                <Segmented
                  oneTabStop
                  label={e('Exit unit')}
                  options={EXIT_UNITS.filter((one) => one !== 'money' || !fromRisk).map((one) => ({
                    value: one,
                    label: one === 'price' ? e('Exit unit price') : one === 'percent' ? e('Unit share') : market.quoteAsset,
                    name: e(`Exit unit ${one}`, { quote: market.quoteAsset }),
                  }))}
                  value={exitUnit}
                  onChange={(next) => edit({ exitUnit: next })}
                />
              </div>
            ) : null}
            {exitsAsked.map((kind) => {
              const name = p(kind === 'take_profit' ? 'Take profit optional' : 'Stop loss optional');
              if (!desktop)
                return (
                  <TextField
                    key={kind}
                    label={name}
                    inputMode="decimal"
                    aria-label={name}
                    value={exits[kind].text}
                    onChange={(next) => typeExit(kind, { unit: 'price', text: next })}
                  />
                );
              const at = exitNow(kind);
              const result = at.ok && !reduceOnly ? exitResultAt(at.price, exits.basis) : null;
              return (
                <Fragment key={`${kind}:${clears}`}>
                  <TicketExit
                    kind={kind}
                    label={name}
                    market={market}
                    unit={exitUnit}
                    entry={exits[kind]}
                    shown={exitShownIn(exitUnit, kind, exits[kind], exits.basis)}
                    tick={priceStepOf(market, at.ok ? at.price : fillAt)}
                    price={at.ok ? at.price : null}
                    result={result}
                    margin={summary?.margin ?? null}
                    errorId={errorAt(kind)}
                    onType={(text) => typeExit(kind, { unit: exitUnit, text })}
                    onRaw={(raw) => {
                      exitTyped.current = { ...exitTyped.current, [kind]: raw };
                    }}
                    onFocusChange={(inside) => setTypingAt(inside ? kind : null)}
                    hide={balance}
                  />
                  {beside(kind)}
                </Fragment>
              );
            })}
            {stopPast && liquidationEstimate !== null ? (
              <p className="lt-note lt-note-bad" role="alert" data-testid="venue-stop-past-liquidation">
                {t(side === 'buy' ? 'Stop past liquidation long' : 'Stop past liquidation short', {
                  stop: displayAmount(canonicalDecimal(stopLoss)),
                  liquidation: fmtPrice(liquidationEstimate, market.tickSize),
                })}
              </p>
            ) : null}
          </>
        )}
        {desktop ? <OneClickSwitch oneClick={oneClick}>{reduceOnlyBox}</OneClickSwitch> : reduceOnlyBox}
        {type === 'limit' && view.orders && !waiting ? (
          <div className="lt-stack-tight" data-testid="venue-ticket-tif" data-value={limitTif}>
            <Select
              label={t('Time in force')}
              aria-label={t('Time in force')}
              value={limitTif}
              options={market.timeInForce.map((x) => ({ value: x, label: t(`tif_${x}`) }))}
              onChange={(next) => {
                edit({ tif: next as VenueTimeInForce });
                chooseTif(next as VenueTimeInForce);
                clearChecks();
              }}
            />
            {desktop && !ownTif ? null : <p className="lt-note">{t('Ticket time in force default')}</p>}
          </div>
        ) : null}
        {type === 'limit' && !waiting && (band || !desktop) ? (
          <div className="lt-stack-tight" data-testid="venue-price-band">
            <p className="lt-note">
              <strong>{r('Price band')}:</strong>{' '}
              {band
                ? r('Price band range', {
                    low: priceAtTick(band.bandLow, market.tickSize),
                    high: priceAtTick(band.bandHigh, market.tickSize),
                    quote: market.quoteAsset,
                    width: bpsToPercent(band.widthBps),
                  })
                : r('Price band not published', { venue: status.venue.displayName })}
            </p>
            {band?.widened ? (
              <p className="lt-note" role="status" data-testid="venue-price-band-widened">
                {r('Price band widened', {
                  width: bpsToPercent(band.widthBps),
                  usual: bpsToPercent(band.usualWidthBps),
                  reason: band.reason ?? '',
                })}
              </p>
            ) : null}
            {band ? (
              <div className="lt-stack-tight">
                <div className="lt-row lt-row-between">
                  <span className="lt-quiet">{r('Price correction')}</span>
                  <Switch
                    label={r('Price correction')}
                    checked={adjustPrice}
                    onChange={(on) => {
                      edit({ adjustPrice: on });
                      clearChecks();
                    }}
                  />
                </div>
                <p className="lt-note">{adjustPrice ? r('Price correction on') : r('Price correction off')}</p>
              </div>
            ) : null}
          </div>
        ) : null}
        {summit ? (
          <details className="sm-leverage" open={!inForce || chosenLeverage !== null}>
            <summary>{t('Leverage')}</summary>
            {marginStep}
          </details>
        ) : (
          marginStep
        )}
        <Disclosure
          items={[
            {
              value: 'more',
              title: t('More order options'),
              body: (
                <div className="lt-stack-tight" data-testid="venue-ticket-more">
                  {ladder || waiting ? null : riskFields}
                  {type === 'market' ? slippageNote : null}
                  {orderExtras}
                </div>
              ),
            },
          ]}
        />
      </TicketFields>
      <div className="xd-ticket-go" data-lit-part="go">
        {desktop ? summaryRows : null}
        <div className="pdt-estimate" data-testid="perps-ticket-estimate">
          <div className="lt-row lt-row-between">
            <span className="lt-strong">{t('Estimated cost')}</span>
            <span className="lt-num lt-strong" data-testid="perps-ticket-cost" data-value={marginPlusOpeningFee ?? undefined}>
              {marginPlusOpeningFee === null
                ? quoted(null)
                : balance(`${displayAmount(centsUp(marginPlusOpeningFee), 2)} ${market.quoteAsset}`)}
            </span>
          </div>
          <p
            className="lt-note"
            id={availableId}
            data-testid="perps-ticket-available"
            data-value={free === null ? undefined : balance(free)}
          >
            {free === null
              ? `${t(balances === null || roomUnread ? 'Margin available unread' : 'Margin available unnamed')}${marginUnread ? `. ${t('Margin unread review')}` : ''}`
              : t('Margin available', { amount: balance(`${amountAtStep(free, marginAsset)} ${marginAsset}`) })}
          </p>
        </div>
        {marginShort(shortId)}
        <StopsCover part={coverAfter} className="lt-note lt-note-warn" />
        {stoppedText !== null ? (
          <p
            className={orderStopped ? 'lt-note lt-note-bad' : 'lt-note'}
            role="status"
            id={stoppedId}
            data-testid="venue-ticket-stopped"
            data-stopped={stopped}
          >
            {stoppedText}
          </p>
        ) : null}
        <PricesAway away={away} id={awayId} />
        {desktop && oneClick.on ? <OneClickSays waits={oneClickWaits} /> : null}
        <div className="pdt-keys">
          <Button tone="secondary" onClick={clearTicket} data-testid="perps-ticket-clear">
            {t('Clear ticket')}
          </Button>
          {reviewKey}
        </div>
      </div>
      {desktop ? null : summaryRows}
      {priceCorrected ? (
        <p className="lt-note" role="status" data-testid="venue-price-moved">
          {r('Price moved')}:{' '}
          {r('Price moved value', { asked: priceCorrected.asked, applied: priceCorrected.applied, quote: market.quoteAsset })}
        </p>
      ) : null}
      {bandRefusal && !desktop ? (
        <Refusal code="trade.venue.price_outside_venue_band" review={reviews}>
          {bandRefusal}
        </Refusal>
      ) : null}
      {problem && !feeCame && refusedAt === null ? (
        <Refusal code={problemCode} review={reviews}>
          {problem}
          {problemCode === LEVERAGE_NOT_SET ? (
            <>
              {' '}
              <Button tone="quiet" size="sm" data-testid="venue-go-to-leverage" onClick={() => goToLeverage(market.symbol)}>
                {t('Go to leverage')}
              </Button>
            </>
          ) : null}
        </Refusal>
      ) : null}
      {offer ? (
        <section aria-label={r('Split title')} data-testid="venue-split-offer" className="lt-callout lt-stack-tight">
          <h3 className="lt-strong">{r('Split title')}</h3>
          <p>
            {r('Split body', {
              cap: offer.capLabel,
              count: String(offer.parts.length),
              sizes: offer.parts.map((x) => `${x} ${deskName(market.baseAsset)}`).join(', '),
              price: offer.price,
              quote: market.quoteAsset,
            })}
          </p>
          <Button
            tone="primary"
            disabled={bandRefusal !== null || away !== null || orderStopped || noMargin}
            onClick={() => void requestReview(() => openSplitReview(), { split: true })}
          >
            {r('Split button', { count: String(offer.parts.length) })}
          </Button>
        </section>
      ) : null}
      {splitPlaced ? (
        <div role="status" data-testid="venue-split-placed" className="lt-callout lt-stack-tight">
          <h3 className="lt-strong">{r('Split placed heading', { count: String(splitPlaced.count) })}</h3>
          <ul>
            {splitPlaced.legs.map((leg, i) => (
              <li key={`${i}:${leg.size}:${leg.price}`}>
                {r('Split child line', {
                  index: String(i + 1),
                  size: leg.size,
                  base: deskName(market.baseAsset),
                  price: leg.price,
                  quote: market.quoteAsset,
                  status: leg.status,
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <OutcomeLine result={review || routed || splitReview ? null : last} owner={owner} />
      {asking}
      {splitReview && !asking ? (
        <VenueSplitReview
          effect={stated.effect}
          expiryNotice={expiryNotice}
          priceNotice={
            <>
              {priceNotice}
              {cantPayNote}
            </>
          }
          unsettled={unsettled || cantPay}
          data={{ ...splitReview, tier: tierOf(splitReview.orders[0]!, sumDecimals(splitReview.orders.map((o) => o.amount))) }}
          size={
            <>
              <SizeRows size={sumDecimals(splitReview.orders.map((o) => o.amount))} worth={splitReview.worth} market={market} />
              {honestRows(
                splitReview.orders[0]!,
                sumDecimals(splitReview.orders.map((o) => o.amount)),
                splitReview.previews[0]?.value.perpetual ?? null,
              )}
            </>
          }
          market={market}
          status={status}
          account={account}
          owner={owner}
          run={run}
          result={splitResult}
          onFeeApproved={() => {
            if (priceExpired()) renewNow();
          }}
          checklist={checklist}
          dailyLoss={dailyLoss}
          coolDown={coolDown}
          tradeLimit={tradeLimit}
          onConfirm={() => void confirmSplit()}
          onClose={() => {
            closedReview();
            leaveRenewal();
            setSplitReview(null);
            setSplitResult(null);
          }}
        />
      ) : null}
      {routed && said && !asking ? (
        <RoutedReview
          expiryNotice={expiryNotice}
          priceNotice={
            <>
              {priceNotice}
              {elsewhere === null && routed.route.chosen
                ? lateStopOf(routed.intent, routed.exits, routed.route.chosen.preview.value.perpetual)
                : null}
              {cantPayNote}
            </>
          }
          unsettled={unsettled || cantPay}
          byKey={routed.byKey}
          unsent={enterSaid}
          warned={
            cantPay ||
            entryPassed !== null ||
            coverReviewed !== null ||
            stillRead ||
            (elsewhere === null && isLate(routed.intent, routed.exits, routed.route.chosen?.preview.value.perpetual))
          }
          priceExpired={outOfDate}
          onFeeApprovedLate={renewNow}
          title={t('Review does', { does: said.does })}
          route={routed.route}
          intent={routed.intent}
          tick={market.tickSize}
          size={
            <>
              <SizeRows size={routed.intent.amount} worth={routed.worth} market={market} />
              <WorstPriceRow intent={routed.intent} market={market} />
              {honestRows(
                routed.intent,
                routed.intent.amount,
                elsewhere === null ? (routed.route.chosen?.preview.value.perpetual ?? null) : null,
                routed.exits,
              )}
            </>
          }
          rows={
            <>
              <OrderRows intent={routed.intent} exits={routed.exits} together={routed.together} market={market} notSentOn={elsewhere} />
              <ExitResultRows
                results={elsewhere === null ? routed.results : null}
                loss={!isLate(routed.intent, routed.exits, routed.route.chosen?.preview.value.perpetual)}
                market={market}
                venue={status.venue.displayName}
              />
            </>
          }
          figures={
            routed.route.chosen ? (
              <PerpCommitRows
                preview={routed.route.chosen.preview.value}
                opens={{
                  reduceOnly: routed.intent.reduceOnly,
                  side: routed.intent.side,
                  size: routed.intent.amount,
                  position: elsewhere === null ? heldPosition : undefined,
                }}
              />
            ) : null
          }
          status={status}
          owner={owner}
          run={async (action, opts) => {
            if (action.kind !== 'place_order') return run(action, opts);
            sending.current = true;
            stated.sends();
            try {
              return await (routed.together ? sendRouted(routed.together, (group) => run(group, opts)) : run(action, opts));
            } finally {
              sending.current = false;
            }
          }}
          resend={(action, opts) => (routed.together ? sendRouted(routed.together, (group) => resend(group, opts)) : resend(action, opts))}
          confirmLabel={said.confirm}
          checklist={checklist}
          dailyLoss={dailyLoss}
          coolDown={coolDown}
          tradeLimit={tradeLimit}
          tier={routedTier}
          onSent={(answer) => {
            mayBeSentAgain(answer);
            hold(answer, routed.intent);
            answered(answer);
            account.reload();
            if (routed.together) {
              if (routedAsked.current) void readTogether(routedAsked.current, routed);
            } else if (answer.kind === 'outcome' && answer.outcome.accepted && elsewhere === null) {
              const order = answer.outcome.order;
              const rests = order?.status === 'open' || order?.status === 'partially_filled';
              void attach(routed.intent, routed.exits, order?.filled ?? '0', order?.venueClientOrderId ?? answer.clientOrderId, rests);
            }
          }}
          onClose={() => {
            closedReview();
            request.current++;
            setRouted(null);
            setAttached(null);
          }}
          after={attached ? <AttachedLine attached={attached} {...attachedKeys} /> : null}
        />
      ) : null}
      {pointed && pointedWhy && !reviewShown && !asking ? (
        <PointedRefusal
          does={orderWords(t, heldPosition && isAbove(heldPosition.size, '0') ? 'adds' : 'opens', side, market.symbol).does}
          stop={pointed.stop}
          asset={market.quoteAsset}
          risk={pointedRisk}
          why={pointedWhy.why}
          code={pointedWhy.code}
          onClose={() => {
            request.current++;
            leavePointed();
          }}
        />
      ) : null}
      {review && said && !asking ? (
        <ReviewDialog
          orderFirst={summit}
          title={t('Review does', { does: said.does })}
          preview={review.preview}
          intent={review.intent}
          status={status}
          account={account}
          owner={owner}
          run={run}
          confirmLabel={said.confirm}
          priceExpired={priceExpired}
          byKey={review.byKey}
          unsent={enterSaid}
          warned={
            cantPay ||
            entryPassed !== null ||
            coverReviewed !== null ||
            stopComesLate ||
            stillRead ||
            needsTierConfirm ||
            needsLossConfirm ||
            coolWarn !== null ||
            tradesWarn !== null ||
            showsChecklist
          }
          onFeeApproved={renewNow}
          confirmDisabled={
            expiryNotice !== null ||
            unsettled ||
            riskNotReviewed ||
            noMargin ||
            tierWaits ||
            (needsTierConfirm && !tierTick.accepted) ||
            (needsLossConfirm && !lossAccepted) ||
            (coolWarn !== null && !coolAccepted) ||
            (tradesWarn !== null && !tradesAccepted)
          }
          beforeConfirm={
            <>
              {priceNotice}
              {expiryNotice ? <p role="alert">{expiryNotice}</p> : null}
              {stated.sent ? null : lateStopOf(review.intent, review.exits, perp)}
              {stated.sent ? null : pointedRisk}
              {cantPayNote}
              {tierWaits ? <TierWaits venue={status.venue.displayName} /> : null}
              {needsTierConfirm && reviewTier && perp ? (
                <VenueTierConfirm
                  symbol={market.symbol}
                  tier={reviewTier}
                  leverageTimes={leverageTimes(perp.leverageBps)}
                  accepted={tierTick.accepted}
                  onAccept={tierTick.accept}
                />
              ) : null}
              {needsLossConfirm && dailyLoss ? (
                <DailyLossConfirm view={dailyLoss} accepted={lossAccepted} onAccept={setLossAccepted} />
              ) : null}
              {coolWarn ? <CooldownConfirm view={coolWarn} accepted={coolAccepted} onAccept={setCoolAccepted} /> : null}
              {tradesWarn ? <TradeLimitConfirm view={tradesWarn} accepted={tradesAccepted} onAccept={setTradesAccepted} /> : null}
              {showsChecklist ? (
                <ChecklistTicks
                  checklist={checklist}
                  ticked={ticked}
                  waiting={checklistWait}
                  onTick={(i, on) => {
                    const next = new Set(ticked);
                    if (on) next.add(i);
                    else next.delete(i);
                    setTicked(next);
                    setChecklistWait(null);
                  }}
                />
              ) : null}
            </>
          }
          result={result}
          ring={ring}
          onRingEnd={() => setRing(null)}
          onConfirm={() => void confirm()}
          onClose={() => {
            closedReview();
            request.current++;
            setReview(null);
            leavePointed();
            setResult(null);
            setRing(null);
            setAttached(null);
            tierTick.clear();
            setLossAccepted(false);
            setCoolAccepted(false);
            setTradesAccepted(false);
            setTicked(new Set());
            setChecklistWait(null);
          }}
          after={
            <>
              {lossRefused ? <DailyLossRefused view={dailyLoss} code={lossRefused} /> : null}
              {result?.kind === 'refused' && coolDownRefusal(result.code) ? (
                <CooldownRefused view={coolDown} code={result.code ?? ''} />
              ) : null}
              {result?.kind === 'refused' && tradeLimitRefusal(result.code) ? (
                <TradeLimitRefused view={tradeLimit} code={result.code ?? ''} />
              ) : null}
              {attached ? <AttachedLine attached={attached} {...attachedKeys} /> : null}
              {review.plan &&
              (attached?.state === 'done' || attached?.state === 'linked' || attached?.state === 'whole') &&
              attached.set.includes('stop_loss') ? (
                <p className="lt-note" data-testid="venue-planned-stop" data-stop={review.plan.stop}>
                  {t('Planned stop kept', { stop: displayAmount(review.plan.stop), asset: market.quoteAsset })}
                </p>
              ) : null}
            </>
          }
          figures={
            <>
              {perp && reviewOpens ? <PerpCommitRows preview={review.preview.value} opens={reviewOpens} /> : null}
              {perp ? honestRows(review.intent, review.intent.amount, perp, review.exits) : null}
            </>
          }
          extra={
            <>
              {reviewWaits ? (
                <WaitingEntryRows entry={reviewWaits} intent={review.intent} preview={review.preview.value} market={market} />
              ) : null}
              <OrderRows intent={review.intent} exits={review.exits} together={review.together} market={market} />
              {perp ? (
                <>
                  <SizeRows size={reviewWaits ? null : review.intent.amount} worth={review.worth} market={market} />
                  {summit ? <WorstPriceRow intent={review.intent} market={market} /> : null}
                  {reviewTier ? (
                    <div>
                      <dt>{r('Margin tier')}</dt>
                      <dd data-line="margin-tier">
                        {r('Margin tier value', {
                          tier: String(reviewTier.projected),
                          rate: percentOf(reviewTier.maintenanceRate),
                          maxLeverage: String(reviewTier.maxLeverageBps / 10_000),
                        })}
                      </dd>
                    </div>
                  ) : null}
                  {band ? (
                    <div>
                      <dt>{r('Price band')}</dt>
                      <dd className="lt-num" data-line="price-band">
                        {r('Price band range', {
                          low: priceAtTick(band.bandLow, market.tickSize),
                          high: priceAtTick(band.bandHigh, market.tickSize),
                          quote: market.quoteAsset,
                          width: bpsToPercent(band.widthBps),
                        })}
                        {band.widened
                          ? ` · ${r('Price band widened', {
                              width: bpsToPercent(band.widthBps),
                              usual: bpsToPercent(band.usualWidthBps),
                              reason: band.reason ?? '',
                            })}`
                          : ''}
                      </dd>
                    </div>
                  ) : null}
                  {review.plan && !stopComesLate ? (
                    <div>
                      <dt>{t('Loss at stop')}</dt>
                      <dd className="lt-num" data-line="risk-loss" data-loss={review.plan.loss}>
                        {t('Loss at stop value', {
                          loss: displayAmount(lossInCents(review.plan.loss, review.plan.risk)),
                          risk: displayAmount(review.plan.risk),
                          stop: displayAmount(review.plan.stop),
                          asset: market.quoteAsset,
                        })}
                      </dd>
                    </div>
                  ) : null}
                  {review.plan?.now && review.meets && !stopComesLate ? (
                    <div>
                      <dt>{t('Loss at stop now')}</dt>
                      <dd className="lt-num" data-line="risk-loss-now" data-loss={review.plan.now}>
                        {t('Loss at stop now value', {
                          loss: displayAmount(lossInCents(review.plan.now, review.plan.risk)),
                          price: displayAmount(review.meets),
                          asset: market.quoteAsset,
                        })}
                      </dd>
                    </div>
                  ) : null}
                  <ExitResultRows
                    results={review.results}
                    loss={review.plan === null && !stopComesLate}
                    market={market}
                    venue={status.venue.displayName}
                  />
                  {review.priceCorrected ? (
                    <div>
                      <dt>{r('Price moved')}</dt>
                      <dd className="lt-num" data-line="price-moved">
                        {r('Price moved value', {
                          asked: review.priceCorrected.asked,
                          applied: review.priceCorrected.applied,
                          quote: market.quoteAsset,
                        })}
                      </dd>
                    </div>
                  ) : null}
                  {summit ? null : <WorstPriceRow intent={review.intent} market={market} />}
                  {review.intent.type === 'market' && !review.intent.reduceOnly && orderSlippage !== null ? (
                    <div>
                      <dt>{r('Slippage cap')}</dt>
                      <dd className="lt-num" data-line="slippage-cap" data-bps={orderSlippage}>
                        {slippageCap?.known && widerThanCap(orderSlippage, slippageCap.value)
                          ? r('Slippage cap wider', { bps: orderSlippage, cap: slippageCap.value })
                          : r('Slippage cap bps', { bps: orderSlippage })}
                      </dd>
                    </div>
                  ) : null}
                </>
              ) : null}
            </>
          }
        />
      ) : null}
      {cancelling ? (
        <CancelAsked
          status={status}
          market={market}
          markets={[market]}
          owner={owner}
          run={run}
          account={account}
          asked={cancelling}
          onClose={() => setCancelling(null)}
        />
      ) : null}
    </section>
  );
}

function OrderRows({
  intent,
  exits,
  together,
  market,
  notSentOn = null,
}: {
  intent: OrderIntent;
  exits: ExitLeg[];
  together: SentTogether | null;
  market: VenueMarket;
  notSentOn?: string | null;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const p = venueProtectCopy.useCopy().t;
  const exitWords = (kind: ExitKind, at: string) => {
    const said = { price: fmtPrice(at, market.tickSize), quote: market.quoteAsset };
    if (intent.reduceOnly) return t('Review exit reduce-only', said);
    if (notSentOn !== null) return t('Review exit other venue', { ...said, venue: notSentOn });
    const signed = together?.exits.find((one) => one.kind === kind);
    if (signed) return t('Review exit signed', { ...said, worst: fmtPrice(signed.worst, market.tickSize) });
    return t('Review exit', { ...said, kind: p(`kind_${kind}`).toLowerCase() });
  };
  return (
    <>
      <div>
        <dt>{t('Review market')}</dt>
        <dd data-line="market" data-symbol={intent.symbol}>
          {deskName(intent.symbol)}
        </dd>
      </div>
      <div>
        <dt>{t('Review side')}</dt>
        <dd data-line="side" data-side={intent.side}>
          {intent.side === 'buy' ? t('Long') : t('Short')}
        </dd>
      </div>
      {intent.type === 'limit' ? (
        <div>
          <dt>{t('Limit price')}</dt>
          <dd className="lt-num" data-line="limit-price" data-price={intent.price}>
            {t('Worst price value', { price: displayAmount(intent.price), quote: market.quoteAsset })}
          </dd>
        </div>
      ) : null}
      {exits.map(([kind, at]) => (
        <div key={kind}>
          <dt>{p(`kind_${kind}`)}</dt>
          <dd className="lt-num" data-line={kind} data-price={at} data-sent={intent.reduceOnly || notSentOn !== null ? 'no' : 'yes'}>
            {exitWords(kind, at)}
          </dd>
        </div>
      ))}
    </>
  );
}

function WorstPriceRow({ intent, market }: { intent: OrderIntent; market: VenueMarket }) {
  const { t } = futuresVenueCopy.useCopy();
  if (intent.type !== 'market') return null;
  return (
    <div>
      <dt>{t('Worst price')}</dt>
      <dd className="lt-num" data-line="worst-price">
        {t('Worst price value', { price: displayAmount(intent.price), quote: market.quoteAsset })}
      </dd>
    </div>
  );
}

function SizeRows({ size, worth, market }: { size: string | null; worth: string | null; market: VenueMarket }) {
  const { t } = futuresVenueCopy.useCopy();
  if (worth === null) return null;
  return (
    <>
      {size !== null ? (
        <div>
          <dt>{t('Size column')}</dt>
          <dd className="lt-num" data-line="order-size" data-size={size}>
            {size} {deskName(market.baseAsset)}
          </dd>
        </div>
      ) : null}
      <div>
        <dt>{t('Order value')}</dt>
        <dd className="lt-num" data-line="order-value" data-value={worth}>
          {amountAtStep(worth, market.quoteAsset)} {market.quoteAsset}
        </dd>
      </div>
    </>
  );
}

function belowMinimumText(
  t: ReturnType<typeof futuresVenueCopy.useCopy>['t'],
  bought: Extract<ValueSize, { reason: 'below_minimum' }>,
  market: VenueMarket,
): string {
  return t('Value below minimum', {
    minSize: bought.minSize,
    base: deskName(market.baseAsset),
    minValue: displayAmount(bought.minValue),
    quote: market.quoteAsset,
  });
}

function hangsOnEntry(refused: Extract<RiskSize, { ok: false }>): boolean {
  return (
    refused.reason === 'below_minimum' ||
    refused.reason === 'no_entry' ||
    (refused.reason === 'stop_wrong_side' && refused.against === 'entry')
  );
}

export function riskSizeText(
  t: ReturnType<typeof futuresVenueCopy.useCopy>['t'],
  sized: Exclude<Extract<RiskSize, { ok: false }>, { reason: 'fee_unread' }>,
  market: VenueMarket,
  side: 'buy' | 'sell',
): string {
  const asset = market.quoteAsset;
  const base = deskName(market.baseAsset);
  switch (sized.reason) {
    case 'stop_wrong_side':
      return t(`risk_size_stop_${side}_${sized.against}`, { price: priceAtTick(sized.price, market.tickSize), asset });
    case 'below_minimum':
      return sized.minNotional === null
        ? t('risk_size_below_lot', { size: sized.size, base, minSize: sized.minSize, minLoss: displayCents(centsUp(sized.minLoss)), asset })
        : t('risk_size_below_value', {
            size: sized.size,
            base,
            minNotional: displayAmount(sized.minNotional),
            minSize: sized.minSize,
            minLoss: displayCents(centsUp(sized.minLoss)),
            asset,
          });
    case 'share_asset':
      return t('risk_size_share_asset', { asset });
    default:
      return t(`risk_size_${sized.reason}`);
  }
}

type SignedOrder = { readonly intent: OrderIntent; readonly exits: readonly ExitLeg[] };

interface AttachJob {
  readonly entry: OrderIntent;
  readonly legs: ExitLeg[];
  readonly quantity: string;
  readonly filled: string;
  readonly linking: boolean;
  readonly set: Array<'take_profit' | 'stop_loss'>;
  held: boolean;
}

type PreparedExit = Extract<ProtectionCreated, { restsOn: 'venue' }>;
interface LegAgain {
  readonly request: ProtectionRequest;
  readonly prepared?: PreparedExit;
}
type MissingWhy = 'none' | 'gone' | 'unread' | 'unprepared' | 'refused';
type LegPlaced =
  { is: 'set'; held: boolean } | { is: 'refused'; refusal: Refusal } | { is: 'missing'; why: MissingWhy; again: LegAgain | null };

type Attached =
  | { state: 'working' }
  | { state: 'reading' }
  | { state: 'whole'; set: ExitKind[]; covered: boolean }
  | { state: 'unsaid'; what: 'order' | ExitKind; asked: TogetherAsked; order: SignedOrder }
  | { state: 'checking'; kind: 'take_profit' | 'stop_loss' }
  | {
      state: 'missing';
      kind: 'take_profit' | 'stop_loss';
      filled: string;
      set: Array<'take_profit' | 'stop_loss'>;
      linking: boolean;
      why: MissingWhy;
      refusal?: string | null;
      again: LegAgain | null;
      job: AttachJob;
    }
  | { state: 'nothing' }
  | { state: 'waiting' }
  | { state: 'linked'; set: Array<'take_profit' | 'stop_loss'> }
  | { state: 'done'; filled: string; set: Array<'take_profit' | 'stop_loss'> }
  | {
      state: 'failed';
      kind: 'take_profit' | 'stop_loss';
      filled: string;
      set: Array<'take_profit' | 'stop_loss'>;
      refusal: { message: string; code: string | null };
    };

function AttachedLine({
  attached,
  onSetMissing,
  onReadAgain,
  onCoverParts,
}: {
  attached: Attached;
  onSetMissing: (missing: Extract<Attached, { state: 'missing' }>) => void;
  onReadAgain: (unsaid: Extract<Attached, { state: 'unsaid' }>) => void;
  onCoverParts: (held: Extract<Attached, { state: 'whole' }>) => void;
}) {
  const { t } = venueProtectCopy.useCopy();
  const reveal = useReveal<HTMLElement>(attached.state, { onMount: true });
  const setWords = (set: Array<'take_profit' | 'stop_loss'>, filled: string) =>
    set.length === 2
      ? t('Attached both', { filled })
      : set[0] === 'take_profit'
        ? t('Attached take profit', { filled })
        : set[0] === 'stop_loss'
          ? t('Attached stop loss', { filled })
          : '';
  const linkedWords = (set: Array<'take_profit' | 'stop_loss'>) =>
    set.length === 2
      ? t('Linked both')
      : set[0] === 'take_profit'
        ? t('Linked take profit')
        : set[0] === 'stop_loss'
          ? t('Linked stop loss')
          : '';
  const wholeWords = (set: readonly ExitKind[]) => (set.length === 2 ? t('Whole both') : t(`Whole ${set[0] ?? 'stop_loss'}`));
  if (attached.state === 'unsaid') {
    return (
      <div ref={reveal} role="alert" className="lt-callout lt-callout-bad" data-testid="venue-attached-unsaid" data-what={attached.what}>
        <p>
          {attached.what === 'order' ? t('Together unsaid') : t('Together exit unsaid', { kind: t(`kind_${attached.what}`).toLowerCase() })}
        </p>
        <Button tone="primary" onClick={() => onReadAgain(attached)}>
          {t('Together read again')}
        </Button>
      </div>
    );
  }
  if (attached.state === 'whole') {
    return (
      <div ref={reveal} role="status" className="lt-callout" data-testid="venue-attached-whole" data-covered={attached.covered}>
        <p>{wholeWords(attached.set)}</p>
        <p>{t(attached.covered ? 'Whole parts covered' : 'Whole parts bare')}</p>
        {attached.covered ? null : <Button onClick={() => onCoverParts(attached)}>{t('Agent approve')}</Button>}
      </div>
    );
  }
  if (attached.state === 'missing') {
    const both = attached.refusal !== undefined && attached.job.legs.length - attached.set.length === 2;
    const kind = both ? t('Exits either') : t(`kind_${attached.kind}`).toLowerCase();
    const on = attached.linking ? 'Attach order' : 'Attach position';
    return (
      <div ref={reveal} role="alert" className="lt-callout lt-callout-bad" data-testid="venue-attached-missing">
        {attached.set.length === 0 ? null : (
          <p>{attached.refusal !== undefined && attached.linking ? wholeWords(attached.set) : setWords(attached.set, attached.filled)}</p>
        )}
        <p>
          {t(`Attach ${attached.why}`, {
            kind,
            what: t(attached.why === 'unread' ? `${on} inside` : on),
            detail: attached.refusal ?? '',
          })}
        </p>
        {attached.again?.prepared ? <p className="lt-quiet">{t('Attach again same')}</p> : null}
        <Button tone="primary" onClick={() => onSetMissing(attached)}>
          {t('Attach again', { kind: both ? t('Exits both') : kind })}
        </Button>
      </div>
    );
  }
  if (attached.state === 'failed') {
    return (
      <div ref={reveal} role="alert" className="lt-callout lt-callout-bad" data-testid="venue-attached-failed">
        {attached.set.length > 0 ? <p>{setWords(attached.set, attached.filled)}</p> : null}
        <p>{t('Attach failed', { kind: t(`kind_${attached.kind}`).toLowerCase(), detail: attached.refusal.message })}</p>
        {attached.refusal.code ? <p className="lt-quiet">{t('Code', { code: attached.refusal.code })}</p> : null}
      </div>
    );
  }
  return (
    <p ref={reveal} role="status" data-testid="venue-attached">
      {attached.state === 'working'
        ? t('Attaching')
        : attached.state === 'reading'
          ? t('Together reading')
          : attached.state === 'checking'
            ? t('Attach checking', { kind: t(`kind_${attached.kind}`).toLowerCase() })
            : attached.state === 'nothing'
              ? t('Attach nothing filled')
              : attached.state === 'waiting'
                ? t('Attach waiting')
                : attached.state === 'linked'
                  ? linkedWords(attached.set)
                  : setWords(attached.set, attached.filled)}
    </p>
  );
}

interface CommitBreakdown {
  readonly marginAndFees: string;
  readonly total: string;
  readonly extraLock: string | null;
}

type PerpMargin = NonNullable<VenuePreview['perpetual']>['initialMargin'];

function openingMarginOf(m: PerpMargin, opens: OpeningOrder): PerpMargin {
  if (!m.known) return m;
  const share = openingShare(m.value, opens);
  return share === null ? { known: false } : { known: true, value: share };
}

function commitBreakdown(p: VenuePreview, opens?: OpeningOrder): CommitBreakdown | null {
  const perp = p.perpetual;
  if (!perp || !perp.initialMargin.known || !p.venueFee.known || !p.builderFee.known) return null;
  if (p.venueFee.value.asset !== p.lock.asset || p.builderFee.value.asset !== p.lock.asset) return null;
  const margin = opens ? openingShare(perp.initialMargin.value, opens) : perp.initialMargin.value;
  const lock = opens ? openingShare(p.lock.amount, opens) : p.lock.amount;
  if (margin === null || lock === null) return null;
  const marginAndFeesUnits = parseAmount(margin) + parseAmount(p.venueFee.value.amount) + parseAmount(p.builderFee.value.amount);
  const lockUnits = parseAmount(lock);
  const marginAndFees = formatAmount(marginAndFeesUnits);
  if (lockUnits > marginAndFeesUnits) {
    return { marginAndFees, total: formatAmount(lockUnits), extraLock: formatAmount(lockUnits - marginAndFeesUnits) };
  }
  return { marginAndFees, total: marginAndFees, extraLock: null };
}

function PerpCommitRows({ preview, opens }: { preview: VenuePreview; opens: OpeningOrder }) {
  const { t } = futuresVenueCopy.useCopy();
  const perp = preview.perpetual;
  if (!perp) return null;
  const commit = commitBreakdown(preview, opens);
  const total = commit?.total ?? null;
  return (
    <>
      <div>
        <dt>{t('Initial margin')}</dt>
        <dd className="lt-num" data-line="initial-margin">
          <Known value={openingMarginOf(perp.initialMargin, opens)} />
        </dd>
      </div>
      <div>
        <dt>{t('Liquidation price')}</dt>
        <dd className="lt-num" data-line="liquidation">
          <Known value={perp.liquidationPrice} />
        </dd>
      </div>
      <div>
        <dt>{t('Leverage and mode')}</dt>
        <dd data-line="leverage">
          {t('Leverage value', { times: String(leverageTimes(perp.leverageBps)), mode: t(`mode_${perp.marginMode}`) })}
        </dd>
      </div>
      <div>
        <dt>{t('Total to commit')}</dt>
        <dd className="lt-num">
          <span data-line="total">
            <Known value={total === null ? { known: false } : { known: true, value: total }} /> {moneyUnit(preview.lock.asset)}
          </span>
          {commit?.extraLock ? (
            <span className="lt-kv-note" data-line="total-note">
              {t('Total lock note', {
                extra: displayAmount(commit.extraLock),
                marginAndFees: displayAmount(commit.marginAndFees),
                asset: moneyUnit(preview.lock.asset),
              })}
            </span>
          ) : null}
        </dd>
      </div>
    </>
  );
}

export function totalToCommit(p: VenuePreview, opens?: OpeningOrder): string | null {
  return commitBreakdown(p, opens)?.total ?? null;
}

function LeverageInForce({
  symbol,
  inForce,
  read,
}: {
  symbol: string;
  inForce: Pick<VenuePosition, 'leverageBps' | 'marginMode'> | null;
  read: boolean;
}) {
  const { t } = futuresVenueCopy.useCopy();
  if (!inForce && !read) return null;
  return (
    <div
      className="lt-row lt-row-between"
      role="group"
      aria-label={t('Margin step')}
      data-testid="venue-ticket-leverage"
      data-lit-part="leverage"
      data-leverage={inForce ? String(leverageTimes(inForce.leverageBps)) : undefined}
      data-mode={inForce?.marginMode}
    >
      <span className="lt-strong lt-num">
        {inForce
          ? t('Leverage in force', { mode: t(`mode_${inForce.marginMode}`), times: String(leverageTimes(inForce.leverageBps)) })
          : t('Leverage in force none')}
      </span>
      <Button tone="quiet" size="sm" data-testid="venue-ticket-leverage-change" onClick={() => goToLeverage(symbol)}>
        {inForce ? t('Change leverage') : t('Go to leverage')}
      </Button>
    </div>
  );
}

const LEVERAGE_NOT_SET = 'trade.venue.leverage_not_set';

function goToLeverage(symbol: string) {
  const box = document.getElementById(leverageFieldId(symbol));
  if (!box) return;
  const details = box.closest<HTMLDetailsElement>('details.sm-leverage');
  if (details) details.open = true;
  box.scrollIntoView({ block: 'center' });
  box.focus();
}

function goToMarketMargin(symbol: string) {
  const panel = document.getElementById(marketMarginId(symbol));
  if (!panel) return;
  panel.scrollIntoView({ block: 'center' });
  (panel.querySelector<HTMLElement>('input') ?? panel).focus({ preventScroll: true });
}

function Refusal({ id, code, review, children }: { id?: string; code: string | null; review: number; children: React.ReactNode }) {
  const reveal = useReveal<HTMLParagraphElement>(String(review), { onMount: true });
  return (
    <p ref={reveal} id={id} className="lt-callout lt-callout-bad" role="alert" data-code={code ?? undefined}>
      {children}
    </p>
  );
}

const keepPriceInView = keepRowsInRoom({
  column: '.pd-panel-body',
  under: ':scope > .xd-ticket-go',
  always: '[data-testid="perps-ticket-price"], [data-testid="venue-trigger-price"]',
  whenRoom: '[data-pdt-least="exits"]',
  property: '--pdt-fields-least',
});

function TicketFields({ children, onKeyDown }: { children: React.ReactNode; onKeyDown: React.KeyboardEventHandler<HTMLDivElement> }) {
  return (
    <div ref={keepPriceInView} className="pdt-fields" data-lit-part="fields" onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

function notAboveZero(value: string): boolean {
  try {
    return parseAmount(value) <= 0n;
  } catch {
    return false;
  }
}

function isAbove(value: string, than: string): boolean {
  try {
    return parseAmount(value.trim()) > parseAmount(than.trim());
  } catch {
    return false;
  }
}
