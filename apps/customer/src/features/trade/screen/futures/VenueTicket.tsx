import { useSummit } from '../summit/summit-context';
import { widerThanCap, worstPriceSlippageBps } from './order-slippage';
import { leverageFieldId } from './leverage-field';
import { MarginStep, NO_LEVERAGE_DRAFT, leverageDraftOf, type LeverageDraft } from './MarginStep';
import { stopPastLiquidation } from './stop-past-liquidation';
import { useCrossAvailable } from './use-cross-available';
import { useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { ticketTimeInForce, useBalance, useDeskView } from './desk-view';
import { DecimalInput, Disclosure, KeyValue, ListSelect, TextField } from '@intafaced/ui/lit/templates';
import { Button, ButtonLink, Checkbox, Field, Segmented, Select, Switch, useToastIfAny } from '@intafaced/ui/lit';
import { useLocation } from '../../../../app/location';
import { accountSheetHref } from '../perps/account-sheet-address';
import { displayAmount, displayCents, formatAmount, parseAmount } from '../../../../shared/money';
import { useTimeout, useWhenSet } from '../../../../shared/outside';
import { STALE_AFTER_MS } from './data';
import { fmtPrice } from '../../../../data/format';
import { useVenueRead } from '../../venue/shared-read';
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
import { ReviewDialog } from '../../venue/VenueReview';
import { venueCopy } from '../../venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { slippageLimit, valueOf, valuedAt } from '../desk/venue-desk';
import { betaRooms } from '../../../../app/beta-volt';
import { useEmbeddedWalletAddress } from '../../../protocol';
import { priceStepOf } from '../perps/price-step';
import { useReveal } from '../../../../shared/reveal';
import { keepRowsInRoom } from '../../../../shared/rows-in-room';
import { RoutedReview } from './VenueRoutes';
import { ProtectDialog, refusalOf, useApproveProtectionAgent, useExitSigner, useSignPrepared, type Refusal } from './VenueProtect';
import { exitStands, readExitBack } from './exit-read-back';
import { useEntryExits } from './EntryExits';
import { venueProtectCopy } from './venue-protect-copy';
import { ticketSummary } from './ticket-summary';
import { feeRows } from './ticket-fee-rows';
import { useTicketFundingRow } from './TicketFunding';
import { sizeBelowMinimum, sizeFromValue, sizingPrice, type ValueSize } from './value-size';
import { centsUp, marginShortfall, openingShare, type OpeningOrder } from './margin-short';
import type { FeeWait } from './own-rates';
import { lossInCents, sizeFromRisk, type RiskFees, type RiskSize } from './risk-strip';
import { ChecklistSettings, ChecklistTicks } from './PreTradeChecklist';
import { deviceStore, firstUnticked, holdsOrder, readChecklist, type Checklist } from './pre-trade-checklist';
import { VenueSplitReview, type SplitReviewData } from './VenueSplitReview';
import { LadderFields, ladderRefusalText } from './LadderFields';
import { ladderCopy } from './ladder-copy';
import { NO_LADDER, ladderTotals, planLadder, type LadderDraft } from './ladder-plan';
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
  whole?: { value?: string; reduceOnly: boolean };
}
export interface TicketHandle {
  fill(side: 'buy' | 'sell', fill: TicketFill): void;
  key(side: 'buy' | 'sell', type: 'market' | 'limit'): void;
  focusSize(): void;
}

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
  run,
  resend,
  side,
  setSide,
  chosenTif,
  chooseTif,
  approval = null,
  feeWait = null,
  handle,
}: {
  status: VenueUp;
  market: VenueMarket;
  owner: string;
  account: VenueAccount;
  run: RunAction;
  resend: (intent: OrderIntent, opts: { venueId?: string }) => Promise<ActionResult>;
  side: 'buy' | 'sell';
  setSide: (s: 'buy' | 'sell') => void;
  chosenTif: VenueTimeInForce | null;
  chooseTif: (tif: VenueTimeInForce) => void;
  approval?: ((cancel: () => void) => ReactNode) | null;
  feeWait?: FeeWait | null;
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
  const limitTif = ticketTimeInForce(chosenTif, view.orders, market.timeInForce);
  const [routed, setRouted] = useState<{
    intent: OrderIntent;
    route: RoutePreview;
    expiresAt: number | null;
    worth: string | null;
    exits: ExitLeg[];
  } | null>(null);
  const [type, setType] = useState<'limit' | 'market'>(
    market.orderTypes.includes('limit') || !market.orderTypes.includes('market') ? 'limit' : 'market',
  );
  const [ladder, setLadder] = useState(false);
  const [ladderDraft, setLadderDraft] = useState<LadderDraft>(NO_LADDER);
  const [typedSize, setSize] = useState('');
  const [chosenUnit, setUnit] = useState<'base' | 'quote' | null>(null);
  const unit = chosenUnit ?? (view.orders?.sizeUnit === 'quote' ? 'quote' : 'base');
  const [typedValue, setTypedValue] = useState('');
  const [fromRisk, setFromRisk] = useState(false);
  const [risk, setRisk] = useState('');
  const [typedPrice, setPrice] = useState('');
  const [priceTyped, setPriceTyped] = useState(false);
  const [adjustPrice, setAdjustPrice] = useState(false);
  const [marginAsset, setMarginAsset] = useState(market.quoteAsset);
  const [takeProfit, setTakeProfit] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [reduceOnly, setReduceOnly] = useState(false);
  const [label, setLabel] = useState('');
  const [attached, setAttached] = useState<Attached | null>(null);
  const [exitType, setExitType] = useState<(typeof EXIT_TYPES)[number] | null>(null);
  const p = venueProtectCopy.useCopy().t;
  const r = venueRiskCopy.useCopy().t;
  const l = ladderCopy.useCopy().t;
  const signPrepared = useSignPrepared(owner);
  const exitSignatures = useRef(new Map<string, KeptSignature>());
  const attaching = useRef(false);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner);
  const approveAgent = useApproveProtectionAgent(owner);
  const entryExits = useEntryExits(owner);
  const best = useVenueBest(market.symbol);
  const leverageSet = useVenueRead(
    (signal) => venue.leverage(owner, market.symbol, signal),
    `lev:${owner}:${market.symbol}`,
    VENUE_POLL_MS,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [problemCode, setProblemCode] = useState<string | null>(null);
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
  const [splitReview, setSplitReview] = useState<(Omit<SplitReviewData, 'tier'> & { expiresAt: number | null }) | null>(null);
  const [splitResult, setSplitResult] = useState<ActionResult | null>(null);
  const [splitPlaced, setSplitPlaced] = useState<{
    count: number;
    legs: Array<{ size: string; price: string; status: string }>;
  } | null>(null);
  const [tierAccepted, setTierAccepted] = useState(false);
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
    plan: { risk: string; stop: string; loss: string } | null;
    worth: string | null;
    exits: ExitLeg[];
    meets: string | null;
  } | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [last, setLast] = useState<ActionResult | null>(null);
  const [ring, setRing] = useState<'buy' | 'sell' | null>(null);
  const notices = useToastIfAny();
  const answered = (answer: ActionResult) => {
    setLast(answer);
    notices?.add({ title: outcomeText(v, answer) });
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
  const untouched = !priceTyped && typedPrice === '';
  const price = untouched ? ((type === 'market' ? marketBound(side) : bookPrice(side)) ?? '') : typedPrice;
  const resetPrice = (next: string) => {
    setPrice(next);
    setPriceTyped(false);
  };
  const entry = type === 'limit' ? price.trim() || null : price.trim() || marketBound(side);
  const riskSized = (on: 'buy' | 'sell', at: string | null) =>
    sizeFromRisk({
      risk,
      entry: at,
      stop: stopLoss,
      mark: market.mark.known ? market.mark.value : null,
      lot: market.lotSize,
      side: on,
      fees: { ...riskFees(market, status.builder?.feeBps ?? null), venueUnread: feeWait !== null },
      minNotional: market.minOrderNotional ?? null,
    });
  const sized = fromRisk && !ladder ? riskSized(side, entry) : null;
  const riskRefusal = (refused: Extract<RiskSize, { ok: false }>, on: 'buy' | 'sell') =>
    refused.reason !== 'fee_unread'
      ? riskSizeText(t, refused, market, on)
      : feeWait?.detail
        ? t('risk_size_fee_held', { venue: status.venue.displayName, detail: feeWait.detail })
        : t('risk_size_fee_unread', { venue: status.venue.displayName });
  const lossShown = sized?.ok ? lossInCents(sized.lossAtStop, risk) : undefined;
  const sizeOf = (from: typeof sized) => (from ? (from.ok ? from.size : '') : typedSize);
  const value = unit === 'quote' && !fromRisk && !ladder ? typedValue : null;
  const bought =
    value === null
      ? null
      : sizeOfValue(
          value,
          entry === null ? null : sizingPrice(type, side, entry, best.data?.value.bid ?? null),
          best.data?.value.ask ?? null,
        );
  const size = bought ? (bought.ok ? bought.size : '') : sizeOf(sized);
  const sizeId = useId();
  const shortId = useId();
  const heldPosition = account.positions.data?.value.find((x) => x.symbol === market.symbol);
  const inForce = heldPosition ?? leverageSet.data?.value ?? undefined;
  const exitPosition = heldPosition && parseAmount(heldPosition.size) > 0n ? heldPosition : null;
  const [leverageDraft, setLeverageDraft] = useState<LeverageDraft>(NO_LEVERAGE_DRAFT);
  const chosenLeverage = leverageDraftOf(market, leverageSet.data?.value ?? null, leverageSet.data !== null, leverageDraft).unsignedSetting;
  const ticketBook = best.data ? { bestBid: best.data.value.bid, bestAsk: best.data.value.ask } : null;
  const { free: crossAvailable } = useCrossAvailable(market, {
    owner,
    venueId: status.venue.id,
    wanted: (chosenLeverage ?? inForce)?.marginMode === 'cross',
  });
  const summary = ladder
    ? null
    : ticketSummary({
        crossAvailable,
        market,
        side,
        type,
        book: ticketBook,
        size,
        entry,
        position: chosenLeverage ?? inForce,
        held: heldPosition,
        reduceOnly,
        builderFeeBps: status.builder?.feeBps ?? null,
      });
  const ladderPlan = ladder ? planLadder(ladderDraft, typedSize, market, reduceOnly) : null;
  const ladderSums = ladderPlan?.ok
    ? ladderTotals(ladderPlan.rungs, {
        market,
        side,
        book: ticketBook,
        position: chosenLeverage ?? inForce,
        held: heldPosition,
        reduceOnly,
        builderFeeBps: status.builder?.feeBps ?? null,
      })
    : null;
  const fundingRow = useTicketFundingRow(market, side);
  const liquidationEstimate = summary && summary.liquidationGap === null ? (summary.liquidation ?? summary.liquidationOnAccount) : null;
  const coveredByAccount = side === 'buy' && summary?.liquidationOnAccount != null && parseAmount(summary.liquidationOnAccount) === 0n;
  const stopPast = stopPastLiquidation({ side, stop: stopLoss, liquidation: liquidationEstimate, reduceOnly });
  const quoted = (value: string | null) => (value === null ? t('At review') : `${displayAmount(value)} ${market.quoteAsset}`);
  const priced = (value: string | null) => (value === null ? t('At review') : fmtPrice(value, market.tickSize));
  const smallSize =
    bought || sized || reduceOnly || entry === null
      ? null
      : sizeBelowMinimum({
          size,
          price: sizingPrice(type, side, entry, best.data?.value.bid ?? null),
          worthAt: valuedAt(side, sizingPrice(type, side, entry, best.data?.value.bid ?? null), best.data?.value.ask ?? null),
          lot: market.lotSize,
          minNotional: market.minOrderNotional ?? null,
        });
  const balance = useBalance();
  const ownWallet = useEmbeddedWalletAddress();
  const costs = ladder ? ladderSums : summary;
  const marginPlusOpeningFee = costs?.margin != null && costs.fee !== null ? sumDecimals([costs.margin, costs.fee]) : null;
  const balances = account.balances.data?.value ?? null;
  const backing = marginAsset === market.quoteAsset ? (market.marginBalance ?? null) : marginAsset;
  const marginAssetTaken = (takenAssets(market) ?? [market.quoteAsset]).includes(marginAsset);
  const emptyAccount = balances !== null && !balances.some((b) => /[1-9]/.test(b.total));
  const free =
    !marginAssetTaken || balances === null || backing === null
      ? null
      : (balances.find((b) => b.asset === backing)?.free ?? (emptyAccount ? '0' : null));
  const bestNow = best.data?.value ?? null;
  const short = marginShortfall({
    cost: marginPlusOpeningFee,
    free,
    reduceOnly,
    side,
    size,
    position: heldPosition,
  });

  function chooseType(x: 'limit' | 'market' | 'ladder') {
    const next = x === 'ladder' ? 'limit' : x;
    if (next !== type) resetPrice('');
    setType(next);
    setLadder(x === 'ladder');
    if (x === 'ladder') {
      setUnit('base');
      setFromRisk(false);
      setTakeProfit('');
      setStopLoss('');
    }
    clearChecks();
  }

  function clearTicketKeepingSideAndType() {
    setSize('');
    setTypedValue('');
    setRisk('');
    resetPrice('');
    setTakeProfit('');
    setStopLoss('');
    setLabel('');
    setResult(null);
    setLast(null);
    clearChecks();
  }

  const onTicket = { side, type, price, size, sized, value, follows: type === 'market' && untouched };

  const ticketNow = JSON.stringify([
    side,
    type,
    typedSize,
    unit,
    typedValue,
    fromRisk,
    risk,
    typedPrice,
    priceTyped,
    adjustPrice,
    marginAsset,
    takeProfit,
    stopLoss,
    reduceOnly,
    label,
    limitTif,
    ladder,
    ladderDraft,
  ]);
  const request = useRef(0);
  const heldEmpty = useRef(false);
  const initialTicket = useRef(ticketNow);
  const ticketSeen = useRef(ticketNow);
  const writesOfThePress = useRef(false);
  if (writesOfThePress.current) {
    writesOfThePress.current = false;
    ticketSeen.current = ticketNow;
  } else if (ticketNow !== ticketSeen.current) {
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
  const expiryNotice = expired ? t('Quote expired') : null;
  function matchesMarket(preview: AsOf<VenuePreview>) {
    return preview.value.symbol === market.symbol && preview.value.kind === market.kind;
  }
  const offer = splitOffer && splitOffer.request === request.current ? splitOffer : null;

  function sizeOfValue(typed: string, at: string | null, ask: string | null): ValueSize {
    const openingOrderMinimum = market.minOrderNotional ?? null;
    return sizeFromValue({
      value: typed,
      price: at,
      lot: market.lotSize,
      minNotional: reduceOnly ? null : openingOrderMinimum,
      worthAt: valuedAt(side, at, ask),
    });
  }

  function clearChecks() {
    setProblem(null);
    setProblemCode(null);
    setBandRefusal(null);
    setPriceCorrected(null);
    setSplitOffer(null);
    setSplitPlaced(null);
    setTierAccepted(false);
  }

  const [wholeOrder, setWholeOrder] = useState<object | null>(null);
  useWhenSet(wholeOrder, () => void openReview());
  useImperativeHandle(handle, () => ({
    fill(on, { size: given, price: at, whole, review: opens = true }) {
      if (whole) {
        clearTicketKeepingSideAndType();
        setReduceOnly(whole.reduceOnly);
      }
      const reviewWhole = whole && (given || whole.value) ? {} : null;
      setSide(on);
      setLadder(false);
      setFromRisk(false);
      setUnit(whole?.value ? 'quote' : 'base');
      setTypedValue(whole?.value ?? '');
      setSize(given);
      clearChecks();
      if (at === undefined) {
        if (offered.includes('market')) {
          setType('market');
          resetPrice('');
        } else if (type === 'limit') resetPrice('');
        if (reviewWhole) setWholeOrder(reviewWhole);
        return;
      }
      if (!offered.includes('limit')) {
        setProblemCode('trade.venue.not_offered');
        return setProblem(t('Ladder price no limit', { venue: status.venue.displayName, symbol: market.symbol, price: at }));
      }
      setType('limit');
      setPrice(at);
      setPriceTyped(true);
      if (whole) {
        if (reviewWhole) setWholeOrder(reviewWhole);
        return;
      }
      if (opens) void openReview({ side: on, type: 'limit', price: at, size: given, sized: null, value: null });
    },
    key(on, kind) {
      setSide(on);
      setLadder(false);
      clearChecks();
      if (!offered.includes(kind)) {
        setProblemCode('trade.venue.not_offered');
        return setProblem(t('Key not offered', { venue: status.venue.displayName, type: word(v, 'type', kind), symbol: market.symbol }));
      }
      setType(kind);
      if (kind === 'market') {
        const bound = marketBound(on) ?? '';
        resetPrice('');
        const from = fromRisk ? riskSized(on, bound || null) : null;
        void openReview({ side: on, type: 'market', price: bound, size: sizeOf(from), sized: from, value, follows: true });
        return;
      }
      const at = bookPrice(on);
      setPrice(at ?? '');
      setPriceTyped(at !== null);
      if (at === null) {
        const missing =
          limitTif === 'ALO' ? (on === 'buy' ? 'Key no bid to rest' : 'Key no ask to rest') : on === 'buy' ? 'Key no ask' : 'Key no bid';
        return setProblem(t(missing));
      }
      const from = fromRisk ? riskSized(on, at) : null;
      void openReview({ side: on, type: 'limit', price: at, size: sizeOf(from), sized: from, value });
    },
    focusSize() {
      document.getElementById(sizeId)?.focus();
    },
  }));

  const pendingReview = useRef<number | null>(null);
  async function openReview(asked: Parameters<typeof previewOrder>[0] = onTicket) {
    return requestReview((id) => previewOrder(asked, id));
  }

  async function requestReview(load: (id: number) => Promise<void>, split = false) {
    if (review?.request === request.current || routed || splitReview || pendingReview.current === request.current) return;
    setReview(null);
    const id = split ? request.current : ++request.current;
    pendingReview.current = id;
    try {
      await load(id);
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
      follows?: boolean;
    },
    id: number,
  ) {
    const { side, type, price, value, follows = false } = asked;
    let { size, sized } = asked;
    writesOfThePress.current = true;
    const ticketChangedSincePress = () => id !== request.current;
    clearChecks();
    setReviews((n) => n + 1);
    setResult(null);
    setAttached(null);
    setTicked(new Set());
    setChecklistWait(null);
    const sizedAtSend = sized !== null && type === 'market' && follows;
    if (sized && !sized.ok && !(sizedAtSend && hangsOnEntry(sized))) {
      setProblemCode(`trade.risk_size.${sized.reason}`);
      return setProblem(riskRefusal(sized, side));
    }
    const taken = takenAssets(market);
    if (taken && !taken.includes(marginAsset))
      return setProblem(
        r('Margin not taken', { venue: status.venue.displayName, asset: marginAsset, symbol: market.symbol, taken: taken.join(', ') }),
      );
    if (!taken && marginAsset !== market.quoteAsset)
      return setProblem(t('Margin mismatch', { symbol: market.symbol, settle: market.quoteAsset, asset: marginAsset }));
    if (label.trim() !== '' && !ORDER_LABEL.test(label.trim())) return setProblem(t('Label bad'));
    if (!reduceOnly && (takeProfit.trim() !== '' || stopLoss.trim() !== '') && exitSource(market.triggerSources) === null) {
      setProblemCode('trade.trigger_source_unset');
      return setProblem(r('Exits not rested', { venue: status.venue.displayName, symbol: market.symbol }));
    }
    const exits = (
      [
        ['stop_loss', stopLoss],
        ['take_profit', takeProfit],
      ] as const
    ).filter(([, value]) => value.trim() !== '');
    if (!sizedAtSend && !(value ?? size).trim()) return setProblem(v('Enter amount'));
    const now = type === 'market' ? await venue.bestPrices(market.symbol) : null;
    if (ticketChangedSincePress()) return;
    if (now?.ok && now.data.value.symbol !== market.symbol) return setProblem(t('Review another market'));
    const automaticBound = type === 'market' && (follows || !price.trim());
    if (automaticBound && !now?.ok) return setProblem(t('Quote expired'));
    const receivedAt = Date.now();
    const expiresAt = type === 'market' ? marketDeadline(receivedAt + STALE_AFTER_MS.strip, now?.ok ? now.data.asOf : null) : null;
    if (expiresAt !== null && !(expiresAt > receivedAt)) return setProblem(t('Quote expired'));
    const freshBound =
      now?.ok && now.data.slippageCapBps.known ? slippageLimit(side, now.data.value, now.data.slippageCapBps.value, market.tickSize) : null;
    const typed = automaticBound ? (freshBound ?? '') : price;
    if (type === 'market' && !follows && typed !== typedPrice) {
      writesOfThePress.current = true;
      setPrice(typed);
    }
    if (!typed.trim()) return setProblem(v('Enter price'));
    if (sized && sizedAtSend) {
      sized = riskSized(side, typed);
      size = sizeOf(sized);
      if (!sized.ok) {
        setProblemCode(`trade.risk_size.${sized.reason}`);
        return setProblem(riskRefusal(sized, side));
      }
    }
    if (value === null && notAboveZero(size)) return setProblem(v('Amount not above zero'));
    if (value === null && !onStep(size, market.lotSize)) return setProblem(v('Not a step', { field: v('Amount'), step: market.lotSize }));
    if (notAboveZero(typed)) return setProblem(v('Price not above zero'));
    if (!onStep(typed, priceStepOf(market, typed)))
      return setProblem(v('Not a step', { field: v('Price'), step: priceStepOf(market, typed) }));

    const askedPrice = canonicalDecimal(typed);
    const meets = now?.ok ? (side === 'buy' ? now.data.value.ask : now.data.value.bid) : null;
    if (meets && (side === 'buy' ? parseAmount(askedPrice) < parseAmount(meets) : parseAmount(askedPrice) > parseAmount(meets))) {
      setProblemCode('trade.venue.worst_price_wrong_side');
      return setProblem(
        t(side === 'buy' ? 'Worst price wrong side buy' : 'Worst price wrong side sell', {
          price: displayAmount(askedPrice),
          best: displayAmount(meets),
          quote: market.quoteAsset,
        }),
      );
    }
    let effectivePrice = askedPrice;
    let corrected: { asked: string; applied: string } | null = null;
    let outsideBand: string | null = null;

    if (type === 'limit' && band) {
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
            low: displayAmount(band.bandLow),
            high: displayAmount(band.bandHigh),
            width: bpsToPercent(band.widthBps),
          });
          setBandRefusal(outsideBand);
        }
      }
    }

    if (!reduceOnly && exits.length > 0) {
      const [markRead, bookRead] = await Promise.all([
        exitSource(market.triggerSources) === 'mark' ? venue.markets() : null,
        type === 'limit' && limitTif === 'GTC' ? venue.bestPrices(market.symbol) : null,
      ]);
      if (ticketChangedSincePress()) return;
      const markNow = markRead?.ok ? markRead.data.value.find((m) => m.symbol === market.symbol)?.mark : undefined;
      const mark = markNow?.known ? markNow.value : null;
      const crosses = bookRead?.ok ? (side === 'buy' ? bookRead.data.value.ask : bookRead.data.value.bid) : mark;
      const rests = type === 'limit' && limitRests(side, limitTif, effectivePrice, crosses);
      const against = rests ? effectivePrice : mark;
      const wrong = against === null ? undefined : exits.find(([leg, at]) => exitWrongSide(side, leg, at.trim(), against));
      if (wrong && against !== null) {
        setProblemCode('trade.protection_wrong_side');
        return setProblem(
          t(`exit_wrong_${rests ? 'entry' : 'side'}_${side}_${wrong[0]}`, { price: displayAmount(against), asset: market.quoteAsset }),
        );
      }
    }

    const sizedAt = sizingPrice(type, side, effectivePrice, now?.ok ? now.data.value.bid : (best.data?.value.bid ?? null));
    const askNow = now?.ok ? now.data.value.ask : (best.data?.value.ask ?? null);
    const boughtNow = value === null ? null : sizeOfValue(value, sizedAt, askNow);
    if (boughtNow && !boughtNow.ok) {
      if (boughtNow.reason !== 'below_minimum') return setProblem(v(boughtNow.reason === 'no_value' ? 'Enter amount' : 'Enter price'));
      setProblemCode('trade.below_min_notional');
      return setProblem(`${belowMinimumText(t, boughtNow, market)} ${t('Nothing sent')}`);
    }
    const askedSize = boughtNow ? boughtNow.size : canonicalDecimal(size);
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
      setProblemCode('trade.below_min_notional');
      return setProblem(`${belowMinimumText(t, smallNow, market)} ${t('Nothing sent')}`);
    }
    const worth = valueOf(askedSize, sizedAt);

    const split = planSplitOrders(askedSize, effectivePrice, market);
    if (split) {
      if (!split.splitable) {
        setProblemCode('trade.venue.order_above_venue_max');
        setProblem(r('Order above cap unsplit', { venue: status.venue.displayName, cap: split.capLabel }));
      } else if (!reduceOnly && exits.length > 0) {
        setProblemCode('trade.venue.order_above_venue_max');
        setProblem(r('Split exits refused', { venue: status.venue.displayName, cap: split.capLabel, count: String(split.parts.length) }));
      } else {
        setProblemCode('trade.venue.order_above_venue_max');
        setProblem(r('Order above cap', { venue: status.venue.displayName, cap: split.capLabel, count: String(split.parts.length) }));
        setSplitOffer({
          parts: split.parts,
          capLabel: split.capLabel,
          price: effectivePrice,
          worth,
          priceCorrected: corrected,
          side,
          type,
          request: id,
          expiresAt,
        });
      }
      return;
    }
    if (outsideBand) return;

    const trimmedLabel = label.trim();
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: market.symbol,
      side,
      type,
      amount: askedSize,
      price: effectivePrice,
      timeInForce: type === 'market' ? 'IOC' : limitTif,
      reduceOnly,
      clientOrderKey: keys.order(owner, market.symbol, draftId(Date.now(), counter.current++)),
      builderFee: null,
      ...(trimmedLabel !== '' ? { label: trimmedLabel } : {}),
    };
    if (status.routes && !sized) {
      const route = await venue.routePreview(owner, intent);
      if (ticketChangedSincePress()) return;
      if (!route.ok) {
        tellRefused(route.code, route.message);
        setProblemCode(route.code ?? null);
        return setProblem(v('Outcome refused', { detail: route.message }));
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
      if (deadline !== null && !(deadline > Date.now())) return setProblem(t('Quote expired'));
      setAttached(null);
      setRouted({ intent, route: route.data, expiresAt: deadline, worth, exits: exits.map(([leg, at]): ExitLeg => [leg, at.trim()]) });
      return;
    }
    const preview = await venue.preview(owner, intent);
    if (ticketChangedSincePress()) return;
    if (!preview.ok) {
      tellRefused(preview.code, preview.message);
      const fresh = preview.code === 'trade.venue.open_interest_above_cap' ? await venue.markets() : null;
      if (ticketChangedSincePress()) return;
      const now = fresh?.ok ? fresh.data.value.find((m) => m.symbol === market.symbol) : undefined;
      const room = now ? roomLeft(now) : null;
      const refused = v('Outcome refused', { detail: preview.message });
      setProblemCode(preview.code ?? null);
      return setProblem(room === null ? refused : `${refused}. ${r('Room left', { room: displayAmount(room), base: market.baseAsset })}`);
    }
    if (!matchesMarket(preview.data)) return setProblem(t('Review another market'));
    const deadline = marketDeadline(expiresAt, preview.data.asOf);
    if (deadline !== null && !(deadline > Date.now())) return setProblem(t('Quote expired'));
    setTierAccepted(false);
    setReview({
      request: id,
      intent,
      expiresAt: deadline,
      preview: preview.data,
      priceCorrected: corrected,
      plan: sized?.ok ? { risk: canonicalDecimal(risk), stop: canonicalDecimal(stopLoss), loss: sized.lossAtStop } : null,
      worth,
      exits: exits.map(([leg, at]): ExitLeg => [leg, at.trim()]),
      meets,
    });
  }

  async function openSplitReview() {
    const splitOffer = offer;
    if (!splitOffer || bandRefusal) return;
    const { side, type } = splitOffer;
    let deadline = splitOffer.expiresAt;
    if (deadline !== null && Date.now() >= deadline) {
      setSplitOffer(null);
      return setProblem(t('Quote expired'));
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
        tellRefused(answered.code, answered.message);
        setProblemCode(answered.code ?? null);
        return setProblem(v('Outcome refused', { detail: answered.message }));
      }
      if (!matchesMarket(answered.data)) return setProblem(t('Review another market'));
      deadline = marketDeadline(deadline, answered.data.asOf);
      if (deadline !== null && !(deadline > Date.now())) {
        setSplitOffer(null);
        return setProblem(t('Quote expired'));
      }
      previews.push(answered.data);
    }
    setSplitResult(null);
    setSplitReview({ actionKey, orders, previews, expiresAt: deadline, priceCorrected: splitOffer.priceCorrected });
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
        r('Margin not taken', { venue: status.venue.displayName, asset: marginAsset, symbol: market.symbol, taken: taken.join(', ') }),
      );
    if (!taken && marginAsset !== market.quoteAsset)
      return setProblem(t('Margin mismatch', { symbol: market.symbol, settle: market.quoteAsset, asset: marginAsset }));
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
          low: displayAmount(band.bandLow),
          high: displayAmount(band.bandHigh),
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
        return setProblem(v('Outcome refused', { detail: answered.message }));
      }
      if (!matchesMarket(answered.data)) return setProblem(t('Review another market'));
      previews.push(answered.data);
    }
    setSplitResult(null);
    setSplitReview({ actionKey, orders, previews, expiresAt: null, priceCorrected: null });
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
          ? await run(chunk[0]!)
          : await run({ kind: 'place_orders', actionKey: key, orders: chunk }, { actionKey: key });
      if (answer.kind !== 'outcome' || !answer.outcome.accepted) break;
      const { venueRef, order, asOf } = answer.outcome;
      legs.push(
        ...(answer.outcome.legs ?? (chunk.length === 1 ? [{ definite: true, accepted: true, venueRef, order, asOf } as const] : [])),
      );
    }
    return { answer, legs };
  }

  async function confirmSplit() {
    if (!splitReview || sending.current || priceExpired()) return;
    sending.current = true;
    const { answer, legs } = await sendReviewed(splitReview);
    sending.current = false;
    setSplitResult(answer);
    answered(answer);
    account.reload();
    const accepted = answer.kind === 'outcome' && answer.outcome.accepted;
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
    if (!review || sending.current || priceExpired()) return;
    const waits = holdsOrder(checklist, review.intent) ? firstUnticked(checklist, ticked) : null;
    setChecklistWait(waits);
    if (waits !== null) return;
    sending.current = true;
    setRing(review.intent.side);
    const answer = await run(review.intent);
    sending.current = false;
    hold(answer, review.intent);
    setResult(answer);
    answered(answer);
    account.reload();
    setTicked(new Set());
    if (answer.kind === 'outcome' && answer.outcome.accepted) {
      const order = answer.outcome.order;
      const rests = order?.status === 'open' || order?.status === 'partially_filled';
      await attach(review.intent, review.exits, order?.filled ?? '0', order?.venueClientOrderId ?? answer.clientOrderId, rests);
    }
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
    const answer = await signPrepared(prepared, exitSignatures.current);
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

  const asking =
    approval && (review || routed || splitReview)
      ? approval(() => {
          setReview(null);
          setRouted(null);
          setSplitReview(null);
        })
      : null;
  const perp = review?.preview.value.perpetual ?? null;
  const reviewOpens: OpeningOrder | null = review
    ? { reduceOnly: review.intent.reduceOnly, side: review.intent.side, size: review.intent.amount, position: heldPosition }
    : null;
  const tierOf = (order: Pick<OrderIntent, 'side' | 'price' | 'reduceOnly'>, size: string) =>
    projectedVenueTier(market, account.positions.data?.value ?? null, order.side, size, order.price, order.reduceOnly);
  const projected = perp?.riskTier ?? (review ? tierOf(review.intent, review.intent.amount) : null);
  const tierWaits = projected === 'unread';
  const reviewTier = projected === 'unread' ? null : projected;
  const needsTierConfirm = reviewTier?.confirmRequired === true;
  const routedTier = routed
    ? (routed.route.chosen?.preview.value.perpetual?.riskTier ??
      (routed.route.chosen && routed.route.chosen.venueId !== status.venue.id ? null : tierOf(routed.intent, routed.intent.amount)))
    : null;
  const routedExitsElsewhere =
    routed?.route.chosen && routed.route.chosen.venueId !== status.venue.id ? routed.route.chosen.displayName : null;
  const needsLossConfirm = review !== null && !review.intent.reduceOnly && advisoryReached(dailyLoss) !== null;
  const coolWarn = review !== null && !review.intent.reduceOnly ? coolDownWarns(coolDown) : null;
  const tradesWarn = review !== null && !review.intent.reduceOnly ? tradeLimitWarns(tradeLimit) : null;
  const showsChecklist = review !== null && holdsOrder(checklist, review.intent);
  const feeCame = problemCode === 'trade.risk_size.fee_unread' && feeWait === null;
  const riskRefused = problemCode?.startsWith('trade.risk_size.') === true && !feeCame;
  const lossRefused = result?.kind === 'refused' ? dailyLossRefusal(result.code) : null;
  const orderSlippage =
    review?.intent.type === 'market' && review.intent.price !== undefined
      ? worstPriceSlippageBps(review.intent.side, review.intent.price, review.meets)
      : null;
  const riskFields = (
    <>
      <div className="xd-switch-row">
        <span aria-hidden="true">{t('Size from my risk')}</span>
        <Switch
          label={t('Size from my risk')}
          checked={fromRisk}
          onChange={(on) => {
            setFromRisk(on);
            clearChecks();
          }}
        />
      </div>
      {fromRisk ? (
        <Field
          label={t('Risk amount', { asset: market.quoteAsset })}
          inputMode="decimal"
          value={risk}
          onChange={(e) => {
            setRisk(e.target.value);
            clearChecks();
          }}
        />
      ) : null}
    </>
  );
  const slippageNote =
    !reduceOnly && slippageCap !== null ? (
      <p className="lt-note" data-testid="venue-slippage-cap" data-code={slippageCap.known ? undefined : 'trade.slippage_cap_unset'}>
        <strong>{r('Slippage cap')}:</strong>{' '}
        {slippageCap.known ? r('Slippage cap bps', { bps: slippageCap.value }) : r('Slippage cap unset')}
      </p>
    ) : null;
  const addFunds =
    !betaRooms() && emptyAccount && heldPosition === undefined && typedSize.trim() === '' && typedValue.trim() === '' && risk.trim() === '';
  const reviewKey = addFunds ? (
    <ButtonLink
      tone="primary"
      href={ownWallet?.toLowerCase() === owner.toLowerCase() ? '/wallet/embedded' : '/wallet/venue'}
      data-testid="venue-ticket-add-funds"
    >
      {t('Add funds')}
    </ButtonLink>
  ) : (
    <Button
      tone="primary"
      data-lit-order-side={side}
      disabled={short !== null}
      aria-describedby={short !== null ? shortId : undefined}
      onClick={() => void (ladder ? requestReview(openLadderReview) : openReview())}
    >
      {ladder ? l(side === 'buy' ? 'Review ladder long' : 'Review ladder short') : side === 'buy' ? t('Review long') : t('Review short')}
    </Button>
  );
  const orderExtras = (
    <>
      <TextField label={t('Label optional')} aria-label={t('Label optional')} value={label} onChange={setLabel} />
      <Select label={t('Margin asset')} aria-label={t('Margin asset')} value={marginAsset} options={assets} onChange={setMarginAsset} />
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
        ticketNow !== initialTicket.current ||
        review ||
        routed ||
        splitOffer ||
        splitReview ||
        attached ||
        exitType ||
        leverageDraft.mode !== null ||
        leverageDraft.times !== null
          ? 'true'
          : undefined
      }
    >
      <h2 className="lt-panel-title">{t('Ticket')}</h2>
      <TicketFields>
        <LeverageInForce symbol={market.symbol} inForce={inForce ?? null} read={leverageSet.data !== null} />
        {!review && attached ? <AttachedLine attached={attached} onSetMissing={setMissingExit} /> : null}
        <DeskDailyLoss view={dailyLoss} />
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
        <div
          role="group"
          aria-label={t('Order types')}
          data-testid="venue-order-types"
          data-lit-part="types"
          data-value={ladder ? 'ladder' : type}
        >
          {summit ? (
            offered.map((kind) => (
              <Button
                tone="bare"
                key={kind}
                type="button"
                className="sm-switch"
                aria-pressed={!exitType && !ladder && type === kind}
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
            value={ladder ? 'ladder' : summit ? '' : type}
            placeholder={summit ? t('More types') : undefined}
            options={[
              ...(['limit', 'market'] as const)
                .filter((x) => offered.includes(x))
                .map((x) => ({ value: x, label: word(v, 'type', x), data: { 'data-type': x } })),
              ...(offered.includes('limit') ? [{ value: 'ladder', label: l('Ladder'), data: { 'data-type': 'ladder' } }] : []),
              ...EXIT_TYPES.map((x) => ({
                value: x,
                label:
                  account.positions.data !== null && !exitPosition
                    ? `${p(`kind_${x}`)}: ${p('Exit type none held', { symbol: market.symbol })}`
                    : p(`kind_${x}`),
                data: { 'data-exit-type': x },
              })),
            ]}
            onChange={(next) => {
              if (isExitType(next)) return setExitType(next);
              setExitType(null);
              chooseType(next as 'limit' | 'market' | 'ladder');
            }}
          />
          {exitType !== null && !exitPosition ? (
            <p role="status" className="lt-quiet" data-testid="venue-exit-type-needs-position" data-exit-type={exitType}>
              {account.positions.data === null
                ? p('Exit type unread', { kind: p(`kind_${exitType}`), venue: status.venue.displayName })
                : p('Exit type no position', { kind: p(`kind_${exitType}`), symbol: market.symbol })}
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
              setLadderDraft(next);
              clearChecks();
            }}
            size={typedSize}
            sizeId={sizeId}
            onSize={(next) => {
              setSize(next);
              clearChecks();
            }}
            plan={ladderPlan}
            totals={ladderSums}
            quoted={(x) => (x === null ? quoted(null) : balance(quoted(x)))}
          />
        ) : (
          <>
            {!fromRisk ? (
              <Select
                label={t('Size in')}
                aria-label={t('Size in')}
                value={unit}
                options={[
                  { value: 'base', label: market.baseAsset },
                  { value: 'quote', label: market.quoteAsset },
                ]}
                data-testid="perps-ticket-unit"
                onChange={(next) => {
                  setUnit(next === 'quote' ? 'quote' : 'base');
                  setSize('');
                  setTypedValue('');
                  clearChecks();
                }}
              />
            ) : null}
            {value !== null ? (
              <DecimalInput
                id={sizeId}
                label={t('Size', { asset: market.quoteAsset })}
                value={value}
                precision={OFF_STEP_STILL_REFUSED_PRECISION}
                tick="1"
                stepLabels={{ up: t('Size up'), down: t('Size down') }}
                data-testid="perps-ticket-size"
                onValueChange={(next) => {
                  setUnit('quote');
                  setTypedValue(next);
                  clearChecks();
                }}
              />
            ) : (
              <DecimalInput
                id={sizeId}
                label={t('Size', { asset: market.baseAsset })}
                value={size}
                readOnly={fromRisk}
                precision={OFF_STEP_STILL_REFUSED_PRECISION}
                tick={market.lotSize}
                min={market.lotSize}
                stepLabels={{ up: t('Size up'), down: t('Size down') }}
                data-testid="perps-ticket-size"
                onValueChange={(next) => {
                  setUnit('base');
                  setSize(next);
                  clearChecks();
                }}
              />
            )}
            {bought && (bought.ok || bought.reason === 'below_minimum') && problemCode !== 'trade.below_min_notional' ? (
              <p className="lt-note" data-testid="perps-ticket-value-size" data-size={bought.ok ? bought.size : undefined}>
                {bought.ok
                  ? t('Sized from value', { size: bought.size, base: market.baseAsset, lot: market.lotSize })
                  : belowMinimumText(t, bought, market)}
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
                      base: market.baseAsset,
                      risk: displayAmount(canonicalDecimal(risk)),
                      asset: market.quoteAsset,
                      stop: displayAmount(canonicalDecimal(stopLoss)),
                      lot: market.lotSize,
                      loss: displayCents(lossShown),
                    })
                  : riskRefusal(sized, side)}
              </p>
            ) : null}
            <DecimalInput
              label={type === 'market' ? t('Worst price') : t('Price')}
              value={price}
              precision={OFF_STEP_STILL_REFUSED_PRECISION}
              tick={priceStepOf(market, price)}
              min={market.tickSize}
              stepLabels={{ up: t('Price up'), down: t('Price down') }}
              data-testid="perps-ticket-price"
              hint={
                bestNow
                  ? t('Best bid ask', {
                      bid: bestNow.bid === null ? t('Side empty') : displayAmount(bestNow.bid),
                      ask: bestNow.ask === null ? t('Side empty') : displayAmount(bestNow.ask),
                    })
                  : t('Best unread')
              }
              onFocus={() => {
                if (!untouched) return;
                if (price !== '') return setPrice(price);
                heldEmpty.current = true;
                setPriceTyped(true);
              }}
              onBlur={() => {
                if (heldEmpty.current && typedPrice === '') resetPrice('');
                heldEmpty.current = false;
              }}
              onValueChange={(next) => {
                heldEmpty.current = false;
                setPrice(next);
                setPriceTyped(true);
                clearChecks();
              }}
            />
            <TextField
              label={p('Take profit optional')}
              inputMode="decimal"
              aria-label={p('Take profit optional')}
              value={takeProfit}
              onChange={(next) => {
                setTakeProfit(next);
                clearChecks();
              }}
            />
            <TextField
              label={p('Stop loss optional')}
              inputMode="decimal"
              aria-label={p('Stop loss optional')}
              value={stopLoss}
              onChange={(next) => {
                setStopLoss(next);
                clearChecks();
              }}
            />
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
        <Checkbox checked={reduceOnly} onCheckedChange={setReduceOnly} data-pdt-least="exits">
          {p('Reduce-only')}
        </Checkbox>
        {type === 'limit' && view.orders ? (
          <div className="lt-stack-tight" data-testid="venue-ticket-tif" data-value={limitTif}>
            <Select
              label={t('Time in force')}
              aria-label={t('Time in force')}
              value={limitTif}
              options={market.timeInForce.map((x) => ({ value: x, label: t(`tif_${x}`) }))}
              onChange={(next) => {
                chooseTif(next as VenueTimeInForce);
                clearChecks();
              }}
            />
            <p className="lt-note">{t('Ticket time in force default')}</p>
          </div>
        ) : null}
        {type === 'limit' ? (
          <div className="lt-stack-tight" data-testid="venue-price-band">
            <p className="lt-note">
              <strong>{r('Price band')}:</strong>{' '}
              {band
                ? r('Price band range', {
                    low: displayAmount(band.bandLow),
                    high: displayAmount(band.bandHigh),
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
                      setAdjustPrice(on);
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
                  {ladder ? null : riskFields}
                  {type === 'market' ? slippageNote : null}
                  {orderExtras}
                </div>
              ),
            },
          ]}
        />
      </TicketFields>
      <div className="xd-ticket-go" data-lit-part="go">
        <div className="pdt-estimate" data-testid="perps-ticket-estimate">
          <div className="lt-row lt-row-between">
            <span className="lt-strong">{t('Estimated cost')}</span>
            <span className="lt-num lt-strong" data-testid="perps-ticket-cost" data-value={marginPlusOpeningFee ?? undefined}>
              {marginPlusOpeningFee === null
                ? quoted(null)
                : balance(`${displayAmount(centsUp(marginPlusOpeningFee), 2)} ${market.quoteAsset}`)}
            </span>
          </div>
          <p className="lt-note" data-testid="perps-ticket-available" data-value={free ?? undefined}>
            {free === null
              ? t('Margin available unread')
              : t('Margin available', { amount: balance(`${displayAmount(free)} ${marginAsset}`) })}
          </p>
        </div>
        {short !== null ? (
          <p className="lt-note lt-note-bad" role="alert" id={shortId} data-testid="venue-margin-short" data-short={short}>
            {t('Margin short', { short: balance(`${displayAmount(centsUp(short), 2)} ${marginAsset}`) })}{' '}
            <a className="lt-link" href={accountSheetHref(here, true)}>
              {t('Add money')}
            </a>
          </p>
        ) : null}
        <div className="pdt-keys">
          <Button tone="secondary" onClick={clearTicketKeepingSideAndType} data-testid="perps-ticket-clear">
            {t('Clear ticket')}
          </Button>
          {reviewKey}
        </div>
      </div>
      {summary && (!summit || !review || asking) ? (
        <div data-testid="venue-ticket-summary">
          <KeyValue
            rows={[
              fundingRow,
              { label: t('Order value'), value: quoted(summary.value) },
              {
                label: summary.leverage ? t(chosenLeverage ? 'Margin at unsigned' : 'Margin at', { times: summary.leverage }) : t('Margin'),
                value: summary.margin === null ? quoted(null) : balance(quoted(summary.margin)),
              },
              ...feeRows(summary, t, market.quoteAsset, summary.feeRole === null ? t('At review') : t('Not published')),
              {
                label: t('Line liquidation'),
                value:
                  summary.liquidationGap !== null
                    ? t(`Liquidation gap ${summary.liquidationGap}`)
                    : coveredByAccount
                      ? t('Liquidation none')
                      : priced(liquidationEstimate ?? summary.liquidationMarginAlone),
                note:
                  summary.liquidationMarginAlone !== null
                    ? t(summary.liquidationOnAccount === null ? 'Liquidation margin alone' : 'Liquidation on account')
                    : summary.liquidation !== null && heldPosition?.side === (side === 'buy' ? 'long' : 'short')
                      ? t('Liquidation after adding')
                      : chosenLeverage && summary.leverage && summary.liquidationGap === null
                        ? t('Liquidation at unsigned', { times: summary.leverage })
                        : undefined,
              },
            ]}
          />
        </div>
      ) : null}
      {priceCorrected ? (
        <p className="lt-note" role="status" data-testid="venue-price-moved">
          {r('Price moved')}:{' '}
          {r('Price moved value', { asked: priceCorrected.asked, applied: priceCorrected.applied, quote: market.quoteAsset })}
        </p>
      ) : null}
      {bandRefusal ? (
        <Refusal code="trade.venue.price_outside_venue_band" review={reviews}>
          {bandRefusal}
        </Refusal>
      ) : null}
      {problem && !feeCame ? (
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
              sizes: offer.parts.map((x) => `${x} ${market.baseAsset}`).join(', '),
              price: offer.price,
              quote: market.quoteAsset,
            })}
          </p>
          <Button tone="primary" disabled={bandRefusal !== null} onClick={() => void requestReview(openSplitReview, true)}>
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
                  base: market.baseAsset,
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
          expiryNotice={expiryNotice}
          data={{ ...splitReview, tier: tierOf(splitReview.orders[0]!, sumDecimals(splitReview.orders.map((o) => o.amount))) }}
          size={<SizeRows size={sumDecimals(splitReview.orders.map((o) => o.amount))} worth={splitOffer?.worth ?? null} market={market} />}
          market={market}
          status={status}
          account={account}
          owner={owner}
          run={run}
          result={splitResult}
          checklist={checklist}
          dailyLoss={dailyLoss}
          coolDown={coolDown}
          tradeLimit={tradeLimit}
          onConfirm={() => void confirmSplit()}
          onClose={() => {
            setSplitReview(null);
            setSplitResult(null);
          }}
        />
      ) : null}
      {routed && !asking ? (
        <RoutedReview
          expiryNotice={expiryNotice}
          priceExpired={priceExpired}
          title={t('Review open', { side: routed.intent.side === 'buy' ? t('Long').toLowerCase() : t('Short').toLowerCase() })}
          route={routed.route}
          intent={routed.intent}
          size={<SizeRows size={routed.intent.amount} worth={routed.worth} market={market} />}
          rows={<OrderRows intent={routed.intent} exits={routed.exits} market={market} notSentOn={routedExitsElsewhere} />}
          figures={
            routed.route.chosen ? (
              <PerpCommitRows
                preview={routed.route.chosen.preview.value}
                opens={{
                  reduceOnly: routed.intent.reduceOnly,
                  side: routed.intent.side,
                  size: routed.intent.amount,
                  position: routedExitsElsewhere === null ? heldPosition : undefined,
                }}
              />
            ) : null
          }
          status={status}
          owner={owner}
          run={run}
          resend={resend}
          confirmLabel={routed.intent.side === 'buy' ? t('Open long') : t('Open short')}
          checklist={checklist}
          dailyLoss={dailyLoss}
          coolDown={coolDown}
          tradeLimit={tradeLimit}
          tier={routedTier}
          onSent={(answer) => {
            hold(answer, routed.intent);
            answered(answer);
            account.reload();
            if (answer.kind === 'outcome' && answer.outcome.accepted && routedExitsElsewhere === null) {
              const order = answer.outcome.order;
              const rests = order?.status === 'open' || order?.status === 'partially_filled';
              void attach(routed.intent, routed.exits, order?.filled ?? '0', order?.venueClientOrderId ?? answer.clientOrderId, rests);
            }
          }}
          onClose={() => {
            setRouted(null);
            setAttached(null);
          }}
          after={attached ? <AttachedLine attached={attached} onSetMissing={setMissingExit} /> : null}
        />
      ) : null}
      {review && !asking ? (
        <ReviewDialog
          orderFirst={summit}
          title={t('Review open', { side: review.intent.side === 'buy' ? t('Long').toLowerCase() : t('Short').toLowerCase() })}
          preview={review.preview}
          intent={review.intent}
          status={status}
          account={account}
          owner={owner}
          run={run}
          confirmLabel={review.intent.side === 'buy' ? t('Open long') : t('Open short')}
          confirmDisabled={
            expired ||
            tierWaits ||
            (needsTierConfirm && !tierAccepted) ||
            (needsLossConfirm && !lossAccepted) ||
            (coolWarn !== null && !coolAccepted) ||
            (tradesWarn !== null && !tradesAccepted)
          }
          beforeConfirm={
            <>
              {expiryNotice && !result ? <p role="alert">{expiryNotice}</p> : null}
              {tierWaits ? <TierWaits venue={status.venue.displayName} /> : null}
              {needsTierConfirm && reviewTier && perp ? (
                <VenueTierConfirm
                  symbol={market.symbol}
                  tier={reviewTier}
                  leverageTimes={leverageTimes(perp.leverageBps)}
                  accepted={tierAccepted}
                  onAccept={setTierAccepted}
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
            setReview(null);
            setResult(null);
            setRing(null);
            setAttached(null);
            setTierAccepted(false);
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
              {attached ? <AttachedLine attached={attached} onSetMissing={setMissingExit} /> : null}
              {review.plan && (attached?.state === 'done' || attached?.state === 'linked') && attached.set.includes('stop_loss') ? (
                <p className="lt-note" data-testid="venue-planned-stop" data-stop={review.plan.stop}>
                  {t('Planned stop kept', { stop: displayAmount(review.plan.stop), asset: market.quoteAsset })}
                </p>
              ) : null}
            </>
          }
          figures={perp && reviewOpens ? <PerpCommitRows preview={review.preview.value} opens={reviewOpens} /> : null}
          extra={
            <>
              <OrderRows intent={review.intent} exits={review.exits} market={market} />
              {perp ? (
                <>
                  <SizeRows size={review.intent.amount} worth={review.worth} market={market} />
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
                          low: displayAmount(band.bandLow),
                          high: displayAmount(band.bandHigh),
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
                  {review.plan ? (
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
                  {review.intent.type === 'market' ? (
                    <div>
                      <dt>{t('Worst price')}</dt>
                      <dd className="lt-num" data-line="worst-price">
                        {t('Worst price value', { price: displayAmount(review.intent.price), quote: market.quoteAsset })}
                      </dd>
                    </div>
                  ) : null}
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
    </section>
  );
}

function riskFees(market: VenueMarket, builderBps: string | null): RiskFees {
  const maker = market.makerFeeBps.known ? market.makerFeeBps.value : null;
  const taker = market.takerFeeBps.known ? market.takerFeeBps.value : null;
  const higher = maker === null || taker === null ? null : parseAmount(maker) > parseAmount(taker) ? maker : taker;
  return { venueInBps: higher, venueOutBps: taker, builderBps };
}

function OrderRows({
  intent,
  exits,
  market,
  notSentOn = null,
}: {
  intent: OrderIntent;
  exits: ExitLeg[];
  market: VenueMarket;
  notSentOn?: string | null;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const p = venueProtectCopy.useCopy().t;
  return (
    <>
      <div>
        <dt>{t('Review market')}</dt>
        <dd data-line="market" data-symbol={intent.symbol}>
          {intent.symbol}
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
            {intent.reduceOnly
              ? t('Review exit reduce-only', { price: fmtPrice(at, market.tickSize), quote: market.quoteAsset })
              : notSentOn !== null
                ? t('Review exit other venue', { price: fmtPrice(at, market.tickSize), quote: market.quoteAsset, venue: notSentOn })
                : t('Review exit', { price: fmtPrice(at, market.tickSize), quote: market.quoteAsset })}
          </dd>
        </div>
      ))}
    </>
  );
}

function SizeRows({ size, worth, market }: { size: string; worth: string | null; market: VenueMarket }) {
  const { t } = futuresVenueCopy.useCopy();
  if (worth === null) return null;
  return (
    <>
      <div>
        <dt>{t('Size column')}</dt>
        <dd className="lt-num" data-line="order-size" data-size={size}>
          {size} {market.baseAsset}
        </dd>
      </div>
      <div>
        <dt>{t('Order value')}</dt>
        <dd className="lt-num" data-line="order-value" data-value={worth}>
          {displayAmount(worth)} {market.quoteAsset}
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
    base: market.baseAsset,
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

function riskSizeText(
  t: ReturnType<typeof futuresVenueCopy.useCopy>['t'],
  sized: Exclude<Extract<RiskSize, { ok: false }>, { reason: 'fee_unread' }>,
  market: VenueMarket,
  side: 'buy' | 'sell',
): string {
  const asset = market.quoteAsset;
  const base = market.baseAsset;
  switch (sized.reason) {
    case 'stop_wrong_side':
      return t(`risk_size_stop_${side}_${sized.against}`, { price: displayAmount(sized.price), asset });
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
    default:
      return t(`risk_size_${sized.reason}`);
  }
}

type ExitLeg = readonly ['stop_loss' | 'take_profit', string];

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
type MissingWhy = 'none' | 'gone' | 'unread' | 'unprepared';
type LegPlaced =
  { is: 'set'; held: boolean } | { is: 'refused'; refusal: Refusal } | { is: 'missing'; why: MissingWhy; again: LegAgain | null };

type Attached =
  | { state: 'working' }
  | { state: 'checking'; kind: 'take_profit' | 'stop_loss' }
  | {
      state: 'missing';
      kind: 'take_profit' | 'stop_loss';
      filled: string;
      set: Array<'take_profit' | 'stop_loss'>;
      linking: boolean;
      why: MissingWhy;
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
}: {
  attached: Attached;
  onSetMissing: (missing: Extract<Attached, { state: 'missing' }>) => void;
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
  if (attached.state === 'missing') {
    const kind = t(`kind_${attached.kind}`).toLowerCase();
    const on = attached.linking ? 'Attach order' : 'Attach position';
    return (
      <div ref={reveal} role="alert" className="lt-callout lt-callout-bad" data-testid="venue-attached-missing">
        {attached.set.length > 0 ? <p>{setWords(attached.set, attached.filled)}</p> : null}
        <p>{t(`Attach ${attached.why}`, { kind, what: t(attached.why === 'unread' ? `${on} inside` : on) })}</p>
        {attached.again?.prepared ? <p className="lt-quiet">{t('Attach again same')}</p> : null}
        <Button tone="primary" onClick={() => onSetMissing(attached)}>
          {t('Attach again', { kind })}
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
            <Known value={total === null ? { known: false } : { known: true, value: total }} /> {preview.lock.asset}
          </span>
          {commit?.extraLock ? (
            <span className="lt-kv-note" data-line="total-note">
              {t('Total lock note', {
                extra: displayAmount(commit.extraLock),
                marginAndFees: displayAmount(commit.marginAndFees),
                asset: preview.lock.asset,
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

function Refusal({ code, review, children }: { code: string | null; review: number; children: React.ReactNode }) {
  const reveal = useReveal<HTMLParagraphElement>(String(review), { onMount: true });
  return (
    <p ref={reveal} className="lt-callout lt-callout-bad" role="alert" data-code={code ?? undefined}>
      {children}
    </p>
  );
}

const keepPriceInView = keepRowsInRoom({
  column: '.pd-panel-body',
  under: ':scope > .xd-ticket-go',
  always: '[data-testid="perps-ticket-price"]',
  whenRoom: '[data-pdt-least="exits"]',
  property: '--pdt-fields-least',
});

function TicketFields({ children }: { children: React.ReactNode }) {
  return (
    <div ref={keepPriceInView} className="pdt-fields" data-lit-part="fields">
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
