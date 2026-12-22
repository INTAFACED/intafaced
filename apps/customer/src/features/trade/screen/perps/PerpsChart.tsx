import { Depth } from '../summit/Depth';
import { useSummit } from '../summit/summit-context';
import { useContext, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ChevronUp, Minus, Plus, ZoomIn, ZoomOut } from 'lucide-react';
import type { DeskPanel } from '@intafaced/contracts/desk-layouts-preferences';
import { BookLadder, Button, HIDDEN_MASK, Menu, StateBlock, TradeTape, moveFocusByArrow, type MenuItemSpec } from '@intafaced/ui/lit';
import { DecimalInput, TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { chartValue } from '../../../../shared/chart-value';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { useUnverified } from '../../venue/public-reads';
import { useFreshAsOf, useFreshStep, useVenueRead } from '../../venue/shared-read';
import { liveCandles, useVenueBook, useVenueTape } from '../../venue/live-reads';
import { useDeviceSetting } from '../../hooks';
import { useEventListener } from '../../../../shared/outside';
import { ReadProblem, VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { SymbolNews } from '../../news/SymbolNews';
import type { VenueMarket } from '../../venue-api';
import type { ChartHost } from '../../../charts';
import { chartsHref } from '../../../charts';
import { describeFeatureset } from '../../../charts';
import { useVenueChartMarkets } from '../../../charts';
import { ChartLookContext, chartColourToken, highLowOf, snapOf } from '../../../charts';
import { CandleCountdown } from '../../../charts';
import { PriceBell } from '../../../charts';
import { OffRangeLines } from './OffRangeLines';
import { TagRoom } from './TagRoom';
import { PriceScaleEdge } from './PriceScaleEdge';
import { useLatestLabel } from '../../../charts';
import { useReadClock } from '../../../charts';
import { useCrosshairSnap } from '../../../../shared/crosshair-snap';
import { useLocation } from '../../../../app/location';
import { unofferedChartInterval } from './places';
import type { ChartOrderLine } from '../chart/PriceChart';
import type { VenuePrint } from '../../venue-api';
import { ChartSourceContext, type ChartSource } from '../chart/chart-source';
import type { DeskMarket } from '../desk/market';
import { isChartInterval } from '../desk/chart-setting';
import { CHART_INTERVALS, MORE_INTERVALS, type ChartInterval } from '../chart/candles';
import { TIMEFRAME_MS } from '@intafaced/exchange-contract/schemas';
import { PriceChart } from '../chart/PriceChart';
import { priceFormat, stepOf } from '../chart/chart-data';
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
import { direction, fmtPct, useVenueTickers, venuePrices } from '../../../../data';
import type { ChartLayers, SpotChart } from '../futures/VenueFuturesDesk';
import { useDeskView } from '../futures/desk-view';
import { engineProtectionLines } from '../futures/chart-lines';
import { smallestSize } from '../futures/value-size';
import { futuresVenueCopy } from '../futures/venue-copy';
import { BOOK_ZOOM, BOOK_ZOOM_OPEN, CHART_RANGES, rangeRead, type ChartRange } from './chart-ranges';
import { perpsChartCopy } from './chart-copy';
import { ChartOf } from './ChartOf';
import type { DeskOptions } from './options-state';
import { perpsCopy } from './copy';
import { spotVenueCopy } from '../desk/venue-copy';
import { dayPnl, perpUnit, useAccountHistory } from './DeskAccount';
import { LinkKey, PanelGrip, usePanelItems, type PanelHead } from './Panel';
import { DeskIcon } from './desk-icons';
import { ChartSearch } from './ChartSearch';
import { RdIcon, RdTriangle } from './redesign/icons';
import { under } from './redesign/place';
import { DeskChartTools, MENU_WIDTH_REM, PERP_DESK, revealPhonePlot, type DeskChartMenu } from './DeskChartTools';
import type { ChartOwn } from './desk-chart-record';
import { useDeskChartSwitches } from './desk-chart-switches';
import { OLDER_PAGE, useOlderCandles } from './older-candles';
import { DeskChartAlerts } from './DeskChartAlerts';
import { DeskGoToDate } from './DeskGoToDate';
import { DeskBarReplay, useDeskReplay } from './DeskBarReplay';
import { BASIS_UNPUBLISHED, PRICE_BASES, useDeskPriceSource } from './desk-price-source';
import { ChartSession } from './ChartSession';
import { useOptionOrderLines, useOptionPositionLines } from './option-lines';
import { deskFeed, useDeskDataStatus, useSeenAt } from './desk-data-status';
import { useNow } from '../../../../shared/use-now';
import { chartsCopy } from '../../../charts';
import { newestPrintMs, refusalText, StatusBanner, StatusChip } from '../../../charts';
import './redesign/shell.css';
import './redesign/chart-menus.css';
import './chart.css';
import { clockTime, stamp } from '../../../../shared/time';

const NO_MARKETS: readonly DeskMarket[] = [];
const NO_BARS: readonly never[] = [];
const NO_LINES: readonly ChartOrderLine[] = [];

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

export function PerpsChart({
  market,
  test,
  venueId = '',
  venueName,
  layers,
  head,
  alertItems = [],
  onAlertAt,
  name,
  testId = 'perps-chart',
  bookStartsOpen = true,
  view: heldView,
  spot,
  own,
  onHost,
  chartOf,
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
}) {
  const p = perpsCopy.useCopy().t;
  const { t } = perpsChartCopy.useCopy();
  const venue = useVenueApi();
  const { timeZone, language, accessibleColours } = usePreferences();
  const ownView = useChartView(testId);
  const [{ range, picked, volume = true }, saveView] = heldView ?? ownView;
  const [bookPicked, setBookOpen] = useState<boolean | null>(null);
  const bookOpen = bookPicked ?? bookStartsOpen;
  const bookId = useId();
  const menuId = useId();
  const [host, setHost] = useState<ChartHost | null>(null);
  const [menu, setMenu] = useState<{ id: DeskChartMenu; at: CSSProperties } | null>(null);
  const [readout, setReadout] = useState<HTMLDivElement | null>(null);
  const [volumeValue, setVolumeValue] = useState<HTMLSpanElement | null>(null);
  const panelItems = usePanelItems(head);
  const menus = useRef<HTMLDivElement>(null);
  const { switches, favourites, setFavourite } = useDeskChartSwitches();
  const [favouriteRefused, setFavouriteRefused] = useState<string | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const menuKeys = useRef<Partial<Record<DeskChartMenu, HTMLButtonElement | null>>>({});
  const closeMenu = (refocus = true) => {
    const key = menu ? menuKeys.current[menu.id] : null;
    setMenu(null);
    if (refocus) key?.focus();
  };
  const [autoScale, setAutoScale] = useAutoScale(host);
  const autoScaleKey = `${useId()}-autoscale`;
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
  const symbol = market.symbol;
  const servedIntervals = menuIntervals(source.kind === 'venue' ? source.intervals : CHART_INTERVALS);
  const unoffered = unofferedChartInterval(useLocation(), servedIntervals);
  const { interval, limit } = range ? rangeRead(range, Date.now()) : { interval: picked, limit: CANDLE_LIMIT };
  const candleKey = `venue-candles:${symbol}:${interval}${limit === CANDLE_LIMIT ? '' : `:${limit}`}`;
  const unverified = useUnverified();
  const candles = useVenueRead(
    (signal) => venue.candles(symbol, interval, limit, signal),
    candleKey,
    VENUE_POLL_MS,
    liveCandles(symbol, interval, limit),
  );
  const clockOffsetMs = useReadClock(candles.data?.asOf ?? null);
  const tape = useVenueTape(symbol, TAPE_ROWS);
  const candleNow = useFreshStep(candles.data, stepOf(interval));
  const read = useMemo(
    () => (candles.data && candleNow !== null ? venueChartCandles(candles.data.value, interval, candleNow, limit) : null),
    [candles.data, candleNow, interval, limit],
  );
  const readKey = `${symbol}:${interval}:${limit}:${range ?? ''}`;
  const {
    reading,
    chart: recent,
    interval: chartInterval,
    key: chartKey,
  } = useKeptCandles(read, candles.failure !== null, interval, readKey, symbol);
  const now = useNow(2_000);
  const seenAt = useSeenAt(useFreshAsOf(candles.data));
  const feed = useMemo(
    () => deskFeed(read, candles.failure !== null, candles.live === true, seenAt, now, candles.reload),
    [read, candles.failure, candles.live, seenAt, now, candles.reload],
  );
  const data = useDeskDataStatus({
    market,
    feed,
    now,
    newestTradeMs: newestPrintMs(tape.data?.value),
    asOf: source.kind === 'venue' ? source.asOf : 0,
  });
  const { t: ct } = chartsCopy.useCopy();
  const entryStop = refusalText(data.stop, ct);
  const statusTime = (ms: number) => stamp(ms, timeZone);
  const older = useOlderCandles({
    host,
    recent,
    chartKey,
    interval: chartInterval,
    read: (before) => venue.candles(symbol, chartInterval, OLDER_PAGE, undefined, before),
  });
  const priceSource = useDeskPriceSource(symbol, chartInterval, limit);
  const onMark = priceSource.basis === 'mark';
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
      chart: t('Chart of', { symbol }),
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
  const protections = useVenueRead(
    async (signal) => (owner ? venue.protections(owner, signal) : null),
    `protections:${owner ?? ''}`,
    VENUE_POLL_MS,
  );
  const engineLines = engineProtectionLines(symbol, protections.data?.protections ?? null, layers.position, look, ft);
  const { hideBalances } = useDeskView();
  const optionLines = useOptionOrderLines(market.baseAsset, look.optionOrders);
  const optionHeld = useOptionPositionLines(market.baseAsset, look.openPositions && look.optionPositions);
  const inSummit = useSummit();
  const exits = inSummit
    ? (layers.exits ?? NO_LINES).map((line) => ({ ...line, dashed: true, title: t(line.kind === 'stop' ? 'Mark stop' : 'Mark target') }))
    : NO_LINES;
  const ownLines = hideBalances ? [] : [...exits, ...layers.lines, ...layers.orderLines, ...engineLines];
  const accountLines = hideBalances ? [] : [...ownLines, ...optionLines, ...optionHeld];
  const entryHandle = inSummit && !replaying && !!layers.orders && !!layers.position;
  const chartLines = [...accountLines, ...extremeLines].map((line) => (entryHandle && line.entry ? { ...line, axisOnly: true } : line));
  const last = tape.data?.value[0];
  const tickerRead = useVenueTickers();
  const tickers = useMemo(() => venuePrices(tickerRead), [tickerRead]);
  const latest = chart?.[chart.length - 1];
  const latestText = latest ? priceFormat(market.tickSize, language).formatter(chartValue(latest.c)) : '';
  useLatestLabel(host, {
    price: latest?.c,
    text: look.mainName ? `${symbol} ${latestText}` : latestText,
    shown: look.mainMarkers && look.mainPriceLabel,
    behind,
  });
  const lastPrice = last?.price ?? (unverified ? latest?.c : undefined);
  const ticker = tickers.status === 'ready' ? tickers.data[symbol] : undefined;
  const dayDiff = ticker?.change24h ?? null;
  const dayPct = ticker?.changePct24h ?? null;
  const change =
    dayDiff === null && dayPct === null ? null : { diff: dayDiff, pct: dayPct, direction: direction(dayPct ?? dayDiff) ?? 'flat' };
  const signed = (v: string) => `${v.startsWith('-') ? '−' : '+'}${displayAmount(v.replace(/^-/, ''))}`;

  const setView = (next: ChartView) => {
    if (next.picked !== picked || next.range !== range) revealPhonePlot(host);
    saveView(next);
  };
  const pressMenu = (id: DeskChartMenu, key: HTMLButtonElement) => {
    if (menu?.id === id) return closeMenu();
    flushSync(() => setMenu({ id, at: under(key, MENU_WIDTH_REM[id]) }));
    document.getElementById(`${menuId}-${id}`)?.focus({ preventScroll: true });
  };
  const menuKey = (id: DeskChartMenu, label: string, icon: ReactNode) => (
    <Button
      tone="bare"
      className="icon-btn chart-tool"
      aria-label={label}
      title={label}
      aria-expanded={menu?.id === id}
      aria-controls={`${menuId}-${id}`}
      aria-haspopup="dialog"
      data-lo-active={menu?.id === id}
      data-testid={`perps-chart-${id}`}
      ref={(el) => {
        menuKeys.current[id] = el;
      }}
      onClick={(event) => pressMenu(id, event.currentTarget)}
    >
      {icon}
    </Button>
  );
  const orders = String(layers.openOrders);
  const held = layers.position;
  const position = held
    ? t(held.side === 'long' ? 'Position long' : 'Position short', {
        size: hideBalances ? HIDDEN_MASK : displayAmount(held.size),
        base: market.baseAsset,
        count: orders,
      })
    : t('Position none', { symbol, count: orders });

  return (
    <section className="rd chart-panel pd-panel" aria-label={name ?? p('Chart')} data-testid={testId} data-type="chart">
      <header className="chart-header pd-panel-head">
        <PanelGrip head={head} name={name ?? p('Chart')} />
        <LinkKey head={head} className="pd-link color-chip" />
        <span className="pd-head-cell pd-head-search">
          <ChartSearch head={head} />
        </span>
        <span className="chart-figures">
          <span className="chart-head-interval" data-testid="perps-chart-head-interval">
            {intervalLabel(interval)}
          </span>
          <span className="chart-price" aria-label={t('Last price')} data-testid="perps-chart-last" data-trade-id={last?.tradeId}>
            {lastPrice ? displayAmount(lastPrice) : t('No print')}
          </span>
          {change ? (
            <span className="chart-change" data-direction={change.direction} title={t('Change name')} data-testid="perps-chart-change">
              {change.direction === 'flat' ? null : <RdTriangle />}
              <span>
                {change.diff === null
                  ? fmtPct(change.pct)
                  : change.pct === null
                    ? t('Change no pct', { diff: signed(change.diff) })
                    : t('Change', { diff: signed(change.diff), pct: fmtPct(change.pct) })}
              </span>{' '}
              <span className="chart-since">{t('Day window')}</span>
            </span>
          ) : null}
          <StatusChip status={data.status} />
        </span>

        <span className="pd-panel-name chart-grip" data-grip={head.grip ? '' : undefined} {...head.grip}>
          <span className="sr-only">{name ?? p('Chart')}</span>
        </span>
        <div className="chart-tools">
          {menuKey('drawings', t('Drawing tools'), <RdIcon name="drawing" />)}
          {menuKey('studies', t('Indicators'), <RdIcon name="indicators" />)}
          {menuKey('compare', t('Comparisons'), <RdIcon name="compare" />)}
          <Button
            tone="bare"
            className="icon-btn chart-tool"
            aria-label={t(bookOpen ? 'Hide book' : 'Show book')}
            title={t(bookOpen ? 'Hide book' : 'Show book')}
            aria-expanded={bookOpen}
            aria-controls={bookId}
            data-testid="venue-book-tape-toggle"
            onClick={() => setBookOpen(!bookOpen)}
          >
            <RdIcon name="book" />
          </Button>
          <Menu
            align="end"
            triggerLabel={p('Panel menu')}
            label={<DeskIcon name="kebab" />}
            tone="bare"
            className="icon-btn chart-tool"
            container={menus}
            items={[
              {
                key: 'go-to-date',
                label: onMark ? t('Go to date on last') : replaying ? t('Go to date in replay') : t('Go to date'),
                disabled: onMark || replaying,
                testId: 'perps-chart-go-to-date',
                onSelect: () => setDateOpen(true),
              },
              {
                key: 'bar-replay',
                label: t('Bar replay'),
                testId: 'perps-chart-bar-replay',
                onSelect: () => setReplayOpen(true),
              },
              {
                key: 'news',
                label: newsOpen ? t('Hide news') : t('News'),
                testId: 'perps-chart-news',
                onSelect: () => setNewsOpen(!newsOpen),
              },
              ...PRICE_BASES.map((basis) => ({
                key: `source-${basis}`,
                label: t(`Source ${basis}`),
                chosen: priceSource.basis === basis,
                testId: `perps-chart-source-${basis}`,
                onSelect: () => priceSource.pick(basis),
              })),
              ...alertItems,
              ...panelItems,
            ]}
          />
        </div>
      </header>
      <ChartSourceContext.Provider value={source}>
        <div
          className="pdc pd-panel-body"
          data-book={bookOpen ? 'open' : 'closed'}
          data-market={symbol}
          data-testid="venue-market"
          data-featureset={describeFeatureset(PERP_DESK)}
        >
          <div className="pdc-main" data-testid="venue-chart">
            <div className="order-bar">
              <Button
                tone="bare"
                className="buy-btn"
                aria-label={t(spot ? 'Chart buy' : 'Chart long', { symbol })}
                data-testid="perps-chart-long"
                disabled={entryStop !== null}
                title={entryStop ?? undefined}
                onClick={() => layers.toTicket('buy')}
              >
                {t(spot ? 'Buy' : 'Long')}
              </Button>
              <Button
                tone="bare"
                className="short-btn"
                aria-label={t(spot ? 'Chart sell' : 'Chart short', { symbol })}
                data-testid="perps-chart-short"
                disabled={entryStop !== null}
                title={entryStop ?? undefined}
                onClick={() => layers.toTicket('sell')}
              >
                {t(spot ? 'Sell' : 'Short')}
              </Button>
              {spot ? null : (
                <span className="position-pill" role="img" aria-label={position} title={position} data-testid="perps-chart-position">
                  <RdIcon name="info" size={12} />
                </span>
              )}
              <div className="ohlc" ref={setReadout} />
            </div>
            {spot ? (
              <div className="pdc-spot" data-testid="perps-chart-spot">
                <SpotFigures market={market} last={last} />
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
                {spot.tools ? <div className="pdc-spot-tools">{spot.tools}</div> : null}
              </div>
            ) : null}
            <ReadProblem
              failure={candles.failure ?? (unverified ? null : tape.failure)}
              venueName={venueName}
              retry={inSummit ? (candles.failure ? candles.reload : tape.reload) : undefined}
            />
            {candles.failure ? null : <StatusBanner status={data.status} format={statusTime} />}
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
            <div className="chart-body" aria-busy={reading || priceSource.reading || undefined} data-source={priceSource.basis}>
              {chart === null && candles.failure ? (
                <StateBlock
                  kind="empty"
                  title={t('No chart from venue', { venue: venueName })}
                  body={candles.failure.code === 'trade.venue.venue_down' ? candles.failure.message : undefined}
                />
              ) : chart === null ? (
                <p className="lt-note" role="status">
                  {t('Reading the venue')}
                </p>
              ) : chart.length === 0 ? (
                <StateBlock kind="empty" title={t('No trades in this period')} />
              ) : (
                <PriceChart
                  candles={chart}
                  mode={look.mode}
                  colourToken={chartColourToken(look, accessibleColours)}
                  interval={chartInterval}
                  resetKey={`${chartKey}:${priceSource.basis}${replaying ? `:replay:${replay.run}` : ''}`}
                  tickSize={market.tickSize}
                  orderLines={chartLines}
                  fills={[]}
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
                  opensAt={range ? undefined : OPENS_AT}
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
              {reading ? (
                <p className="lt-note chart-reading" role="status">
                  {t('Reading the venue')}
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
              <OffRangeLines host={host} lines={ownLines} countsDown={!replaying} />
              {inSummit ? <TagRoom host={host} lines={ownLines} showsRange={range !== null} /> : null}
              {replaying ? null : (
                <CandleCountdown
                  host={host}
                  bars={chart ?? NO_BARS}
                  interval={chartInterval}
                  offsetMs={clockOffsetMs}
                  pinned
                  worded={inSummit}
                />
              )}
              {ownLines.length === 0 ? null : (
                <ul className="sr-only" aria-label={t('Account lines')} data-testid="chart-account-lines">
                  {ownLines.map((line, n) => (
                    <li key={n} data-testid="chart-account-line" data-price={line.price} data-tone={line.tone ?? line.side}>
                      {t('Account line', { title: line.title ?? '', price: displayAmount(line.price) })}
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
            <DeskChartTools
              idPrefix={menuId}
              root={menus}
              host={chart !== null && chart.length > 0 ? host : null}
              bars={chart ?? NO_BARS}
              market={deskMarketOf(market, compareMarkets)}
              markets={compareMarkets}
              interval={chartInterval}
              open={menu}
              onClose={closeMenu}
              own={own}
            />
            {layers.orders?.(chart !== null && chart.length > 0 && !replaying ? host : null)}
            <DeskChartAlerts
              host={chart !== null && chart.length > 0 && !replaying ? host : null}
              market={market}
              levels={switches.alertLevels}
            />
            <div className="chart-footer" data-testid="perps-chart-foot">
              <div
                className="timeframe-row chart-timeframes"
                role="group"
                aria-label={t('Ranges')}
                data-testid="perps-chart-ranges"
                onKeyDown={moveFocusByArrow}
              >
                {CHART_RANGES.map((id) => (
                  <Button
                    key={id}
                    tone="bare"
                    className={id === range ? 'tf is-active' : 'tf'}
                    aria-label={`${id}, ${t(`Range ${id}`)}`}
                    aria-pressed={id === range}
                    onClick={() => setView({ range: id, picked, volume })}
                  >
                    {id}
                  </Button>
                ))}
              </div>
              <div className="range-menu">
                <Menu
                  align="start"
                  label={
                    <>
                      {range ?? t('Range')}
                      <RdIcon name="interval" size={12} />
                    </>
                  }
                  triggerLabel={range ? t('Range menu', { range: t(`Range ${range}`) }) : t('Range menu none')}
                  testId="perps-chart-range-menu"
                  tone="bare"
                  className="interval-btn"
                  look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
                  container={menus}
                  items={CHART_RANGES.map((id) => ({
                    key: id,
                    label: `${id}, ${t(`Range ${id}`)}`,
                    chosen: id === range,
                    testId: `perps-chart-range-${id}`,
                    onSelect: () => setView({ range: id, picked, volume }),
                  }))}
                />
              </div>
              <a
                className="position-pill"
                href={chartsHref(symbol)}
                aria-label={t('Full chart')}
                title={t('Full chart')}
                data-testid="perps-chart-workbench"
              >
                <RdIcon name="expand" size={12} />
              </a>
              <div className="interval">
                <span className="interval-label">{t('Interval')}</span>
                <span className="interval-now" aria-hidden>
                  {intervalLabel(interval)}
                </span>
                <Menu
                  align="start"
                  label={
                    <>
                      <span className="sr-only">{intervalLabel(interval)}</span>
                      <RdIcon name="interval" size={12} />
                    </>
                  }
                  triggerLabel={t('Interval menu', { interval: intervalLabel(interval) })}
                  testId="perps-chart-interval"
                  tone="bare"
                  className="interval-btn"
                  look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
                  container={menus}
                  items={servedIntervals.map((id) => ({
                    key: id,
                    label: t(`Interval ${id}`),
                    chosen: id === interval,
                    testId: `perps-chart-interval-${id}`,
                    onSelect: () => setView({ range: null, picked: id, volume }),
                  }))}
                />
              </div>
              <div className="interval-favourites">
                {servedFavourites(favourites, servedIntervals).length > 0 ? (
                  <div
                    className="timeframe-row"
                    role="group"
                    aria-label={t('Favourite intervals')}
                    data-testid="perps-chart-favourites"
                    onKeyDown={moveFocusByArrow}
                  >
                    {servedFavourites(favourites, servedIntervals).map((id) => (
                      <Button
                        key={id}
                        tone="bare"
                        className={!range && id === interval ? 'tf is-active' : 'tf'}
                        aria-label={t(`Interval ${id}`)}
                        aria-pressed={!range && id === interval}
                        data-testid={`perps-chart-favourite-${id}`}
                        onClick={() => setView({ range: null, picked: id, volume })}
                      >
                        {intervalLabel(id)}
                      </Button>
                    ))}
                  </div>
                ) : null}
                <Menu
                  align="start"
                  label={<RdIcon name="star" size={12} />}
                  triggerLabel={t('Favourites menu')}
                  testId="perps-chart-favourites-edit"
                  tone="bare"
                  className="interval-btn"
                  look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
                  container={menus}
                  note={favouriteRefused ? t('Favourites not saved', { code: favouriteRefused }) : t('Favourites note')}
                  items={servedIntervals.map((id) => ({
                    key: id,
                    label: t(`Interval ${id}`),
                    checked: favourites.includes(id),
                    testId: `perps-chart-favourite-edit-${id}`,
                    onSelect: (on) =>
                      void setFavourite(id, on ?? !favourites.includes(id)).then((done) => setFavouriteRefused(done.ok ? null : done.code)),
                  }))}
                />
              </div>
              {market.session.known && host && latest ? (
                <ChartSession host={host} session={market.session.value} newestMs={latest.t} stepMs={stepOf(interval)} />
              ) : null}
              <div className="footer-spacer" />
              {chartOf ? <ChartOf options={chartOf} container={menus} /> : null}
              <div className="autoscale-cell">
                <Button
                  id={autoScaleKey}
                  tone="bare"
                  className="autoscale"
                  title={t('Auto-scale name')}
                  disabled={host === null}
                  aria-pressed={autoScale}
                  data-testid="perps-chart-autoscale"
                  onClick={() => {
                    host?.chart.applyOptions({ rightPriceScale: { autoScale: true } });
                    setAutoScale(true);
                  }}
                >
                  <RdIcon name="lock" size={14} />
                </Button>
                <label className="autoscale-name" htmlFor={autoScaleKey}>
                  {t('Auto-scale')}
                </label>
              </div>
            </div>
          </div>
          <BookColumn
            id={bookId}
            market={market}
            venueName={venueName}
            layers={layers}
            hidden={!bookOpen}
            spot={spot ? { onPickPrice: spot.onPickPrice } : undefined}
          />
        </div>
        {spot?.below ? (
          <div className="pdc-below" data-testid="perps-chart-below">
            {spot.below}
          </div>
        ) : null}
      </ChartSourceContext.Provider>
    </section>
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

function menuIntervals(served: readonly string[]): ChartInterval[] {
  return [...CHART_INTERVALS, ...MORE_INTERVALS].filter((id) => served.includes(id)).sort((a, b) => TIMEFRAME_MS[a] - TIMEFRAME_MS[b]);
}

const servedFavourites = (favourites: readonly string[], served: readonly ChartInterval[]): ChartInterval[] =>
  favourites.filter((id): id is ChartInterval => (served as readonly string[]).includes(id));

const decimalsOf = (step: string) => step.split('.')[1]?.length ?? 0;

export function BookColumn({
  id,
  market,
  venueName,
  layers,
  hidden = false,
  only,
  spot,
}: {
  id: string;
  market: VenueMarket;
  venueName: string;
  layers: ChartLayers;
  hidden?: boolean;
  only?: 'book' | 'tape';
  spot?: Pick<SpotChart, 'onPickPrice'>;
}) {
  const { t } = perpsChartCopy.useCopy();
  const { timeZone } = usePreferences();
  const [tab, setTab] = useState<'book' | 'tape'>(only ?? 'book');
  const inSummit = useSummit();
  const summit = inSummit && only === 'book' && !spot;
  const Ladder = summit ? Depth : BookLadder;
  const [zoom, setZoom] = useState<number>(spot || summit ? BOOK_ZOOM.length - 1 : BOOK_ZOOM_OPEN);
  const symbol = market.symbol;
  const [ownSize, setSize] = useState<string | null>(null);
  const [sizeFor, setSizeFor] = useState(symbol);
  if (sizeFor !== symbol) {
    setSizeFor(symbol);
    setSize(null);
  }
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
  const bookAt = useFreshAsOf(book.data);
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
  const asOf = (iso: string) => (Number.isNaN(Date.parse(iso)) ? iso : stamp(iso, timeZone));
  const ladder = book.data ? (
    <Ladder
      {...withDepth(asks, bids)}
      formatPrice={onTick}
      formatAmount={onLot}
      spread={spreadText(bids[0]?.price, asks[0]?.price, t)}
      last={tape.data?.value[0]?.price}
      lastMarks={{ 'data-testid': 'perps-book-last' }}
      labels={{
        caption: t('Order book'),
        price: t('Price col', { quote: market.quoteAsset }),
        amount: t('Size col', { base: market.baseAsset }),
        spread: t('Spread'),
        last: t('Last trade'),
        pick: spot
          ? (price) => t('Pick price', { price })
          : (price, side, level) =>
              t(side === 'ask' ? 'Pick ask' : 'Pick bid', { price, size: pickSize(level.price, side), base: market.baseAsset }),
        pickLast: (price) => {
          const side = lastSide();
          const raw = tape.data?.value[0]?.price ?? null;
          return t(side === 'ask' ? 'Pick last long' : 'Pick last short', { price, size: pickSize(raw, side), base: market.baseAsset });
        },
      }}
      onPick={spot ? spot.onPickPrice : pick}
      onPickLast={spot ? undefined : pickLast}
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
          amount: t('Size col', { base: market.baseAsset }),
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
    <aside
      className="pdc-book"
      id={id}
      aria-label={t('Book and trades')}
      data-testid={only ? `perps-${only}-alone` : 'venue-book-tape'}
      data-only={only}
      hidden={hidden}
    >
      {only === 'tape' ? null : (
        <>
          {spot ? null : <PnlHead market={market} layers={layers} />}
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
              aria-label={t(spot ? 'Ticket buy' : 'Ticket long', { symbol })}
              data-testid="perps-book-long"
              onClick={() => layers.toTicket('buy', { size })}
            >
              {t(spot ? 'Buy' : 'Long')}
            </Button>
            <span className="pdc-size" data-testid="perps-book-size" data-lit-keys={only ? 'track' : 'stepper'}>
              <Button
                tone="quiet"
                size="sm"
                aria-label={t('Less size', { base: market.baseAsset })}
                disabled={atSmallest}
                onClick={() => stepSize(-1)}
              >
                <Minus aria-hidden="true" />
              </Button>
              <DecimalInput
                aria-label={t('Ladder size', { base: market.baseAsset })}
                value={size}
                onValueChange={setSize}
                precision={decimalsOf(market.lotSize)}
                tick={market.lotSize}
                min={market.lotSize}
              />
              <Button tone="quiet" size="sm" aria-label={t('More size', { base: market.baseAsset })} onClick={() => stepSize(1)}>
                <Plus aria-hidden="true" />
              </Button>
            </span>
            <Button
              tone="down"
              size="sm"
              aria-label={t(spot ? 'Ticket sell' : 'Ticket short', { symbol })}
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
              aria-label={limitAt ? t(spot ? 'Ticket buy limit' : 'Ticket long limit', { symbol, price: onTick(limitAt) }) : undefined}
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
          <span className="lt-note pdc-book-at" data-testid="perps-book-as-of">
            {bookAt ? t('As of', { time: asOf(bookAt) }) : null}
          </span>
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
    </aside>
  );
}

function PnlHead({ market, layers }: { market: VenueMarket; layers: ChartLayers }) {
  const { t } = perpsChartCopy.useCopy();
  const { hideBalances } = useDeskView();
  const owner = layers.owner;
  const history = useAccountHistory(owner, 'day');
  const [hidePnl, setHidePnl] = useState(false);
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
  const money = (v: string) => (masked ? HIDDEN_MASK : `${v.startsWith('-') ? '−' : '+'}${displayAmount(v.replace(/^-/, ''), 2)} ${quote}`);
  const direction = (v: string) => (masked ? undefined : v.startsWith('-') ? 'down' : /[1-9]/.test(v) ? 'up' : 'flat');
  const open = layers.position?.unrealisedPnl ?? null;
  return (
    <div className="pdc-pnl" data-testid="perps-book-pnl">
      <dl className="pdc-pnl-figures">
        <div>
          <dt>{t('Open P&L')}</dt>
          <dd className="lt-num lt-signed" data-direction={open ? direction(open) : undefined} data-testid="perps-book-open-pnl">
            {open ? money(open) : '—'}
          </dd>
        </div>
        <div>
          <dt>{t('Day P&L')}</dt>
          <dd
            className="lt-num lt-signed"
            data-direction={layers.position && day ? direction(day) : undefined}
            data-testid="perps-book-day-pnl"
          >
            {!layers.position ? '—' : day ? money(day) : history.data ? t('Not published') : history.failure ? t('Not read') : '…'}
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
        onClick={() => setHidePnl((on) => !on)}
      >
        <DeskIcon name={hidePnl ? 'eye-off' : 'eye'} />
      </Button>
    </div>
  );
}

function SpotFigures({ market, last }: { market: VenueMarket; last: VenuePrint | undefined }) {
  const { t } = spotVenueCopy.useCopy();
  const venue = useVenueApi();
  const { timeZone } = usePreferences();
  const book = useVenueRead((signal) => venue.book(market.symbol, BOOK_DEPTH, signal), `venue-book:${market.symbol}`, VENUE_POLL_MS);
  const bookAt = useFreshAsOf(book.data);
  const bid = book.data?.value.bids[0];
  const ask = book.data?.value.asks[0];
  const asOf = (iso: string) => (Number.isNaN(Date.parse(iso)) ? iso : stamp(iso, timeZone));
  return (
    <dl className="pdc-figures" data-testid="venue-ticker">
      <div>
        <dt>{t('Last price')}</dt>
        <dd className="lt-num" data-testid="venue-last" data-trade-id={last?.tradeId}>
          {last ? `${displayAmount(last.price)} ${market.quoteAsset}` : t('No print')}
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
        <dd data-testid="venue-market-as-of">{bookAt ? asOf(bookAt) : '…'}</dd>
      </div>
    </dl>
  );
}

function LadderFlatten({
  market,
  layers,
  flatten,
  head = false,
}: {
  market: VenueMarket;
  layers: ChartLayers;
  flatten: NonNullable<ChartLayers['flatten']>;
  head?: boolean;
}) {
  const { t } = perpsChartCopy.useCopy();
  const [holding, setHolding] = useState(false);
  const symbol = market.symbol;
  const nothing = layers.positionUnread || (!layers.position && layers.openOrders === 0);
  const hold = () => {
    setHolding(true);
    flatten.hold();
  };
  const letGo = () => {
    if (!holding) return;
    setHolding(false);
    flatten.letGo();
  };
  const why = layers.positionUnread
    ? t('Flatten unread', { symbol })
    : nothing
      ? t(head ? 'Nothing held' : 'Nothing to flatten', { symbol })
      : t('Flatten market', { symbol });
  return (
    <Button
      tone={head ? 'bare' : 'secondary'}
      size="sm"
      className={head ? 'xd-hold pdc-head-flatten' : 'xd-hold pdc-flatten'}
      data-testid={head ? 'perps-book-head-flatten' : 'perps-book-flatten'}
      data-holding={holding || undefined}
      disabled={!layers.owner || nothing}
      aria-label={head ? why : t('Flatten market', { symbol })}
      title={why}
      onPointerDown={hold}
      onPointerUp={letGo}
      onPointerLeave={letGo}
      onPointerCancel={letGo}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          hold();
        }
      }}
      onKeyUp={letGo}
      onBlur={letGo}
    >
      {head ? <DeskIcon name={nothing ? 'no-value' : 'flatten'} size={16} /> : t('Flatten')}
    </Button>
  );
}
