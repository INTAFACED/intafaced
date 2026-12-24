import { useSummit } from '../summit/summit-context';
import { Fragment, memo, useContext, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { ChevronUp, Minus, Plus, ZoomIn, ZoomOut } from 'lucide-react';
import type { DeskPanel } from '@intafaced/contracts/desk-layouts-preferences';
import { BookLadder, Button, HIDDEN_MASK, StateBlock, TradeTape, moveFocusByArrow, type MenuItemSpec } from '@intafaced/ui/lit';
import { DecimalInput, TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { chartValue } from '../../../../shared/chart-value';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { moneyAtCent, priceAtTick } from '../../venue/own-step';
import { usePreferences } from '../../../../shared/preferences';
import { useUnverified } from '../../venue/public-reads';
import {
  ONLY_WHAT_IS_KNOWN,
  readAhead,
  useAccountPollMs,
  useFreshAsOf,
  useFreshStep,
  useVenueRead,
  VenueReadContext,
} from '../../venue/shared-read';
import { useMarketExpected } from './market-expected';
import { liveCandles, useVenueBook, useVenueTape } from '../../venue/live-reads';
import { useDeviceSetting } from '../../hooks';
import { useEventListener } from '../../../../shared/outside';
import { ReadProblem, VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { SymbolNews } from '../../news/SymbolNews';
import type { VenueCandle, VenueMarket } from '../../venue-api';
import type { ChartHost } from '../../../charts';
import { describeFeatureset } from '../../../charts';
import { useVenueChartMarkets } from '../../../charts';
import { ChartLookContext, chartColourToken, highLowOf, snapOf } from '../../../charts';
import { CandleCountdown } from '../../../charts';
import { PriceBell } from '../../../charts';
import { LadderFlatten } from './LadderFlatten';
import { AxisMarks } from './AxisMarks';
import { OffRangeLines } from './OffRangeLines';
import { TagRoom } from './TagRoom';
import { PriceScaleEdge } from './PriceScaleEdge';
import { useLatestLabel } from '../../../charts';
import { useReadClock } from '../../../charts';
import { useCrosshairSnap } from '../../../../shared/crosshair-snap';
import { useAppProduct } from '@intafaced/ui/product';
import { useLocation } from '../../../../app/location';
import { unofferedChartInterval } from './places';
import type { ChartOrderLine } from '../chart/PriceChart';
import { ChartSourceContext, type ChartSource } from '../chart/chart-source';
import type { DeskMarket } from '../desk/market';
import {
  baseDepth,
  baseOf,
  CHART_INTERVALS,
  intervalMs,
  isChartInterval,
  MORE_INTERVALS,
  type ChartInterval,
  type ListedInterval,
} from '../../../../shared/chart-intervals';
import { PriceChart } from '../chart/PriceChart';
import { priceFormat } from '../chart/chart-data';
import {
  BOOK_DEPTH,
  CANDLE_LIMIT,
  TAPE_ROWS,
  columnFormat,
  intervalLabel,
  spreadText,
  venueChartCandles,
  withDepth,
} from '../desk/VenueMarketData';
import { zoneName } from '../desk/time';
import { UNKNOWN, useAtVenueMark, useVenueTickers, deskPrices } from '../../../../data';
import type { ChartLayers, SpotChart } from '../futures/VenueFuturesDesk';
import { useDeskView } from '../futures/desk-view';
import { useAtMarks } from '../futures/at-mark';
import { engineProtectionLines } from '../futures/chart-lines';
import { smallestSize } from '../futures/value-size';
import { futuresVenueCopy } from '../futures/venue-copy';
import { BOOK_ZOOM, BOOK_ZOOM_OPEN, CHART_RANGES, rangeRead, type ChartRange } from './chart-ranges';
import { perpsChartCopy } from './chart-copy';
import type { DeskOptions } from './options-state';
import { perpsCopy } from './copy';
import { spotVenueCopy } from '../desk/venue-copy';
import { dayPnl, perpUnit, useAccountHistory } from './DeskAccount';
import type { PanelHead } from './Panel';
import { DeskIcon } from './desk-icons';
import { under } from './redesign/place';
import { DeskChartTools, MENU_WIDTH_REM, PERP_DESK, revealPhonePlot, type DeskChartMenu } from './DeskChartTools';
import type { ChartOwn } from './desk-chart-record';
import { useDeskChartSwitches } from './desk-chart-switches';
import { OLDER_PAGE, useOlderCandles } from './older-candles';
import { DeskChartAlerts } from './DeskChartAlerts';
import { DeskGoToDate } from './DeskGoToDate';
import { DeskBarReplay, useDeskReplay } from './DeskBarReplay';
import { BASIS_UNPUBLISHED, useDeskPriceSource } from './desk-price-source';
import { useChartPriceStep } from './chart-price-step';
import { useFurthestBack, useSame, useSteady } from './perps-chart-steady';
import { useLeftOut } from './small-chart';
import { ChartFoot } from './PerpsChartFoot';
import { ChartHead, OrderBar } from './PerpsChartHead';
import { ChartReadProblem, type NewestTrade } from './PerpsChartLive';
import { useOptionOrderLines, useOptionPositionLines } from './option-lines';
import { deskFeed, useDeskDataStatus, useSeenAt } from './desk-data-status';
import { useNow } from '../../../../shared/use-now';
import { chartsCopy } from '../../../charts';
import { refusalText, StatusBanner } from '../../../charts';
import './redesign/shell.css';
import './redesign/chart-menus.css';
import './chart.css';
import './small-chart.css';
import { clockTime, stamp } from '../../../../shared/time';
import { practiceCopy } from '../../../../shared/practice-copy';
import { PricesAway } from '../../venue/PricesAway';
import { venueCopy } from '../../venue/venue-copy';
import { isReadHeld } from './read-problem';
import { awayText, usePricesAway } from '../../venue/prices-away';
import { deskName } from '../../venue/desk-name';

const candleKeyOf = (symbol: string, interval: ListedInterval, limit: number) =>
  `venue-candles:${symbol}:${interval}${limit === CANDLE_LIMIT ? '' : `:${limit}`}`;
const NO_MARKETS: readonly DeskMarket[] = [];
const ChartTools = memo(DeskChartTools);
const NO_BARS: readonly never[] = [];
const NO_LINES: readonly ChartOrderLine[] = [];
const NO_FILLS: readonly never[] = [];
const NO_ITEMS: readonly MenuItemSpec[] = [];
const NO_INTERVALS: readonly ListedInterval[] = [];
const MARK_WORDS = { stop: 'Mark stop', target: 'Mark target', liquidation: 'Mark liquidation' } as const;

function useKeptCandles<B extends readonly unknown[]>(
  read: B | null,
  refused: boolean,
  interval: ChartInterval,
  key: string,
  symbol: string,
) {
  const last = useRef<{ bars: B; interval: ChartInterval; key: string; symbol: string } | null>(null);
  if (read !== null) last.current = { bars: read, interval, key, symbol };
  const kept = last.current;
  if (read === null && !refused && kept !== null && kept.symbol === symbol && kept.bars.length > 0)
    return { reading: true, chart: kept.bars, interval: kept.interval, key: kept.key };
  return { reading: false, chart: read, interval, key };
}

function deskMarketOf(market: VenueMarket, listed: readonly DeskMarket[]): DeskMarket {
  return (
    listed.find((one) => one.symbol === market.symbol) ?? {
      symbol: market.symbol,
      base: market.baseAsset,
      quote: market.quoteAsset,
      tickSize: market.tickSize,
      lotSize: market.lotSize,
      minAmount: null,
      minCost: null,
      open: false,
      state: null,
    }
  );
}

export interface ChartView {
  range: ChartRange | null;
  picked: ChartInterval;
  volume?: boolean;
}
export type BookPick = readonly [boolean | null, (open: boolean) => void];
export type ChartViewState = readonly [ChartView, (next: ChartView) => void];
const FIRST_VIEW: ChartView = { range: null, picked: '5m' };
const OPENS_AT = 7.2;
const VIEW_KEY = 'intafaced.customer.perps.chart-view.v1:';

const isChartView = (value: unknown): value is ChartView =>
  typeof value === 'object' &&
  value !== null &&
  isChartInterval((value as Partial<ChartView>).picked) &&
  [undefined, true, false].includes((value as Partial<ChartView>).volume) &&
  ((value as Partial<ChartView>).range === null || (CHART_RANGES as readonly unknown[]).includes((value as Partial<ChartView>).range));

export function useChartView(place: string): ChartViewState {
  return useDeviceSetting<ChartView>(VIEW_KEY + place, FIRST_VIEW, isChartView);
}

export const settingsOfView = ({ range, picked, volume }: ChartView): DeskPanel['settings'] => ({
  interval: picked,
  range,
  ...(volume === false ? { volume: false } : {}),
});

export function viewOfSettings(settings: DeskPanel['settings']): ChartView | null {
  const view: unknown = {
    range: settings.range ?? null,
    picked: settings.interval,
    ...(settings.volume === false ? { volume: false } : {}),
  };
  return isChartView(view) ? view : null;
}

export function deviceChartSettings(place: string): DeskPanel['settings'] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(VIEW_KEY + place) ?? 'null');
    return isChartView(stored) ? settingsOfView(stored) : {};
  } catch {
    return {};
  }
}

/** A market that is only looked at, and how long a person has been on it. */
export interface ChartPreviewed {
  rest: 'passing' | 'resting' | 'staying';
}
const DAY_BARS = 24;

export function PerpsChart({
  market,
  test,
  venueId = '',
  venueName,
  layers,
  head,
  alertItems = NO_ITEMS,
  onAlertAt,
  name,
  testId = 'perps-chart',
  bookStartsOpen = true,
  view: heldView,
  spot,
  own,
  onHost,
  chartOf,
  followsRows = true,
  bookPick,
  preview,
  day: keptDay = null,
}: {
  market: VenueMarket;
  test: boolean;
  venueId?: string;
  venueName: string;
  layers: ChartLayers;
  head: PanelHead;
  alertItems?: readonly MenuItemSpec[];
  onAlertAt?: (price: string) => void;
  name?: string;
  testId?: string;
  bookStartsOpen?: boolean;
  view?: ChartViewState;
  spot?: SpotChart;
  own?: ChartOwn;
  onHost?: (host: ChartHost | null) => void;
  chartOf?: DeskOptions;
  followsRows?: boolean;
  bookPick?: BookPick;
  preview?: ChartPreviewed;
  /** The market's last day by the hour, drawn until its candles are here. */
  day?: readonly VenueCandle[] | null;
}) {
  const reads = useContext(VenueReadContext);
  const p = perpsCopy.useCopy().t;
  const { t } = perpsChartCopy.useCopy();
  const venue = useVenueApi();
  const { timeZone, language, accessibleColours } = usePreferences();
  const ownView = useChartView(testId);
  const [{ range, picked, volume = true }, saveView] = heldView ?? ownView;
  const ownBook = useState<boolean | null>(null);
  const [bookPicked, setBookOpen] = bookPick ?? ownBook;
  const [leftOut, watchSize] = useLeftOut();
  const bookOpen = !leftOut.tools && (bookPicked ?? (bookStartsOpen && !leftOut.book));
  const bookId = useId();
  const menuId = useId();
  const symbol = market.symbol;
  const [drawnHost, setHost] = useState<ChartHost | null>(null);
  const host = drawnHost?.symbol === symbol ? drawnHost : null;
  const [menu, setMenu] = useState<{ id: DeskChartMenu; at: CSSProperties } | null>(null);
  const [readout, setReadout] = useState<HTMLDivElement | null>(null);
  const [volumeValue, setVolumeValue] = useState<HTMLSpanElement | null>(null);
  const menus = useRef<HTMLDivElement>(null);
  const { switches, favourites, setFavourite } = useDeskChartSwitches();
  const keepFavourite = useSteady(setFavourite);
  const [dateOpen, setDateOpen] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const menuKeys = useRef<Partial<Record<DeskChartMenu, HTMLButtonElement | null>>>({});
  const panelMenu = useRef<HTMLButtonElement>(null);
  const closeMenu = (refocus = true) => {
    const key = !menu ? null : leftOut.tools ? panelMenu.current : menuKeys.current[menu.id];
    setMenu(null);
    if (refocus) key?.focus();
  };
  const [autoScale, setAutoScale] = useAutoScale(host);
  const turnAutoScale = useSteady(setAutoScale);
  const chartMarkets = useVenueChartMarkets();
  const venueFallbackSource = useMemo<ChartSource>(
    () => ({
      kind: 'venue',
      venueId,
      venueName,
      test,
      intervals: CHART_INTERVALS,
      asOf: 0,
      markets: [],
    }),
    [venueId, venueName, test],
  );
  const source = chartMarkets.status === 'ready' ? chartMarkets.data : venueFallbackSource;
  const compareMarkets = chartMarkets.status === 'ready' ? chartMarkets.data.deskMarkets : NO_MARKETS;
  const servedIntervals = useSame(menuIntervals(source.kind === 'venue' ? source.intervals : CHART_INTERVALS));
  const shownFavourites = useSame(servedFavourites(favourites, servedIntervals));
  const unoffered = unofferedChartInterval(useLocation(), servedIntervals);
  const { interval, limit } = range ? rangeRead(range, Date.now()) : { interval: picked, limit: CANDLE_LIMIT };
  const base = baseOf(interval);
  const depth = baseDepth(interval, limit);
  const candleKey = candleKeyOf(symbol, base, depth);
  const unverified = useUnverified();
  const candles = useVenueRead(
    (signal) => venue.candles(symbol, base, depth, signal),
    candleKey,
    VENUE_POLL_MS,
    liveCandles(symbol, base, depth),
    VENUE_POLL_MS,
    true,
  );
  useMarketExpected(followsRows, (next) => {
    readAhead(candleKeyOf(next, base, depth), (signal) => venue.candles(next, base, depth, signal));
    readAhead(`best:${next}`, (signal) => venue.bestPrices(next, signal));
    readAhead(`venue-book-20:${next}`, (signal) => venue.book(next, 20, signal));
    readAhead(`venue-tape:${next}`, (signal) => venue.trades(next, 30, signal));
  });
  const clockOffsetMs = useReadClock(candles.data?.asOf ?? null);
  const [newestTrade, setNewestTrade] = useState<NewestTrade | null>(null);
  const candleNow = useFreshStep(candles.data, intervalMs(base));
  const read = useMemo(
    () => (candles.data && candleNow !== null ? venueChartCandles(candles.data.value, interval, candleNow, limit) : null),
    [candles.data, candleNow, interval, limit],
  );
  /** A held key passes many markets a second. A part added to the page restyles the whole desk, so those wait until a person stays. */
  const passes = preview !== undefined && preview.rest !== 'staying';
  const readKey = `${symbol}:${interval}:${limit}:${range ?? ''}`;
  const waits = candles.failure !== null && isReadHeld(candles.failure);
  const kept = useKeptCandles(read, candles.failure !== null && !(preview && waits), interval, readKey, symbol);
  const day = useMemo(() => (keptDay ? venueChartCandles(keptDay, '1h', Date.now(), DAY_BARS) : null), [keptDay]);
  const sketched = kept.chart === null && day !== null && (candles.failure === null || waits || preview !== undefined);
  const {
    reading,
    chart: recent,
    interval: chartInterval,
    key: chartKey,
  } = sketched ? { reading: true, chart: day, interval: '1h' as const, key: `${symbol}:day` } : kept;
  const now = useNow(2_000);
  const seenAt = useSeenAt(String(useFreshStep(candles.data, 1_000) ?? '') || null);
  const feed = useMemo(
    () => deskFeed(read, candles.failure !== null, candles.live === true, seenAt, now, candles.reload),
    [read, candles.failure, candles.live, seenAt, now, candles.reload],
  );
  const data = useDeskDataStatus({
    market,
    feed,
    now,
    newestTradeMs: newestTrade?.symbol === symbol ? newestTrade.ms : null,
    asOf: source.kind === 'venue' ? source.asOf : 0,
  });
  const { t: ct } = chartsCopy.useCopy();
  const { t: vt } = venueCopy.useCopy();
  const status = useSame(data.status);
  const { t: practiceWords } = practiceCopy.useCopy();
  const away = usePricesAway(symbol);
  const entryStop = away ? awayText(practiceWords, away) : refusalText(data.stop, ct);
  const statusTime = (ms: number) => stamp(ms, timeZone);
  const priceSource = useDeskPriceSource(symbol, chartInterval, limit);
  const pickBasis = useSteady(priceSource.pick);
  const onMark = priceSource.basis === 'mark';
  const older = useOlderCandles({
    host,
    recent,
    chartKey,
    interval: chartInterval,
    fillsView: !onMark && !passes,
    read: (before) => venue.candles(symbol, baseOf(chartInterval), OLDER_PAGE, undefined, before),
  });
  const readBack = useFurthestBack(older.reach);
  const loaded = onMark ? priceSource.bars : older.bars;
  const replay = useDeskReplay(`${chartKey}:${priceSource.basis}`);
  const replaying = replay.active !== null;
  const chart = replay.drawn(loaded);
  const behind = onMark || replaying ? false : older.behind;
  const labels = useMemo(
    () => ({
      buy: t('Side buy'),
      sell: t('Side sell'),
      open: t('O'),
      high: t('H'),
      low: t('L'),
      close: t('C'),
      volume: t('Candle volume'),
      change: t('Candle change'),
      chart: t('Chart of', { symbol: deskName(symbol) }),
    }),
    [t, symbol],
  );
  const look = useContext(ChartLookContext);
  useCrosshairSnap(host, snapOf(look, look.mode === 'line' || look.mode === 'area' ? 'line' : 'bars'));
  const extremes = look.highLow && chart ? highLowOf(chart) : null;
  const highLine = extremes?.high;
  const lowLine = extremes?.low;
  const extremeLines = useMemo<ChartOrderLine[]>(
    () =>
      highLine && lowLine
        ? [
            { price: highLine, side: 'buy', tone: 'neutral', dashed: true, title: t('High line') },
            { price: lowLine, side: 'sell', tone: 'neutral', dashed: true, title: t('Low line') },
          ]
        : [],
    [highLine, lowLine, t],
  );
  const { t: ft } = futuresVenueCopy.useCopy();
  const { owner } = layers;
  const accountPollMs = useAccountPollMs(owner);
  const protections = useVenueRead(
    async (signal) => (owner ? venue.protections(owner, signal) : null),
    `protections:${owner ?? ''}`,
    accountPollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const { hideBalances } = useDeskView();
  const optionLines = useSame(useOptionOrderLines(market.baseAsset, look.optionOrders));
  const optionHeld = useSame(useOptionPositionLines(market.baseAsset, look.openPositions && look.optionPositions));
  const held = layers.position;
  const inSummit = useSummit();
  const desktop = useAppProduct() === 'desktop';
  const phoneSpot = desktop || inSummit ? undefined : spot;
  const exits = useMemo(
    () =>
      !inSummit || !layers.exits
        ? NO_LINES
        : layers.exits.map((line) => ({ ...line, dashed: true, title: t(line.kind === 'stop' ? 'Mark stop' : 'Mark target') })),
    [inSummit, layers.exits, t],
  );
  const ownLines = useMemo(
    () =>
      hideBalances
        ? NO_LINES
        : [
            ...exits,
            ...layers.lines,
            ...layers.orderLines,
            ...engineProtectionLines(symbol, protections.data?.protections ?? null, held, look, ft),
          ],
    [hideBalances, exits, layers.lines, layers.orderLines, symbol, protections.data, held, look, ft],
  );
  const handles = preview ? undefined : layers.orders;
  const entryHandle = desktop && !replaying && !!handles && !!held && !leftOut.tags;
  const chartLines = useMemo(
    () =>
      [...ownLines, ...(hideBalances ? NO_LINES : [...optionLines, ...optionHeld])]
        .map((line) => {
          if (!leftOut.tags) return entryHandle && line.entry ? { ...line, axisOnly: true } : line;
          const side = t(line.side === 'buy' ? 'Side buy' : 'Side sell');
          return { ...line, title: line.entry?.side ?? (line.kind && line.kind !== 'entry' ? t(MARK_WORDS[line.kind]) : side) };
        })
        .concat(extremeLines),
    [ownLines, hideBalances, optionLines, optionHeld, extremeLines, entryHandle, leftOut.tags, t],
  );
  const tickerRead = useVenueTickers({ withMarks: false });
  const tickers = useMemo(() => deskPrices(tickerRead), [tickerRead]);
  const drawnBefore = useRef(false);
  if (chart !== null) drawnBefore.current = chart.length > 0;
  else if (candles.failure) drawnBefore.current = false;
  const firstRead = chart === null && candles.failure === null;
  const latest = chart?.[chart.length - 1];
  const priceStep = useChartPriceStep(market, latest?.c ?? null, spot !== undefined && inSummit);
  const latestText = latest ? priceFormat(priceStep, language).formatter(chartValue(latest.c)) : '';
  useLatestLabel(host, {
    price: latest?.c,
    text: look.mainName ? `${symbol} ${latestText}` : latestText,
    shown: look.mainMarkers && look.mainPriceLabel,
    behind,
  });
  const ticker = useAtVenueMark(tickers.status === 'ready' ? tickers.data[symbol] : undefined);
  const setView = (next: ChartView) => {
    if (next.picked !== picked || next.range !== range) revealPhonePlot(host);
    saveView(next);
  };
  const showView = useSteady(setView);
  const pickInterval = useSteady((id: ChartInterval) => setView({ range: null, picked: id, volume }));
  const endMenu = useSteady(closeMenu);
  const toolsMarket = useMemo(() => deskMarketOf(market, compareMarkets), [market, compareMarkets]);
  const pressMenu = useSteady((id: DeskChartMenu, key: HTMLButtonElement) => {
    if (menu?.id === id) return closeMenu();
    flushSync(() => setMenu({ id, at: under(key, MENU_WIDTH_REM[id]) }));
    document.getElementById(`${menuId}-${id}`)?.focus({ preventScroll: true });
  });
  const orders = String(layers.openOrders);
  const position = held
    ? t(held.side === 'long' ? 'Position long' : 'Position short', {
        size: hideBalances ? HIDDEN_MASK : displayAmount(held.size),
        base: deskName(market.baseAsset),
        count: orders,
      })
    : t('Position none', { symbol: deskName(symbol), count: orders });

  const panel = (
    <section
      ref={watchSize}
      className="rd chart-panel pd-panel"
      aria-label={name ?? p('Chart')}
      data-testid={preview ? `${testId}-preview` : testId}
      data-type="chart"
    >
      <ChartHead
        head={head}
        name={name ?? p('Chart')}
        symbol={symbol}
        interval={sketched ? chartInterval : interval}
        dayDiff={ticker?.change24h ?? null}
        dayPct={ticker?.changePct24h ?? null}
        closedAt={ticker?.sinceClose?.at}
        lastOtherwise={unverified ? latest?.c : preview ? (ticker?.last ?? undefined) : undefined}
        previewed={preview !== undefined}
        onNewestTrade={setNewestTrade}
        status={status}
        menuId={menuId}
        menuOpen={menu?.id ?? null}
        menuKeys={menuKeys}
        panelMenu={panelMenu}
        leftOut={leftOut}
        intervals={leftOut.foot ? servedIntervals : NO_INTERVALS}
        pickInterval={pickInterval}
        menus={menus}
        pressMenu={pressMenu}
        bookId={bookId}
        bookOpen={bookOpen}
        openBook={setBookOpen}
        basis={priceSource.basis}
        pickBasis={pickBasis}
        replaying={replaying}
        newsOpen={newsOpen}
        openNews={setNewsOpen}
        openDate={setDateOpen}
        openReplay={setReplayOpen}
        alertItems={alertItems}
      />
      <ChartSourceContext.Provider value={source}>
        <div
          className="pdc pd-panel-body"
          data-book={bookOpen ? 'open' : 'closed'}
          data-market={symbol}
          data-testid="venue-market"
          data-featureset={describeFeatureset(PERP_DESK)}
        >
          <div className="pdc-main" data-testid="venue-chart">
            <OrderBar
              symbol={symbol}
              spot={spot !== undefined}
              stop={entryStop}
              position={position}
              toTicket={layers.toTicket}
              readoutAt={setReadout}
            />
            {phoneSpot ? (
              <div className="pdc-spot" data-testid="perps-chart-spot">
                <SpotFigures market={market} />
                <div className="timeframe-row pdc-intervals" role="group" aria-label={t('Chart intervals')} onKeyDown={moveFocusByArrow}>
                  {CHART_INTERVALS.map((id) => (
                    <Button
                      key={id}
                      tone="bare"
                      className={range === null && id === picked ? 'tf is-active' : 'tf'}
                      aria-pressed={range === null && id === picked}
                      onClick={() => setView({ range: null, picked: id, volume })}
                    >
                      {intervalLabel(id)}
                    </Button>
                  ))}
                </div>
                {phoneSpot.tools ? <div className="pdc-spot-tools">{phoneSpot.tools}</div> : null}
              </div>
            ) : null}
            <ChartReadProblem
              symbol={symbol}
              venueName={venueName}
              failure={candles.failure}
              reload={candles.reload}
              offersRetry={inSummit}
              said={waits && (chart === null || reading)}
            />
            <PricesAway away={away} />
            {candles.failure || away ? null : <StatusBanner status={status} format={statusTime} />}
            {unoffered ? (
              <p className="lt-note" role="status" data-testid="perps-chart-interval-note" data-code="trade.datafeed.interval_unsupported">
                <b>{ct('Interval not offered title', { interval: unoffered })}</b>{' '}
                {ct('Interval not offered body', { current: intervalLabel(interval) })}
              </p>
            ) : null}
            {priceSource.refusal ? (
              <p className="lt-note" role="status" data-testid="perps-chart-source-note" data-code={BASIS_UNPUBLISHED}>
                {t(`Source refused ${priceSource.refusal.why}`, { source: t(`Source name ${priceSource.refusal.basis}`) })}
              </p>
            ) : null}
            <div
              className="chart-body"
              aria-busy={reading || firstRead || priceSource.reading || undefined}
              data-source={priceSource.basis}
            >
              {chart === null && waits ? (
                <p className="lt-note" role="status">
                  {vt('Read held')}
                </p>
              ) : chart === null && candles.failure ? (
                <StateBlock kind="empty" title={t('No chart from venue', { venue: venueName })} />
              ) : chart === null && !drawnBefore.current ? (
                <p className="lt-note" role="status">
                  {t('Reading the venue')}
                </p>
              ) : chart?.length === 0 ? (
                <StateBlock kind="empty" title={t('No trades in this period')} />
              ) : (
                <PriceChart
                  candles={chart ?? NO_BARS}
                  mode={look.mode}
                  colourToken={chartColourToken(look, accessibleColours)}
                  interval={chartInterval}
                  resetKey={`${chartKey}:${priceSource.basis}${replaying ? `:replay:${replay.run}` : ''}`}
                  tickSize={priceStep}
                  orderLines={chartLines}
                  fills={NO_FILLS}
                  timeZone={zoneName(timeZone)}
                  labels={labels}
                  onHost={(drawn) => {
                    setHost(drawn);
                    onHost?.(drawn);
                  }}
                  symbol={symbol}
                  view={switches}
                  legendAt={readout}
                  volumeAt={volumeValue}
                  showVolume={volume && !onMark}
                  bare
                  opensAt={range || sketched ? undefined : OPENS_AT}
                  behind={behind}
                  stopsAtFirst={!onMark && !replaying && older.state === 'ended'}
                  keys={t('Chart keys')}
                />
              )}
              {chart !== null && chart.length > 0 && !onMark ? (
                <div className="volume-line" data-testid="perps-chart-volume">
                  <span className="volume-head">
                    <span>{t('Volume')}</span>
                    <span ref={setVolumeValue} aria-hidden="true" />
                  </span>
                  <Button
                    tone="bare"
                    className="volume-fold"
                    aria-expanded={volume}
                    aria-label={volume ? t('Hide volume') : t('Show volume')}
                    title={volume ? t('Hide volume') : t('Show volume')}
                    data-testid="perps-chart-volume-fold"
                    onClick={() => setView({ range, picked, volume: !volume })}
                  >
                    <ChevronUp size={12} aria-hidden className="icon" />
                  </Button>
                </div>
              ) : null}
              {reading || preview || (firstRead && drawnBefore.current) ? (
                <p className="lt-note chart-reading" role="status" hidden={!(reading || firstRead)}>
                  {waits ? vt('Read held') : t('Reading the venue')}
                </p>
              ) : !onMark &&
                !replaying &&
                older.atStart &&
                (older.state !== 'idle' || older.readBack) &&
                loaded !== null &&
                loaded.length > 0 ? (
                <p
                  className="older-note"
                  role="status"
                  data-testid="perps-chart-older"
                  data-state={older.state}
                  data-bars={loaded.length}
                  data-from={loaded[0]!.t}
                >
                  {older.state === 'reading' || older.state === 'failed'
                    ? t(`Older ${older.state}`)
                    : `${t('Older depth', { count: loaded.length, from: statusTime(loaded[0]!.t) })} ${t(
                        older.state === 'ended' ? 'Older ended' : 'Older more',
                      )}`}
                </p>
              ) : null}
              <PriceScaleEdge host={host} />
              {leftOut.tags ? null : <OffRangeLines host={host} lines={ownLines} tick={priceStep} countsDown={!replaying} />}
              <AxisMarks host={host} on={leftOut.tags} last={latest?.c} countsDown={!replaying} />
              {inSummit ? <TagRoom host={host} lines={ownLines} showsRange={range !== null} /> : null}
              {replaying || passes ? null : (
                <CandleCountdown
                  host={host}
                  bars={chart ?? NO_BARS}
                  interval={chartInterval}
                  offsetMs={clockOffsetMs}
                  pinned
                  worded={inSummit}
                />
              )}
              {preview || ownLines.length === 0 ? null : (
                <ul className="sr-only" aria-label={t('Account lines')} data-testid="chart-account-lines">
                  {ownLines.map((line, n) => (
                    <li key={n} data-testid="chart-account-line" data-price={line.price} data-tone={line.tone ?? line.side}>
                      {t('Account line', { title: line.title ?? '', price: priceAtTick(line.price, priceStep) })}
                    </li>
                  ))}
                </ul>
              )}
              {hideBalances || optionLines.length === 0 ? null : (
                <ul className="sr-only" aria-label={t('Option order lines')} data-testid="chart-option-lines">
                  {optionLines.map((line, n) => (
                    <li key={n} data-testid="chart-option-line" data-price={line.price}>
                      {t('Option order line', { contract: line.title ?? '', price: displayAmount(line.price) })}
                    </li>
                  ))}
                </ul>
              )}
              {hideBalances || optionHeld.length === 0 ? null : (
                <ul className="sr-only" aria-label={t('Option position lines')} data-testid="chart-option-positions">
                  {optionHeld.map((line, n) => (
                    <li key={n} data-testid="chart-option-position" data-price={line.price}>
                      {t('Option position line', { contract: line.title ?? '', price: displayAmount(line.price) })}
                    </li>
                  ))}
                </ul>
              )}
              {onAlertAt && !replaying ? <PriceBell host={host} bars={chart ?? NO_BARS} onAlert={onAlertAt} /> : null}
            </div>
            {dateOpen && !onMark && !replaying ? (
              <DeskGoToDate
                key={chartKey}
                host={chart !== null && chart.length > 0 ? host : null}
                venueName={venueName}
                reach={older.reach}
                onClose={() => setDateOpen(false)}
              />
            ) : null}
            {newsOpen ? <SymbolNews key={symbol} id={`${menuId}-news`} symbol={symbol} onClose={() => setNewsOpen(false)} /> : null}
            {replayOpen && loaded !== null && loaded.length > 0 ? (
              <DeskBarReplay bars={loaded} replay={replay} onClose={() => setReplayOpen(false)} />
            ) : null}
            {passes || (preview && reading) ? null : (
              <ChartTools
                key={`tools:${symbol}`}
                idPrefix={menuId}
                root={menus}
                host={chart !== null && chart.length > 0 ? host : null}
                bars={chart ?? NO_BARS}
                market={toolsMarket}
                markets={compareMarkets}
                interval={chartInterval}
                open={menu}
                onClose={endMenu}
                own={own}
                small={leftOut.tags}
                needsFrom={onMark || replaying || range ? undefined : readBack}
              />
            )}
            <Fragment key={`orders:${symbol}`}>
              {handles?.(chart !== null && chart.length > 0 && !replaying && !leftOut.tags ? host : null)}
            </Fragment>
            {preview ? null : (
              <DeskChartAlerts
                key={`alerts:${symbol}`}
                host={chart !== null && chart.length > 0 && !replaying ? host : null}
                market={market}
                levels={switches.alertLevels}
              />
            )}
            <ChartFoot
              symbol={symbol}
              range={range}
              picked={picked}
              volume={volume}
              interval={interval}
              served={servedIntervals}
              favourites={shownFavourites}
              setFavourite={keepFavourite}
              setView={showView}
              menus={menus}
              chartOf={chartOf}
              host={host}
              session={latest && market.session.known ? market.session.value : null}
              newestMs={latest?.t ?? 0}
              autoScale={autoScale}
              setAutoScale={turnAutoScale}
              still={preview !== undefined}
            />
          </div>
          <BookColumn
            id={bookId}
            market={market}
            venueName={venueName}
            layers={layers}
            hidden={!bookOpen}
            spot={spot ? { onPickPrice: phoneSpot?.onPickPrice } : undefined}
          />
        </div>
        {spot?.below && (phoneSpot || spot.domOpen) ? (
          <div className="pdc-below" data-testid="perps-chart-below">
            {spot.below}
          </div>
        ) : null}
      </ChartSourceContext.Provider>
    </section>
  );
  return preview ? (
    <VenueReadContext.Provider value={preview.rest === 'staying' ? reads : ONLY_WHAT_IS_KNOWN}>{panel}</VenueReadContext.Provider>
  ) : (
    panel
  );
}

const autoScaleOf = (host: ChartHost | null) => (host ? host.chart.priceScale('right').options().autoScale !== false : true);

function useAutoScale(host: ChartHost | null): [boolean, (on: boolean) => void] {
  const [held, setHeld] = useState({ host, on: autoScaleOf(host) });
  if (held.host !== host) setHeld({ host, on: autoScaleOf(host) });
  const read = () => {
    const on = autoScaleOf(host);
    if (on !== held.on) setHeld({ host, on });
  };
  const win = typeof window === 'undefined' ? null : window;
  useEventListener(win, 'pointerup', read);
  useEventListener(host?.element ?? null, 'wheel', read, { passive: true });
  useEventListener(host?.element ?? null, 'dblclick', read);
  return [held.host === host ? held.on : autoScaleOf(host), (on) => setHeld({ host, on })];
}

function menuIntervals(served: readonly string[]): ListedInterval[] {
  return [...CHART_INTERVALS, ...MORE_INTERVALS].filter((id) => served.includes(baseOf(id))).sort((a, b) => intervalMs(a) - intervalMs(b));
}

const servedFavourites = (favourites: readonly string[], served: readonly ListedInterval[]): ListedInterval[] =>
  favourites.filter((id): id is ListedInterval => (served as readonly string[]).includes(id));

const decimalsOf = (step: string) => step.split('.')[1]?.length ?? 0;

interface BookColumnProps {
  id: string;
  market: VenueMarket;
  venueName: string;
  layers: ChartLayers;
  only?: 'book' | 'tape';
  spot?: Pick<SpotChart, 'onPickPrice'>;
}

function useBookChoice(symbol: string, only: BookColumnProps['only'], spot: boolean) {
  const [tab, setTab] = useState<'book' | 'tape'>(only ?? 'book');
  const [zoom, setZoom] = useState<number>(spot ? BOOK_ZOOM.length - 1 : BOOK_ZOOM_OPEN);
  const [ownSize, setSize] = useState<string | null>(null);
  const [sizeFor, setSizeFor] = useState(symbol);
  const [hidePnl, setHidePnl] = useState(false);
  if (sizeFor !== symbol) {
    setSizeFor(symbol);
    setSize(null);
  }
  return { tab, setTab, zoom, setZoom, ownSize, setSize, hidePnl, setHidePnl };
}

export function BookColumn({ hidden = false, ...props }: BookColumnProps & { hidden?: boolean }) {
  const { t } = perpsChartCopy.useCopy();
  const choice = useBookChoice(props.market.symbol, props.only, props.spot !== undefined);
  const { only } = props;
  return (
    <aside
      className="pdc-book"
      id={props.id}
      aria-label={t('Book and trades')}
      data-testid={only ? `perps-${only}-alone` : 'venue-book-tape'}
      data-only={only}
      hidden={hidden}
    >
      {hidden ? null : <ShownBook {...props} choice={choice} />}
    </aside>
  );
}

function ShownBook({ id, market, venueName, layers, only, spot, choice }: BookColumnProps & { choice: ReturnType<typeof useBookChoice> }) {
  const { t } = perpsChartCopy.useCopy();
  const { timeZone } = usePreferences();
  const { tab, setTab, zoom, setZoom, ownSize, setSize, hidePnl, setHidePnl } = choice;
  const inSummit = useSummit();
  const symbol = market.symbol;
  const book = useVenueBook(symbol, BOOK_DEPTH);
  const smallestAt = (price: string | null) => smallestSize(price, market.lotSize, market.minOrderNotional ?? null);
  const size = ownSize ?? smallestAt(book.data?.value.bids[0]?.price ?? (market.mark.known ? market.mark.value : null));
  const lot = parseAmount(market.lotSize);
  const typed = /^\d+(\.\d+)?$/.test(size.trim()) ? parseAmount(size.trim()) : null;
  const atSmallest = typed !== null && typed <= lot;
  const stepSize = (direction: 1 | -1) => {
    const now = typed ?? 0n;
    const next = now + BigInt(direction) * lot;
    setSize(formatAmount(next < lot ? lot : next));
  };
  const pickSize = (price: string | null, side: 'ask' | 'bid') => (side === 'ask' ? size : (ownSize ?? smallestAt(price)));
  const pick = (price: string, side: 'ask' | 'bid') =>
    layers.toTicket(side === 'ask' ? 'buy' : 'sell', { price, size: pickSize(price, side) });
  const lastSide = (): 'ask' | 'bid' => ((layers.ticketSide ?? 'buy') === 'buy' ? 'ask' : 'bid');
  const pickLast = (price: string) => pick(price, lastSide());
  const unverified = useUnverified();
  const tape = useVenueTape(symbol, TAPE_ROWS);
  const levels = BOOK_ZOOM[zoom]!;
  const asks = book.data?.value.asks.slice(0, levels) ?? [];
  const postOnly = layers.limitTif === 'ALO';
  const limitAt = (postOnly ? book.data?.value.bids[0]?.price : book.data?.value.asks[0]?.price) ?? null;
  const bids = book.data?.value.bids.slice(0, levels) ?? [];
  const rows = [...asks, ...bids, ...(tape.data?.value ?? [])];
  const onTick = columnFormat(
    rows.map((r) => r.price),
    market.tickSize,
  );
  const onLot = columnFormat(
    rows.map((r) => r.amount),
    market.lotSize,
  );
  const printTime = (iso: string) => clockTime(iso, timeZone, { seconds: true });
  const ladder = book.data ? (
    <BookLadder
      {...withDepth(asks, bids)}
      formatPrice={onTick}
      formatAmount={onLot}
      spread={spreadText(bids[0]?.price, asks[0]?.price, t)}
      last={tape.data?.value[0]?.price}
      lastMarks={{ 'data-testid': 'perps-book-last' }}
      labels={{
        caption: t('Order book'),
        price: t('Price col', { quote: market.quoteAsset }),
        amount: t('Size col', { base: deskName(market.baseAsset) }),
        spread: t('Spread'),
        last: t('Last trade'),
        pick: spot?.onPickPrice
          ? (price) => t('Pick price', { price })
          : (price, side, level) =>
              t(side === 'ask' ? 'Pick ask' : 'Pick bid', { price, size: pickSize(level.price, side), base: deskName(market.baseAsset) }),
        pickLast: (price) => {
          const side = lastSide();
          const raw = tape.data?.value[0]?.price ?? null;
          return t(side === 'ask' ? 'Pick last long' : 'Pick last short', {
            price,
            size: pickSize(raw, side),
            base: deskName(market.baseAsset),
          });
        },
      }}
      onPick={spot?.onPickPrice ?? pick}
      onPickLast={spot?.onPickPrice ? undefined : pickLast}
      rowMarks={(_, side) => ({ 'data-testid': spot ? 'venue-book-row' : 'perps-book-row', 'data-side': side })}
      priceMarks={{ 'data-testid': spot ? 'venue-book-price' : 'perps-book-price' }}
      amountMarks={{ 'data-testid': spot ? 'venue-book-amount' : 'perps-book-amount' }}
    />
  ) : (
    <p className="lt-note" role="status">
      {t('Reading the venue')}
    </p>
  );
  const prints =
    tape.data && tape.data.value.length === 0 ? (
      <p className="lt-note">{t('No print')}</p>
    ) : tape.data ? (
      <TradeTape
        prints={tape.data.value.map((print) => ({
          id: print.tradeId,
          price: print.price,
          amount: print.amount,
          side: print.takerSide ?? null,
          time: printTime(print.tradedAt),
        }))}
        formatPrice={onTick}
        formatAmount={onLot}
        labels={{
          caption: t('Last trades'),
          time: t('Time'),
          price: t('Price col', { quote: market.quoteAsset }),
          amount: t('Size col', { base: deskName(market.baseAsset) }),
          side: (side) => (side === 'buy' ? t('Taker buy') : side === 'sell' ? t('Taker sell') : t('Side not published')),
        }}
        onPick={spot?.onPickPrice}
        rowMarks={(print) =>
          spot
            ? { 'data-testid': 'venue-tape-row', 'data-trade-id': print.id, 'data-side': print.side ?? 'unknown' }
            : { 'data-testid': 'perps-tape-row', 'data-side': print.side ?? 'unknown' }
        }
        priceMarks={spot ? { 'data-testid': 'venue-tape-price' } : undefined}
        amountMarks={spot ? { 'data-testid': 'venue-tape-amount' } : undefined}
      />
    ) : (
      <p className="lt-note" role="status">
        {unverified && tape.failure ? tape.failure.message : t('Reading the venue')}
      </p>
    );
  return (
    <>
      {only === 'tape' ? null : (
        <>
          {spot ? null : <PnlHead market={market} layers={layers} hidePnl={hidePnl} setHidePnl={setHidePnl} />}
          <div
            className="pdc-sides"
            role="group"
            aria-label={t('Book and trades')}
            data-testid="perps-book-sides"
            data-lit-keys={only ? 'ladder' : 'tight'}
          >
            <Button
              tone="up"
              size="sm"
              aria-label={t(spot ? 'Ticket buy' : 'Ticket long', { symbol: deskName(symbol) })}
              data-testid="perps-book-long"
              onClick={() => layers.toTicket('buy', { size })}
            >
              {t(spot ? 'Buy' : 'Long')}
            </Button>
            <span className="pdc-size" data-testid="perps-book-size" data-lit-keys={only ? 'track' : 'stepper'}>
              <Button
                tone="quiet"
                size="sm"
                aria-label={t('Less size', { base: deskName(market.baseAsset) })}
                disabled={atSmallest}
                onClick={() => stepSize(-1)}
              >
                <Minus aria-hidden="true" />
              </Button>
              <DecimalInput
                aria-label={t('Ladder size', { base: deskName(market.baseAsset) })}
                value={size}
                onValueChange={setSize}
                precision={decimalsOf(market.lotSize)}
                tick={market.lotSize}
                min={market.lotSize}
              />
              <Button tone="quiet" size="sm" aria-label={t('More size', { base: deskName(market.baseAsset) })} onClick={() => stepSize(1)}>
                <Plus aria-hidden="true" />
              </Button>
            </span>
            <Button
              tone="down"
              size="sm"
              aria-label={t(spot ? 'Ticket sell' : 'Ticket short', { symbol: deskName(symbol) })}
              data-testid="perps-book-short"
              onClick={() => layers.toTicket('sell', { size })}
            >
              {t(spot ? 'Sell' : 'Short')}
            </Button>
            <Button
              tone="up"
              size="sm"
              className="pdc-limit"
              data-testid="perps-book-long-limit"
              aria-label={
                limitAt
                  ? t(spot ? 'Ticket buy limit' : 'Ticket long limit', { symbol: deskName(symbol), price: onTick(limitAt) })
                  : undefined
              }
              title={limitAt ? undefined : t('Long limit unread')}
              disabled={!limitAt}
              onClick={() => limitAt && layers.toTicket('buy', { price: limitAt, size })}
            >
              {t(spot ? 'Buy limit' : 'Long limit')}
              <span className="pdc-limit-price" data-testid="perps-book-long-limit-price">
                {limitAt ? onTick(limitAt) : '—'}
              </span>
            </Button>
          </div>
        </>
      )}
      {only ? null : (
        <Tabs
          id={`${id}-tabs`}
          items={[
            { value: 'book', label: t('Order book') },
            { value: 'tape', label: t('Last trades') },
          ]}
          value={tab}
          onChange={(x) => setTab(x as typeof tab)}
        />
      )}
      <ReadProblem
        failure={book.failure ?? (unverified ? null : tape.failure)}
        venueName={venueName}
        retry={inSummit ? (book.failure ? book.reload : tape.reload) : undefined}
      />
      {only ? (
        tab === 'book' ? (
          ladder
        ) : (
          prints
        )
      ) : (
        <>
          <TabPanel id={`${id}-tabs`} value="book" current={tab}>
            {ladder}
          </TabPanel>
          <TabPanel id={`${id}-tabs`} value="tape" current={tab}>
            {prints}
          </TabPanel>
        </>
      )}
      {only === 'tape' ? null : (
        <div className="pdc-book-foot">
          <BookAsOf data={book.data} timeZone={timeZone} />
          {layers.flatten ? <LadderFlatten market={market} layers={layers} flatten={layers.flatten} /> : null}
          <span className="pdc-zoom" data-lit-keys="joined">
            <Button
              tone="quiet"
              size="sm"
              aria-label={t('Zoom out')}
              title={t('Zoom out')}
              disabled={tab !== 'book' || zoom === BOOK_ZOOM.length - 1}
              data-testid="perps-book-zoom-out"
              onClick={() => setZoom((z) => Math.min(BOOK_ZOOM.length - 1, z + 1))}
            >
              <ZoomOut aria-hidden="true" />
            </Button>
            <Button
              tone="quiet"
              size="sm"
              aria-label={t('Zoom in')}
              title={t('Zoom in')}
              disabled={tab !== 'book' || zoom === 0}
              data-testid="perps-book-zoom-in"
              onClick={() => setZoom((z) => Math.max(0, z - 1))}
            >
              <ZoomIn aria-hidden="true" />
            </Button>
          </span>
        </div>
      )}
    </>
  );
}

function PnlHead({
  market,
  layers,
  hidePnl,
  setHidePnl,
}: {
  market: VenueMarket;
  layers: ChartLayers;
  hidePnl: boolean;
  setHidePnl: (hide: boolean) => void;
}) {
  const { t } = perpsChartCopy.useCopy();
  const { hideBalances } = useDeskView();
  const owner = layers.owner;
  const history = useAccountHistory(owner, 'day');
  const [position] = useAtMarks(layers.position ? [layers.position] : []);
  if (useUnverified()) return null;
  if (!owner)
    return (
      <p className="lt-note pdc-pnl" data-testid="perps-book-pnl">
        {t('No wallet')}
      </p>
    );
  const day = dayPnl(history.data?.value.pnl ?? null);
  const quote = perpUnit(history.data?.value?.asset ?? market.quoteAsset);
  const masked = hideBalances || hidePnl;
  const money = (v: string, written: (bare: string) => string) =>
    masked ? HIDDEN_MASK : `${v.startsWith('-') ? '−' : '+'}${written(v.replace(/^-/, ''))} ${quote}`;
  const direction = (v: string) => (masked ? undefined : v.startsWith('-') ? 'down' : /[1-9]/.test(v) ? 'up' : 'flat');
  const open = position?.unrealisedPnl ?? null;
  return (
    <div className="pdc-pnl" data-testid="perps-book-pnl">
      <dl className="pdc-pnl-figures">
        <div>
          <dt>{t('Open P&L')}</dt>
          <dd className="lt-num lt-signed" data-direction={open ? direction(open) : undefined} data-testid="perps-book-open-pnl">
            {open ? money(open, moneyAtCent) : '—'}
          </dd>
        </div>
        <div>
          <dt>{t('Day P&L')}</dt>
          <dd
            className="lt-num lt-signed"
            data-direction={layers.position && day ? direction(day) : undefined}
            data-testid="perps-book-day-pnl"
          >
            {!layers.position
              ? '—'
              : day
                ? money(day, moneyAtCent)
                : history.data
                  ? t('Not published')
                  : history.failure
                    ? t('Not read')
                    : '…'}
          </dd>
        </div>
      </dl>
      {layers.flatten ? <LadderFlatten market={market} layers={layers} flatten={layers.flatten} head /> : null}
      <p className="pdc-orders lt-num" data-testid="perps-book-orders">
        {layers.position ? null : (
          <>
            <span>{layers.positionUnread ? t('Position not read') : t('No position')}</span>{' '}
          </>
        )}
        <span>{t('Open orders', { count: String(layers.openOrders) })}</span>
      </p>
      <Button
        tone="bare"
        size="sm"
        className="pdc-pnl-hide"
        data-testid="perps-book-hide-pnl"
        aria-pressed={hidePnl}
        aria-label={hidePnl ? t('Show pnl') : t('Hide pnl')}
        title={hidePnl ? t('Show pnl') : t('Hide pnl')}
        onClick={() => setHidePnl(!hidePnl)}
      >
        <DeskIcon name={hidePnl ? 'eye-off' : 'eye'} />
      </Button>
    </div>
  );
}

function BookAsOf({ data, timeZone }: { data: { asOf: string } | null | undefined; timeZone: Parameters<typeof stamp>[1] }) {
  const { t } = perpsChartCopy.useCopy();
  const bookAt = useFreshAsOf(data);
  const asOf = (iso: string) => (Number.isNaN(Date.parse(iso)) ? iso : stamp(iso, timeZone));
  return (
    <span className="lt-note pdc-book-at" data-testid="perps-book-as-of">
      {bookAt ? t('As of', { time: asOf(bookAt) }) : null}
    </span>
  );
}

function SpotBookAsOf({ data, timeZone }: { data: { asOf: string } | null | undefined; timeZone: Parameters<typeof stamp>[1] }) {
  const bookAt = useFreshAsOf(data);
  const asOf = (iso: string) => (Number.isNaN(Date.parse(iso)) ? iso : stamp(iso, timeZone));
  return <dd data-testid="venue-market-as-of">{bookAt ? asOf(bookAt) : '…'}</dd>;
}

function SpotFigures({ market }: { market: VenueMarket }) {
  const { t } = spotVenueCopy.useCopy();
  const venue = useVenueApi();
  const { timeZone } = usePreferences();
  const book = useVenueRead((signal) => venue.book(market.symbol, BOOK_DEPTH, signal), `venue-book:${market.symbol}`, VENUE_POLL_MS);
  const tape = useVenueTape(market.symbol, TAPE_ROWS);
  const last = tape.data?.value[0];
  const noLast = tape.data ? t('No print') : tape.failure ? UNKNOWN : t('Reading the venue');
  const bid = book.data?.value.bids[0];
  const ask = book.data?.value.asks[0];
  return (
    <dl className="pdc-figures" data-testid="venue-ticker">
      <div>
        <dt>{t('Last price')}</dt>
        <dd className="lt-num" data-testid="venue-last" data-trade-id={last?.tradeId}>
          {last ? `${displayAmount(last.price)} ${market.quoteAsset}` : noLast}
        </dd>
      </div>
      <div>
        <dt>{t('Best bid')}</dt>
        <dd className="lt-num" data-testid="venue-best-bid">
          {bid ? displayAmount(bid.price) : t('Side empty')}
        </dd>
      </div>
      <div>
        <dt>{t('Best ask')}</dt>
        <dd className="lt-num" data-testid="venue-best-ask">
          {ask ? displayAmount(ask.price) : t('Side empty')}
        </dd>
      </div>
      <div>
        <dt>{t('Market data as of')}</dt>
        <SpotBookAsOf data={book.data} timeZone={timeZone} />
      </div>
    </dl>
  );
}
