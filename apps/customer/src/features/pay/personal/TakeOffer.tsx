import type { P2pDelistReason } from '@intafaced/contracts/p2p-delist';
import { useReducer, useRef, useState, type ReactNode } from 'react';
import type { ApiResult } from '../../../shared/api';
import { uiCopy } from '../../../shared/ui-copy';
import { navigate } from '../../../app/location';
import { held, useResource } from '../../../shared/resource';
import { useJournalRestore } from '../../../shared/journal-restore';
import { useLifetime } from '../../../shared/lifetime';
import { keyOf } from '../../../shared/object-key';
import { useInterval } from '../../../shared/outside';
import { useSettledRead } from '../../../shared/settled-read';
import { ChooseField, Icon, Key, TextField } from '@intafaced/ui/app';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { num } from '../../../data';
import { DetailLines } from '../p2p-app/parts';
import { boardCopy } from '../p2p-board/board-copy';
import { fiatLimits } from '../p2p-board/parts';
import { PayDetails } from '../volt/parts';
import { formatDateTime } from '../portal/ui/format';
import { wasPlacedUnderHeldReference, type PersonalPayApi } from '../pay-api';
import type { Offer, TakeQuote, Trade } from '../schemas';
import { p2pDepth } from './p2p-depth-copy';
import { TraderName, useTraders } from './Trader';
import { P2PEligibilityPanel, StaySafe } from './Eligibility';
import { TakeSettlementNotice } from './Settlement';
import { StepUpConfirm } from '../../money';
import { ContractEscrowChoice, useContractEscrowChoice } from './ContractEscrow';
import { WalletProvider } from '../../protocol';
import { contractEscrowCopy as escrowCopy } from './contract-escrow-copy';
import type { StepUpBegin } from '../../account';
import {
  checkTake,
  exceedsAvailable,
  feePercent,
  isOwnOffer,
  offerMethodIds,
  placedNotice,
  takeFailureKind,
  takeRequest,
  takerRole,
  type TakeFailure,
  type TakeRequest,
} from './p2p-model';
import { localeTime } from '@intafaced/i18n/display';

type CopyT = ReturnType<typeof p2pDepth.useCopy>['t'];

function takeFailureText(t: CopyT, kind: TakeFailure, context: 'quote' | 'take'): string {
  switch (kind) {
    case 'unconfirmed':
      return t('failUnconfirmed');
    case 'notFound':
      return t('failNotFound');
    case 'termsChanged':
      return t('failTermsChanged');
    case 'quoteChanged':
      return t('failQuoteChanged');
    case 'quoteExpired':
      return t('failQuoteExpired');
    case 'orderCap':
      return t('failOrderCapPlain');
    case 'requirementNotMet':
      return t('failRequirementPlain');
    case 'pairLimit':
      return t('failPairLimitPlain');
    case 'verificationLimit':
      return t('failVerificationPlain');
    case 'limitsUnset':
      return t('failLimitsUnset');
    case 'methodRetired':
      return t('failMethodRetired');
    case 'nonInstantRefused':
      return t('failNonInstant');
    case 'floatingCashRefused':
      return t('failFloatingCash');
    case 'buyingPaused':
      return t('failBuyingPausedPlain');
    case 'shortBalance':
      return t('failShortBalancePlain');
    case 'ownOffer':
      return t('failOwnOffer');
    case 'unavailable':
      return t('failUnavailable');
    case 'blocked':
      return t('failBlocked');
    case 'methodRefused':
      return t('failMethodRefused');
    case 'tooSmall':
      return t('failTooSmall');
    case 'outOfBounds':
      return t('failOutOfBounds');
    case 'signIn':
      return t('failSignIn');
    case 'noRecord':
      return t('failNoRecord');
    case 'verify':
      return t('failVerify');
    case 'region':
      return t('failRegion');
    case 'contact':
      return t('failContact');
    case 'stepUp':
      return t('failStepUp');
    case 'stepUpExpired':
      return t('failStepUpExpired');
    case 'stepUpFailed':
      return t('failStepUpFailed');
    case 'stepUpUnchecked':
      return t('failStepUpUnchecked');
    case 'unchecked':
      return t('failUnchecked');
    case 'viewChanged':
      return t('failViewChanged');
    case 'noService':
      return t('failNoService');
    case 'generic':
      return context === 'quote' ? t('failQuote') : t('failGeneric');
  }
}

const RETIRED_COPY = {
  regulation: 'failMethodRetiredRegulation',
  provider_withdrawn: 'failMethodRetiredProviderWithdrawn',
  fraud_risk: 'failMethodRetiredFraudRisk',
  low_demand: 'failMethodRetiredLowDemand',
} as const satisfies Record<P2pDelistReason, string>;

function limitText(
  t: CopyT,
  kind: TakeFailure,
  failure: Extract<ApiResult<unknown>, { ok: false }>,
  limitTime: (iso: string) => string,
): string | null {
  if (failure.code === 'p2p.verification_limit_currency') return t('failVerificationCurrency');
  const limit = failure.p2pLimit;
  if (!limit) return null;
  const { cap, min, max, remaining, currency, until, reason, windowHours, available, shortBy } = limit;
  if (kind === 'shortBalance') {
    return available && shortBy ? t('failShortBalance', { available: num.exact(available), shortBy: num.exact(shortBy) }) : null;
  }
  if (kind === 'buyingPaused') {
    return cap && windowHours && until ? t('failBuyingPaused', { cap, hours: windowHours, time: limitTime(until) }) : null;
  }
  if (kind === 'methodRetired' && reason) return t(RETIRED_COPY[reason]);
  if (kind === 'orderCap' && cap) return t('failOrderCap', { cap });
  if (kind === 'requirementNotMet') return requirementText(t, limit);
  if (kind === 'pairLimit' && min && max && currency) {
    return t('failPairLimit', { min: num.exact(min), max: num.exact(max), currency });
  }
  if (kind !== 'verificationLimit' || !currency) return null;
  switch (failure.code) {
    case 'p2p.verification_daily_limit':
      return remaining && until ? t('failVerificationDaily', { remaining: num.exact(remaining), currency, time: limitTime(until) }) : null;
    case 'p2p.verification_lifetime_limit':
      return remaining ? t('failVerificationLifetime', { remaining: num.exact(remaining), currency }) : null;
    case 'p2p.verification_order_min':
      return min ? t('failVerificationMin', { min: num.exact(min), currency }) : null;
    case 'p2p.verification_order_max':
      return max ? t('failVerificationMax', { max: num.exact(max), currency }) : null;
  }
  return null;
}

const REQ_LEVEL = { none: 'reqLevelNone', basic: 'reqLevelBasic', full: 'reqLevelFull', institutional: 'reqLevelInstitutional' } as const;
const levelName = (t: CopyT, level: string) => (level in REQ_LEVEL ? t(REQ_LEVEL[level as keyof typeof REQ_LEVEL]) : level);

function requirementText(t: CopyT, limit: { check?: string; current?: string; required?: string }): string | null {
  const { check, current, required } = limit;
  if (!required) return null;
  switch (check) {
    case 'completed_orders':
      return current === undefined ? null : t('failReqOrders', { count: required, current });
    case 'completion_rate':
      return current === undefined ? t('failReqRateNone', { required }) : t('failReqRate', { required, current });
    case 'kyc_tier':
      return current === undefined
        ? t('failReqLevelNone', { required: levelName(t, required) })
        : t('failReqLevel', { required: levelName(t, required), current: levelName(t, current) });
  }
  return null;
}

export function TakeFailureNote({ failure, context }: { failure: Extract<ApiResult<unknown>, { ok: false }>; context: 'quote' | 'take' }) {
  const { t, requestedLocale } = p2pDepth.useCopy();
  const kind = takeFailureKind(failure);
  const limitTime = (iso: string) => formatDateTime(iso, requestedLocale)?.short ?? iso;
  const open = kind === 'orderCap' ? (failure.p2pLimit?.openTradeIds ?? []) : [];
  const capUntil = kind === 'orderCap' ? failure.p2pLimit?.until : null;
  return (
    <div
      className="lt-refusal"
      role={kind === 'unconfirmed' || kind === 'notFound' ? 'alert' : 'status'}
      data-testid="take-failure"
      data-kind={kind}
    >
      {kind === 'unconfirmed' || kind === 'notFound' ? <h3>{t('failUnconfirmedTitle')}</h3> : null}
      <p>{limitText(t, kind, failure, limitTime) ?? takeFailureText(t, kind, context)}</p>
      {capUntil ? <p>{t('failOrderCapUntil', { time: limitTime(capUntil) })}</p> : null}
      {open.length > 0 ? (
        <nav aria-label={t('failOrderCapOpen')}>
          <ul>
            {open.map((id) => (
              <li key={id}>
                <a className="lt-link" href={`/p2p/orders/${encodeURIComponent(id)}`} data-testid="take-open-order">
                  {t('failOrderCapOrder', { ref: id.slice(0, 8) })}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {kind === 'stepUp' ? (
        <a className="lt-link" href="/uc/safe">
          {t('failStepUpSetUp')}
        </a>
      ) : null}
      {kind === 'verify' ? (
        <a className="lt-link" href="/verification">
          {t('failVerifyLink')}
        </a>
      ) : null}
      {kind === 'verificationLimit' && failure.p2pLimit && failure.code !== 'p2p.verification_order_min' ? (
        <a className="lt-link" href="/verification">
          {t('failVerificationRaise')}
        </a>
      ) : null}
    </div>
  );
}

export function TakeQuoteDetails({
  offer,
  quote,
  inSheet = false,
}: {
  offer: Pick<Offer, 'side' | 'asset' | 'fiatCurrency'>;
  quote: TakeQuote;
  inSheet?: boolean;
}) {
  const Details = inSheet ? DetailLines : PayDetails;
  const { t } = p2pDepth.useCopy();
  const buying = takerRole(offer) === 'buyer';
  const fee = t('quoteFeeValue', { fee: num.exact(quote.fee), asset: offer.asset, percent: feePercent(quote.feeBps) });
  const price = `${num.exact(quote.price)} ${offer.fiatCurrency} / ${offer.asset}`;
  const quantity = `${num.exact(quote.amount)} ${offer.asset}`;
  const fiat = `${num.exact(quote.fiatAmount)} ${offer.fiatCurrency}`;
  const net = `${num.exact(quote.netAmount)} ${offer.asset}`;
  return (
    <div data-testid="take-quote">
      <Details
        values={
          buying
            ? [
                [t('quoteBuy'), quantity],
                [t('quotePay'), fiat],
                [t('quotePrice'), price],
                [t('quoteFee'), fee],
                [t('quoteReceive'), net],
              ]
            : [
                [t('quoteSell'), quantity],
                [t('quoteReceiveFiat'), fiat],
                [t('quotePrice'), price],
                [t('quoteFeeSeller'), fee],
                [t('quoteBuyerReceives'), net],
              ]
        }
      />
    </div>
  );
}

export function TakeAvailable({ state, asset }: { state: ApiResult<string> | 'loading' | null; asset: string }) {
  const { t } = p2pDepth.useCopy();
  if (state === null || state === 'loading') return null;
  return (
    <p className="lt-hint" data-testid="take-available">
      {state.ok ? t('takeAvailable', { amount: num.exact(state.data), asset }) : t('takeAvailableOff')}
    </p>
  );
}

export function TakeReviewDetails({
  offer,
  quote,
  methodLabel,
  counterparty,
}: {
  offer: Pick<Offer, 'side' | 'asset' | 'fiatCurrency'>;
  quote: TakeQuote;
  methodLabel: string;
  counterparty: ReactNode;
}) {
  const { t } = p2pDepth.useCopy();
  const buying = takerRole(offer) === 'buyer';
  return (
    <>
      <PayDetails
        values={[
          [t(buying ? 'takeSellerLabel' : 'takeBuyerLabel'), counterparty],
          [t('takeMethod'), methodLabel],
        ]}
      />
      <TakeQuoteDetails offer={offer} quote={quote} />
    </>
  );
}

const FIAT_TEXT = /^\d{1,18}(\.\d{1,18})?$/;

const clock = (at: Date) => localeTime(at, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function QuoteCountdown({
  endsAt,
  renewing,
  onRenew,
  now = () => Date.now(),
  children,
}: {
  endsAt: string;
  renewing: boolean;
  onRenew: () => void;
  now?: () => number;
  children: (ended: boolean) => ReactNode;
}) {
  const { t } = p2pDepth.useCopy();
  const end = new Date(endsAt);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useInterval(tick, 1000);
  const left = Math.max(0, end.getTime() - now());
  const ended = left <= 0;
  const seconds = Math.ceil(left / 1000);
  return (
    <>
      <div role="timer" aria-live="off" data-testid="take-quote-countdown" data-ended={ended}>
        {ended ? (
          <p role="status">
            {t('quoteEnded', { time: clock(end) })}{' '}
            <Button type="button" tone="secondary" disabled={renewing} onClick={onRenew} data-testid="take-quote-renew">
              {renewing ? t('quoteLocking') : t('quoteRenew')}
            </Button>
          </p>
        ) : (
          <p className="lt-hint">
            {t('quoteHeld', { left: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, time: clock(end) })}
          </p>
        )}
      </div>
      {children(ended)}
    </>
  );
}

type TakeProps = {
  offer: Offer;
  pay: PersonalPayApi;
  userId: string | null;
  lines?: (payment: ReactNode, escrow: ReactNode) => [string, ReactNode][];
  more?: ReactNode;
};

export function TakeOfferPanel(props: TakeProps) {
  return (
    <WalletProvider>
      <TakeOfferForm {...props} />
    </WalletProvider>
  );
}

function TakeOfferForm({ offer, pay, userId, lines, more }: TakeProps) {
  const { t, languageFor, directionFor, requestedLocale } = p2pDepth.useCopy();
  const board = boardCopy.useCopy();
  const own = isOwnOffer(offer, userId);
  const methods = offerMethodIds(offer);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState(methods.length === 1 ? methods[0]! : '');
  const [escrowOpen, setEscrowOpen] = useState(false);
  const [fiat, setFiat] = useState('');
  const [typing, setTyping] = useState(false);
  const [locking, setLocking] = useState(false);
  const [lockFailure, setLockFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const check = checkTake(offer, amount);
  const journalKey = `${userId}:take:${offer.id.toLowerCase()}`;
  const selling = takerRole(offer) === 'seller';
  const wantsBalance = selling && !own && Boolean(userId);
  const escrow = useContractEscrowChoice(pay, offer, !selling);
  const escrowChoice = escrow.choice;
  const needsWallet = escrow.kind === 'contract' && escrow.blocked === null && !escrow.address;
  const balance = useResource(
    (signal) => (wantsBalance ? pay.availableBalance(offer.asset, signal) : held<string>()),
    `pay:take-available:${keyOf(pay)}:${offer.asset}:${wantsBalance}`,
  );
  const available: ApiResult<string> | 'loading' | null = !wantsBalance
    ? null
    : balance.resource.status === 'loading'
      ? 'loading'
      : balance.resource.status === 'ready'
        ? { ok: true, data: balance.resource.data }
        : balance.resource.failure;
  const over =
    wantsBalance && !pay.guard.status(journalKey) && check.kind === 'ok' && available !== null && available !== 'loading' && available.ok
      ? exceedsAvailable(amount, available.data)
      : false;
  const request = over ? ({ ok: false, kind: 'aboveAvailable' } as const) : takeRequest(offer, amount, method);
  const labels = useResource((signal) => pay.methods(signal), 'pay:registered-methods');
  const methodLabel = (methodId: string) =>
    (labels.resource.status === 'ready' ? labels.resource.data.find((entry) => entry.methodId === methodId)?.label : undefined) ?? methodId;
  const traders = useTraders(pay, own ? [] : [offer.makerId]);
  const requestKey = request.ok ? `${request.request.offerId}|${request.request.amount}|${request.request.method}` : null;
  const reviewToken = useRef(0);
  const mounted = useLifetime(
    () => {
      reviewToken.current++;
    },
    `${keyOf(pay)}:${journalKey}`,
  );
  const [, notify] = useState(0);
  const [quoteRound, setQuoteRound] = useState(0);
  const [review, setReview] = useState<{ token: number; request: TakeRequest; quote: TakeQuote } | null>(null);
  const [busy, setBusy] = useState(false);
  const placing = useRef(false);
  const [confirmedUntil, setConfirmedUntil] = useState<string | null | 'loading'>(null);
  const placedQuotePrice = useRef<string | null>(null);
  const [outcome, setOutcome] = useState<ApiResult<Trade> | null>(null);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<ApiResult<Trade> | null>(null);
  const [placed, setPlaced] = useState<{ trade: Trade; why: 'earlier' | 'moved' | 'resent' } | null>(null);
  const locked = !own && Boolean(userId) && Boolean(pay.guard.status(journalKey));

  useJournalRestore(userId && !own ? pay.guard : null, journalKey);

  const shown = useSettledRead(
    own || !request.ok || requestKey === null ? null : `${keyOf(pay)}|${quoteRound}|${requestKey}`,
    350,
    (signal) => (request.ok ? pay.quoteTake(offer, request.request, signal) : held<TakeQuote>()),
  );

  const conversionMethod = method || methods[0] || '';
  const converted = useSettledRead(
    own || !FIAT_TEXT.test(fiat.trim()) || !conversionMethod ? null : `${keyOf(pay)}|${conversionMethod}|${fiat}`,
    350,
    async (signal) => {
      const result = await pay.coinForFiat(offer, { fiatAmount: fiat.trim(), method: conversionMethod }, signal);
      if (!signal.aborted && result.ok) setAmount(result.data);
      return result;
    },
  );

  if (own)
    return (
      <section aria-label={t('takeOwnTitle')} lang={languageFor('takeOwnTitle')} dir={directionFor('takeOwnTitle')} data-testid="take-own">
        <h3>{t('takeOwnTitle')}</h3>
        <p className="lt-hint">{t('takeOwnBody')}</p>
      </section>
    );

  const problem =
    check.kind === 'empty'
      ? t('takeNeedAmount')
      : check.kind === 'invalid'
        ? t('takeInvalid')
        : check.kind === 'belowMin'
          ? t('takeBelowMin')
          : check.kind === 'aboveMax'
            ? t('takeAboveMax')
            : check.kind === 'aboveRemaining'
              ? t('takeAboveRemaining')
              : over
                ? t('takeAboveAvailable')
                : null;
  const ready = shown !== null && shown !== 'loading' && shown.ok ? shown.data : null;
  const heldReference = locked ? pay.guard.reference(journalKey) : null;

  const goToOrder = (trade: Trade) => navigate(`/uc/order?tradeId=${encodeURIComponent(trade.id)}`);
  const closeReview = () => {
    reviewToken.current++;
    setReview(null);
    setOutcome(null);
    setLockFailure(null);
  };
  async function lockAndReview(asked: TakeRequest) {
    if (locking || busy) return;
    setLocking(true);
    setLockFailure(null);
    const held = await pay.lockQuote(offer, asked);
    if (!mounted.current) return;
    setLocking(false);
    if (!held.ok) {
      setLockFailure(held);
      return;
    }
    setOutcome(null);
    const token = ++reviewToken.current;
    setReview({ token, request: asked, quote: held.data });
    await readStepUpWindow(token);
  }
  async function readStepUpWindow(token: number) {
    setConfirmedUntil('loading');
    const covered = await pay.takeStepUpWindow(AbortSignal.timeout(10_000));
    if (mounted.current && reviewToken.current === token) setConfirmedUntil(covered.ok ? covered.data.confirmedUntil : null);
  }
  const stepUpRequest = (reviewed: { request: TakeRequest; quote: TakeQuote }): StepUpBegin => ({
    scope: 'p2p.step_up.trades.take',
    purpose: 'trades.take',
    target: reviewed.request.offerId,
    amount: reviewed.request.amount,
    fields: {
      offerId: reviewed.request.offerId,
      amount: reviewed.request.amount,
      method: reviewed.request.method,
      ...(reviewed.quote.quoteId ? { quoteId: reviewed.quote.quoteId } : {}),
    },
  });
  async function confirm(stepUpApprovalId?: string) {
    if (busy || placing.current || !review || !userId) return;
    placing.current = true;
    const { token } = review;
    setBusy(true);
    setOutcome(null);
    const earlier = pay.guard.reference(journalKey)?.toLowerCase() ?? null;
    let result: Awaited<ReturnType<typeof pay.takeOffer>>;
    try {
      result = await pay.takeOffer(offer, review.request, {
        quote: review.quote,
        current: () => mounted.current && reviewToken.current === token,
        ...(stepUpApprovalId ? { stepUpApprovalId } : {}),
        ...(escrowChoice.kind === 'contract' ? { contractEscrow: { buyerWallet: escrowChoice.buyerWallet } } : {}),
      });
    } catch (err) {
      if (mounted.current) setBusy(false);
      throw err;
    } finally {
      placing.current = false;
    }
    if (!mounted.current) return;
    if (result.ok) {
      const why = placedNotice({
        heldReference: earlier,
        trade: result.data,
        quote: review.quote,
        placedNow: wasPlacedUnderHeldReference(result.data),
      });
      if (!why) {
        goToOrder(result.data);
        return;
      }
      placedQuotePrice.current = review.quote.price;
      closeReview();
      setPlaced({ trade: result.data, why });
      return;
    }
    setBusy(false);
    const refusedKind = takeFailureKind(result);
    if (refusedKind === 'stepUp' || refusedKind === 'stepUpExpired' || refusedKind === 'stepUpFailed') setConfirmedUntil(null);
    else if (stepUpApprovalId && refusedKind !== 'unconfirmed') void readStepUpWindow(token);
    if (result.reason === 'aborted') {
      notify((value) => value + 1);
      return;
    }
    if (refusedKind === 'unconfirmed') {
      closeReview();
      setOutcome(result);
      notify((value) => value + 1);
      return;
    }
    setOutcome(result);
    notify((value) => value + 1);
  }
  async function checkEarlier() {
    if (checking) return;
    setChecking(true);
    setChecked(null);
    const known = pay.guard.knownProof(journalKey);
    if (known) {
      const cleared = await pay.guard.cleanupKnown(journalKey, () => mounted.current, known);
      if (!mounted.current) return;
      setChecking(false);
      if (!cleared) setChecked({ ok: false, reason: 'not_supported', message: '', code: 'pay.recovery_journal_unavailable' });
      notify((value) => value + 1);
      return;
    }
    const result = await pay.reconcileTake(offer, () => mounted.current);
    if (!mounted.current) return;
    setChecking(false);
    if (result.ok) {
      setPlaced({ trade: result.data, why: 'earlier' });
      return;
    }
    setChecked(result);
    notify((value) => value + 1);
  }

  if (placed)
    return (
      <section aria-label={t('takeTitle')} lang={languageFor('takeFound')} dir={directionFor('takeFound')} data-testid="take-placed">
        <h3>{t('takeTitle')}</h3>
        <div data-testid="failure" className="lt-refusal" role="status" data-why={placed.why}>
          <p>
            {placed.why === 'earlier'
              ? t('takeFound')
              : placed.why === 'resent'
                ? t('takeResent')
                : t('takePriceMoved', {
                    price: num.exact(placed.trade.price),
                    fiat: offer.fiatCurrency,
                    asset: offer.asset,
                    total: num.exact(placed.trade.fiatAmount),
                    reviewed: num.exact(placedQuotePrice.current ?? placed.trade.price),
                  })}
          </p>
          <Button tone="primary" onClick={() => goToOrder(placed.trade)} data-testid="take-open-order">
            {t('takeOpenOrder')}
          </Button>
        </div>
      </section>
    );

  const coveredUntil =
    confirmedUntil !== null && confirmedUntil !== 'loading' && Date.parse(confirmedUntil) - Date.now() > 20_000 ? confirmedUntil : null;

  const limits = fiatLimits(offer);
  const entryNote = [
    converted === 'loading'
      ? t('takeFiatConverting', { asset: offer.asset })
      : ready
        ? board.t(selling ? 'youSell' : 'youGet', { amount: num.coin(selling ? ready.amount : ready.netAmount), asset: offer.asset })
        : null,
    limits ? board.t('orderLimits', { min: num.exact(limits.min), max: num.exact(limits.max) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const paymentCell = (
    <span className="app-p2p-choose">
      <ChooseField
        label={<span className="app-sr">{t('takeMethod')}</span>}
        value={method}
        onChange={(value) => {
          setMethod(value);
          setLockFailure(null);
        }}
        options={[
          ...(methods.length === 1 ? [] : [{ value: '', label: methods.length ? board.t('choose') : t('takeNoMethods') }]),
          ...methods.map((id) => ({ value: id, label: board.t('outside', { method: methodLabel(id) }) })),
        ]}
      />
      <Icon name="chevdown" small />
    </span>
  );
  const escrowName = escrow.kind === 'contract' ? 'contractEscrow' : escrow.ledgerOff ? 'noEscrow' : 'ledgerEscrow';
  const escrowCell = (
    <span className="app-p2p-choose">
      <Key variant="quiet" aria-expanded={escrowOpen} onClick={() => setEscrowOpen(!escrowOpen)} data-testid="take-escrow-open">
        {board.t(escrowName)}
        <Icon name="chevdown" small />
      </Key>
    </span>
  );

  return (
    <section aria-label={t('takeTitle')} lang={languageFor('takeTitle')} dir={directionFor('takeTitle')} data-testid="take-offer">
      {locked ? (
        <section role="alert" className="app-p2p-take" aria-label={t('takeUnresolvedTitle')} data-testid="take-unresolved">
          <h3 className="app-head">{t('takeUnresolvedTitle')}</h3>
          <p className="app-label app-t2">{t('takeUnresolvedBody')}</p>
          {heldReference ? <DetailLines values={[[t('takeReference'), <span lang="zxx">{heldReference}</span>]]} /> : null}
          {outcome && !outcome.ok && !review ? <TakeFailureNote failure={outcome} context="take" /> : null}
          {checked && !checked.ok ? <TakeFailureNote failure={checked} context="take" /> : null}
          <Key variant="line" disabled={checking} onClick={() => void checkEarlier()} data-testid="take-check">
            {checking ? t('takeChecking') : t('takeCheck')}
          </Key>
        </section>
      ) : null}
      <P2PEligibilityPanel pay={pay} userId={userId} compact />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (needsWallet) setEscrowOpen(true);
          else if (ready && request.ok && !busy) void lockAndReview(request.request);
        }}
        className="app-p2p-take"
        noValidate
      >
        <div className="app-entry app-tradeentry">
          <div className="app-entry__amount app-num">
            <TextField
              label={<span className="app-sr">{t('takeFiatAmount', { fiat: offer.fiatCurrency })}</span>}
              data-size={fiat.length > 10 ? 'title' : fiat.length > 6 ? 'hero' : undefined}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              placeholder="0"
              value={typing || !FIAT_TEXT.test(fiat) ? fiat : num.exact(fiat)}
              onFocus={() => setTyping(true)}
              onBlur={() => setTyping(false)}
              onChange={(event) => {
                setFiat(event.target.value);
                setAmount('');
                setLockFailure(null);
              }}
              data-testid="take-fiat-amount"
            />
            <span className="app-entry__cur">{offer.fiatCurrency}</span>
          </div>
          <span className="app-entry__note" aria-live="polite">
            {entryNote}
          </span>
          {problem && check.kind !== 'empty' ? (
            <span className="app-entry__note app-entry__warn" role="status">
              {problem}
            </span>
          ) : null}
          {wantsBalance ? <TakeAvailable state={available} asset={offer.asset} /> : null}
        </div>
        {converted && converted !== 'loading' && !converted.ok ? <TakeFailureNote failure={converted} context="quote" /> : null}
        <div aria-live="polite" data-testid="take-quote-area">
          {ready ? (
            <div className="app-heldrow app-label app-t2">
              <span>{board.t('quoteHolds')}</span>
              <span>{board.t('quoteFee', { fee: num.exact(ready.fee), asset: offer.asset, percent: feePercent(ready.feeBps) })}</span>
            </div>
          ) : shown === 'loading' ? (
            <p className="app-label app-t2">{t('takeQuoteLoading')}</p>
          ) : shown && !shown.ok ? (
            <>
              <TakeFailureNote failure={shown} context="quote" />
              <Key variant="line" onClick={() => setQuoteRound((value) => value + 1)}>
                {t('takeQuoteRetry')}
              </Key>
            </>
          ) : null}
        </div>
        {lockFailure && !review ? <TakeFailureNote failure={lockFailure} context="quote" /> : null}
        <DetailLines
          values={
            lines
              ? lines(paymentCell, escrowCell)
              : [
                  [board.t('payment'), paymentCell],
                  [board.t('escrow'), escrowCell],
                ]
          }
        />
        <TakeSettlementNotice offer={offer} method={method} />
        {escrowOpen ? <ContractEscrowChoice state={escrow} /> : null}
        <div className="app-p2p-more">
          {ready ? (
            <details>
              <summary className="app-link">{board.t('quoteDetails')}</summary>
              <TakeQuoteDetails offer={offer} quote={ready} inSheet />
              <p className="app-label app-t2">{t('takeQuoteNote')}</p>
            </details>
          ) : null}
          <details>
            <summary className="app-link">{board.t('amountInCoin', { asset: offer.asset })}</summary>
            <TextField
              label={t('takeAmount', { asset: offer.asset })}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setFiat('');
                setLockFailure(null);
              }}
              aria-invalid={problem !== null && check.kind !== 'empty'}
              hint={t('takeLimits', { min: num.exact(offer.minAmount), max: num.exact(offer.maxAmount), asset: offer.asset })}
            />
          </details>
          <StaySafe />
          {more}
        </div>
        <div className="app-p2p-foot">
          <p className="app-sheet__footnote">{board.t(escrow.kind === 'contract' ? 'lockContract' : selling ? 'lockYou' : 'lockSeller')}</p>
          <Key
            variant="lime"
            wide="money-last-step"
            type="submit"
            disabled={busy || locking || (ready === null && !needsWallet)}
            data-testid="take-review"
          >
            {locking
              ? t('quoteLocking')
              : needsWallet
                ? board.t('connectWallet')
                : ready
                  ? board.t(selling ? 'keySell' : 'keyBuy', { amount: num.coin(ready.amount), asset: offer.asset })
                  : t('takeReview')}
          </Key>
        </div>
      </form>
      {review ? (
        <Dialog
          closeLabel={uiCopy.t('closeDialog')}
          title={t('takeReviewTitle')}
          onClose={() => {
            if (!busy) closeReview();
          }}
        >
          <div className="lt-stack" data-testid="take-review-dialog">
            <p className="lt-hint">
              {t(takerRole(offer) === 'buyer' ? 'takeLeadBuy' : 'takeLeadSell', {
                amount: num.exact(review.quote.amount),
                asset: offer.asset,
              })}
            </p>
            <p className="lt-hint" data-testid="take-review-escrow">
              {escrowCopy.t('escrowType')}:{' '}
              {escrowChoice.kind === 'contract'
                ? `${escrowCopy.t('escrowContract')} · ${escrowCopy.t('escrowWallet', { address: escrowChoice.buyerWallet })}`
                : escrowCopy.t('escrowLedger')}
            </p>
            <TakeReviewDetails
              offer={offer}
              quote={review.quote}
              methodLabel={methodLabel(review.request.method)}
              counterparty={<TraderName record={traders[offer.makerId.toLowerCase()] ?? null} />}
            />
            <QuoteCountdown
              endsAt={review.quote.reservationExpiresAt}
              renewing={locking}
              onRenew={() => void lockAndReview(review.request)}
            >
              {(ended) => (
                <>
                  {outcome && !outcome.ok ? <TakeFailureNote failure={outcome} context="take" /> : null}
                  {lockFailure ? <TakeFailureNote failure={lockFailure} context="quote" /> : null}
                  {coveredUntil ? (
                    <p className="lt-hint" data-testid="take-step-up-covered">
                      {t('takeStepUpConfirmed', { time: formatDateTime(coveredUntil, requestedLocale)?.short ?? coveredUntil })}
                    </p>
                  ) : confirmedUntil === null ? (
                    <>
                      {busy ? <p className="lt-hint">{t('takePlacing')}</p> : null}
                      <StepUpConfirm
                        request={() => stepUpRequest(review)}
                        words={{
                          why: t('takeStepUpWhy'),
                          code: t('takeStepUpCode'),
                          codeHint: t('takeStepUpCodeHint'),
                          codeShort: t('takeStepUpCodeShort'),
                          noFactor: t('takeStepUpNoFactor'),
                          sendWithout: t('takeStepUpSendWithout'),
                        }}
                        disabled={busy || ended}
                        onApproved={(approval) => void confirm(approval ?? undefined)}
                      />
                    </>
                  ) : null}
                  <div className="lt-actions">
                    <Button tone="quiet" disabled={busy} onClick={closeReview}>
                      {t('takeBack')}
                    </Button>
                    {coveredUntil ? (
                      <Button tone="primary" disabled={busy || ended} onClick={() => void confirm()} data-testid="take-confirm">
                        {busy ? t('takePlacing') : t('takeConfirm')}
                      </Button>
                    ) : null}
                  </div>
                </>
              )}
            </QuoteCountdown>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
