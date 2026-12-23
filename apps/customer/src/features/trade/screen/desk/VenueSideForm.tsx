import { useId, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { displayAmount, displayCents, parseAmount } from '../../../../shared/money';
import { useBackoffPoll } from '../../../../shared/backoff-poll';
import { keyOf } from '../../../../shared/resource-key';
import {
  draftId,
  keys,
  type AsOf,
  type OrderIntent,
  type SpotFeeLeg,
  type VenueMarket,
  type VenuePreview,
  type VenueUp,
} from '../../venue-api';
import {
  OutcomeLine,
  outcomeText,
  keepsDraft,
  useVenueActions,
  useVenueApi,
  useWhenConnected,
  type ActionResult,
  type VenueAccount,
} from '../../venue/VenueKit';
import { builderApproved, carriesBuilderFee, requiredBuilderFeeBps } from '../../venue/VenueReview';
import { useExitSigner, useSignPrepared } from '../futures/VenueProtect';
import { useBalance } from '../futures/desk-view';
import { sizeFromValue, sizingPrice } from '../futures/value-size';
import { futuresVenueCopy } from '../futures/venue-copy';
import { AccessStep, focusMissingStep } from '../futures/AccessStep';
import { deskCopy as signInCopy } from '../futures/desk-copy';
import { usePublicStep } from '../../venue/public-reads';
import { TicketSize } from '../futures/TicketSize';
import { NO_EXIT, useHeldWhile, type ExitEntry, type ExitUnit, type SizeUnit } from '../futures/ticket-draft';
import { ticketEntryCopy } from '../futures/ticket-entry-copy';
import type { ExitBasis, ExitKind } from '../futures/ticket-exits';
import { shareOfSize, sizeOfShare, toCents } from '../futures/ticket-size';
import { SpotExitsReview, SpotTicketExits, SpotTicketFields, SpotTicketTotals } from './SpotTicketParts';
import { engineOrder, exitsTerm, spotExits, type SpotExits } from './spot-exits';
import { spotTicketCopy } from './spot-ticket-copy';
import { AgentPermission, LegFees, sameLegs } from './VenueConditionalOrders';
import { venueCopy } from '../../venue/venue-copy';
import { deskCopy } from './copy';
import { Button, Field } from '@intafaced/ui/lit';
import { DecimalInput, Disclosure, Sheet } from '@intafaced/ui/lit/templates';
import { placesOf } from './text';
import { spotVenueCopy } from './venue-copy';
import { UnitFlag } from './VenueOrderOptions';
import {
  HeldDraft,
  tagProblem,
  ownClientIdProblem,
  amountForValue,
  valueOf,
  venueSelfTrade,
  draftSignature,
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
import { NO_STANDING, type StandingOrder } from '../perps/ticket-defaults';
import type { Access } from './venue-access';
import { VenueReviewRows } from './VenueReviewRows';
import { VerifyNote } from './VenueVerifyDesk';
import { SpotShortOffer, useAccountMode } from '../../account/AccountMode';
import { TicketFees } from './TicketFees';
import type { TicketRates } from './ticket-fees';
import { flattenable } from './VenueAccountPanel';
import { previewMayAnswerLater, previewRetryDelayMs } from './preview-retry';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { PricesAway } from '../../venue/PricesAway';
import { usePricesAway } from '../../venue/prices-away';

export interface TicketPick {
  type: VenueOrderType;
  price: string;
  amount: string;
  worst: string | null;
  atOnce?: AtOnce | null;
}

export interface AtOnce {
  oldPrice: boolean;
  stillOn: () => boolean;
}

export interface TicketHandle {
  flatten: (amount: string, worst: string | null, left: string) => void;
  pick: (pick: TicketPick) => Promise<void> | undefined;
  price: (at: string) => void;
  amount: (size: string) => void;
  key: (type: VenueOrderType, at: string, worst: string | null) => void;
  focus: () => void;
  sayMissing: () => void;
  sizeKey: (at: number) => void;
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

export interface DeskTicket {
  head: ReactNode;
  timing: ReactNode;
  more: ReactNode;
  standing: StandingOrder;
  onTyped: () => void;
}

const NO_EXITS: Readonly<Record<ExitKind, ExitEntry>> = { take_profit: NO_EXIT, stop_loss: NO_EXIT };
const NOTHING_TYPED: Readonly<Record<ExitKind, string>> = { take_profit: '', stop_loss: '' };

const BUILDER_FEE_BLANK = 'trade.venue.builder_fee_not_published';

const REVIEWED_INSTEAD: ReadonlySet<string> = new Set(['trade.instant_over_cap', 'trade.instant_cap_unset', 'trade.instant_cap_invalid']);

const PREVIEW_DEBOUNCE_MS = 250;

const SHARE_PLACES = 2;

const STOPPED_WORDS = {
  delisted_here: 'Stopped delisted here',
  routing_stopped: 'Stopped routing stopped',
  close_only: 'Stopped close only',
  delisted: 'Stopped delisted',
  halted: 'Stopped halted',
} as const satisfies Record<NewOrdersStopped, string>;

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
  oneClickOn = false,
  desk = null,
}: {
  side: VenueSide;
  type: VenueOrderType;
  tif: DeskTif;
  expireAt?: string | null;
  protectionBps: string | null;
  market: VenueMarket;
  status: VenueUp;
  owner: string | null;
  access: Access;
  account: VenueAccount;
  worst: string | null;
  bid: string | null;
  ask: string | null;
  sizeUnit: 'base' | 'quote';
  capSet: boolean;
  run: ReturnType<typeof useVenueActions>['run'];
  onPlaced: (intent: OrderIntent, answer: ActionResult, tag: string) => void;
  waiting: boolean;
  settledKeys: readonly string[];
  handle?: Ref<TicketHandle>;
  hidden?: boolean;
  rates: TicketRates | null;
  oneClickOn?: boolean;
  desk?: DeskTicket | null;
}) {
  const { t } = spotVenueCopy.useCopy();
  const d = deskCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const perp = futuresVenueCopy.useCopy().t;
  const e = ticketEntryCopy.useCopy().t;
  const s = spotTicketCopy.useCopy().t;
  const signIn = signInCopy.useCopy().t;
  const step = usePublicStep();
  const venue = useVenueApi();
  const sign = useSignPrepared(owner ?? '');
  const connected = useWhenConnected(owner ?? '');
  const entrySigner = useExitSigner(owner ?? '');
  const gtd = type === 'limit' && tif === 'GTD';
  const [approvalDraft] = useState(() => draftId());
  const [typedPrice, setTypedPrice] = useState('');
  const [ownPrice, setOwnPrice] = useState(false);
  const [bookPrice, setBookPrice] = useState<string | null>(null);
  const [inPrice, setInPrice] = useState(false);
  const setPrice = (next: string) => {
    setTypedPrice(next);
    setOwnPrice(next !== '');
  };
  const [typedAmount, setAmount] = useState('');
  const [chosenUnit, setUnit] = useState<SizeUnit | null>(null);
  const [pickedUnit, setShownUnit] = useState<SizeUnit | null>(null);
  const [sizeTyped, setSizeTyped] = useState(false);
  const [inSize, setInSize] = useState(false);
  const standing = useHeldWhile(inSize, desk?.standing ?? NO_STANDING);
  const defaultSize = sizeTyped ? null : standing.size;
  const unit = defaultSize?.unit ?? chosenUnit ?? sizeUnit;
  const shownUnit = pickedUnit ?? (standing.size && sizeTyped && unit !== 'share' ? unit : (standing.size?.unit ?? sizeUnit));
  const amountId = useId();
  const valueId = useId();
  const priceId = useId();
  const [asked, setAsked] = useState(false);
  const [typedValue, setValue] = useState('');
  const [typedShare, setShare] = useState('');
  const amount = defaultSize ? (defaultSize.unit === 'base' ? defaultSize.amount : '') : typedAmount;
  const value = defaultSize ? (defaultSize.unit === 'quote' ? defaultSize.amount : '') : typedValue;
  const share = defaultSize ? (defaultSize.unit === 'share' ? defaultSize.amount : '') : typedShare;
  const [exitUnit, setExitUnit] = useState<ExitUnit>('price');
  const [exitEntries, setExitEntries] = useState(NO_EXITS);
  const [exitRaw, setExitRaw] = useState(NOTHING_TYPED);
  const [clears, setClears] = useState(0);
  const [tag, setTag] = useState('');
  const [ownId, setOwnId] = useState('');
  const [sent, setSent] = useState<OrderIntent | null>(null);
  type Review = {
    intent: OrderIntent;
    preview: AsOf<VenuePreview>;
    unsold?: string | null;
    exits?: { exits: SpotExits; legs: readonly SpotFeeLeg[] } | null;
    heldBack?: boolean;
  };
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
  const drafts = useMemo(
    () => (owner ? { buy: new HeldDraft(owner, market.symbol), sell: new HeldDraft(owner, market.symbol) } : null),
    [owner, market.symbol],
  );
  const draft = drafts?.[side] ?? null;
  for (const key of settledKeys) {
    drafts?.buy.settle(key);
    drafts?.sell.settle(key);
  }
  const [typed, setTyped] = useState(type);
  if (typed !== type) {
    setTyped(type);
    setValue('');
  }
  const [ticketSide, setTicketSide] = useState(side);
  if (ticketSide !== side) {
    setTicketSide(side);
    setBookPrice(null);
    setResult(null);
    setProblem(null);
  }
  const bookSide = side === 'buy' ? ask : bid;
  const holdsPrice = inPrice || typedAmount.trim() !== '' || typedValue.trim() !== '' || typedShare.trim() !== '';
  if (desk && !holdsPrice && bookPrice !== null) setBookPrice(null);
  if (desk && holdsPrice && bookPrice === null && bookSide !== null) setBookPrice(bookSide);
  const price = desk && !ownPrice ? (bookPrice ?? bookSide ?? '') : typedPrice;
  const notEnoughFree = useNotEnoughFree();
  const balance = useBalance();
  const accountMode = useAccountMode(market.kind === 'spot' ? owner : null);
  const spotRows =
    market.kind === 'spot' && accountMode.state === 'known' && accountMode.read.mode === 'standard' ? (accountMode.read.spot ?? []) : null;
  const balances = spotRows ?? account.balances.data?.value ?? null;
  const freeOf = (asset: string) => (balances === null ? null : (balances.find((b) => b.asset === asset)?.free ?? '0'));
  const freeQuote = freeOf(market.quoteAsset);
  const freeBase = freeOf(market.baseAsset);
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
  const largestAt = (at: string | null): string | null =>
    side === 'sell'
      ? freeBase && (flattenable(freeBase, market.lotSize) ?? '0')
      : freeQuote === null || at === null || at.trim() === ''
        ? null
        : (amountForValue(freeQuote, at, market.lotSize) ?? '0');
  const largest = largestAt(sizedAt);
  const sharedAt = (at: string | null) => (unit === 'share' ? sizeOfShare(share, largestAt(at), market.lotSize) : null);
  const bought = boughtAt(sizedAt);
  const shared = sharedAt(sizedAt);
  const sizedAmount = shared ? (shared.ok ? shared.size : '') : bought ? (bought.ok ? bought.size : '') : amount;
  const exitBasis: ExitBasis = {
    side: 'buy',
    entry: type === 'limit' ? price.trim() || null : (ask ?? worst),
    size: sizedAmount,
    entryFeeBps: null,
    exitFeeBps: null,
    stepAt: (at) => priceStepOf(market, at),
  };
  const exitsOn = (basis: ExitBasis, dearestFill: string | null) =>
    spotExits({
      entries: desk && side === 'buy' ? exitEntries : NO_EXITS,
      raw: side === 'buy' ? exitRaw : NOTHING_TYPED,
      basis,
      dearestFill,
      tif,
    });
  const exits = exitsOn(exitBasis, type === 'limit' ? exitBasis.entry : worst);
  const fields: TicketFields = {
    side,
    type,
    price,
    amount: sizedAmount,
    tif: venueTifOf(tif),
    ...(exits.exits ? { exits: exitsTerm(exits.exits) } : {}),
  };
  const issue = ticketProblem(fields, market, worst, capSet, ask);
  const ownIdBad = ownClientIdProblem(ownId);
  const held = draft && issue === null && !ownIdBad ? draft.hold(fields, worst, ownId) : null;
  const intent = held ? intentOf(fields, market, held.worst, held.key, capSet, ask) : null;
  const shownWorst = type === 'market' ? (intent?.price ?? worst) : null;
  const signature = intent ? `${draftSignature(fields)}|${intent.price}|${intent.clientOrderKey}` : null;

  const previewKey = owner && intent && signature && !defaultSize ? `${keyOf(venue)}|${owner}|${signature}` : null;
  const [answered, setAnswered] = useState<{ key: string; live: Live; done: boolean } | null>(null);
  const live: Live | null =
    previewKey === null || signature === null ? null : answered?.key === previewKey ? answered.live : { signature, state: 'checking' };
  const previewRuns = useRef(new WeakMap<AbortSignal, { asked: number; wait: number; done: boolean }>());
  const previewRun = useRef<{ wait: number } | null>(null);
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

  const verb = side === 'buy' ? d('Buy asset', { asset: market.baseAsset }) : d('Sell asset', { asset: market.baseAsset });
  const lockAsset = side === 'buy' ? market.quoteAsset : market.baseAsset;
  const defaultLock = defaultSize && sizedAmount ? (side === 'buy' ? valueOf(sizedAmount, sizedAt) : sizedAmount) : null;
  const short =
    live?.state === 'ok' && live.signature === signature && balances
      ? lockShortfall(live.preview.value, balances)
      : defaultLock && balances
        ? lockShortfall({ lock: { asset: lockAsset, amount: defaultLock } }, balances)
        : null;
  const refusedNow = live?.state === 'refused' && live.signature === signature;
  const spotOffer = side === 'buy' && market.kind === 'spot' && (spotRows !== null || accountMode.state === 'unknown');
  const tagBad = tagProblem(tag);
  const away = usePricesAway(market.symbol);
  const cancelOnly = away !== null || market.status === 'cancel_only';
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
    (!exits.asked || exits.exits !== null) &&
    (!gtd || expireAt !== null);
  const stepIsHere = step === 'sign-in' || (owner === null && access !== 'verify' && access !== 'review');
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

  const askFor = (field: 'amount' | 'price') =>
    desk && asked && owner && access === 'verified' && issue === field ? (
      <p className="lt-note lt-note-bad" role="alert" data-testid={`spot-ticket-needs-${field}`}>
        {v(field === 'amount' ? 'Enter amount' : 'Enter price')}
      </p>
    ) : null;

  function sayWhatIsMissing() {
    flushSync(() => setAsked(true));
    const reason = document.getElementById(`dk-reason-${side}`);
    const next =
      reason?.querySelector<HTMLElement>('a[href]') ??
      (owner && issue === 'amount'
        ? document.getElementById(amountId)
        : owner && issue === 'price'
          ? document.getElementById(priceId)
          : null);
    next?.focus();
  }

  async function startReview(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend || !intent || !owner) {
      if (desk && !busy) sayWhatIsMissing();
      return;
    }
    setProblem(null);
    setResult(null);
    const fresh = live && live.signature === signature && live.state === 'ok' ? live.preview : null;
    if (fresh && !exits.exits) {
      setMoved(false);
      setReviewProblem(null);
      return setReview({ intent, preview: fresh });
    }
    const answer = await venue.preview(owner, intent);
    if (!answer.ok)
      return setProblem(answer.code === BUILDER_FEE_BLANK ? v('Builder fee owner blank') : t('Not placeable', { detail: answer.message }));
    const lacking = balances && lockShortfall(answer.data.value, balances);
    if (lacking) return setProblem(notEnoughFree(lacking));
    const legs = await exitLegs(intent, exits.exits);
    if ('problem' in legs) return setProblem(legs.problem);
    setMoved(false);
    setReviewProblem(null);
    setReview({ intent, preview: answer.data, exits: legs.exits });
  }

  async function exitLegs(order: OrderIntent, wanted: SpotExits | null): Promise<{ exits: Review['exits'] } | { problem: string }> {
    if (!wanted || !owner) return { exits: null };
    const answer = await venue.reviewSpotOrder(engineOrder(order, owner, { exits: wanted }));
    return answer.ok ? { exits: { exits: wanted, legs: answer.data.legs } } : { problem: t('Not placeable', { detail: answer.message }) };
  }

  const typeInCoins = (size: string) => {
    setSizeTyped(size !== '');
    setUnit('base');
    setValue('');
    setShare('');
    setAmount(size);
  };
  const take = (
    { type: kind, price: at, amount: size, worst: worstNow, atOnce = null }: TicketPick,
    ownDefault = false,
  ): Promise<void> | undefined => {
    setPrice(kind === 'limit' ? at : '');
    setResult(null);
    setProblem(null);
    if (size.trim() === '' && desk) return;
    if (!ownDefault) typeInCoins(size);
    if (size.trim() === '') return;
    const basis = { ...exitBasis, entry: kind === 'limit' ? at.trim() || null : (ask ?? worstNow), size };
    const wanted = exitsOn(basis, kind === 'limit' ? basis.entry : worstNow);
    if (wanted.asked && !wanted.exits) return;
    const f: TicketFields = {
      side,
      type: kind,
      price: kind === 'limit' ? at : '',
      amount: size,
      tif: venueTifOf(tif),
      ...(wanted.exits ? { exits: exitsTerm(wanted.exits) } : {}),
    };
    if (kind === 'limit' && tif === 'GTD' && expireAt === null) return;
    if (cancelOnly || sessionClosed) return;
    if (!draft || !owner || access !== 'verified' || waiting || ticketProblem(f, market, worstNow, capSet, ask) !== null) return;
    const hold = draft.hold(f, worstNow);
    const order = intentOf(f, market, hold.worst, hold.key, capSet, ask);
    if (!order) return;
    if (atOnce && kind === 'limit' && tif !== 'GTD' && !wanted.exits) {
      if (!atOnce.oldPrice) return sendNow(order, atOnce.stillOn);
      setProblem(s('One click old price', { key: verb }));
      return;
    }
    void reviewOf(order, null, wanted.exits);
  };
  useImperativeHandle(handle, () => ({
    pick: (picked) => take(picked),
    key(kind, at, worstNow) {
      const sized = boughtAt(sizingAt(kind, at, worstNow)) ?? sharedAt(sizingAt(kind, at, worstNow));
      if (sized && !sized.ok) return setPrice(kind === 'limit' ? at : '');
      take({ type: kind, price: at, amount: sized ? sized.size : amount, worst: worstNow }, defaultSize !== null);
    },
    focus: () => document.getElementById(unit === 'quote' && !desk ? valueId : amountId)?.focus(),
    sayMissing() {
      sayWhatIsMissing();
      focusMissingStep(document.getElementById(`dk-reason-${side}`)?.closest('form') ?? null);
    },
    sizeKey(at) {
      const size = standing.keys.amounts[at];
      if (size !== undefined && !(standing.keys.unit === 'share' && largest === null)) typeSize(standing.keys.unit, size);
    },
    price(at: string) {
      setPrice(at);
      setResult(null);
      setProblem(null);
    },
    amount(size: string) {
      typeInCoins(size);
      setResult(null);
      setProblem(null);
    },
    flatten(all: string, worstNow: string | null, left: string) {
      setPrice('');
      typeInCoins(all);
      setResult(null);
      setProblem(null);
      const f: TicketFields = { side, type: 'market', price: '', amount: all, tif: venueTifOf(tif) };
      if (!draft || !owner || access !== 'verified' || ticketProblem(f, market, worstNow, capSet, ask) !== null) return;
      const hold = draft.hold(f, worstNow);
      const sell = intentOf(f, market, hold.worst, hold.key, capSet, ask);
      if (sell) void reviewOf(sell, parseAmount(left) > 0n ? left : null);
    },
  }));

  async function reviewOf(order: OrderIntent, unsold: string | null = null, wanted: SpotExits | null = null) {
    if (!owner) return;
    const [answer, legs] = await Promise.all([venue.preview(owner, order), exitLegs(order, wanted)]);
    if (!answer.ok) return setProblem(t('Not placeable', { detail: answer.message }));
    if ('problem' in legs) return setProblem(legs.problem);
    setMoved(false);
    setReviewProblem(null);
    setReview({ intent: order, preview: answer.data, unsold, exits: legs.exits });
  }

  async function sendNow(order: OrderIntent, stillOn: () => boolean) {
    if (!owner || sending.current) return;
    sending.current = true;
    setBusy(true);
    const now = await venue.preview(owner, order);
    const stop = () => {
      sending.current = false;
      setBusy(false);
    };
    if (!now.ok) {
      stop();
      return setProblem(t('Not placeable', { detail: now.message }));
    }
    const lacking = balances ? lockShortfall(now.data.value, balances) : null;
    if (lacking) {
      stop();
      return setProblem(notEnoughFree(lacking));
    }
    const feeWaits =
      carriesBuilderFee(now.data.value) && builderApproved(account, status, requiredBuilderFeeBps(status, now.data.value)) !== true;
    if (feeWaits || balances === null || !stillOn()) {
      stop();
      return reviewInstead(order, now.data);
    }
    await send(order, now.data);
  }

  function reviewInstead(order: OrderIntent, preview: AsOf<VenuePreview>) {
    setMoved(false);
    setReviewProblem(null);
    setReview({ intent: order, preview, heldBack: true });
  }

  async function send(order: OrderIntent, atOnce?: AsOf<VenuePreview>, reviewedAt?: string) {
    setReview(null);
    setBusy(true);
    setSent(order);
    const answer = await (atOnce ? run(order, { instant: true }) : reviewedAt ? run(order, { reviewedAt }) : run(order));
    sending.current = false;
    setBusy(false);
    if (atOnce && answer.kind === 'refused' && REVIEWED_INSTEAD.has(answer.code ?? '')) return reviewInstead(order, atOnce);
    setResult(answer);
    if (!keepsDraft(answer) || refusedAtHeldWorst(answer)) draft?.settle(order.clientOrderKey);
    onPlaced(order, answer, tag.trim());
    emptyOnceAccepted(answer);
  }

  async function confirm() {
    if (!review || sending.current || !owner) return;
    sending.current = true;
    const sent = review.intent;
    const turn = reviewTurn.current;
    const reviewedExits = review.exits ?? null;
    const [now, legs] = await Promise.all([venue.preview(owner, sent), exitLegs(sent, reviewedExits?.exits ?? null)]);
    if (reviewTurn.current !== turn) {
      sending.current = false;
      return;
    }
    if (!now.ok || 'problem' in legs) {
      sending.current = false;
      setReviewProblem('problem' in legs ? legs.problem : t('Not placeable', { detail: now.ok ? '' : now.message }));
      return;
    }
    if (previewMoved(review.preview.value, now.data.value) || (reviewedExits && !sameLegs(reviewedExits.legs, legs.exits?.legs ?? []))) {
      sending.current = false;
      setMoved(true);
      setReview({ intent: sent, preview: now.data, unsold: review.unsold ?? null, exits: legs.exits });
      return;
    }
    if (reviewedExits) return placeOnEngine(sent, turn, { exits: reviewedExits.exits });
    if (gtd) return placeOnEngine(sent, turn, expireAt ? { expireAt } : null);
    await send(sent, undefined, review.preview.asOf);
  }

  async function placeOnEngine(order: OrderIntent, turn: number, terms: { exits: SpotExits } | { expireAt: string } | null) {
    if (!owner || !terms) {
      sending.current = false;
      return setReviewProblem(t('Expiry past'));
    }
    const chosen = entrySigner();
    if ('refusal' in chosen) {
      sending.current = false;
      return setReviewProblem(chosen.refusal.message);
    }
    const created = await connected(() => venue.createSpotOrder({ signer: chosen.signer, ...engineOrder(order, owner, terms) }));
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
      const why = created.ok ? ('expireAt' in terms ? t('Expiry past') : s('Exits unprepared')) : created.message;
      return setReviewProblem(t('Not placeable', { detail: why }));
    }
    const entry = created.data.entry;
    const placed: OrderIntent = { ...order, clientOrderKey: entry.actionKey };
    setReview(null);
    setBusy(true);
    setSent(placed);
    const answer = await sign(entry, { intent: placed });
    sending.current = false;
    setBusy(false);
    setResult(answer);
    if ('expireAt' in terms || !keepsDraft(answer) || answer.kind === 'unknown') draft?.settle(order.clientOrderKey);
    onPlaced(placed, answer, tag.trim());
    emptyOnceAccepted(answer);
  }

  const saysOf = (size: string, worth: string) => ({
    size: displayAmount(size),
    base: market.baseAsset,
    value: displayCents(worth),
    quote: market.quoteAsset,
  });
  const nothingAsked = () => {
    typeInCoins('');
    setPrice('');
    setExitEntries(NO_EXITS);
    setExitRaw(NOTHING_TYPED);
    setClears((n) => n + 1);
    setAsked(false);
    setTag('');
    setOwnId('');
  };
  const clearTicket = () => {
    nothingAsked();
    setResult(null);
    setProblem(null);
  };
  const emptyOnceAccepted = (answer: ActionResult) => {
    if (desk && answer.kind === 'outcome' && answer.outcome.accepted) nothingAsked();
  };
  const edit = (apply: () => void) => {
    apply();
    setAsked(false);
    setResult(null);
    setProblem(null);
  };

  const typeSize = (as: SizeUnit, text: string) =>
    edit(() => {
      desk?.onTyped();
      setSizeTyped(text !== '' || standing.size !== null);
      setUnit(as);
      setAmount(as === 'base' ? text : '');
      setValue(as === 'quote' ? text : '');
      setShare(as === 'share' ? text : '');
    });

  const named = (
    <>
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
    </>
  );
  const worstLine = shownWorst ? (
    <p className="lt-note lt-num" data-testid="venue-worst-price">
      {t('Worst price line', { price: displayAmount(shownWorst), quote: market.quoteAsset })}
    </p>
  ) : null;
  const reasons = (
    <div className="lt-stack-tight lt-tight" id={`dk-reason-${side}`} aria-live="polite">
      {stopped && !refusedNow ? (
        <p className="lt-note lt-note-bad" role="alert" data-testid="venue-ticket-stopped" data-stopped={stopped}>
          {t(STOPPED_WORDS[stopped], { symbol: market.symbol, venue: status.venue.displayName })}
        </p>
      ) : away !== null ? (
        <PricesAway away={away} />
      ) : cancelOnly ? (
        <p className="lt-note lt-note-bad" role="alert">
          {t('Mode cancel only ticket')}
        </p>
      ) : sessionClosed ? (
        <p className="lt-note lt-note-bad" role="alert">
          {t('Session closed note')}
        </p>
      ) : step === 'sign-in' ? (
        <p className="lt-note">{signIn('Sign in to trade')}</p>
      ) : access === 'verify' || access === 'review' ? (
        <VerifyNote review={access === 'review'} quiet={Boolean(desk)} />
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
      ) : asked && gtd && expireAt === null && issue === null ? (
        <p className="lt-note lt-note-bad" role="alert">
          {t('Expiry past')}
        </p>
      ) : waiting && asked ? (
        <p className="lt-note" role="status">
          {t('Pending wait')}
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
  );
  const reviewSheet =
    review !== null ? (
      <Sheet
        open
        role="alertdialog"
        title={review.intent.side === 'buy' ? d('Review buy') : d('Review sell')}
        mark={<PracticeMark />}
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
              tone={review.intent.side === 'buy' ? 'up' : 'down'}
              size="md"
              disabled={
                carriesBuilderFee(review.preview.value) &&
                builderApproved(account, status, requiredBuilderFeeBps(status, review.preview.value)) !== true
              }
              onClick={() => void confirm()}
            >
              {review.intent.side === 'buy' ? t('Confirm buy') : t('Confirm sell')}
            </Button>
          </>
        }
      >
        {review.heldBack ? (
          <p className="lt-note" role="status" data-testid="venue-review-held-back">
            {s('One click held')}
          </p>
        ) : null}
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
        {review.exits && owner ? (
          <>
            <SpotExitsReview market={market} exits={review.exits.exits} />
            <LegFees legs={review.exits.legs} />
            <AgentPermission owner={owner} />
          </>
        ) : gtd && owner ? (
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
        <OutcomeLine
          result={approving}
          owner={owner}
          approval={{ confirm: review.intent.side === 'buy' ? t('Confirm buy') : t('Confirm sell') }}
        />
      </Sheet>
    ) : null;
  const formName = side === 'buy' ? d('Buy form', { asset: market.baseAsset }) : d('Sell form', { asset: market.baseAsset });
  if (desk) {
    const comes = sizedAmount ? valueOf(sizedAmount, sizedAt) : null;
    const worth = sizedAmount ? valueOf(sizedAmount, type === 'limit' ? price : (bookSide ?? worst)) : null;
    const shareNow = sizedAmount ? shareOfSize(sizedAmount, largest) : null;
    const shareProblem =
      shared && !shared.ok && share.trim() !== '' && !(defaultSize && (shared.reason === 'unread' || shared.reason === 'none'))
        ? shared.reason === 'unread'
          ? s('Share unread', { base: market.baseAsset, quote: market.quoteAsset })
          : shared.reason === 'none'
            ? s('Nothing free', { asset: side === 'buy' ? market.quoteAsset : market.baseAsset })
            : e(`share_${shared.reason}`, { lot: market.lotSize, base: market.baseAsset })
        : null;
    const sizeSays =
      sizedLine ??
      (sizedAmount && comes !== null
        ? shareNow === null
          ? e('Size says', { ...saysOf(sizedAmount, comes) })
          : e('Size says share', { ...saysOf(sizedAmount, comes), share: displayAmount(shareNow) })
        : largest === null
          ? s('Largest unread')
          : parseAmount(largest) === 0n
            ? s('Nothing free', { asset: side === 'buy' ? market.quoteAsset : market.baseAsset })
            : e('Size blank', { size: balance(displayAmount(largest)), base: market.baseAsset }));
    const sizeName = shownUnit === 'quote' ? valueLabel : d('Amount');
    return (
      <form
        data-testid="dk-form"
        data-lit-part="ticket"
        className="lt-panel"
        data-side={side}
        data-market-held={review || busy || holdsPrice || ownPrice || exits.asked ? 'true' : undefined}
        aria-label={formName}
        onSubmit={(event) => void startReview(event)}
      >
        {desk.head}
        <SpotTicketFields type={type}>
          <TicketSize
            id={amountId}
            market={market}
            unit={shownUnit}
            typedIn={unit}
            typed={unit === 'share' ? share : unit === 'quote' ? value : amount}
            shown={{ base: sizedAmount, quote: comes === null ? '' : toCents(comes), share: shareNow ?? '' }}
            share={unit === 'share' ? share : shareNow}
            keys={standing.keys}
            standing={defaultSize !== null}
            sharesReady={largest !== null}
            reduceOnly={false}
            readOnly={false}
            errorId={shareProblem ? `${amountId}-problem` : undefined}
            saysId={`${amountId}-says`}
            labels={{ size: sizeName, share: s('Share label', { size: d('Amount') }) }}
            places={{ base: amountPlaces, quote: pricePlaces, share: SHARE_PLACES }}
            onUnit={setShownUnit}
            onType={typeSize}
            onFocusChange={setInSize}
          />
          {shareProblem ? (
            <p className="lt-note lt-note-bad" role="alert" id={`${amountId}-problem`} data-testid="venue-ticket-share-problem">
              {shareProblem}
            </p>
          ) : askFor('amount') ? (
            askFor('amount')
          ) : (
            <p
              className="lt-note pdt-size-says"
              data-testid={bought?.ok ? 'perps-ticket-value-size' : 'perps-ticket-size-says'}
              id={`${amountId}-says`}
              data-size={sizedAmount || undefined}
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
          )}
          {type === 'limit' ? (
            <DecimalInput
              id={priceId}
              label={d('Price')}
              value={price}
              precision={pricePlaces}
              tick={priceStepOf(market, price)}
              min={market.tickSize}
              stepLabels={{ up: d('Price up one step'), down: d('Price down one step') }}
              data-testid="spot-ticket-price"
              hint={perp('Best bid ask', {
                bid: bid === null ? perp('Side empty') : displayAmount(bid),
                ask: ask === null ? perp('Side empty') : displayAmount(ask),
              })}
              aria-label={d('Price')}
              onFocus={() => {
                setInPrice(true);
                if (price === '') setOwnPrice(true);
              }}
              onBlur={() => {
                setInPrice(false);
                if (typedPrice === '') setOwnPrice(false);
              }}
              onValueChange={(next) =>
                edit(() => {
                  desk.onTyped();
                  setTypedPrice(next);
                  setOwnPrice(true);
                })
              }
            />
          ) : (
            <DecimalInput
              label={d('Price')}
              value=""
              onValueChange={() => undefined}
              precision={pricePlaces}
              readOnly
              disabled
              data-testid="spot-ticket-price"
              placeholder={d('Market price word')}
              aria-label={d('Price')}
            />
          )}
          {askFor('price')}
          {side === 'buy' ? (
            <SpotTicketExits
              key={clears}
              market={market}
              unit={exitUnit}
              onUnit={setExitUnit}
              entries={exitEntries}
              basis={exitBasis}
              problems={exits.problems}
              onType={(kind, entry) => edit(() => setExitEntries((now) => ({ ...now, [kind]: entry })))}
              onRaw={(kind, raw) => setExitRaw((now) => ({ ...now, [kind]: raw }))}
            />
          ) : null}
          {desk.timing}
          <Disclosure
            items={[
              {
                value: 'more',
                title: perp('More order options'),
                body: (
                  <div className="lt-stack-tight spot-more" data-testid="venue-ticket-more">
                    {named}
                    {desk.more}
                    <TicketFees rates={rates} />
                  </div>
                ),
              },
            ]}
          />
        </SpotTicketFields>
        <div className="xd-ticket-go" data-lit-part="go">
          <SpotTicketTotals
            market={market}
            side={side}
            value={worth}
            free={owner === null ? undefined : side === 'buy' ? freeQuote : freeBase}
            preview={live?.state === 'ok' && live.signature === signature ? live.preview.value : null}
          />
          {worstLine}
          {reasons}
          {oneClickOn ? (
            <p className="lt-note spot-one-click" data-testid="spot-ticket-one-click">
              {s('One click on')}
            </p>
          ) : null}
          <div className="pdt-keys">
            <Button type="button" tone="secondary" onClick={clearTicket} data-testid="perps-ticket-clear">
              {perp('Clear ticket')}
            </Button>
            <Button
              busy={busy}
              type="submit"
              tone="primary"
              data-lit-order-side={side}
              aria-disabled={!canSend}
              aria-describedby={`dk-reason-${side}`}
            >
              {verb}
            </Button>
          </div>
          {asked && stepIsHere ? <AccessStep status={status} /> : null}
        </div>
        {reviewSheet}
      </form>
    );
  }
  return (
    <form
      hidden={hidden}
      data-testid="dk-form"
      className="lt-stack"
      data-side={side}
      aria-label={formName}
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
        unit={unit === 'quote' ? 'quote' : 'base'}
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
      {named}
      <TicketFees rates={rates} />
      {worstLine}
      <div className="xd-ticket-go">
        <Button busy={busy} type="submit" tone="primary" size="md" block disabled={!canSend} aria-describedby={`dk-reason-${side}`}>
          {verb}
        </Button>
      </div>
      {reasons}
      {reviewSheet}
    </form>
  );
}

export function useNotEnoughFree(): (short: { asset: string; lock: string; free: string }) => string {
  const { t } = spotVenueCopy.useCopy();
  const balance = useBalance();
  return (short) => t('Not enough free', { asset: short.asset, lock: displayAmount(short.lock), free: balance(displayAmount(short.free)) });
}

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
  const { timeZone } = usePreferences();
  const { t } = spotVenueCopy.useCopy();
  const s = spotTicketCopy.useCopy().t;
  const balance = useBalance();
  if (result.kind !== 'outcome' || !sent) return null;
  const o = result.outcome;
  if (o.accepted && expireAt && sent.clientOrderKey.startsWith('spot-cond:')) {
    return (
      <p className="lt-note" data-testid="venue-ticket-outcome" data-outcome="gtd-resting" data-expire-at={expireAt}>
        {t('Gtd placed', { at: stamp(expireAt, timeZone) })}
      </p>
    );
  }
  if (o.accepted && sent.clientOrderKey.startsWith('spot-cond:') && o.order?.status !== 'canceled') {
    return (
      <p className="lt-note" data-testid="venue-ticket-outcome" data-outcome="exits-waiting">
        {s('Exits placed')}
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
