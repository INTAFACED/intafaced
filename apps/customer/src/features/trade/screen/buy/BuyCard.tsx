import { useId, useMemo, useRef, useState } from 'react';
import type { PickerItem } from './AssetPicker';
import { recheckCancel } from './cancel-recheck';
import { buyCopy, coinName } from './copy';
import {
  defaultPoller,
  num,
  refusalCopy,
  useFormMarkets,
  useMarketCatalogue,
  useMarketTicker,
  usePortfolio,
  useTickers,
  useVenueTickers,
  venueSpotMarkets,
  type MarketRow,
} from '../../../../data';
import { createTradeApi, type TradeApi } from '../../trade-api';
import { useSession } from '../../../session';
import { useMounted, useNow } from '../../../../shared/outside';
import { useRefreshPrivate } from '../desk/data';
import type { KitStateProps } from '../kit-parts';
import { useOwnFigures } from '../own-figures';
import { SheetFrame, signInHref } from '../sheet-parts';
import { BuyReceiptSheet, BuyTicket, SheetStateFrame, VenueSpotSheet, type ReviewState } from './BuyTicket';
import { useTradeAccess } from '../markets/TradeAccess';
import {
  buildDraft,
  checkOrder,
  computeMax,
  fetchFills,
  newClientOrderId,
  placeOrder,
  previewOrder,
  useEstimate,
  usePendingNote,
  type OrderRequest,
} from './order-flow';
import {
  coinOptions,
  dollarsForBase,
  isPayAsset,
  marketFor,
  payOptions,
  planOrder,
  smallestOrder,
  type CoinOption,
  type PlanProblem,
  type Unit,
} from './order-plan';
import { useAvailable, useMarketLimits } from './quote-flow';
import { receiptFrom, type Receipt } from './receipt';
import { dec, fractionDigits } from './trade-math';

export interface BuyCardProps {
  initialAsset?: string | null;
  initialSide?: 'buy' | 'sell';
  compact?: boolean;
  lockAsset?: boolean;
  onAssetChange?: (base: string) => void;
  onSideChange?: (side: 'buy' | 'sell') => void;
  look?: 'lit' | 'app';
  lead?: string | null;
}

const PRICE_STALE_AFTER_MS = 30_000;
const VENUE_PRICE_STALE_AFTER_MS = 75_000;

export const ACTIVITY_HREF = '/money/activity?tab=trades';
export const ORDERS_HREF = '/money/activity?tab=orders';

export function BuyCard({
  initialAsset,
  initialSide = 'buy',
  compact = false,
  lockAsset = false,
  onAssetChange,
  onSideChange,
  lead = null,
}: BuyCardProps) {
  const { t } = buyCopy.useCopy();
  const { markets, venue } = useFormMarkets();
  const catalogue = useMarketCatalogue();
  usePortfolio();
  const [base, setBase] = useState<string | null>(initialAsset ?? null);
  const [side, setSide] = useState<'buy' | 'sell'>(initialSide);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const coins = useMemo(() => (markets.status === 'ready' ? coinOptions(markets.data) : []), [markets]);
  const coin = (base === null ? coins[0] : coins.find((option) => option.base === base)) ?? null;

  const pickCoin = (next: string) => {
    setBase(next);
    onAssetChange?.(next);
  };

  const frame = (children: React.ReactNode) => (
    <SheetFrame
      testId="buy-card"
      label={t('Buy or sell')}
      marks={{ 'data-compact': compact ? 'true' : undefined, 'data-focus-sheet': 'v2-solid' }}
    >
      {children}
    </SheetFrame>
  );
  const state = (props: KitStateProps) => <SheetStateFrame head={t('Trade')} {...props} />;

  if (markets.status === 'loading')
    return frame(state({ kind: 'loading', testId: 'buy-card__skeleton', rows: 4, label: t('Buy or sell') }));
  if (markets.status === 'error')
    return frame(state({ kind: 'error', title: t('Couldn’t load coins'), onRetry: markets.retry, retryLabel: t('Retry') }));
  if (markets.status === 'refused') {
    const copy = refusalCopy(markets.code);
    return frame(state({ kind: 'refused', title: copy.title, body: copy.body, code: copy.reference, action: copy.action }));
  }
  const venueSpot = venueSpotMarkets(catalogue).filter((market) => base === null || market.base === base);
  if (!coin && venueSpot.length > 0) return frame(<VenueSpotSheet markets={venueSpot} side={side} asset={base} />);
  if (!coin && catalogue.source === 'venue' && catalogue.markets.status === 'loading')
    return frame(state({ kind: 'loading', testId: 'buy-card__skeleton', rows: 4, label: t('Buy or sell') }));
  if (!coin && catalogue.source === 'venue' && catalogue.markets.status === 'error')
    return frame(state({ kind: 'error', title: t('Couldn’t load coins'), onRetry: catalogue.markets.retry, retryLabel: t('Retry') }));
  const open = coins.find((option) => option.base === lead) ?? coins[0];
  if (!coin && base !== null && venue && open)
    return frame(
      state({
        kind: 'empty',
        title: t('Not open here', { coin: base }),
        body: t('Not open here body'),
        action: {
          label: side === 'sell' ? t('Sell first open', { coin: open.base }) : t('Buy first open', { coin: open.base }),
          onClick: () => pickCoin(open.base),
        },
      }),
    );
  if (!coin && base !== null)
    return frame(
      state({ kind: 'empty', title: t('No coin matches', { query: base }), action: { label: t('Go to Markets'), href: '/trade' } }),
    );
  if (!coin)
    return frame(
      state({ kind: 'empty', title: t('No coins title'), body: t('No coins body'), action: { label: t('Go to Markets'), href: '/trade' } }),
    );

  if (receipt) return frame(<BuyReceiptSheet receipt={receipt} coin={coin} onDone={() => setReceipt(null)} />);

  const form: BuyFormProps = {
    coin,
    coins,
    side,
    onSide: (next) => {
      setSide(next);
      onSideChange?.(next);
    },
    lockAsset,
    onPickCoin: pickCoin,
    onReceipt: setReceipt,
  };
  return frame(<BuyTicket key={`${coin.base}:${side}`} {...form} />);
}

export type BuyFormProps = {
  coin: CoinOption;
  coins: CoinOption[];
  side: 'buy' | 'sell';
  onSide: (side: 'buy' | 'sell') => void;
  lockAsset: boolean;
  onPickCoin: (base: string) => void;
  onReceipt: (receipt: Receipt) => void;
};

export function useBuyForm({ coin, coins, side, onSide, lockAsset, onPickCoin, onReceipt }: BuyFormProps) {
  const copy = buyCopy.useCopy();
  const { t } = copy;
  const { session, api, userId } = useSession();
  const tradeApi: TradeApi = useMemo(() => createTradeApi(api), [api]);
  const [payer, setPayer] = useState<string | null>(null);
  const market = marketFor(coin, payer) as MarketRow;
  const payChoices = payOptions(coin);
  const quote = market.quote;
  const buying = side === 'buy';

  const [unit, setUnit] = useState<Unit>('quote');
  const [amount, setAmount] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<'review' | 'place' | 'max' | 'check' | null>(null);
  const [problem, setProblem] = useState<{
    title: string;
    body?: string;
    action?: { label: string; href: string };
    code?: string | null;
  } | null>(null);
  const [checked, setChecked] = useState<string | null>(null);
  const [uncertainId, setUncertainId] = useState<string | null>(null);
  const mounted = useMounted(true);
  const sending = useRef(false);

  const ticker = useMarketTicker(market);
  const limits = useMarketLimits();
  const spendAsset = buying ? quote : market.base;
  const available = useAvailable(spendAsset);
  const { hidden, own } = useOwnFigures();
  const amountId = useId();
  const note = usePendingNote(userId);
  const refreshPrivate = useRefreshPrivate();
  const clock = useNow(5_000);

  const price = useMemo(() => {
    if (ticker.status !== 'ready') return null;
    return (buying ? ticker.data.ask : ticker.data.bid) ?? ticker.data.last;
  }, [ticker, buying]);
  const bid = ticker.status === 'ready' ? ticker.data.bid : null;
  const ask = ticker.status === 'ready' ? ticker.data.ask : null;
  const limitRow = limits.status === 'ready' ? limits.data[market.symbol] : undefined;
  const lotPlaces = fractionDigits(market.lotSize) ?? 8;
  const precision = unit === 'quote' ? 2 : lotPlaces;

  const plan = useMemo(
    () =>
      planOrder({
        unit,
        amount,
        price,
        lot: market.lotSize,
        minAmount: limitRow?.minAmount ?? market.minAmount,
        minCost: limitRow?.minCost ?? null,
        baseAsset: market.base,
        quoteAsset: quote,
      }),
    [unit, amount, price, market, limitRow, quote],
  );

  const uncleared = useTradeAccess()?.kind === 'verify';
  const insufficient = useMemo(() => {
    if (uncleared || available.state !== 'ready' || !plan.ok) return false;
    const have = dec(available.value);
    if (have === null) return false;
    const needs = buying ? dec(plan.notional) : plan.baseScaled;
    return needs !== null && needs > have;
  }, [uncleared, available, plan, buying]);
  const insufficientText = useMemo(() => {
    if (!insufficient) return null;
    const words = refusalCopy('ledger.insufficient_funds', {
      asset: spendAsset,
      available: own(num.coin(available.value)),
    });
    return `${words.title}. ${words.body}`;
  }, [insufficient, spendAsset, available.value, own]);

  const request: OrderRequest | null =
    plan.ok && !insufficient && !uncleared && session && note.state === 'none' ? { symbol: market.symbol, side, base: plan.base } : null;
  const asked = useEstimate(tradeApi, request, {
    asset: spendAsset,
    available: available.value === null ? undefined : own(num.coin(available.value)),
  });
  const estimate: typeof asked =
    uncleared && plan.ok ? { state: 'refused', copy: refusalCopy('tier.insufficient'), code: 'tier.insufficient' } : asked;

  const reset = () => {
    setProblem(null);
    setChecked(null);
  };

  const planText = (issue: PlanProblem): string | null => {
    switch (issue.kind) {
      case 'tooSmall':
        return isPayAsset(issue.asset)
          ? t('Minimum is about {min}.', { min: `${num.exact(issue.min)} ${issue.asset}` })
          : t('Minimum is {min} {asset}.', { min: issue.min, asset: issue.asset });
      case 'notOnLot':
        return t('Use steps of {step} {asset}.', { step: issue.step, asset: market.base });
      default:
        return null;
    }
  };
  const planError = !plan.ok ? planText(plan.problem) : null;
  const inlineError = insufficientText ?? planError;

  async function onMax() {
    if (busy) return;
    reset();
    setBusy('max');
    const result = await computeMax(tradeApi, {
      symbol: market.symbol,
      side,
      available: available.value,
      price,
      lot: market.lotSize,
      spendAsset,
      smallest: smallestOrder({
        lot: market.lotSize,
        minAmount: limitRow?.minAmount ?? market.minAmount,
        minCost: limitRow?.minCost ?? null,
        price,
      }),
    });
    if (!mounted.current) return;
    setBusy(null);
    if (result.kind === 'ok') {
      if (unit === 'base') setAmount(result.base);
      else {
        setAmount(dollarsForBase(result.base, price, market.lotSize) ?? '');
      }
    } else if (result.kind === 'refused') setProblem({ title: result.copy.title, body: result.copy.body, action: result.copy.action });
    else setProblem({ title: t('Couldn’t work out Max') });
  }

  async function onReview() {
    if (!plan.ok || busy || !session) return;
    reset();
    setBusy('review');
    const draft = buildDraft({ symbol: market.symbol, side, base: plan.base }, newClientOrderId());
    const outcome = await previewOrder(tradeApi, draft, {
      asset: spendAsset,
      available: available.value === null ? undefined : own(num.coin(available.value)),
    });
    if (!mounted.current) return;
    setBusy(null);
    if (outcome.kind === 'ok') {
      setReviewMessage(null);
      setReview({ draft, preview: outcome.preview, price, bid, ask, changed: false });
    } else if (outcome.kind === 'refused')
      setProblem({ title: outcome.copy.title, body: outcome.copy.body, action: outcome.copy.action, code: outcome.code });
    else setProblem({ title: t('Couldn’t check this order') });
  }

  async function onConfirm() {
    if (!review || busy === 'place' || sending.current) return;
    sending.current = true;
    try {
      await confirmReviewed(review);
    } finally {
      sending.current = false;
    }
  }

  async function confirmReviewed(review: ReviewState) {
    setBusy('place');
    setReviewMessage(null);
    const outcome = await placeOrder(tradeApi, userId, review.draft, review.preview, { asset: spendAsset }, () => mounted.current);
    if (!mounted.current && outcome.kind !== 'placed') return;
    if (outcome.kind !== 'placed') setBusy(null);
    switch (outcome.kind) {
      case 'placed': {
        const fills = await fetchFills(tradeApi, outcome.order);
        setBusy(null);
        setReview(null);
        if (userId) defaultPoller().refresh(`balance:${userId}`);
        refreshPrivate();
        onReceipt(receiptFrom(outcome.order, fills));
        return;
      }
      case 'changed':
        setReview({ ...review, preview: outcome.preview, price, bid, ask, changed: true });
        return;
      case 'refused':
        setReview(null);
        setProblem({ title: outcome.copy.title, body: outcome.copy.body, action: outcome.copy.action, code: outcome.code });
        return;
      case 'uncertain':
        setReview(null);
        setUncertainId(outcome.clientOrderId);
        return;
      case 'blocked':
        setReviewMessage(blockedText(outcome.reason));
        return;
    }
  }

  const blockedText = (reason: string) =>
    reason === 'otherTab'
      ? t('Other tab')
      : reason === 'signedOut'
        ? t('Sign in again')
        : reason === 'pending'
          ? t('Earlier order body')
          : t('No safe storage');

  async function onCheckCancel() {
    if (note.state !== 'pending' || busy) return;
    setBusy('check');
    setChecked(null);
    const outcome = await recheckCancel(tradeApi, userId, note.pending);
    if (!mounted.current) return;
    setBusy(null);
    if (outcome.kind === 'unknown') setChecked(t('Cancel not confirmed'));
    else if (outcome.kind === 'checking') setChecked(t('Still being checked'));
    else {
      refreshPrivate();
      setChecked(outcome.kind === 'open' ? t('Still open') : t('Order cancelled'));
    }
  }

  async function onCheck() {
    if (note.state !== 'pending' || busy) return;
    setBusy('check');
    setChecked(null);
    const outcome = await checkOrder(tradeApi, userId, note.pending);
    if (!mounted.current) return;
    setBusy(null);
    if (outcome.kind === 'found') {
      if (outcome.order.recoveryRequired) setChecked(t('Order found', { status: outcome.order.status }));
      else {
        const fills = await fetchFills(tradeApi, outcome.order);
        if (userId) defaultPoller().refresh(`balance:${userId}`);
        onReceipt(receiptFrom(outcome.order, fills));
      }
    } else setChecked(outcome.kind === 'notFound' ? t('Order not found') : t('Couldn’t check the order'));
  }

  const coinLabel = coinName(coin.base, copy);
  const pickerItems: PickerItem[] = coins.map((option) => {
    const optionMarket = marketFor(option);
    return {
      asset: option.base,
      name: coinName(option.base, copy),
      detail: optionMarket ? <PickerPrice market={optionMarket} /> : null,
    };
  });

  const signedOut = !session;
  const waitingForPrice = plan.ok === false && plan.problem.kind === 'noPrice';
  const priceStale = ticker.status === 'ready' && clock - ticker.asOf > (market.venue ? VENUE_PRICE_STALE_AFTER_MS : PRICE_STALE_AFTER_MS);
  const ready =
    plan.ok &&
    !priceStale &&
    !insufficient &&
    !signedOut &&
    note.state === 'none' &&
    available.state === 'ready' &&
    limits.status !== 'loading' &&
    estimate.state !== 'refused' &&
    busy === null;
  const loginHref = signInHref(`/trade/buy?asset=${encodeURIComponent(market.base)}${side === 'sell' ? '&side=sell' : ''}`);
  const approx = !plan.ok
    ? '—'
    : unit === 'quote'
      ? t('About {value}', { value: `${num.coin(plan.base)} ${market.base}` })
      : plan.notional !== null
        ? t('About {value}', { value: `${num.coin(plan.notional)} ${market.quote}` })
        : '—';
  const priceLine = price === null ? '—' : num.priceUsd(price);

  const freshness = ticker.status === 'refused' ? 'refused' : ticker.status !== 'ready' ? 'unknown' : priceStale ? 'stale' : 'live';
  const freshnessReason =
    ticker.status === 'refused' ? t('Price refused') : ticker.status === 'ready' ? undefined : t('Price not available');

  return {
    side,
    onSide,
    lockAsset,
    onPickCoin,
    coin,
    market,
    payChoices,
    quote,
    buying,
    unit,
    setUnit,
    amount,
    setAmount,
    pickerOpen,
    setPickerOpen,
    review,
    setReview,
    reviewMessage,
    setReviewMessage,
    busy,
    problem,
    checked,
    uncertainId,
    available,
    hidden,
    own,
    amountId,
    note,
    price,
    lotPlaces,
    precision,
    plan,
    estimate,
    spendAsset,
    reset,
    inlineError,
    onMax,
    onReview,
    onConfirm,
    onCheckCancel,
    onCheck,
    coinLabel,
    pickerItems,
    signedOut,
    waitingForPrice,
    priceStale,
    ready,
    loginHref,
    approx,
    priceLine,
    freshness,
    freshnessReason,
    setPayer,
  };
}

export type BuyFormModel = ReturnType<typeof useBuyForm>;

function PickerPrice({ market }: { market: MarketRow }) {
  return market.venue ? <VenuePickerPrice symbol={market.symbol} /> : <OwnPickerPrice symbol={market.symbol} />;
}

function OwnPickerPrice({ symbol }: { symbol: string }) {
  const tickers = useTickers();
  const last = tickers.status === 'ready' ? tickers.data[symbol]?.last : null;
  return <span>{num.priceUsd(last)}</span>;
}

function VenuePickerPrice({ symbol }: { symbol: string }) {
  const tickers = useVenueTickers();
  const row = tickers.status === 'ready' ? tickers.data.value[symbol] : undefined;
  return <span>{num.priceUsd(row?.last ?? row?.mark ?? null)}</span>;
}
