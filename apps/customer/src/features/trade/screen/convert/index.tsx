import { useMemo, useRef, useState } from 'react';
import { Amount, Door, Held, Icon, Key, Seg, SheetFootEnd, StatusWord, TextField, What, Coin, useAppProduct } from '@intafaced/ui/app';
import type { ScreenProps } from '../../../../app/screen-types';
import {
  classifyRefusal,
  defaultPoller,
  num,
  refusalCopy,
  useFormMarkets,
  useMarketCatalogue,
  useMarketTicker,
  venueSpotMarkets,
  type MarketRow,
} from '../../../../data';
import { UNKNOWN } from '../../../../data/format';
import { TradingHoldReason } from '../../../account';
import { useSession } from '../../../session';
import { createToolApi } from '../../tool-api';
import { useVenueMode } from '../../use-venue-mode';
import { AppScope } from '../../../../shared/app-system';
import { shownCode } from '../../../../shared/reference';
import { useMounted } from '../../../../shared/outside';
import { AssetPicker, type PickerItem } from '../buy/AssetPicker';
import { buyCopy } from '../buy/copy';
import { usePendingNote } from '../buy/order-flow';
import { useAvailable, useMarketLimits } from '../buy/quote-flow';
import { dec, fractionDigits, mulDown, toPlaces } from '../buy/trade-math';
import { typedDecimal } from '../kit-parts';
import { useOwnFigures } from '../own-figures';
import {
  AmountEntry,
  DrawnIcon,
  PickRow,
  QuickKeys,
  SheetBody,
  SheetDialog,
  SheetFrame,
  SheetHead,
  SheetLine,
  SheetLines,
  SheetNotice,
  SheetState,
  signInHref,
  TradeTabs,
  type SheetLine as Line,
} from '../sheet-parts';
import { DeskPage, TradePageHead } from '../sheet-page';
import { canAccept, holdProgress, spreadPercent, validUntilClock } from './breakdown';
import { acceptQuote, holdMs, newClientConvertId, refOf, useQuote, type AcceptRef, type Fill, type Quote } from './convert-flow';
import { defaultPair, edgeFor, edges, fromAssets, planConvert, spendCap, toAssets, type Edge } from './convert-model';
import { convertCopy } from './copy';
import { ConvertFaq } from './ConvertFaq';
import { LimitConvert } from './LimitConvert';
import { OTC_DESK_ID, OtcConvert, VisitorOtc } from './OtcConvert';
import { RecentConversions } from './RecentConversions';
import { RouteCard } from './RouteCard';
import { useConvertPairs } from './use-pairs';
import { VenueTradeChecking } from '../venue-trade/VenueTrade';
import { venueTradeCopy } from '../venue-trade/copy';
import { useBusiestCoin, VisitorAside, VisitorDesk } from '../venue-trade/VisitorDesk';
import { VenueConvertRoom } from './VenueConvert';

const ACTIVITY_HREF = '/money/activity?tab=all';
const QUICK_CONVERT_AMOUNTS = ['100', '250', '500'] as const;

export function ConvertReceiptSheet({ result, market, onDone }: { result: Fill; market: MarketRow; onDone: () => void }) {
  const { t } = convertCopy.useCopy();
  const bt = buyCopy.useCopy().t;
  const heroDecimals = Math.min(8, Math.max(2, (result.outAmount.split('.')[1] ?? '').length));
  return (
    <SheetFrame testId="cvt-receipt" label={t('Convert')} marks={{ 'data-focus-sheet': 'v2-solid' }}>
      <div className="app-tradesheet__flow" role="status">
        <SheetHead title={bt('Receipt')} />
        <SheetBody>
          <div className="app-receipt">
            <span className="app-receipt__mark" data-obsidian-check="true" aria-hidden="true">
              <Icon name="check" />
            </span>
            <h3 data-testid="buy-receipt__title" className="app-title">
              {t('Converted {from} to {to}', {
                from: `${num.exact(result.inAmount)} ${result.inAsset}`,
                to: `${num.exact(result.outAmount)} ${result.outAsset}`,
              })}
            </h3>
            <div className="app-hero app-num">
              <Amount value={result.outAmount} decimals={heroDecimals} currency={result.outAsset} />
            </div>
          </div>
          <div className="app-box">
            <SheetLines
              lines={[
                { label: t('Paid'), value: `${num.exact(result.inAmount)} ${result.inAsset}`, testId: 'cvt-paid' },
                {
                  label: t('Received'),
                  value: `${num.exact(result.outAmount)} ${result.outAsset}`,
                  testId: 'cvt-received',
                },
                { label: t('Rate'), value: num.priceIn(result.fillPrice, market.quote) },
                { label: t('Status'), value: <StatusWord tone="done">{t('Settled')}</StatusWord> },
              ]}
            />
          </div>
          <Door href={ACTIVITY_HREF}>{t('View activity')}</Door>
        </SheetBody>
        <div className="app-sheet__foot">
          <Key variant="grey" wide="receipt-back" onClick={onDone}>
            {t('Done')}
          </Key>
        </div>
      </div>
    </SheetFrame>
  );
}

type T = ReturnType<typeof convertCopy.useCopy>['t'];

function breakdownLines(quote: Quote, market: MarketRow, secondsLeft: number | null, expired: boolean, t: T): Line[] {
  const amountRow = (value: string, asset: string) => (dec(value) === null ? null : `${num.exact(value)} ${asset}`);
  const clock = validUntilClock(quote.expiresAt);
  const percent = spreadPercent(quote.convertSpreadBps);
  const pay = amountRow(quote.inAmount, quote.inAsset);
  const get = amountRow(quote.outAmount, quote.outAsset);
  const rate =
    dec(quote.avgPrice) === null ? null : t('1 {base} ≈ {price}', { base: market.base, price: num.priceIn(quote.avgPrice, market.quote) });
  const spread = percent ? t('Spread value', { bps: quote.convertSpreadBps, percent }) : null;
  const valid = expired ? t('Valid until expired') : clock ? t('Valid until value', { time: clock, n: secondsLeft ?? 0 }) : null;
  return [
    { label: t('You pay'), value: pay ?? '—' },
    { label: t('You get'), value: get ?? '—', total: true },
    { label: t('Rate'), value: rate ?? '—' },
    { label: t('House spread'), value: spread ?? '—', note: percent ? <> {t('Included in the rate')}</> : undefined },
    { label: t('Fee'), value: t('None separate') },
    { label: t('Price source'), value: t('House quote') },
    { label: t('Valid until'), value: valid ?? '—' },
  ];
}

function readSearch(search: string) {
  const query = new URLSearchParams(search);
  const clean = (key: string) => {
    const value = query.get(key)?.trim().toUpperCase() ?? '';
    return /^[A-Z0-9]{2,12}$/.test(value) ? value : null;
  };
  return { asset: clean('asset'), from: clean('from'), to: clean('to') };
}

function CardState({ testId = 'cvt-card', busy, children }: { testId?: string; busy?: boolean; children: React.ReactNode }) {
  const { t } = convertCopy.useCopy();
  const bt = buyCopy.useCopy().t;
  return (
    <SheetFrame testId={testId} label={t('Convert')} busy={busy} marks={{ 'data-focus-sheet': 'v2-solid' }}>
      <SheetHead title={bt('Trade')} />
      <TradeTabs chosen="convert" label={bt('Buy or sell')} words={{ buy: bt('Buy'), sell: bt('Sell'), convert: t('Convert') }} />
      <SheetBody>{children}</SheetBody>
    </SheetFrame>
  );
}

/** A visitor's own list has no venue coin, so without this the card would say that nothing converts. */
function VisitorGate({ from, to, children }: { from?: string; to?: string; children: React.ReactNode }) {
  const { t } = convertCopy.useCopy();
  const { session } = useSession();
  const catalogue = useMarketCatalogue();
  if (session) return children;
  if (catalogue.source === 'venue' && catalogue.markets.status === 'loading')
    return (
      <CardState testId="cvt-card--skeleton" busy>
        <SheetState kind="loading" rows={4} label={t('Convert')} />
      </CardState>
    );
  if (catalogue.source === 'venue' && catalogue.markets.status === 'error')
    return (
      <CardState>
        <SheetState kind="error" title={t('Couldn’t load assets')} onRetry={catalogue.markets.retry} retryLabel={t('Retry')} />
      </CardState>
    );
  const venue = venueSpotMarkets(catalogue);
  if (!(from && to ? edgeFor(edges(venue), from, to) : venue.length > 0)) return children;
  return (
    <CardState>
      <SheetState
        kind="empty"
        title={t('Log in to convert')}
        body={t('Signed out convert body')}
        action={{ label: t('Sign in'), href: signInHref() }}
      />
    </CardState>
  );
}

export default function TradeConvertScreen({ search }: ScreenProps) {
  const asked = useMemo(() => readSearch(search), [search]);
  const venue = useVenueMode();
  if (venue.mode === 'off') return <FormPage asked={asked} />;
  return (
    <div data-testid="if-convert">
      <AppScope>{venue.mode === 'on' ? <VenueConvertRoom mode={venue} asked={asked} /> : <VenueTradeChecking mode={venue} />}</AppScope>
    </div>
  );
}

function FormPage({ asked }: { asked: ReturnType<typeof readSearch> }) {
  const { t } = convertCopy.useCopy();
  const bt = buyCopy.useCopy().t;
  const vt = venueTradeCopy.useCopy().t;
  const form = useFormMarkets();
  const { markets, venue: visiting } = form;
  const { session: signedIn } = useSession();
  const all = useMemo(() => (markets.status === 'ready' ? edges(markets.data) : []), [markets]);
  const desktop = useAppProduct() === 'desktop';
  const lead = useBusiestCoin(form);
  const open = desktop && visiting && lead && !asked.asset && !asked.from && !asked.to ? lead : null;
  const pair = useMemo(() => defaultPair(all, open ? { asset: open } : asked), [all, asked, open]);
  const [chosen, setChosen] = useState<{ from: string; to: string } | null>(null);
  const routeAsked =
    !visiting && asked.from && asked.to && !chosen && markets.status === 'ready' && !edgeFor(all, asked.from, asked.to)
      ? { from: asked.from, to: asked.to }
      : null;
  const shown = routeAsked ?? (chosen && edgeFor(all, chosen.from, chosen.to) ? chosen : pair);

  let card: React.ReactNode;
  if (markets.status === 'loading')
    card = (
      <CardState testId="cvt-card--skeleton" busy>
        <SheetState kind="loading" rows={4} label={t('Convert')} />
      </CardState>
    );
  else if (markets.status === 'error')
    card = (
      <CardState>
        <SheetState kind="error" title={t('Couldn’t load assets')} onRetry={markets.retry} retryLabel={t('Retry')} />
      </CardState>
    );
  else if (markets.status === 'refused') {
    const copy = refusalCopy(markets.code);
    card = (
      <CardState>
        <SheetState kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />
      </CardState>
    );
  } else if (routeAsked)
    card = (
      <VisitorGate {...routeAsked}>
        <RouteCard key={`${routeAsked.from}>${routeAsked.to}`} from={routeAsked.from} to={routeAsked.to} />
      </VisitorGate>
    );
  else if (!shown)
    card = (
      <VisitorGate>
        <CardState>
          <SheetState
            kind="empty"
            title={t('No convert title')}
            body={t('No convert body')}
            action={{ label: t('Go to Markets'), href: '/trade' }}
          />
        </CardState>
      </VisitorGate>
    );
  else card = <ConvertCard key={`${shown.from}>${shown.to}`} all={all} from={shown.from} to={shown.to} onPair={setChosen} />;

  const coin = shown ? (edgeFor(all, shown.from, shown.to)?.market.base ?? null) : null;
  const pairText = shown ? t('{from} to {to}', { from: shown.from, to: shown.to }) : '';

  const words = (
    <>
      {pairText ? (
        <>
          <span data-testid="headline-pair">{pairText}</span> ·{' '}
        </>
      ) : (
        <span data-testid="headline-pair" />
      )}
      {visiting ? vt('Visitor words') : t('Convert tagline')}
    </>
  );
  const crumbs = (
    <nav className="app-tradepage__crumbs" aria-label={t('Convert')}>
      <a className="app-link" href="/trade">
        {bt('Trade')}
      </a>
      <span aria-hidden="true">›</span>
      <span aria-current="page">{t('Convert')}</span>
    </nav>
  );
  const history = (
    <a className="app-link" href={ACTIVITY_HREF}>
      {t('Conversion history')}
    </a>
  );
  const page = ({ form, side }: { form: React.ReactNode; side: React.ReactNode }) =>
    desktop ? (
      <div data-testid="if-convert">
        <AppScope>
          <DeskPage
            testId="cvt-hero"
            title={t('Convert')}
            words={words}
            crumbs={crumbs}
            action={history}
            label={t('Convert')}
            formLabel={bt('Trade')}
            headLabel={t('Convert tagline')}
            form={form}
            aside={visiting ? <VisitorAside chosen={coin} /> : undefined}
          >
            {side}
            {visiting ? (
              <VisitorDesk chosen={coin} onPick={(base) => setChosen(defaultPair(all, { asset: base }))} verb="convert" />
            ) : (
              <>
                {signedIn ? <OtcConvert /> : <VisitorOtc />}
                <ConvertFaq />
              </>
            )}
          </DeskPage>
        </AppScope>
      </div>
    ) : (
      <div data-testid="if-convert">
        <AppScope>
          <TradePageHead testId="cvt-hero" title={t('Convert')} words={words} crumbs={crumbs} action={history} />
          <div className="app-tradepage">
            <div className="app-tradepage__side">{form}</div>
            <div className="app-tradepage__side">
              {side}
              {visiting ? null : (
                <>
                  {signedIn ? <OtcConvert /> : <VisitorOtc />}
                  <ConvertFaq />
                </>
              )}
            </div>
          </div>
        </AppScope>
      </div>
    );

  return page({
    form: card,
    side: signedIn ? <RecentConversions /> : null,
  });
}

type Reviewing = { quote: Quote; changed: boolean } | null;

function numbersChanged(reviewed: Quote, current: Quote): boolean {
  return reviewed.quoteId !== current.quoteId;
}

function ConvertCard({
  all,
  from,
  to,
  onPair,
}: {
  all: Edge[];
  from: string;
  to: string;
  onPair: (pair: { from: string; to: string }) => void;
}) {
  const { t } = convertCopy.useCopy();
  const bt = buyCopy.useCopy().t;
  const { session, api, userId } = useSession();
  const tools = useMemo(() => createToolApi(api), [api]);
  const edge = edgeFor(all, from, to) as Edge;
  const { market } = edge;
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<'instant' | 'limit'>('instant');
  const [picker, setPicker] = useState<'from' | 'to' | null>(null);
  const [reviewing, setReviewing] = useState<Reviewing>(null);
  const [accepting, setAccepting] = useState(false);
  const [dialogMessage, setDialogMessage] = useState<{
    text: string;
    action?: { label: string; href: string };
    code?: string | null;
  } | null>(null);
  const [result, setResult] = useState<Fill | null>(null);
  const [attempt, setAttempt] = useState<{ ref: AcceptRef; id: string } | null>(null);
  const swappedAt = useRef(0);
  const [rechecking, setRechecking] = useState(false);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const mounted = useMounted(true);
  const sending = useRef(false);

  const pairs = useConvertPairs(tools);
  const ticker = useMarketTicker(market);
  const limits = useMarketLimits();
  const available = useAvailable(from);
  const { hidden, own } = useOwnFigures();
  const note = usePendingNote(userId);
  const limitRow = limits.status === 'ready' ? limits.data[market.symbol] : undefined;
  const price = ticker.status === 'ready' ? ((edge.side === 'buy' ? ticker.data.ask : ticker.data.bid) ?? ticker.data.last) : null;
  const coinPlaces = fractionDigits(market.lotSize) ?? 8;
  const fromPlaces = edge.side === 'buy' ? 6 : coinPlaces;

  const plan = useMemo(
    () => planConvert({ edge, amount, price, minAmount: limitRow?.minAmount ?? null, minCost: limitRow?.minCost ?? null }),
    [edge, amount, price, limitRow],
  );
  const offered = pairs.status === 'ready' && !market.venue ? new Map(pairs.data.assets.map((a) => [a.asset, a.maxPerConvert])) : null;
  const pausedByService = pairs.status === 'ready' && !market.venue && pairs.data.paused;
  const fromLimit = offered?.get(from) ?? null;
  const tooLarge = useMemo(() => {
    const typed = dec(amount);
    const cap = dec(fromLimit?.amount);
    if (!fromLimit || typed === null || cap === null) return false;
    if (edge.side === 'buy') return typed > cap;
    const at = dec(price);
    return at !== null && mulDown(typed, at) > cap;
  }, [amount, fromLimit, edge.side, price]);
  const insufficient = useMemo(() => {
    const typed = dec(amount);
    const have = dec(available.value);
    return available.state === 'ready' && typed !== null && have !== null && typed > have;
  }, [amount, available]);
  const inlineError = insufficient
    ? null
    : !plan.ok && plan.problem.kind === 'tooSmall'
      ? plan.problem.asset === edge.market.quote
        ? t('Minimum is about {min} {asset}.', { min: plan.problem.min, asset: plan.problem.asset })
        : t('Minimum is {min} {asset}.', { min: plan.problem.min, asset: plan.problem.asset })
      : !plan.ok && plan.problem.kind === 'notOnLot'
        ? t('Use steps of {step} {asset}.', { step: plan.problem.step, asset: market.base })
        : null;

  const request =
    mode === 'instant' && plan.ok && !insufficient && !pausedByService && !tooLarge && session && note.state === 'none'
      ? {
          symbol: market.symbol,
          side: edge.side,
          qty: plan.base,
          typed: amount,
          cap: spendCap(amount, available.value) ?? amount,
          spend: edge.side === 'buy' ? amount : null,
          lot: market.lotSize,
          pair: market.symbol,
        }
      : null;
  const { state, secondsLeft, expired, retry } = useQuote(tools, request);
  const quote = state.status === 'ready' ? state.quote : null;
  const paused = pausedByService || (state.status === 'refused' && state.code === 'trade.convert_disabled');
  const quoteOverBalance = (() => {
    if (!quote || available.state !== 'ready') return false;
    const cost = dec(quote.inAmount);
    const have = dec(available.value);
    return cost !== null && have !== null && cost > have;
  })();
  const shortText = (() => {
    const words = refusalCopy('ledger.insufficient_funds', {
      asset: from,
      available: own(num.coin(available.value)),
    });
    return `${words.title}. ${words.body}`;
  })();
  const recheck: { ref: AcceptRef; id: string } | null =
    attempt ??
    (note.state === 'pending' && note.pending.kind === 'convert' && note.pending.orderId
      ? {
          ref: { quoteId: note.pending.orderId, symbol: note.pending.symbol, inAsset: null, outAsset: null, cost: null },
          id: note.pending.id,
        }
      : null);
  const ownNote = note.state === 'pending' && recheck !== null && recheck.id === note.pending.id;

  const toList = toAssets(all, from);
  const fromList = fromAssets(all);
  const pickerItems = (assets: string[], showBalance: boolean): PickerItem[] =>
    assets
      .filter((asset) => offered === null || offered.has(asset))
      .map((asset) => {
        const limit = offered?.get(asset);
        return {
          asset,
          name: null,
          note:
            offered === null
              ? undefined
              : limit
                ? t('Limit per conversion', { amount: num.exact(limit.amount), asset: limit.asset })
                : t('Limit not set'),
          detail: showBalance ? <Balance asset={asset} /> : undefined,
        };
      });

  function pick(side: 'from' | 'to', asset: string) {
    setAmount('');
    if (side === 'from') {
      const reachable = toAssets(all, asset);
      onPair({ from: asset, to: reachable.includes(to) ? to : (reachable[0] ?? to) });
    } else onPair({ from, to: asset });
  }

  function swap() {
    if (edgeFor(all, to, from)) onPair({ from: to, to: from });
  }

  function onMax() {
    if (available.state !== 'ready') return;
    const have = dec(available.value);
    if (have === null || have <= 0n) return;
    setAmount(
      edge.side === 'buy'
        ? toPlaces(have, fromPlaces)
        : (() => {
            const lot = dec(market.lotSize) ?? 0n;
            return lot > 0n ? toPlaces((have / lot) * lot, coinPlaces) : '';
          })(),
    );
  }

  function openReview() {
    if (!quote || expired || !canAccept(quote)) return;
    setDialogMessage(null);
    setReviewing({ quote, changed: false });
  }

  async function onConvert() {
    if (!reviewing || accepting || !quote || expired || state.status !== 'ready' || !canAccept(quote)) return;
    if (numbersChanged(reviewing.quote, quote)) {
      setReviewing({ quote, changed: true });
      setDialogMessage(null);
      swappedAt.current = Date.now();
      return;
    }
    if (Date.now() - swappedAt.current < 700) return;
    if (quoteOverBalance) {
      setDialogMessage({ text: shortText });
      return;
    }
    if (sending.current) return;
    sending.current = true;
    const shown = quote;
    const id = newClientConvertId();
    setAccepting(true);
    setDialogMessage(null);
    setAttempt({ ref: refOf(shown), id });
    const outcome = await acceptQuote(tools, userId, refOf(shown), id, {
      asset: from,
      available: own(num.coin(available.value)),
      availableRaw: available.value,
    }).finally(() => {
      sending.current = false;
    });
    if (!mounted.current) return;
    setAccepting(false);
    switch (outcome.kind) {
      case 'done':
        setReviewing(null);
        if (userId) defaultPoller().refresh(`balance:${userId}`);
        setResult(outcome.fill);
        return;
      case 'refused': {
        const action = outcome.copy.action;
        setDialogMessage({
          text: `${outcome.copy.title}. ${outcome.copy.body}${shownCode(outcome.code) ? ` (Ref ${outcome.code!.trim().slice(0, 80)})` : ''}`,
          action,
          code: outcome.code,
        });
        setAttempt(null);
        if (userId) defaultPoller().refresh(`balance:${userId}`);
        retry();
        return;
      }
      case 'uncertain':
        setReviewing(null);
        return;
      case 'blocked':
        setDialogMessage({
          text:
            outcome.reason === 'otherTab'
              ? t('Other tab')
              : outcome.reason === 'signedOut'
                ? t('Sign in again')
                : outcome.reason === 'pending'
                  ? t('Earlier body')
                  : t('No safe storage'),
        });
        setAttempt(null);
        return;
    }
  }

  async function onRecheck() {
    if (!recheck || note.state !== 'pending' || note.pending.id !== recheck.id || rechecking) return;
    setRechecking(true);
    setCheckNote(null);
    const outcome = await acceptQuote(tools, userId, recheck.ref, recheck.id, {}, { recheck: true });
    if (!mounted.current) return;
    setRechecking(false);
    if (outcome.kind === 'done') {
      if (userId) defaultPoller().refresh(`balance:${userId}`);
      setResult(outcome.fill);
    } else if (outcome.kind === 'refused') setCheckNote(`${outcome.copy.title}. ${outcome.copy.body}`);
    else setCheckNote(t('Couldn’t check'));
  }

  const signedOut = !session;
  const loginHref = signInHref();
  const quoteLoading = state.status === 'loading' || (quote !== null && expired);
  const canReview =
    quote !== null &&
    !expired &&
    !insufficient &&
    !quoteOverBalance &&
    canAccept(quote) &&
    !signedOut &&
    note.state === 'none' &&
    available.state === 'ready' &&
    !accepting &&
    !paused &&
    !tooLarge;
  const rate = quote ? num.priceIn(quote.avgPrice, market.quote) : null;

  if (result)
    return (
      <ConvertReceiptSheet
        result={result}
        market={market}
        onDone={() => {
          setResult(null);
          setAmount('');
          setAttempt(null);
        }}
      />
    );

  const typed = (raw: string) => {
    const next = typedDecimal(raw, fromPlaces);
    if (next !== null) setAmount(next);
  };
  const instant = !(mode === 'limit' && !signedOut);
  const guess = signedOut && plan.ok ? (edge.side === 'buy' ? plan.base : plan.notional) : null;
  const youGet = quote
    ? `${num.coin(quote.outAmount)} ${quote.outAsset}`
    : guess !== null
      ? bt('About {value}', { value: `${num.coin(guess)} ${to}` })
      : '—';

  return (
    <SheetFrame testId="cvt-card" label={t('Convert')} marks={{ 'data-look': 'app', 'data-focus-sheet': 'v2-solid' }}>
      <SheetHead
        testId="cvt-card__head"
        title={bt('Trade')}
        end={
          signedOut ? undefined : (
            <a className="app-iconkey" href={ACTIVITY_HREF} aria-label={t('Conversion history')}>
              <DrawnIcon name="history" />
            </a>
          )
        }
      />
      <TradeTabs chosen="convert" label={bt('Buy or sell')} words={{ buy: bt('Buy'), sell: bt('Sell'), convert: t('Convert') }} />
      <SheetBody>
        {signedOut ? null : (
          <Seg
            label={t('Convert mode')}
            chosen={mode}
            onChoose={setMode}
            options={[
              { id: 'instant', label: t('Instant') },
              { id: 'limit', label: t('Limit') },
            ]}
          />
        )}
        {!instant ? (
          <LimitConvert
            tools={tools}
            market={market}
            side={edge.side}
            from={from}
            to={to}
            available={available.state === 'ready' ? available.value : null}
            price={price}
            paused={paused}
          />
        ) : (
          <>
            <div className="app-stack" data-testid="from-field">
              <div className="app-box lt-field">
                <ul className="app-rows app-route">
                  <li>
                    <PickRow
                      lead={<Coin asset={from} />}
                      sub={t('From')}
                      name={from}
                      label={t('Change From asset')}
                      onPress={() => setPicker('from')}
                      end={
                        signedOut ? undefined : (
                          <span className="app-row__note app-num" data-testid="cvt-available">
                            {available.state === 'ready'
                              ? t('Available {value}', {
                                  value: `${own(num.coin(available.value))} ${from}`,
                                })
                              : t('Available loading')}
                          </span>
                        )
                      }
                    />
                  </li>
                </ul>
              </div>
            </div>

            <div className="app-swapkey">
              <Key variant="quiet" data-testid="cvt-swap" onClick={swap} aria-label={t('Swap')}>
                <DrawnIcon name="flip" />
              </Key>
            </div>

            <div className="app-stack" data-testid="to-field">
              <div className="app-box lt-field">
                <ul className="app-rows app-route">
                  <li>
                    <PickRow
                      lead={<Coin asset={to} />}
                      sub={t('To')}
                      name={to}
                      label={t('Change To asset')}
                      onPress={() => setPicker('to')}
                    />
                  </li>
                  <li>
                    <div
                      className="app-tradesheet__out app-num"
                      data-loading={quoteLoading || undefined}
                      data-testid="to-amount"
                      title={quote ? `${quote.outAmount} ${quote.outAsset}` : undefined}
                    >
                      <TextField
                        label={t('You get')}
                        name={t('To')}
                        value={quote ? num.coin(quote.outAmount) : guess !== null ? num.coin(guess) : ''}
                        placeholder={UNKNOWN}
                        readOnly
                      />
                    </div>
                  </li>
                </ul>
              </div>
            </div>

            <div className="app-stack" data-testid="amount-field">
              <div data-entry-role="entry-hero">
                <AmountEntry
                  label={t('Amount to convert')}
                  unit={from}
                  value={amount}
                  onChange={typed}
                  onBlur={() => {
                    if (amount.endsWith('.')) setAmount(amount.slice(0, -1));
                  }}
                  invalid={Boolean(inlineError)}
                  hint={inlineError ?? undefined}
                  hintRole="alert"
                />
              </div>
              <QuickKeys
                label={t('Quick amounts')}
                keys={[
                  ...(edge.side === 'buy'
                    ? QUICK_CONVERT_AMOUNTS.map((preset) => ({
                        id: `cvt-${preset}`,
                        label: preset,
                        onPress: () => typed(preset),
                      }))
                    : []),
                  available.state === 'ready' && !signedOut && !hidden ? { id: 'max', label: t('Max'), onPress: onMax } : null,
                ]}
              />
            </div>

            {insufficient ? (
              <SheetNotice
                role="alert"
                testId="cvt-short"
                marks={{ 'data-refusal': 'refused' }}
                keys={
                  <Key variant="line" href={`/uc/recharge?asset=${encodeURIComponent(from)}`}>
                    {t('Deposit {asset}', { asset: from })}
                  </Key>
                }
              >
                {shortText}
              </SheetNotice>
            ) : null}
            {paused ? (
              <SheetNotice
                role="alert"
                testId="cvt-paused"
                marks={{ 'data-refusal': 'refused', 'data-code': 'trade.convert_disabled' }}
                title={t('Paused title')}
                keys={
                  <Key variant="line" href={`/trade/spot/${encodeURIComponent(market.base)}-${encodeURIComponent(market.quote)}`}>
                    {t('Use Spot')}
                  </Key>
                }
              >
                {t('Paused body')}
              </SheetNotice>
            ) : null}
            {tooLarge && fromLimit ? (
              <SheetNotice
                role="note"
                testId="cvt-too-large"
                title={t('Too large title')}
                keys={
                  <a
                    className="app-link"
                    href={`#${OTC_DESK_ID}`}
                    onClick={(event) => {
                      event.preventDefault();
                      const desk = document.getElementById(OTC_DESK_ID);
                      desk?.scrollIntoView({ block: 'start' });
                      desk?.focus();
                    }}
                  >
                    {t('Use the quote desk')}
                  </a>
                }
              >
                {t('Too large body', { amount: num.exact(fromLimit.amount), asset: market.quote })}
              </SheetNotice>
            ) : null}
            {quote ? (
              <div className="app-box" data-testid="cvt-breakdown" aria-label={t('Price details')} role="group">
                <SheetLines label={t('Price details')} lines={breakdownLines(quote, market, secondsLeft, expired, t)} />
              </div>
            ) : null}

            {rate ? (
              <>
                <SheetLine testId="rate">{t('Rate: 1 {base} ≈ {price}', { base: market.base, price: rate })}</SheetLine>
                <HoldBar secondsLeft={secondsLeft} holdLengthMs={holdMs(quote!)}>
                  <span data-testid="hold">{expired ? t('Price expired') : t('Price held for {n}s', { n: secondsLeft ?? 0 })}</span>
                  {!expired && validUntilClock(quote!.expiresAt) ? (
                    <span>
                      {t('Valid until')} {validUntilClock(quote!.expiresAt)}
                    </span>
                  ) : null}
                </HoldBar>
                {expired ? (
                  <Key variant="line" onClick={retry}>
                    {t('Get a new price')}
                  </Key>
                ) : null}
              </>
            ) : state.status === 'loading' ? (
              <SheetLine role="status">{t('Getting your price')}</SheetLine>
            ) : null}

            {state.status === 'refused' && !paused ? (
              <SheetState
                kind="refused"
                title={state.copy.title}
                body={state.copy.body}
                code={state.copy.reference ?? (shownCode(state.code) ? `Ref ${state.code!.trim().slice(0, 80)}` : undefined)}
                action={state.copy.action}
              />
            ) : null}
            {state.status === 'refused' && !paused && state.kind === 'tradingOnHold' ? <TradingHoldReason /> : null}
            {state.status === 'depth' ? <SheetNotice testId="cvt-note">{t('Too big')}</SheetNotice> : null}
            {state.status === 'overCost' ? (
              <SheetNotice testId="over-cost">{dec(amount) === dec(available.value) ? shortText : t('Too small after price')}</SheetNotice>
            ) : null}
            {quoteOverBalance ? (
              <SheetNotice testId="cvt-note" role="alert">
                {shortText}
              </SheetNotice>
            ) : null}
            {note.state !== 'pending' && checkNote ? (
              <SheetNotice role="status" testId="check-note">
                {checkNote}
              </SheetNotice>
            ) : null}
            {state.status === 'error' ? (
              <SheetState kind="error" title={t('Price error title')} onRetry={retry} retryLabel={t('Get a new price')} />
            ) : null}

            {note.state === 'pending' ? (
              <SheetNotice
                role="alert"
                testId="pending"
                marks={{ 'data-refusal': 'refused' }}
                title={ownNote ? t('Not confirmed title') : t('Earlier title')}
                keys={
                  <>
                    {ownNote ? (
                      <Key variant="line" disabled={rechecking} aria-busy={rechecking || undefined} onClick={() => void onRecheck()}>
                        {rechecking ? t('Checking again') : t('Check again')}
                      </Key>
                    ) : null}
                    <Key variant="line" href={ACTIVITY_HREF}>
                      {t('View activity')}
                    </Key>
                  </>
                }
              >
                {ownNote ? t('Not confirmed body') : t('Earlier body')}
                {checkNote ? <> {checkNote}</> : null}
              </SheetNotice>
            ) : null}
            {note.state === 'unreadable' ? <SheetLine role="alert">{t('No safe storage')}</SheetLine> : null}
          </>
        )}
      </SheetBody>

      {instant ? (
        state.status === 'refused' && state.kind === 'convertSpreadUnset' ? null : (
          <SheetFootEnd what={<What label={t('You get')} value={youGet} />}>
            {signedOut ? (
              <Key variant="lime" href={loginHref}>
                {t('Log in to convert')}
              </Key>
            ) : (
              <Key variant="lime" disabled={!canReview} onClick={openReview}>
                {!plan.ok && plan.problem.kind === 'empty'
                  ? t('Enter an amount')
                  : quoteLoading && request
                    ? t('Getting your price')
                    : t('Preview conversion')}
              </Key>
            )}
          </SheetFootEnd>
        )
      ) : null}

      {reviewing !== null ? (
        <SheetDialog
          alert
          title={t('Review conversion')}
          description={t('Review hint')}
          back={{
            label: t('Cancel'),
            onPress: () => {
              if (!accepting) {
                setReviewing(null);
                setDialogMessage(null);
              }
            },
          }}
          onClose={() => {
            if (!accepting) {
              setReviewing(null);
              setDialogMessage(null);
            }
          }}
          foot={
            <Key
              variant="lime"
              wide="money-last-step"
              disabled={accepting || !quote || expired || !canAccept(quote)}
              aria-busy={accepting || undefined}
              onClick={() => void onConvert()}
            >
              {accepting
                ? t('Sending')
                : reviewing && quote && numbersChanged(reviewing.quote, quote)
                  ? t('Accept new price')
                  : t('Convert now')}
            </Key>
          }
        >
          {quote ? (
            <div className="app-box" data-testid="dlg-breakdown" aria-busy={expired || undefined}>
              <SheetLines label={t('Price details')} lines={breakdownLines(quote, market, secondsLeft, expired, t)} />
            </div>
          ) : (
            <SheetLine role="status">{t('Waiting for price')}</SheetLine>
          )}
          {quote ? (
            <SheetLine testId="dlg-hold">{expired ? t('Waiting for price') : t('Price held for {n}s', { n: secondsLeft ?? 0 })}</SheetLine>
          ) : null}
          {quote && !canAccept(quote) ? (
            <SheetNotice role="alert" testId="dlg-missing" title={t('Missing price details')}>
              {t('Missing price body')}
            </SheetNotice>
          ) : null}
          {reviewing?.changed || (reviewing && quote && numbersChanged(reviewing.quote, quote)) ? (
            <SheetNotice role="status" testId="dlg-changed" title={t('Price changed')}>
              {t('Price changed body')}
            </SheetNotice>
          ) : null}
          {dialogMessage ? (
            <SheetNotice
              role="alert"
              testId="dlg-error"
              keys={
                dialogMessage.action ? (
                  <a className="app-link" href={dialogMessage.action.href}>
                    {dialogMessage.action.label}
                  </a>
                ) : undefined
              }
            >
              {dialogMessage.text}
            </SheetNotice>
          ) : null}
          {dialogMessage && classifyRefusal(dialogMessage.code) === 'tradingOnHold' ? <TradingHoldReason /> : null}
        </SheetDialog>
      ) : null}

      {picker === null ? null : (
        <AssetPicker
          open
          onOpenChange={(open) => !open && setPicker(null)}
          title={t('Choose asset')}
          searchLabel={t('Search assets')}
          noMatch={(query) => t('No asset matches', { query })}
          items={picker === 'to' ? pickerItems(toList, false) : pickerItems(fromList, true)}
          selected={picker === 'to' ? to : from}
          onPick={(asset) => pick(picker === 'to' ? 'to' : 'from', asset)}
        />
      )}
    </SheetFrame>
  );
}

function HoldBar({ secondsLeft, holdLengthMs, children }: { secondsLeft: number | null; holdLengthMs: number; children: React.ReactNode }) {
  const { now, max } = holdProgress(secondsLeft, holdLengthMs);
  return (
    <div data-testid="hold-bar">
      <Held left={max > 0 ? now / max : 0}>{children}</Held>
    </div>
  );
}

function Balance({ asset }: { asset: string }) {
  const available = useAvailable(asset);
  const { own } = useOwnFigures();
  return <span className="app-num">{available.state === 'ready' ? own(num.coin(available.value)) : '—'}</span>;
}
