import { useId, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { displayAmount, parseAmount } from '../../../shared/money';
import { useBackoffPoll } from '../../../shared/backoff-poll';
import { keyOf } from '../../../shared/resource-key';
import {
  draftId,
  keys,
  type AsOf,
  type OrderIntent,
  type VenueMarket,
  type VenuePreview,
  type VenueUp,
} from '../../../features/trade/venue-api';
import {
  OutcomeLine,
  outcomeText,
  keepsDraft,
  useVenueActions,
  useVenueApi,
  useWhenConnected,
  type ActionResult,
  type VenueAccount,
} from '../../../features/trade/venue/VenueKit';
import { builderApproved, carriesBuilderFee, requiredBuilderFeeBps } from '../../../features/trade/venue/VenueReview';
import { useExitSigner, useSignPrepared } from '../futures/VenueProtect';
import { useBalance } from '../futures/desk-view';
import { sizeFromValue, sizingPrice } from '../futures/value-size';
import { futuresVenueCopy } from '../futures/venue-copy';
import { AgentPermission } from './VenueConditionalOrders';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { deskCopy } from './copy';
import { Button, Field } from '@intafaced/ui/lit';
import { DecimalInput, Sheet } from '@intafaced/ui/lit/templates';
import { placesOf } from './text';
import { spotVenueCopy } from './venue-copy';
import { UnitFlag } from './VenueOrderOptions';
import {
  HeldDraft,
  tagProblem,
  ownClientIdProblem,
  valueOf,
  venueSelfTrade,
  draftSignature,
  gtdClientId,
  intentOf,
  newOrdersStopped,
  venueTifOf,
  lockShortfall,
  previewMoved,
  refusedAtHeldWorst,
  ticketProblem,
  valuedAt,
  type DeskTif,
  type NewOrdersStopped,
  type TicketFields,
  type VenueOrderType,
  type VenueSide,
} from './venue-desk';
import { priceStepOf } from '../perps/price-step';
import type { Access } from './venue-access';
import { VenueReviewRows } from './VenueReviewRows';
import { VerifyNote } from './VenueVerifyDesk';
import { SpotShortOffer, useAccountMode } from '../../../features/trade';
import { localeDateTime } from '@intafaced/i18n/display';
import { TicketFees } from './TicketFees';
import type { TicketRates } from './ticket-fees';
import { previewMayAnswerLater, previewRetryDelayMs } from './preview-retry';

/** What a ticket is asked to hold by the DOM, the chart or one-click close (J-charts-desk-14). */
export interface TicketPick {
  type: VenueOrderType;
  /** A limit's price; '' for a market order. */
  price: string;
  amount: string;
  /** A market order's worst price under the owner's protection, or null. */
  worst: string | null;
  /** Instant placement is on: a limit is checked and sent at once, with no review. */
  instant: boolean;
}

/** How the desk fills one side's ticket from elsewhere on the page. */
export interface TicketHandle {
  flatten: (amount: string, worst: string | null, left: string) => void;
  pick: (pick: TicketPick) => void;
  /** A book level or a print clicked: its price on a limit ticket, the size kept, nothing reviewed or sent. */
  price: (at: string) => void;
  /** The chart's book Buy or Sell: its size on the ticket, in the base, the price kept, nothing reviewed or sent. */
  amount: (size: string) => void;
  /**
   * A desk's trading key: a limit at `at` or a market order bounded by `worst`, with the size the ticket holds, its review
   * opened. Never sent from here, whatever instant placement says; nothing while an order has no answer yet.
   */
  key: (type: VenueOrderType, at: string, worst: string | null) => void;
  /** Puts focus on the size field. */
  focus: () => void;
}

type Live =
  | { signature: string; state: 'checking' }
  | { signature: string; state: 'ok'; preview: AsOf<VenuePreview> }
  | {
      signature: string;
      state: 'refused';
      message: string;
      code?: string;
    };

/** J-cex-spot-10 #3: the venue door refuses before preparing anything while our builder fee is blank. */
const BUILDER_FEE_BLANK = 'trade.venue.builder_fee_not_published';

/** How long the ticket waits after the last keystroke before it asks the venue for its preview. */
const PREVIEW_DEBOUNCE_MS = 250;

/** The ticket's words for a market that takes no new order (J-cex-spot-02 #8, J-cex-spot-14 #4). */
const STOPPED_WORDS = {
  delisted_here: 'Stopped delisted here',
  routing_stopped: 'Stopped routing stopped',
  close_only: 'Stopped close only',
  delisted: 'Stopped delisted',
  halted: 'Stopped halted',
} as const satisfies Record<NewOrdersStopped, string>;

/** One side's ticket; its order key is held while the order is unchanged, so a reopened review names the same order. */
export function VenueSideForm({
  side,
  type,
  tif,
  expireAt = null,
  protectionBps,
  market,
  status,
  owner,
  access,
  account,
  worst,
  bid,
  ask,
  sizeUnit,
  capSet,
  run,
  onPlaced,
  waiting,
  settledKeys,
  handle,
  hidden = false,
  rates,
}: {
  side: VenueSide;
  type: VenueOrderType;
  /** A limit order's time in force, picked once for both tickets; good till date is run by our engine (J-cex-spot-03 #7). */
  tif: DeskTif;
  /** A good-till-date order's expiry (ISO), in the future; null while none is picked or the time has passed. */
  expireAt?: string | null;
  /** The owner's market price protection in bps, or null when blank. */
  protectionBps: string | null;
  market: VenueMarket;
  status: VenueUp;
  owner: string | null;
  access: Access;
  account: VenueAccount;
  worst: string | null;
  bid: string | null;
  /** The best ask: a buy above it is worth what it fills at there, which the venue's smallest order judges. */
  ask: string | null;
  sizeUnit: 'base' | 'quote';
  capSet: boolean;
  run: ReturnType<typeof useVenueActions>['run'];
  onPlaced: (intent: OrderIntent, answer: ActionResult, tag: string) => void;
  /** An earlier order has no definite answer yet: no new order is sent until the venue names it. */
  waiting: boolean;
  settledKeys: readonly string[];
  /** Flatten (J-cex-spot-05 #8): the sell ticket registers here how it types all the free base in and opens its review. */
  handle?: Ref<TicketHandle>;
  /** The other side while this one is chosen: kept mounted, so a pick from the book or chart still lands on it. */
  hidden?: boolean;
  /** The venue's maker and taker rates the ticket states before review, read once by the desk (`useTicketRates`). */
  rates: TicketRates | null;
}) {
  const { t } = spotVenueCopy.useCopy();
  const d = deskCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const perp = futuresVenueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner ?? '');
  const connected = useWhenConnected(owner ?? '');
  const entrySigner = useExitSigner(owner ?? '');
  // Good till date: the order rests on the venue good till cancelled, and our engine cancels it at the expiry.
  const gtd = type === 'limit' && tif === 'GTD';
  // The draft this form's builder approval is asked under (keys.builderApproval).
  const [approvalDraft] = useState(() => draftId());
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  // The unit flag: the person types the size in the base asset (Amount) or in the quote asset (Total, or Spend on a
  // market buy); the other field follows. A typed value is dropped when the order type changes (J-cex-spot-03 #1, #9).
  const [chosenUnit, setUnit] = useState<'base' | 'quote' | null>(null);
  const unit = chosenUnit ?? sizeUnit;
  const amountId = useId();
  const valueId = useId();
  const [value, setValue] = useState('');
  const [tag, setTag] = useState('');
  const [ownId, setOwnId] = useState('');
  const [sent, setSent] = useState<OrderIntent | null>(null);
  type Review = { intent: OrderIntent; preview: AsOf<VenuePreview>; unsold?: string | null };
  const [review, setShownReview] = useState<Review | null>(null);
  const reviewTurn = useRef(0);
  function setReview(next: Review | null) {
    reviewTurn.current += 1;
    setShownReview(next);
  }
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);
  const [approving, setApproving] = useState<ActionResult | null>(null);
  const [moved, setMoved] = useState(false);
  const [reviewProblem, setReviewProblem] = useState<string | null>(null);

  /** A sell that carries our builder fee, with no approval on the venue: the wallet signs the approval first. */
  async function approve() {
    const requiredBps = requiredBuilderFeeBps(status, review?.preview.value);
    if (!status.builder || !requiredBps || sending.current) return;
    sending.current = true;
    const answer = await run(
      { kind: 'approve_builder_fee', builder: status.builder.address, maxFeeBps: requiredBps },
      {
        actionKey: keys.builderApproval(owner ?? '', status.builder.address, requiredBps, undefined, approvalDraft),
        resendLostWithSameSignature: true,
      },
    );
    sending.current = false;
    setApproving(answer);
    account.reload();
  }
  const draft = useMemo(() => (owner ? new HeldDraft(owner, market.symbol) : null), [owner, market.symbol]);
  // A key the venue has since named is let go before this render holds one (settle only drops a key still held).
  for (const key of settledKeys) draft?.settle(key);
  const [typed, setTyped] = useState(type);
  if (typed !== type) {
    // The order type changed: a typed spend or total is dropped, never carried into the next kind of order.
    setTyped(type);
    setValue('');
  }
  // The price a value is sized at: a limit's own, a market buy's worst price (so its lock stays within it), a market sell's bid.
  const sizingAt = (kind: VenueOrderType, at: string, worstNow: string | null) =>
    kind === 'limit' ? at.trim() || null : worstNow && sizingPrice(kind, side, worstNow, bid);
  const sizedAt = sizingAt(type, price, worst);
  const boughtAt = (at: string | null) =>
    unit === 'quote'
      ? sizeFromValue({
          value,
          price: at,
          lot: market.lotSize,
          minNotional: market.minOrderNotional ?? null,
          worthAt: valuedAt(side, at, ask),
        })
      : null;
  const bought = boughtAt(sizedAt);
  const sizedAmount = bought ? (bought.ok ? bought.size : '') : amount;
  const fields: TicketFields = { side, type, price, amount: sizedAmount, tif: venueTifOf(tif) };
  const issue = ticketProblem(fields, market, worst, capSet, ask);
  const ownIdBad = ownClientIdProblem(ownId);
  // A market order's worst price is held with its key (HeldDraft.hold): the intent sent under one key never changes.
  const held = draft && issue === null && !ownIdBad ? draft.hold(fields, worst, ownId) : null;
  const intent = held ? intentOf(fields, market, held.worst, held.key, capSet, ask) : null;
  const shownWorst = type === 'market' ? (intent?.price ?? worst) : null;
  const signature = intent ? `${draftSignature(fields)}|${intent.price}|${intent.clientOrderKey}` : null;

  // The venue's preview as the order is typed, asked again while the venue is busy or down; the latest answer kept. A new
  // order (owner, signature or venue client) shows "checking" at once and is asked once the typing has settled.
  const previewKey = owner && intent && signature ? `${keyOf(venue)}|${owner}|${signature}` : null;
  const [answered, setAnswered] = useState<{ key: string; live: Live; done: boolean } | null>(null);
  const live: Live | null =
    previewKey === null || signature === null ? null : answered?.key === previewKey ? answered.live : { signature, state: 'checking' };
  // Each run of asks (one per key) waits out the typing first, then asks again only while the venue may answer later.
  const previewRuns = useRef(new WeakMap<AbortSignal, { asked: number; wait: number; done: boolean }>());
  const previewRun = useRef<{ wait: number } | null>(null);
  const place = run;
  useBackoffPoll(
    previewKey !== null && !(answered?.key === previewKey && answered.done) ? previewKey : null,
    async (signal) => {
      let run = previewRuns.current.get(signal);
      if (!run) {
        previewRuns.current.set(signal, (run = { asked: 0, wait: PREVIEW_DEBOUNCE_MS, done: false }));
        previewRun.current = run;
        return;
      }
      previewRun.current = run;
      if (run.done || !owner || !intent || !signature || previewKey === null) return;
      const answer = await venue.preview(owner, intent, { signal });
      if (signal.aborted) return;
      if (!answer.ok && answer.code?.endsWith('open_orders_above_venue_cap')) void place(intent);
      const later = previewMayAnswerLater(answer);
      setAnswered({
        key: previewKey,
        live: answer.ok
          ? { signature, state: 'ok', preview: answer.data }
          : { signature, state: 'refused', message: answer.message, ...(answer.code ? { code: answer.code } : {}) },
        done: !later,
      });
      if (later) run.wait = previewRetryDelayMs(answer, run.asked);
      else run.done = true;
      run.asked += 1;
    },
    () => previewRun.current?.wait ?? PREVIEW_DEBOUNCE_MS,
  );

  const notEnoughFree = useNotEnoughFree();
  const verb = side === 'buy' ? d('Buy asset', { asset: market.baseAsset }) : d('Sell asset', { asset: market.baseAsset });
  // The venue's own figures: what this order locks against what the venue account has free (J-cex-spot-02 #6).
  // In standard mode a spot order pays from the spot balance, apart from perps (J-derivatives-29 #2): the shortfall is
  // judged against spot, as the venue reports it.
  const accountMode = useAccountMode(market.kind === 'spot' ? owner : null);
  const spotRows =
    market.kind === 'spot' && accountMode.state === 'known' && accountMode.read.mode === 'standard' ? (accountMode.read.spot ?? []) : null;
  const balances = spotRows ?? account.balances.data?.value ?? null;
  const short = live?.state === 'ok' && live.signature === signature && balances ? lockShortfall(live.preview.value, balances) : null;
  const refusedNow = live?.state === 'refused' && live.signature === signature;
  // A buy that spot can't pay in standard mode, or in a mode not known: the move from perps is offered, or refused.
  const spotOffer = side === 'buy' && market.kind === 'spot' && (spotRows !== null || accountMode.state === 'unknown');
  const tagBad = tagProblem(tag);
  const cancelOnly = market.status === 'cancel_only';
  const stopped = newOrdersStopped(market);
  const sessionClosed = market.session.known && market.session.value.state === 'closed';
  const canSend =
    stopped === null &&
    !cancelOnly &&
    !sessionClosed &&
    access === 'verified' &&
    owner !== null &&
    intent !== null &&
    !busy &&
    !waiting &&
    short === null &&
    !refusedNow &&
    !tagBad &&
    !ownIdBad &&
    (!gtd || expireAt !== null);
  const amountPlaces = placesOf(market.lotSize);
  const valueLabel = type === 'market' && side === 'buy' ? t('Spend') : t('Total');
  const pricePlaces = placesOf(market.tickSize);
  const comesTo = bought?.ok ? valueOf(bought.size, sizedAt) : null;
  const sizedLine =
    bought?.ok && comesTo
      ? t(type === 'limit' ? 'Sized limit' : side === 'buy' ? 'Sized market buy' : 'Sized market sell', {
          size: displayAmount(bought.size),
          base: market.baseAsset,
          value: displayAmount(comesTo),
          quote: market.quoteAsset,
        })
      : undefined;

  async function startReview(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend || !intent || !owner) return;
    setProblem(null);
    setResult(null);
    const fresh = live && live.signature === signature && live.state === 'ok' ? live.preview : null;
    if (fresh) {
      setMoved(false);
      setReviewProblem(null);
      return setReview({ intent, preview: fresh });
    }
    const answer = await venue.preview(owner, intent);
    if (!answer.ok)
      return setProblem(answer.code === BUILDER_FEE_BLANK ? v('Builder fee owner blank') : t('Not placeable', { detail: answer.message }));
    if (balances && lockShortfall(answer.data.value, balances)) return;
    setMoved(false);
    setReviewProblem(null);
    setReview({ intent, preview: answer.data });
  }

  // A ladder click, a chart Buy or Sell or one-click close (J-charts-desk-14): the ticket shows the draft, and it is
  // reviewed, or with instant placement on (a limit only) checked with the venue and sent at once. Either way it is the
  // desk's own venue order: one key held for the draft, so one client order id and one signature however often it is
  // pressed. Nothing is reviewed or sent without a size.
  const take = ({ type: kind, price: at, amount: size, worst: worstNow, instant }: TicketPick) => {
    setUnit('base');
    setValue('');
    setPrice(kind === 'limit' ? at : '');
    setAmount(size);
    setResult(null);
    setProblem(null);
    if (size.trim() === '') return;
    const f: TicketFields = { side, type: kind, price: kind === 'limit' ? at : '', amount: size, tif: venueTifOf(tif) };
    // A good-till-date order is never placed at once: its expiry and our engine's cancel are reviewed first.
    if (kind === 'limit' && tif === 'GTD' && expireAt === null) return;
    if (cancelOnly || sessionClosed) return;
    if (!draft || !owner || access !== 'verified' || waiting || ticketProblem(f, market, worstNow, capSet, ask) !== null) return;
    const hold = draft.hold(f, worstNow);
    const order = intentOf(f, market, hold.worst, hold.key, capSet, ask);
    if (!order) return;
    void (instant && kind === 'limit' && tif !== 'GTD' ? sendNow(order) : reviewOf(order));
  };
  useImperativeHandle(handle, () => ({
    pick: take,
    key(kind, at, worstNow) {
      const sized = boughtAt(sizingAt(kind, at, worstNow));
      if (sized && !sized.ok) return setPrice(kind === 'limit' ? at : '');
      take({ type: kind, price: at, amount: sized ? sized.size : amount, worst: worstNow, instant: false });
    },
    focus: () => document.getElementById(unit === 'quote' ? valueId : amountId)?.focus(),
    price(at: string) {
      setPrice(at);
      setResult(null);
      setProblem(null);
    },
    amount(size: string) {
      setUnit('base');
      setValue('');
      setAmount(size);
      setResult(null);
      setProblem(null);
    },
    // Flatten: a market sell of `amount`, typed into this ticket and reviewed at once, under the key the draft holds for it,
    // so every retry of the same flatten sends the same client order id.
    flatten(all: string, worstNow: string | null, left: string) {
      // The ticket shows the same market sell the review holds, so its draft keeps the one key for it.
      setUnit('base');
      setPrice('');
      setAmount(all);
      setResult(null);
      setProblem(null);
      const f: TicketFields = { side, type: 'market', price: '', amount: all, tif: venueTifOf(tif) };
      if (!draft || !owner || access !== 'verified' || ticketProblem(f, market, worstNow, capSet, ask) !== null) return;
      const hold = draft.hold(f, worstNow);
      const sell = intentOf(f, market, hold.worst, hold.key, capSet, ask);
      if (sell) void reviewOf(sell, parseAmount(left) > 0n ? left : null);
    },
  }));

  async function reviewOf(sell: OrderIntent, unsold: string | null = null) {
    if (!owner) return;
    const answer = await venue.preview(owner, sell);
    if (!answer.ok) return setProblem(t('Not placeable', { detail: answer.message }));
    setMoved(false);
    setReviewProblem(null);
    setReview({ intent: sell, preview: answer.data, unsold });
  }

  /**
   * Instant placement: the venue checks the order now, as the review would, and only an order it takes that the venue
   * account can pay for goes to the wallet. One that needs a builder approval first opens the review, where it is asked.
   */
  async function sendNow(order: OrderIntent) {
    if (!owner || sending.current) return;
    sending.current = true;
    const now = await venue.preview(owner, order);
    if (!now.ok) {
      sending.current = false;
      setProblem(t('Not placeable', { detail: now.message }));
      return;
    }
    const lacking = balances ? lockShortfall(now.data.value, balances) : null;
    if (lacking) {
      sending.current = false;
      setProblem(notEnoughFree(lacking));
      return;
    }
    if (carriesBuilderFee(now.data.value) && builderApproved(account, status, requiredBuilderFeeBps(status, now.data.value)) !== true) {
      sending.current = false;
      setMoved(false);
      setReviewProblem(null);
      setReview({ intent: order, preview: now.data });
      return;
    }
    await send(order, true);
  }

  /** The order goes: the wallet signs it, then the venue answers under the ticket. `sending` is already held. */
  async function send(order: OrderIntent, instant = false) {
    setReview(null);
    setBusy(true);
    setSent(order);
    const answer = await run(order, instant ? { instant: true } : undefined);
    sending.current = false;
    setBusy(false);
    setResult(answer);
    if (!keepsDraft(answer) || refusedAtHeldWorst(answer)) draft?.settle(order.clientOrderKey);
    onPlaced(order, answer, tag.trim());
  }

  async function confirm() {
    if (!review || sending.current || !owner) return;
    sending.current = true;
    const sent = review.intent;
    const turn = reviewTurn.current;
    // The venue is asked again at Confirm: numbers that moved since the review are shown and asked again, never sent
    // (J-cex-spot-02 #7). A refusal now is said in the review; nothing is signed.
    const now = await venue.preview(owner, sent);
    if (reviewTurn.current !== turn) {
      sending.current = false;
      return;
    }
    if (!now.ok) {
      sending.current = false;
      setReviewProblem(t('Not placeable', { detail: now.message }));
      return;
    }
    if (previewMoved(review.preview.value, now.data.value)) {
      sending.current = false;
      setMoved(true);
      setReview({ intent: sent, preview: now.data, unsold: review.unsold ?? null });
      return;
    }
    // The review closes on Confirm: what follows is the wallet's, then the venue's answer under the ticket.
    if (gtd) return placeGoodTillDate(sent, turn);
    await send(sent);
  }

  /**
   * Good till date (J-cex-spot-03 #7): our engine keeps the order and its expiry, and the person's wallet signs the order
   * itself (or the desk's trading session key, where the venue needs one), a good-till-cancelled limit on the venue. A refusal (an expiry now past, no agent permission yet) is said in
   * the review, and nothing is signed. `sending` is already held.
   */
  async function placeGoodTillDate(order: OrderIntent, turn: number) {
    if (!owner || !expireAt) {
      sending.current = false;
      return setReviewProblem(t('Expiry past'));
    }
    // The order itself is the person's: signed by the desk's trading session key where the venue needs one.
    const chosen = entrySigner();
    if ('refusal' in chosen) {
      sending.current = false;
      return setReviewProblem(chosen.refusal.message);
    }
    const created = await connected(() =>
      venue.createSpotOrder({
        signer: chosen.signer,
        owner,
        symbol: order.symbol,
        kind: 'gtd',
        side: order.side,
        quantity: order.amount,
        entryPrice: order.price,
        entryTif: 'GTC',
        expireAt,
        clientOrderId: gtdClientId(order.clientOrderKey),
      }),
    );
    if (reviewTurn.current !== turn) {
      sending.current = false;
      if (created.ok && created.data.restsOn === 'engine') {
        const withdrawn = await venue.cancelSpotOrder(created.data.conditional.id);
        if (!withdrawn.ok) setProblem(withdrawn.message);
      }
      return;
    }
    if (!created.ok || created.data.restsOn !== 'engine' || !created.data.entry) {
      sending.current = false;
      return setReviewProblem(t('Not placeable', { detail: created.ok ? t('Expiry past') : created.message }));
    }
    const entry = created.data.entry;
    const placed: OrderIntent = { ...order, clientOrderKey: entry.actionKey };
    setReview(null);
    setBusy(true);
    setSent(placed);
    const answer = await sign(entry);
    sending.current = false;
    setBusy(false);
    setResult(answer);
    draft?.settle(order.clientOrderKey);
    onPlaced(placed, answer, tag.trim());
  }

  const edit = (apply: () => void) => {
    apply();
    setResult(null);
    setProblem(null);
  };

  return (
    <form
      hidden={hidden}
      data-testid="dk-form"
      className="lt-stack"
      data-side={side}
      aria-label={side === 'buy' ? d('Buy form', { asset: market.baseAsset }) : d('Sell form', { asset: market.baseAsset })}
      onSubmit={(event) => void startReview(event)}
    >
      {type === 'limit' ? (
        <DecimalInput
          placeholder="0"
          label={d('Price')}
          value={price}
          onValueChange={(next) => edit(() => setPrice(next))}
          precision={pricePlaces}
          tick={priceStepOf(market, price)}
          min={market.tickSize}
          unit={market.quoteAsset}
          stepLabels={{ up: d('Price up one step'), down: d('Price down one step') }}
          aria-label={d('Price')}
        />
      ) : (
        <DecimalInput
          label={d('Price')}
          value=""
          onValueChange={() => undefined}
          precision={pricePlaces}
          readOnly
          disabled
          unit={market.quoteAsset}
          placeholder={d('Market price word')}
          aria-label={d('Price')}
        />
      )}
      <UnitFlag
        unit={unit}
        base={market.baseAsset}
        quote={market.quoteAsset}
        onUnit={(next) => {
          flushSync(() =>
            edit(() => {
              setUnit(next);
              setValue('');
              setAmount('');
            }),
          );
          document.getElementById(next === 'quote' ? valueId : amountId)?.focus();
        }}
      />
      <DecimalInput
        id={amountId}
        label={d('Amount')}
        value={sizedAmount}
        onValueChange={(next) =>
          edit(() => {
            setUnit(unit);
            setAmount(next);
          })
        }
        precision={amountPlaces}
        unit={market.baseAsset}
        placeholder="0"
        figure={unit === 'quote'}
        aria-label={d('Amount')}
      />
      <DecimalInput
        id={valueId}
        label={valueLabel}
        value={unit === 'quote' ? value : (valueOf(amount, sizedAt) ?? '')}
        onValueChange={(next) =>
          edit(() => {
            setUnit(unit);
            setValue(next);
          })
        }
        precision={pricePlaces}
        unit={market.quoteAsset}
        placeholder="0"
        figure={unit === 'base'}
        hint={sizedLine}
        aria-label={valueLabel}
      />
      <Field
        label={t('Tag label')}
        hint={t('Tag note')}
        type="text"
        value={tag}
        maxLength={32}
        onChange={(event) => edit(() => setTag(event.target.value))}
        aria-label={t('Tag label')}
      />
      <Field
        label={t('Own client id label')}
        hint={t('Own client id note')}
        value={ownId}
        maxLength={32}
        autoComplete="off"
        onChange={(event) => edit(() => setOwnId(event.target.value))}
        data-testid="venue-own-client-id"
      />
      <TicketFees rates={rates} />
      {shownWorst ? (
        <p className="lt-note lt-num" data-testid="venue-worst-price">
          {t('Worst price line', { price: displayAmount(shownWorst), quote: market.quoteAsset })}
        </p>
      ) : null}
      {/* Pinned at the ticket column's foot, as on the perps desk: a long ticket never hides the one primary button. */}
      <div className="xd-ticket-go">
        <Button busy={busy} type="submit" tone="primary" size="md" block disabled={!canSend} aria-describedby={`dk-reason-${side}`}>
          {verb}
        </Button>
      </div>
      <div className="lt-stack-tight lt-tight" id={`dk-reason-${side}`} aria-live="polite">
        {/* The venue's own refusal of a typed order names the state in its words; until then the ticket names it. */}
        {stopped && !refusedNow ? (
          <p className="lt-note lt-note-bad" role="alert" data-testid="venue-ticket-stopped" data-stopped={stopped}>
            {t(STOPPED_WORDS[stopped], { symbol: market.symbol, venue: status.venue.displayName })}
          </p>
        ) : cancelOnly ? (
          <p className="lt-note lt-note-bad" role="alert">
            {t('Mode cancel only ticket')}
          </p>
        ) : sessionClosed ? (
          <p className="lt-note lt-note-bad" role="alert">
            {t('Session closed note')}
          </p>
        ) : access === 'verify' || access === 'review' ? (
          <VerifyNote review={access === 'review'} />
        ) : access === 'loading' ? (
          <p className="lt-note">{t('Checking verification')}</p>
        ) : access === 'unread' ? (
          <p className="lt-note">{t('Verification unread')}</p>
        ) : !owner ? (
          <p className="lt-note">{t('Connect to trade')}</p>
        ) : issue === 'no_cap' && type === 'market' ? (
          <p className="lt-note" data-code={protectionBps !== null ? 'trade.spread_limit_unset' : 'trade.slippage_cap_unset'}>
            {t('No price protection')}
          </p>
        ) : tagBad ? (
          <p className="lt-note lt-note-bad" role="alert">
            {t('Tag bad')}
          </p>
        ) : ownIdBad ? (
          <p className="lt-note lt-note-bad" role="alert">
            {t('Own client id bad')}
          </p>
        ) : issue === 'no_book' ? (
          <p className="lt-note">{t('No book side')}</p>
        ) : issue === 'amount_step' && amount ? (
          <p className="lt-note">{t('Not a step', { field: d('Amount'), step: market.lotSize })}</p>
        ) : issue === 'price_step' && price ? (
          <p className="lt-note">{t('Not a step', { field: d('Price'), step: priceStepOf(market, price) })}</p>
        ) : bought?.ok === false && bought.reason === 'below_minimum' ? (
          <p className="lt-note lt-note-bad" role="alert" data-testid="venue-ticket-below-min">
            {perp('Value below minimum', {
              minSize: bought.minSize,
              base: market.baseAsset,
              minValue: displayAmount(bought.minValue),
              quote: market.quoteAsset,
            })}
          </p>
        ) : issue === 'below_min' && market.minOrderNotional != null ? (
          <p className="lt-note lt-note-bad" role="alert" data-testid="venue-ticket-below-min">
            {t('Too small', { min: market.minOrderNotional, quote: market.quoteAsset })}
          </p>
        ) : live?.state === 'checking' ? (
          <p className="lt-note">{t('Checking venue')}</p>
        ) : live?.state === 'refused' ? (
          <p className="lt-note lt-note-bad" role="alert" data-testid="venue-ticket-refused" data-code={live.code ?? ''}>
            {live.code === BUILDER_FEE_BLANK ? v('Builder fee owner blank') : t('Not placeable', { detail: live.message })}
          </p>
        ) : short && !spotOffer ? (
          <p className="lt-note lt-note-bad" role="alert" data-testid="venue-ticket-short">
            {notEnoughFree(short)}
          </p>
        ) : null}
        {spotOffer && owner ? (
          <SpotShortOffer
            owner={owner}
            venueName={status.venue.displayName}
            mode={accountMode}
            lock={short && short.asset === 'USDC' ? short.lock : null}
            onLanded={accountMode.reload}
          />
        ) : null}
        {busy ? <p className="lt-note">{t('Waiting wallet')}</p> : null}
        {problem ? (
          <p className="lt-note lt-note-bad" role="alert">
            {problem}
          </p>
        ) : null}
        {result?.kind === 'unknown' ? (
          <p className="lt-note" role="status">
            {outcomeText(v, result)}
          </p>
        ) : result ? (
          <OutcomeLine result={result} owner={owner} />
        ) : null}
        {result ? <TicketOutcome result={result} sent={sent} base={market.baseAsset} expireAt={gtd ? expireAt : null} /> : null}
      </div>
      {review !== null ? (
        <Sheet
          open
          role="alertdialog"
          title={side === 'buy' ? d('Review buy') : d('Review sell')}
          description={t('Review intro')}
          onClose={() => {
            if (!sending.current) setReview(null);
          }}
          footer={
            <>
              <Button tone="secondary" size="md" onClick={() => setReview(null)}>
                {t('Cancel')}
              </Button>
              <Button
                tone={side === 'buy' ? 'up' : 'down'}
                size="md"
                disabled={
                  carriesBuilderFee(review.preview.value) &&
                  builderApproved(account, status, requiredBuilderFeeBps(status, review.preview.value)) !== true
                }
                onClick={() => void confirm()}
              >
                {side === 'buy' ? t('Confirm buy') : t('Confirm sell')}
              </Button>
            </>
          }
        >
          {moved ? (
            <p className="lt-note lt-note-bad" role="alert" data-testid="venue-review-moved">
              {t('Numbers changed')}
            </p>
          ) : null}
          {reviewProblem ? (
            <p className="lt-note lt-note-bad" role="alert" data-testid="venue-review-refused">
              {reviewProblem}
            </p>
          ) : null}
          {review.unsold ? (
            <p className="lt-note" data-testid="venue-review-unsold">
              {t('Flatten unsold', {
                left: displayAmount(review.unsold),
                asset: market.baseAsset,
                lot: displayAmount(market.lotSize),
              })}
            </p>
          ) : null}
          <VenueReviewRows
            intent={review.intent}
            preview={review.preview}
            status={status}
            approved={builderApproved(account, status, requiredBuilderFeeBps(status, review.preview.value))}
            protectionBps={protectionBps}
            selfTrade={venueSelfTrade(market)}
            tag={tag.trim()}
            expireAt={gtd ? expireAt : null}
          />
          {gtd && owner ? (
            <>
              <p className="lt-note">{t('Gtd permission')}</p>
              <AgentPermission owner={owner} />
            </>
          ) : null}
          {carriesBuilderFee(review.preview.value) &&
          builderApproved(account, status, requiredBuilderFeeBps(status, review.preview.value)) === false ? (
            <Button tone="secondary" size="md" onClick={() => void approve()}>
              {v('Approve in wallet')}
            </Button>
          ) : null}
          <OutcomeLine result={approving} owner={owner} approval={{ confirm: side === 'buy' ? t('Confirm buy') : t('Confirm sell') }} />
        </Sheet>
      ) : null}
    </form>
  );
}

/**
 * The words for an order the venue account can't pay for: what it locks against what is free. In privacy mode (the
 * desk's) the free balance shows as the mask; the check itself reads the real figures.
 */
export function useNotEnoughFree(): (short: { asset: string; lock: string; free: string }) => string {
  const { t } = spotVenueCopy.useCopy();
  const balance = useBalance();
  return (short) => t('Not enough free', { asset: short.asset, lock: displayAmount(short.lock), free: balance(displayAmount(short.free)) });
}

/**
 * What the venue's definite answer means for the order just sent (J-cex-spot-03 #4, #6): one that ended at once with
 * nothing filled traded nothing, and the venue released its lock; a post-only order the venue refused was never placed.
 */
export function TicketOutcome({
  result,
  sent,
  base,
  expireAt,
}: {
  result: ActionResult;
  sent: OrderIntent | null;
  base: string;
  expireAt: string | null;
}) {
  const { t } = spotVenueCopy.useCopy();
  const balance = useBalance();
  if (result.kind !== 'outcome' || !sent) return null;
  const o = result.outcome;
  if (o.accepted && expireAt && sent.clientOrderKey.startsWith('spot-cond:')) {
    return (
      <p className="lt-note" data-testid="venue-ticket-outcome" data-outcome="gtd-resting" data-expire-at={expireAt}>
        {t('Gtd placed', { at: localeDateTime(new Date(expireAt)) })}
      </p>
    );
  }
  if (!o.accepted) {
    return sent.timeInForce === 'ALO' ? (
      <p className="lt-note" data-testid="venue-ticket-outcome" data-outcome="post-only-refused">
        {t('Post only refused')}
      </p>
    ) : null;
  }
  if (o.order?.status !== 'canceled') return null;
  let filled = 0n;
  try {
    filled = parseAmount(o.order.filled);
  } catch {
    return null;
  }
  return (
    <p className="lt-note" data-testid="venue-ticket-outcome" data-outcome={filled === 0n ? 'nothing-traded' : 'partly-traded'}>
      {filled === 0n ? t('Nothing traded') : t('Partly traded', { filled: balance(displayAmount(o.order.filled)), asset: base })}
    </p>
  );
}
