/** The futures desk's venue ticket: direction, type, size (typed or from risk), leverage, exits, the pre-trade checklist and Review. */
import { widerThanCap, worstPriceSlippageBps } from './order-slippage';
import { leverageFieldId } from './leverage-field';
import { useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { ticketTimeInForce, useBalance, useDeskView } from './desk-view';
import { DecimalInput, Disclosure, KeyValue, ListSelect, TextField } from '@intafaced/ui/lit/templates';
import { Button, ButtonLink, Checkbox, Field, Segmented, Select, Switch, useToastIfAny } from '@intafaced/ui/lit';
import { useLocation } from '../../../../app/location';
import { accountSheetHref } from '../perps/account-sheet-address';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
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
  type OrderIntent,
  type VenueMarket,
  type VenuePosition,
  type VenuePreview,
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
import { RoutedReview } from './VenueRoutes';
import { refusalOf, useApproveProtectionAgent, useExitSigner, useSignPrepared } from './VenueProtect';
import { useEntryExits } from './EntryExits';
import { venueProtectCopy } from './venue-protect-copy';
import { ticketSummary } from './ticket-summary';
import { useTicketFundingRow } from './TicketFunding';
import { sizeBelowMinimum, sizeFromValue, sizingPrice, type ValueSize } from './value-size';
import { centsUp, marginShortfall, openingShare, type OpeningOrder } from './margin-short';
import type { FeeWait } from './own-rates';
import { lossInCents, sizeFromRisk, type RiskFees, type RiskSize } from './risk-strip';
import { ChecklistSettings, ChecklistTicks } from './PreTradeChecklist';
import { deviceStore, firstUnticked, holdsOrder, readChecklist, type Checklist } from './pre-trade-checklist';
import { VenueSplitReview, type SplitReviewData } from './VenueSplitReview';
import { VenueTierConfirm } from './VenueTierConfirm';
import { DailyLossConfirm, DeskDailyLoss, DailyLossRefused, dailyLossRefusal } from '../../risk/DailyLossParts';
import { advisoryReached, counted, useDailyLoss } from '../../risk/daily-loss-source';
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
import type { RoutePreview } from '../../venue-api';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';

const OFF_STEP_STILL_REFUSED_PRECISION = 18;
/** Resting order types the futures desk names; any the venue does not list is shown with its refusal and sends nothing. */
const RESTING_TYPES = ['stop', 'take_profit', 'trailing_stop'] as const;
/** A label the person puts on an order: the orders room's own rule (up to 36 letters, digits and . _ : -, no spaces). */
const ORDER_LABEL = /^[A-Za-z0-9._:-]{1,36}$/;

/** A signed scaled fraction as a percent, digit for digit (`0.0000125` is `0.00125`): the decimal point moved two places. */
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
}
export interface TicketHandle {
  fill(side: 'buy' | 'sell', fill: TicketFill): void;
  /**
   * A trading key: the side and type on the ticket, a limit at the best price it meets (the ask to buy, the bid
   * to sell), and the ticket's own review opened on the size it holds. It never sends: only the review's confirm does.
   */
  key(side: 'buy' | 'sell', type: 'market' | 'limit'): void;
  /** Puts focus on the size field. */
  focusSize(): void;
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
  /**
   * The time in force chosen on the ticket for this market, or null for the saved default. The desk keeps it, so the
   * book's Long limit key reads the same one Shift+B does.
   */
  chosenTif: VenueTimeInForce | null;
  chooseTif: (tif: VenueTimeInForce) => void;
  /** What must be approved once before any order can be sent (the desk's trading session), asked only when an order is made. */
  approval?: ((cancel: () => void) => ReactNode) | null;
  feeWait?: FeeWait | null;
  handle?: Ref<TicketHandle>;
}) {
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
    worth: string | null;
    exits: ExitLeg[];
  } | null>(null);
  const [type, setType] = useState<'limit' | 'market'>(
    market.orderTypes.includes('limit') || !market.orderTypes.includes('market') ? 'limit' : 'market',
  );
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
  const p = venueProtectCopy.useCopy().t;
  const r = venueRiskCopy.useCopy().t;
  const signPrepared = useSignPrepared(owner);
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
  } | null>(null);
  const [splitReview, setSplitReview] = useState<SplitReviewData | null>(null);
  const [splitResult, setSplitResult] = useState<ActionResult | null>(null);
  const [splitPlaced, setSplitPlaced] = useState<{
    count: number;
    legs: Array<{ size: string; price: string; status: string }>;
  } | null>(null);
  const [tierAccepted, setTierAccepted] = useState(false);
  // The person's daily loss limit (J-derivatives-35): an opening order past an advisory limit asks a confirm naming it; a
  // blocking one is refused by svc-trade at prepare, before the wallet signs anything. Closes are never asked or held.
  const dailyLossRead = useDailyLoss(owner, { terms: true });
  const dailyLoss = dailyLossRead.status === 'ready' ? counted(dailyLossRead.data) : null;
  const [lossAccepted, setLossAccepted] = useState(false);
  // The person's pre-trade checklist (J-derivatives-34 #4 #5): it holds an opening order at Confirm until every item is
  // ticked, and starts unticked on each review; a reduce-only order never meets it.
  const [checklist, setChecklist] = useState<Checklist>(() => readChecklist(deviceStore(), owner));
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [checklistWait, setChecklistWait] = useState<string | null>(null);
  const [review, setReview] = useState<{
    intent: OrderIntent;
    preview: AsOf<VenuePreview>;
    priceCorrected: { asked: string; applied: string } | null;
    /** The size worked out from the person's risk, with its stop and its loss there (J-derivatives-34 #1). */
    plan: { risk: string; stop: string; loss: string } | null;
    worth: string | null;
    exits: ExitLeg[];
    /** The best price a market order meets, read fresh at Review: its worst price's slippage is stated from it. */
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
  /** The order's key held for a Cancel after a reload, and its label kept beside it (the venue stores no label). */
  const hold = (answer: ActionResult, intent: OrderIntent) => {
    if ((answer.kind === 'outcome' || answer.kind === 'unknown') && answer.clientOrderId) {
      keysHeld.set(answer.clientOrderId, intent.clientOrderKey);
      if (label.trim() !== '') tags.set(answer.clientOrderId, label.trim());
    }
  };
  const assets = marginAssetChoices(market, account.balances.data?.value.map((b) => b.asset) ?? []);
  const offered = market.orderTypes.filter((x): x is 'limit' | 'market' => x === 'limit' || x === 'market');
  const band = market.priceBand?.known ? market.priceBand.value : null;
  const slippageCap = best.data?.slippageCapBps ?? null;
  // A market order's worst price: the best price on the side it meets plus the owner's slippage cap, the bound svc-trade
  // itself puts on every market order; null with the cap blank or no best price on that side.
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
  // Size from my risk (desk A, from desk B; J-derivatives-34 #1 #2): a limit enters at its price, a market order at its
  // worst price (the bound it may fill at), so the loss at the stop is never more than the person typed. The fees are the
  // venue's published rates and our builder fee, on the way in and on the way out.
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
  const sized = fromRisk ? riskSized(side, entry) : null;
  const riskRefusal = (refused: Extract<RiskSize, { ok: false }>, on: 'buy' | 'sell') =>
    refused.reason !== 'fee_unread'
      ? riskSizeText(t, refused, market, on)
      : feeWait?.detail
        ? t('risk_size_fee_held', { venue: status.venue.displayName, detail: feeWait.detail })
        : t('risk_size_fee_unread', { venue: status.venue.displayName });
  const lossShown = sized?.ok ? lossInCents(sized.lossAtStop, risk) : undefined;
  const sizeOf = (from: typeof sized) => (from ? (from.ok ? from.size : '') : typedSize);
  const value = unit === 'quote' && !fromRisk ? typedValue : null;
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
  // Desk A's ticket summary: what this order would be, before the venue's own review; an unknown figure waits for it.
  const heldPosition = account.positions.data?.value.find((x) => x.symbol === market.symbol);
  // The leverage and margin mode this order takes: the open position's, else the setting on the venue. The ticket shows
  // it at its head and its "Margin at" line uses it, one number (issue 14641).
  const inForce = heldPosition ?? leverageSet.data?.value ?? undefined;
  const summary = ticketSummary({
    market,
    side,
    type,
    book: best.data ? { bestBid: best.data.value.bid, bestAsk: best.data.value.ask } : null,
    size,
    entry,
    position: inForce,
    held: heldPosition,
    reduceOnly,
    builderFeeBps: status.builder?.feeBps ?? null,
  });
  const fundingRow = useTicketFundingRow(market, side);
  const quoted = (value: string | null) => (value === null ? t('At review') : `${displayAmount(value)} ${market.quoteAsset}`);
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
  const marginPlusOpeningFee = summary?.margin != null && summary.fee !== null ? sumDecimals([summary.margin, summary.fee]) : null;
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

  /** A price typed for one order type is never carried into the other: a market order's worst price follows the bound
   * svc-trade puts on it (best price plus the slippage cap), a limit's the best price it meets on the desk, else blank. */
  function chooseType(x: 'limit' | 'market') {
    if (x !== type) resetPrice('');
    setType(x);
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
  ]);
  const request = useRef(0);
  /** The price box was stepped into before the book was read, and nothing typed since: it holds empty until left. */
  const heldEmpty = useRef(false);
  const ticketSeen = useRef(ticketNow);
  const writesOfThePress = useRef(false);
  if (writesOfThePress.current) {
    writesOfThePress.current = false;
    ticketSeen.current = ticketNow;
  } else if (ticketNow !== ticketSeen.current) {
    ticketSeen.current = ticketNow;
    request.current++;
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

  useImperativeHandle(handle, () => ({
    fill(on, { size: given, price: at }) {
      setSide(on);
      setFromRisk(false);
      setUnit('base');
      setTypedValue('');
      setSize(given);
      clearChecks();
      if (at === undefined) {
        if (offered.includes('market')) {
          setType('market');
          resetPrice('');
        } else if (type === 'limit') resetPrice('');
        return;
      }
      if (!offered.includes('limit')) {
        setProblemCode('trade.venue.not_offered');
        return setProblem(t('Ladder price no limit', { venue: status.venue.displayName, symbol: market.symbol, price: at }));
      }
      setType('limit');
      setPrice(at);
      setPriceTyped(true);
      void openReview({ side: on, type: 'limit', price: at, size: given, sized: null, value: null });
    },
    key(on, kind) {
      setSide(on);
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

  async function openReview(
    asked: {
      side: 'buy' | 'sell';
      type: 'limit' | 'market';
      price: string;
      size: string;
      sized: typeof sized;
      value: string | null;
      follows?: boolean;
    } = onTicket,
  ) {
    const { side, type, price, value, follows = false } = asked;
    let { size, sized } = asked;
    const id = ++request.current;
    writesOfThePress.current = true;
    const ticketChangedSincePress = () => id !== request.current;
    clearChecks();
    setReviews((n) => n + 1);
    setResult(null);
    setAttached(null);
    setTicked(new Set());
    setChecklistWait(null);
    // A size from risk that is refused names its rule, and nothing is asked of the venue (J-derivatives-34 #2). A Market
    // worst price that follows the book is sized again at the fresh bound below, so a refusal that hangs on the entry
    // price is judged only there, never on the last poll's bound.
    const sizedAtSend = sized !== null && type === 'market' && follows;
    if (sized && !sized.ok && !(sizedAtSend && hangsOnEntry(sized))) {
      setProblemCode(`trade.risk_size.${sized.reason}`);
      return setProblem(riskRefusal(sized, side));
    }
    // What the venue publishes it takes as margin decides, naming the venue (J-derivatives-02 #4); with no list published,
    // a perpetual's margin is its settle asset.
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
    // A blank worst price goes at the bound, from this fresh read when the poll has not answered; the review names it.
    // A market order's worst price on the wrong side of the best price it meets cannot fill: refused before it is sent.
    const now = type === 'market' ? await venue.bestPrices(market.symbol) : null;
    if (ticketChangedSincePress()) return;
    const freshBound =
      now?.ok && now.data.slippageCapBps.known ? slippageLimit(side, now.data.value, now.data.slippageCapBps.value, market.tickSize) : null;
    const typed = type === 'market' && (follows || !price.trim()) ? (freshBound ?? marketBound(side) ?? '') : price;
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
    if (value === null && !onStep(size, market.lotSize)) return setProblem(v('Not a step', { field: v('Amount'), step: market.lotSize }));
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
    if (status.routes) {
      // J-derivatives-28: several venues, so the router chooses one for this order and says why.
      const route = await venue.routePreview(owner, intent);
      if (ticketChangedSincePress()) return;
      if (!route.ok) {
        tellRefused(route.code, route.message);
        setProblemCode(route.code ?? null);
        return setProblem(v('Outcome refused', { detail: route.message }));
      }
      setAttached(null);
      setRouted({ intent, route: route.data, worth, exits: exits.map(([leg, at]): ExitLeg => [leg, at.trim()]) });
      return;
    }
    const preview = await venue.preview(owner, intent);
    if (ticketChangedSincePress()) return;
    if (!preview.ok) {
      tellRefused(preview.code, preview.message);
      // Past the open-interest cap: the venue's reason, and the room left where the venue reports both figures (J-derivatives-02 #7).
      // The figures are read fresh from the venue, so the room is the venue's now, not the desk's last poll.
      const fresh = preview.code === 'trade.venue.open_interest_above_cap' ? await venue.markets() : null;
      if (ticketChangedSincePress()) return;
      const now = fresh?.ok ? fresh.data.value.find((m) => m.symbol === market.symbol) : undefined;
      const room = now ? roomLeft(now) : null;
      const refused = v('Outcome refused', { detail: preview.message });
      setProblemCode(preview.code ?? null);
      return setProblem(room === null ? refused : `${refused}. ${r('Room left', { room: displayAmount(room), base: market.baseAsset })}`);
    }
    setTierAccepted(false);
    setReview({
      intent,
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
      previews.push(answered.data);
    }
    const tier = projectedVenueTier(
      market,
      account.positions.data?.value ?? [],
      side,
      sumDecimals(splitOffer.parts),
      splitOffer.price,
      reduceOnly,
    );
    setSplitResult(null);
    setSplitReview({ actionKey, orders, previews, priceCorrected: splitOffer.priceCorrected, tier });
  }

  async function confirmSplit() {
    if (!splitReview || sending.current) return;
    sending.current = true;
    const answer = await run(
      { kind: 'place_orders', actionKey: splitReview.actionKey, orders: splitReview.orders },
      { actionKey: splitReview.actionKey },
    );
    sending.current = false;
    setSplitResult(answer);
    answered(answer);
    account.reload();
    if (answer.kind === 'outcome' && answer.outcome.accepted) {
      const legs = (answer.outcome.legs ?? []).map((leg, i) => {
        const ord = splitReview.orders[i]!;
        if (leg.accepted && leg.order?.venueClientOrderId) {
          keysHeld.set(leg.order.venueClientOrderId, ord.clientOrderKey);
          if (ord.label) tags.set(leg.order.venueClientOrderId, ord.label);
        }
        return {
          size: ord.amount,
          price: ord.price,
          status: leg.accepted ? word(v, 'status', leg.order?.status ?? 'open') : leg.refusal.detail,
        };
      });
      setSplitReview(null);
      setSplitOffer(null);
      setProblem(null);
      setProblemCode(null);
      setSplitPlaced({ count: splitReview.orders.length, legs });
    }
  }

  async function confirm() {
    if (!review || sending.current) return;
    // The checklist holds an opening order until every item is ticked: Confirm names the first one left, nothing is sent.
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
    // The next opening order starts unticked.
    setTicked(new Set());
    if (answer.kind === 'outcome' && answer.outcome.accepted) {
      const order = answer.outcome.order;
      const rests = order?.status === 'open' || order?.status === 'partially_filled';
      await attach(review.intent, review.exits, order?.filled ?? '0', order?.venueClientOrderId ?? answer.clientOrderId, rests);
    }
  }

  /**
   * The ticket's take profit and stop loss, attached to the entry (J-derivatives-03 #4): each on the other side, and each a
   * trigger order the person signs. An entry that filled and rests no more is protected on the size it filled. One that
   * still rests (`rests`), filled in part or not at all, is sent its exits at once on its whole size, linked to it: the
   * venue arms them on what it fills, or, where it links none, svc-trade holds them and its engine sets them on each part
   * as it fills (`waiting`), under the agent permission, asked for here when it is missing. Nothing of it lives on this page.
   */
  async function attach(entry: OrderIntent, legs: ExitLeg[], filledRaw: string, entryCloid: string | null, rests: boolean) {
    if (entry.reduceOnly || legs.length === 0) return;
    const filled = canonical(filledRaw);
    const resting = parseAmount(filled) <= 0n;
    if (resting && entryCloid === null) return setAttached({ state: 'nothing' });
    const linking = entryCloid !== null && (resting || rests);
    const quantity = linking ? canonical(entry.amount) : filled;
    setAttached({ state: 'working' });
    const set: Array<'take_profit' | 'stop_loss'> = [];
    let held = false;
    for (const [kind, price] of legs) {
      const chosen = exitSigner();
      if ('refusal' in chosen) {
        return setAttached({ state: 'failed', kind, filled: quantity, set, refusal: chosen.refusal });
      }
      const clientOrderId = protectionClientId(Date.now(), counter.current++);
      const created = await connected(() =>
        venue.createProtection({
          owner,
          symbol: entry.symbol,
          kind,
          side: entry.side === 'buy' ? 'sell' : 'buy',
          quantity,
          triggerPrice: canonical(price),
          triggerSource: exitSource(market.triggerSources) ?? 'mark',
          clientOrderId,
          attachTo: entry.clientOrderKey,
          signer: chosen.signer,
        }),
      );
      const refused = !created.ok
        ? { message: created.message, code: created.code ?? null }
        : created.data.restsOn === 'venue'
          ? refusalOf(await signPrepared(created.data), (r) => outcomeText(v, r))
          : null;
      if (refused) {
        return setAttached({ state: 'failed', kind, filled: quantity, set, refusal: refused });
      }
      held ||= created.ok && created.data.restsOn === 'entry';
      set.push(kind);
    }
    if (!held) return setAttached(linking ? { state: 'linked', set } : { state: 'done', filled, set });
    setAttached({ state: 'waiting' });
    entryExits.reload();
    const agent = await venue.protectionAgent(owner);
    if (agent.ok && !agent.data.approved) await approveAgent();
  }

  // "Let the desk place your orders": asked at the first order, never before it; the review follows once it is approved.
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
  const reviewMargin: PerpMargin | null = perp && reviewOpens ? openingMarginOf(perp.initialMargin, reviewOpens) : null;
  const commit = review && reviewOpens ? commitBreakdown(review.preview.value, reviewOpens) : null;
  const total = commit?.total ?? null;
  const reviewTier =
    perp?.riskTier ??
    (review
      ? projectedVenueTier(
          market,
          account.positions.data?.value ?? [],
          review.intent.side,
          review.intent.amount,
          review.intent.price,
          review.intent.reduceOnly,
        )
      : null);
  const needsTierConfirm = reviewTier?.confirmRequired === true;
  // The tier the chosen venue's preview names; only on the primary venue is it estimated from the desk's own market and
  // positions, which are the primary venue's and say nothing of another venue's tiers.
  const routedTier = routed
    ? (routed.route.chosen?.preview.value.perpetual?.riskTier ??
      (routed.route.chosen && routed.route.chosen.venueId !== status.venue.id
        ? null
        : projectedVenueTier(
            market,
            account.positions.data?.value ?? [],
            routed.intent.side,
            routed.intent.amount,
            routed.intent.price,
            routed.intent.reduceOnly,
          )))
    : null;
  const routedExitsElsewhere =
    routed?.route.chosen && routed.route.chosen.venueId !== status.venue.id ? routed.route.chosen.displayName : null;
  const needsLossConfirm = review !== null && !review.intent.reduceOnly && advisoryReached(dailyLoss) !== null;
  const showsChecklist = review !== null && holdsOrder(checklist, review.intent);
  const feeCame = problemCode === 'trade.risk_size.fee_unread' && feeWait === null;
  const riskRefused = problemCode?.startsWith('trade.risk_size.') === true && !feeCame;
  const lossRefused = result?.kind === 'refused' ? dailyLossRefusal(result.code) : null;
  // The slippage the reviewed market order's own worst price allows from the best price it meets (issue 14397).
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
  // An empty ticket on an account with nothing in it leads to the first deposit; the beta sends its own test funds.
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
    <Button tone="primary" disabled={short !== null} onClick={() => void openReview()}>
      {side === 'buy' ? t('Review long') : t('Review short')}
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
  return (
    <section className="lt-panel" aria-label={t('Ticket')} data-testid="venue-ticket" data-lit-part="ticket">
      <h2 className="lt-panel-title">{t('Ticket')}</h2>
      <TicketFields>
        <LeverageInForce symbol={market.symbol} inForce={inForce ?? null} read={leverageSet.data !== null} />
        {!review && attached ? <AttachedLine attached={attached} /> : null}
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
        <div role="group" aria-label={t('Order types')} data-testid="venue-order-types" data-lit-part="types" data-value={type}>
          <span className="pdt-types-words" aria-hidden="true">
            {t('Order type')}
          </span>
          <ListSelect
            label={t('Order type')}
            size="sm"
            value={type}
            options={[
              ...(['limit', 'market'] as const)
                .filter((x) => offered.includes(x))
                .map((x) => ({ value: x, label: word(v, 'type', x), data: { 'data-type': x } })),
              ...RESTING_TYPES.filter((x) => !market.orderTypes.includes(x)).map((x) => ({
                value: x,
                label: `${word(v, 'type', x)}: ${v('Not offered')}`,
                disabled: true,
                data: { 'data-not-offered': x },
              })),
            ]}
            onChange={(next) => chooseType(next as 'limit' | 'market')}
          />
        </div>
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
        {short !== null ? (
          <p className="lt-note lt-note-bad" role="alert" data-testid="venue-margin-short" data-short={short}>
            {t('Margin short', { short: balance(`${displayAmount(centsUp(short), 2)} ${marginAsset}`) })}{' '}
            <a className="lt-link" href={accountSheetHref(here, true)}>
              {t('Add money')}
            </a>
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
                  loss: displayAmount(lossShown),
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
          // Stepped into, an untouched price stops following the book and holds what it showed: the book moving never
          // redraws the text under the person's caret, where their next keys would join on to the new price. Stepped into
          // before the book was read, it holds empty, so the book's first read never lands under the caret either (or a
          // worst price typed as 60100 goes as 6031060100); left empty, it follows the book again.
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
        <TextField
          label={p('Take profit optional')}
          inputMode="decimal"
          aria-label={p('Take profit optional')}
          value={takeProfit}
          onChange={setTakeProfit}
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
        <Checkbox checked={reduceOnly} onCheckedChange={setReduceOnly}>
          {p('Reduce-only')}
        </Checkbox>
        <Disclosure
          items={[
            {
              value: 'more',
              title: t('More order options'),
              body: (
                <div className="lt-stack-tight" data-testid="venue-ticket-more">
                  {riskFields}
                  {type === 'market' ? slippageNote : null}
                  {orderExtras}
                </div>
              ),
            },
          ]}
        />
      </TicketFields>
      {/* The summary and the one primary button stay pinned at the ticket column's foot, so a long ticket never hides them. */}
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
        {summary ? (
          <div data-testid="venue-ticket-summary">
            <KeyValue
              rows={[
                fundingRow,
                { label: t('Order value'), value: quoted(summary.value) },
                {
                  label: summary.leverage ? t('Margin at', { times: summary.leverage }) : t('Margin'),
                  value: summary.margin === null ? quoted(null) : balance(quoted(summary.margin)),
                },
                {
                  label:
                    summary.feeRole === 'maker'
                      ? t('Opening fee maker')
                      : summary.feeRole === 'taker'
                        ? t('Opening fee taker')
                        : t('Opening fee'),
                  value: summary.feeRole === null ? t('At review') : summary.fee === null ? t('Not published') : quoted(summary.fee),
                },
                {
                  label: t('Line liquidation'),
                  value:
                    summary.liquidationGap !== null
                      ? t(`Liquidation gap ${summary.liquidationGap}`)
                      : quoted(summary.liquidation ?? summary.liquidationMarginAlone),
                  note: summary.liquidationMarginAlone === null ? undefined : t('Liquidation margin alone'),
                },
              ]}
            />
          </div>
        ) : (
          <div data-testid="venue-ticket-funding-line">
            <KeyValue rows={[fundingRow]} />
          </div>
        )}
        <div className="pdt-keys">
          <Button tone="secondary" onClick={clearTicketKeepingSideAndType} data-testid="perps-ticket-clear">
            {t('Clear ticket')}
          </Button>
          {reviewKey}
        </div>
      </div>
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
          <Button tone="primary" disabled={bandRefusal !== null} onClick={() => void openSplitReview()}>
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
          data={splitReview}
          size={<SizeRows size={sumDecimals(splitReview.orders.map((o) => o.amount))} worth={splitOffer?.worth ?? null} market={market} />}
          market={market}
          status={status}
          account={account}
          owner={owner}
          run={run}
          result={splitResult}
          checklist={checklist}
          dailyLoss={dailyLoss}
          onConfirm={() => void confirmSplit()}
          onClose={() => {
            setSplitReview(null);
            setSplitResult(null);
          }}
        />
      ) : null}
      {routed && !asking ? (
        <RoutedReview
          title={t('Review open', { side: routed.intent.side === 'buy' ? t('Long').toLowerCase() : t('Short').toLowerCase() })}
          route={routed.route}
          intent={routed.intent}
          size={<SizeRows size={routed.intent.amount} worth={routed.worth} market={market} />}
          rows={<OrderRows intent={routed.intent} exits={routed.exits} market={market} notSentOn={routedExitsElsewhere} />}
          status={status}
          owner={owner}
          run={run}
          resend={resend}
          confirmLabel={routed.intent.side === 'buy' ? t('Open long') : t('Open short')}
          checklist={checklist}
          dailyLoss={dailyLoss}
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
          after={attached ? <AttachedLine attached={attached} /> : null}
        />
      ) : null}
      {review && !asking ? (
        <ReviewDialog
          title={t('Review open', { side: review.intent.side === 'buy' ? t('Long').toLowerCase() : t('Short').toLowerCase() })}
          preview={review.preview}
          intent={review.intent}
          status={status}
          account={account}
          owner={owner}
          run={run}
          confirmLabel={review.intent.side === 'buy' ? t('Open long') : t('Open short')}
          confirmDisabled={(needsTierConfirm && !tierAccepted) || (needsLossConfirm && !lossAccepted)}
          beforeConfirm={
            <>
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
            setTicked(new Set());
            setChecklistWait(null);
          }}
          after={
            <>
              {lossRefused ? <DailyLossRefused view={dailyLoss} code={lossRefused} /> : null}
              {attached ? <AttachedLine attached={attached} /> : null}
              {review.plan && (attached?.state === 'done' || attached?.state === 'linked') && attached.set.includes('stop_loss') ? (
                <p className="lt-note" data-testid="venue-planned-stop" data-stop={review.plan.stop}>
                  {t('Planned stop kept', { stop: displayAmount(review.plan.stop), asset: market.quoteAsset })}
                </p>
              ) : null}
            </>
          }
          figures={
            perp ? (
              <>
                <div>
                  <dt>{t('Initial margin')}</dt>
                  <dd className="lt-num" data-line="initial-margin">
                    <Known value={reviewMargin ?? perp.initialMargin} />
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
                      <Known value={total === null ? { known: false } : { known: true, value: total }} /> {review.preview.value.lock.asset}
                    </span>
                    {commit?.extraLock ? (
                      <span className="lt-kv-note" data-line="total-note">
                        {t('Total lock note', {
                          extra: displayAmount(commit.extraLock),
                          marginAndFees: displayAmount(commit.marginAndFees),
                          asset: review.preview.value.lock.asset,
                        })}
                      </span>
                    ) : null}
                  </dd>
                </div>
              </>
            ) : null
          }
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

/** The fee rates a size from risk is worked out with: the venue's own published rates and our builder fee. */
function riskFees(market: VenueMarket, builderBps: string | null): RiskFees {
  const maker = market.makerFeeBps.known ? market.makerFeeBps.value : null;
  const taker = market.takerFeeBps.known ? market.takerFeeBps.value : null;
  const higher = maker === null || taker === null ? null : parseAmount(maker) > parseAmount(taker) ? maker : taker;
  return { venueInBps: higher, venueOutBps: taker, builderBps };
}

/**
 * What the order is, in the review's own rows: its side, a limit's price, and the stop loss and take profit that go with
 * it, every one read from the order the review sends and the exits Confirm attaches, never from the ticket as it is now.
 */
function OrderRows({
  intent,
  exits,
  market,
  notSentOn = null,
}: {
  intent: OrderIntent;
  exits: ExitLeg[];
  market: VenueMarket;
  /** The venue an order is routed to, when its exits cannot be set there: each exit row says it is not sent. */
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
              ? t('Review exit reduce-only', { price: at, quote: market.quoteAsset })
              : notSentOn !== null
                ? t('Review exit other venue', { price: at, quote: market.quoteAsset, venue: notSentOn })
                : t('Review exit', { price: at, quote: market.quoteAsset })}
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

/** A size-from-risk refusal that a different entry price could lift: the rest hang on the risk, the stop, the mark or the fees. */
function hangsOnEntry(refused: Extract<RiskSize, { ok: false }>): boolean {
  return (
    refused.reason === 'below_minimum' ||
    refused.reason === 'no_entry' ||
    (refused.reason === 'stop_wrong_side' && refused.against === 'entry')
  );
}

/** Why a size from risk was refused, naming its rule (J-derivatives-34 #2). */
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
        ? t('risk_size_below_lot', { size: sized.size, base, minSize: sized.minSize, minLoss: displayAmount(sized.minLoss), asset })
        : t('risk_size_below_value', {
            size: sized.size,
            base,
            minNotional: displayAmount(sized.minNotional),
            minSize: sized.minSize,
            minLoss: displayAmount(sized.minLoss),
            asset,
          });
    default:
      return t(`risk_size_${sized.reason}`);
  }
}

type ExitLeg = readonly ['stop_loss' | 'take_profit', string];

type Attached =
  | { state: 'working' }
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

/** What became of the take profit and stop loss attached to an entry order. */
function AttachedLine({ attached }: { attached: Attached }) {
  const { t } = venueProtectCopy.useCopy();
  // What became of them is the last line of a tall review sheet: brought into view as each state arrives.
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

/** A known whole-size margin, cut to the part of the order that opens; unknown stays unknown. */
function openingMarginOf(m: PerpMargin, opens: OpeningOrder): PerpMargin {
  if (!m.known) return m;
  const share = openingShare(m.value, opens);
  return share === null ? { known: false } : { known: true, value: share };
}

/**
 * Margin and fees for the part of the order that opens (all of it unless `opens` says otherwise), and what the venue
 * locks for that part. The fees are the whole order's: a close pays its fee too.
 */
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

export function totalToCommit(p: VenuePreview, opens?: OpeningOrder): string | null {
  return commitBreakdown(p, opens)?.total ?? null;
}

/**
 * The margin mode and leverage this order takes, at the ticket's head (issue 14641): the same figure its "Margin at"
 * line uses, with one key to the setting. Nothing until the venue answers.
 */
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

/** The venue's refusal of a perp order on a market with no leverage set for the account. */
const LEVERAGE_NOT_SET = 'trade.venue.leverage_not_set';

/** Brings the margin step's leverage box into view and puts the cursor in it (issue 14400). */
function goToLeverage(symbol: string) {
  const box = document.getElementById(leverageFieldId(symbol));
  if (!box) return;
  box.scrollIntoView({ block: 'center' });
  box.focus();
}

/** Why the order was refused. `review` counts the presses of Review, so each refusal comes into view in the docked ticket. */
function Refusal({ code, review, children }: { code: string | null; review: number; children: React.ReactNode }) {
  const reveal = useReveal<HTMLParagraphElement>(String(review), { onMount: true });
  return (
    <p ref={reveal} className="lt-callout lt-callout-bad" role="alert" data-code={code ?? undefined}>
      {children}
    </p>
  );
}

function TicketFields({ children }: { children: React.ReactNode }) {
  return (
    <div className="pdt-fields" data-lit-part="fields">
      {children}
    </div>
  );
}
