// volt-room: /trade/spot/:pair
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import './exchange-desk.css';
import './venue-widgets.css';
import type { ScreenProps } from '../../../app/screen-types';
import { useSession } from '../../../features/session/session';
import { usePreferences } from '../../../shared/preferences';
import { useTicker as useTickerRow } from './deps';
import { DeskTemplate, type RoomState } from '@intafaced/ui/lit/templates';
import { BookPanel, STALE_BOOK_MS, Tape, type BookPick } from './OrderBook';
import { ArrangeBar, ArrangeChrome, DeskLayoutMenu, dropTarget, useDeskLayout } from './DeskLayout';
import { isUntouched, type WidgetId } from './workspace';
import type { SavedDeskLayout } from './saved-layouts';
import type { ChartInterval } from '../chart/candles';
import { navigate } from '../../../app/location';
import { BottomTabs, type BottomTab } from './BottomTabs';
import { ChartPanel } from './ChartPanel';
import { FeedStatus } from './FeedStatus';
import { MarketsPanel } from './MarketsPanel';
import { OrderPanel } from './OrderForm';
import { TickerStrip } from './TickerStrip';
import { deskCopy } from './copy';
import { DESK_INTERVALS, useBalances, useBook, useDeskMarkets, useFills, useOpenOrders } from './data';
import {
  defaultDeskPair,
  Popover,
  PopoverContent,
  PopoverTrigger,
  refusalCopy,
  Skeleton,
  StateBlock,
  normalizePair,
  useFavorites,
} from './deps';
import { findMarket, pairOf, type DeskMarket } from './market';
import { storeChartInterval } from './chart-setting';
import { useNow } from './hooks';
import { useDeviceSetting } from '../../../features/trade/hooks';
import { OrderFlow, type LadderPick } from './OrderFlow';
import { ChartTrade, clickAmountOk, type ChartPick } from './ChartTrade';
import { DEFAULT_DOM, isDomSetting, type DomSetting } from './order-flow';
import { useInstantPlacement } from './instant';
import { OneClickBar } from './OneClick';
import { floorToLot } from './order-math';
import type { Reference, Side } from './order-math';
import { EmailProofNotice } from '../../../features/account/EmailProofNotice';
import { useVenueMode, type VenueMode } from '../../../features/trade/use-venue-mode';
import { useVenueLoading } from '../../../features/trade/venue-loading';
import { VenueSpotGate } from './VenueSpotGate';

function PairPicker({ selected }: { selected: string }) {
  const { t } = deskCopy.useCopy();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="lt-icon-button" aria-label={t('Choose a market')}>
        <ChevronDown size={16} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" size="wide">
        <MarketsPanel selected={selected} compact onChoose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function Desk({ market, markets, side }: { market: DeskMarket; markets: DeskMarket[]; side: Side | null }) {
  const { t } = deskCopy.useCopy();
  const { userId } = useSession();
  const { timeZone, quickSizes } = usePreferences();
  const ticker = useTickerRow(market.symbol, { intervalMs: DESK_INTERVALS.ticker });
  const book = useBook(market.symbol);
  const balances = useBalances();
  const openOrders = useOpenOrders();
  const { isFavorite, toggle } = useFavorites(userId);
  const [tab, setTab] = useState<BottomTab>('open');
  // Fills refresh quickly while Trade history shows, and for a minute after an order was sent.
  const [justSent, setJustSent] = useState(false);
  useEffect(() => {
    if (!justSent) return;
    const timer = setTimeout(() => setJustSent(false), 60_000);
    return () => clearTimeout(timer);
  }, [justSent]);
  const fills = useFills(tab === 'trades' || justSent);
  const [suggestion, setSuggestion] = useState<BookPick | null>(null);

  // Stable props, so a book or ticker update re-renders only the panels that show it (UI-SPEC 3.6: a tick never re-renders the desk).
  const now = useNow(2_000);
  const bookData = book.status === 'ready' ? book.data : null;
  const bestBid = bookData?.bids[0]?.[0] ?? null;
  const bestAsk = bookData?.asks[0]?.[0] ?? null;
  const reference = useMemo<Reference | null>(() => (bookData ? { bestBid, bestAsk } : null), [bookData !== null, bestBid, bestAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  const referenceFresh = bookData !== null && now - bookData.timestamp < STALE_BOOK_MS;
  const symbol = market.symbol;
  // Only a stop waiting in Open orders shows the last price, so the bottom strip re-renders on a print only then.
  const waitingStop =
    openOrders.status === 'ready' &&
    openOrders.data.some((order) => (order.type === 'stop' || order.type === 'stop_limit') && order.triggered === null);
  const lastPrice = waitingStop && ticker.status === 'ready' ? ticker.data.last : null;
  const desk = useDeskLayout(userId);
  const { layout, arranging } = desk;
  const custom = !isUntouched(layout) || layout.preset !== 'classic';
  // A widget's drop target while arranging; its place and width on a wide screen are the template's arrangement.
  const frame = (id: WidgetId) => ({
    'data-widget': id,
    ...dropTarget(desk, id),
  });
  // The person's own arrangement when the layout is not today's Classic: the widgets left to right, each with its width.
  const arrangement = custom
    ? {
        columns: layout.order.map((id) => ({
          region: id === 'markets' ? ('pairs' as const) : id === 'trades' ? ('tape' as const) : id,
          width: id === 'chart' ? 'minmax(0, 1fr)' : `${layout.widths[id]}rem`,
        })),
      }
    : undefined;
  const widgetName = (id: WidgetId) =>
    id === 'markets' ? t('Markets') : id === 'chart' ? t('Chart') : id === 'book' ? t('Order book') : t('Market trades');
  const chrome = (id: WidgetId) => <ArrangeChrome desk={desk} id={id} name={widgetName(id)} />;
  const bookFrame = useMemo(() => frame('book'), [custom, layout, arranging]); // eslint-disable-line react-hooks/exhaustive-deps
  const bookChrome = useMemo(() => chrome('book'), [layout, arranging, t]); // eslint-disable-line react-hooks/exhaustive-deps
  // A saved layout opened from the Layouts menu: its chart interval, and its market when that is another one.
  const [requestedInterval, setRequestedInterval] = useState<{ interval: ChartInterval; nonce: number } | null>(null);
  const onOpenLayout = useCallback(
    (opened: SavedDeskLayout) => {
      setRequestedInterval((previous) => ({ interval: opened.interval, nonce: (previous?.nonce ?? 0) + 1 }));
      if (opened.symbol !== symbol) {
        // The desk for that market mounts afresh, so the interval goes in the stored setting it opens with.
        storeChartInterval(opened.interval);
        navigate(`/trade/spot/${pairOf(opened.symbol)}`);
      }
    },
    [symbol],
  );
  const status = useMemo(
    () => (
      <>
        <FeedStatus symbol={symbol} book={book} />
        <DeskLayoutMenu desk={desk} symbol={symbol} onOpenLayout={onOpenLayout} />
      </>
    ),
    [symbol, book, desk.layout, desk.arranging, desk.saved, desk.note, onOpenLayout], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const toggleFavorite = useCallback(() => toggle(symbol), [toggle, symbol]);
  const picker = useMemo(() => <PairPicker selected={symbol} />, [symbol]);
  const onPlaced = useCallback(() => {
    setTab('open');
    setJustSent(true);
  }, []);
  const onFlatten = useCallback(
    (amount: string) => setSuggestion((previous) => ({ price: '', amount, flatten: true, nonce: (previous?.nonce ?? 0) + 1 })),
    [],
  );
  // Instant placement (J-charts-desk-14 #6): the account's own setting. Off unless the account holds the agreement.
  const instant = useInstantPlacement();
  const instantOn = instant.on;
  // One-click close (J-charts-desk-14 #7): every free lot of the base, sold as a limit at the best bid, so its price is
  // the one the button shows; reviewed unless instant placement is on. It is a limit, never a market order: a market
  // order always opens the review, because its price can move (SP-desk-account-01).
  const onCloseAll = useCallback(
    (amount: string, price: string) =>
      setSuggestion((previous) => ({
        price,
        amount,
        nonce: (previous?.nonce ?? 0) + 1,
        review: true,
        side: 'sell',
        type: 'limit',
        ...(instantOn ? { instant: true as const } : {}),
      })),
    [instantOn],
  );
  const onPickPrice = useCallback(
    (price: string) => setSuggestion((previous) => ({ price, amount: '', nonce: (previous?.nonce ?? 0) + 1 })),
    [],
  );
  // The DOM (J-charts-desk-14): open or not and its ladder and tape settings are kept per device; the symbol is never
  // kept, it is always the chart's, so a new market re-binds the DOM with the same settings.
  const [dom, setDom] = useDeviceSetting<DomSetting>('trade-desk-dom', DEFAULT_DOM, isDomSetting);
  const toggleDom = useCallback(() => setDom((now) => ({ ...now, open: !now.open })), [setDom]);
  const closeDom = useCallback(() => setDom((now) => ({ ...now, open: false })), [setDom]);
  // The amount a ladder click or a chart Buy/Sell puts on the ticket.
  const [clickAmount, setClickAmount] = useState('');
  const lot = market.lotSize;
  const onLadderPick = useCallback(
    (pick: LadderPick) =>
      setSuggestion((previous) => ({
        price: pick.price,
        amount: clickAmountOk(clickAmount, lot) ? clickAmount.trim() : '',
        nonce: (previous?.nonce ?? 0) + 1,
        review: true,
        side: pick.side,
        type: 'limit',
        ...(instantOn ? { instant: true as const } : {}),
      })),
    [clickAmount, lot, instantOn],
  );
  const onChartTrade = useCallback(
    (pick: ChartPick) =>
      setSuggestion((previous) => ({
        price: pick.price,
        amount: pick.amount,
        nonce: (previous?.nonce ?? 0) + 1,
        review: true,
        side: pick.side,
        type: pick.type,
        // A market order always opens the review, instant placement or not: its price can move (SP-desk-account-01).
        ...(instantOn && pick.type === 'limit' ? { instant: true as const } : {}),
      })),
    [instantOn],
  );
  const freeBase = balances.status === 'ready' ? floorToLot(balances.data[market.base]?.free ?? '0', market.lotSize) : null;
  const oneClick = (
    <OneClickBar
      market={market}
      instant={instant}
      zone={timeZone}
      presets={quickSizes}
      clickAmount={clickAmount}
      onAmount={setClickAmount}
      free={userId ? freeBase : null}
      bestBid={reference?.bestBid ?? null}
      onCloseAll={onCloseAll}
    />
  );
  const chartTrade = useMemo(
    () => <ChartTrade market={market} reference={reference} amount={clickAmount} onAmount={setClickAmount} onTrade={onChartTrade} />,
    [market, reference, clickAmount, onChartTrade],
  );

  return (
    <div
      className="xd"
      data-testid="if-desk"
      data-market={market.symbol}
      data-preset={layout.preset}
      data-arranging={arranging ? 'true' : undefined}
    >
      <DeskTemplate
        title={`${market.base}/${market.quote}`}
        mode="pro"
        state={READY}
        arrangement={arrangement}
        instrument={
          <div className="lt-stack">
            <TickerStrip
              market={market}
              ticker={ticker}
              favorite={isFavorite(market.symbol)}
              onToggleFavorite={toggleFavorite}
              zone={timeZone}
              picker={picker}
              status={status}
            />
            <EmailProofNotice />
            {desk.recovered ? (
              <p className="lt-note" role="status">
                {t('Desk layout recovered')}
              </p>
            ) : null}
            <ArrangeBar desk={desk} />
          </div>
        }
        pairs={
          <aside data-testid="dk-left" aria-label={t('Markets')} {...frame('markets')}>
            {chrome('markets')}
            <div className="lt-panel">
              <div className="lt-panel-head">
                <span className="lt-panel-title">{t('Markets')}</span>
              </div>
              <MarketsPanel selected={market.symbol} />
            </div>
          </aside>
        }
        chart={
          <div data-testid="dk-centre" className="lt-stack" {...frame('chart')}>
            {chrome('chart')}
            <ChartPanel
              market={market}
              openOrders={openOrders}
              fills={fills}
              domOpen={dom.open}
              onToggleDom={toggleDom}
              trade={chartTrade}
              requestedInterval={requestedInterval}
            />
            {dom.open ? (
              <OrderFlow
                market={market}
                book={book}
                openOrders={openOrders}
                zone={timeZone}
                setting={dom}
                onSetting={setDom}
                onPick={onLadderPick}
                onClose={closeDom}
                instant={instantOn}
                oneClick={oneClick}
                onCancelled={onPlaced}
              />
            ) : null}
          </div>
        }
        book={
          <BookPanel
            market={market}
            book={book}
            ticker={ticker}
            zone={timeZone}
            onPick={setSuggestion}
            onPickPrice={onPickPrice}
            frame={bookFrame}
            chrome={bookChrome}
          />
        }
        tape={
          layout.order.includes('trades') ? (
            <section className="lt-panel" aria-labelledby="dk-trades-title" {...frame('trades')}>
              {chrome('trades')}
              <h2 id="dk-trades-title" className="lt-panel-title">
                {t('Market trades')}
              </h2>
              <div className="lt-scroll">
                <Tape market={market} zone={timeZone} onPickPrice={onPickPrice} active />
              </div>
            </section>
          ) : undefined
        }
        ticket={
          <OrderPanel
            market={market}
            reference={reference}
            referenceFresh={referenceFresh}
            balances={balances}
            suggestion={suggestion}
            focusSide={side}
            onPlaced={onPlaced}
          />
        }
        orders={
          <BottomTabs
            market={market}
            markets={markets}
            openOrders={openOrders}
            fills={fills}
            balances={balances}
            tab={tab}
            onTab={setTab}
            onFlatten={onFlatten}
            lastPrice={lastPrice}
          />
        }
      />
    </div>
  );
}

/** The desk with its data in: a ready room (each panel says its own loading, stale or refused state). */
const READY: RoomState = { kind: 'ready' };

function DeskSkeleton({ venue = { mode: 'checking' } }: { venue?: VenueMode }) {
  const { t } = deskCopy.useCopy();
  const loading = useVenueLoading(venue);
  return (
    <div data-testid="if-desk" role="status" aria-busy="true">
      <DeskTemplate
        title={t('Spot desk')}
        mode="pro"
        state={loading}
        instrument={
          <div data-testid="dk-ticker">
            <Skeleton shape="figure" />
          </div>
        }
        pairs={
          <div data-testid="dk-left">
            <Skeleton shape="rows" />
          </div>
        }
        chart={
          <div data-testid="dk-centre">
            <div data-testid="dk-chart">
              <Skeleton shape="chart" />
            </div>
          </div>
        }
        book={
          <div data-testid="dk-book">
            <Skeleton shape="rows" />
          </div>
        }
        ticket={
          <div data-testid="dk-order">
            <Skeleton shape="form" />
          </div>
        }
      />
    </div>
  );
}

/**
 * Pro desk, `/trade/spot/:pair` and its bare `/trade/spot` (UI-SPEC 5.7). In venue mode (B1: `/api/v1/venue/status`
 * says the user-venue door is on) a pair the venue lists as spot trades on the customer's own venue account (VenueSpotDesk.tsx)
 * and a pair it doesn't list shows the new desk's "not on the venue" state (VenueSpotGate.tsx), never today's desk; every
 * deployment with the door off is today's desk unchanged.
 */
export default function TradeDeskScreen(props: ScreenProps) {
  const venue = useVenueMode();
  // While venue mode is still being read, a neutral skeleton: never today's desk, which could take a custodial order in
  // the window before the venue desk appears.
  if (venue.mode === 'checking') return <DeskSkeleton venue={venue} />;
  if (venue.mode !== 'on') return <TodayDeskScreen {...props} />;
  return (
    <VenueSpotGate
      mode={venue}
      pair={normalizePair(props.params.pair ?? defaultDeskPair)}
      bare={props.params.pair === undefined}
      search={props.search}
    />
  );
}

function TodayDeskScreen({ params, search }: ScreenProps) {
  const { t } = deskCopy.useCopy();
  const markets = useDeskMarkets();
  const pair = normalizePair(params.pair ?? defaultDeskPair);
  const side: Side | null =
    new URLSearchParams(search).get('side') === 'sell' ? 'sell' : new URLSearchParams(search).get('side') === 'buy' ? 'buy' : null;

  if (markets.status === 'loading') return <DeskSkeleton />;
  // A failed read keeps its retry: the room stays ready and the ticket's place says what failed, with Try again.
  if (markets.status === 'error')
    return (
      <div data-testid="if-desk">
        <DeskTemplate
          title={t('Spot desk')}
          mode="pro"
          state={READY}
          instrument={undefined}
          chart={undefined}
          ticket={<StateBlock kind="error" title={t('Couldn’t load this market')} onRetry={markets.retry} retryLabel={t('Try again')} />}
        />
      </div>
    );
  if (markets.status === 'refused') {
    const words = refusalCopy(markets.code, { pair });
    return (
      <div data-testid="if-desk">
        <DeskTemplate
          title={t('Spot desk')}
          mode="pro"
          state={{
            kind: 'refused',
            refusal: { variant: 'refused', title: words.title, body: words.body, ...(words.action ? { action: words.action } : {}) },
          }}
          instrument={undefined}
          chart={undefined}
          ticket={undefined}
        />
      </div>
    );
  }
  const market = markets.status === 'ready' ? findMarket(markets.data, pair) : undefined;
  if (!market || markets.status !== 'ready')
    return (
      <div data-testid="if-desk">
        <DeskTemplate
          title={t('Spot desk')}
          mode="pro"
          state={{
            kind: 'empty',
            title: t('Market not found title'),
            body: t('Market not found body'),
            action: { label: t('See all markets'), href: '/trade' },
          }}
          instrument={undefined}
          chart={undefined}
          ticket={undefined}
        />
      </div>
    );
  return <Desk key={market.symbol} market={market} markets={markets.data} side={side} />;
}
