import { useContext, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChartCandlestick,
  ChartSpline,
  Expand,
  Maximize2,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Plus,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DeskPanel } from '@intafaced/contracts/desk-layouts-preferences';
import { BookLadder, Button, ButtonLink, HIDDEN_MASK, Menu, Segmented, StateBlock, TradeTape } from '@intafaced/ui/lit';
import { DecimalInput, TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { dateTimeFormatter, localeTime } from '@intafaced/i18n/display';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { usePreferences } from '../../../shared/preferences';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import { useDeviceSetting } from '../../../features/trade/hooks';
import { ReadProblem, TestMark, VENUE_POLL_MS, useVenueApi } from '../../../features/trade/venue/VenueKit';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { ChartHost } from '../../charts/chart-host';
import { chartsHref } from '../../charts/workbench';
import { describeFeatureset } from '../../charts/featureset';
import { useVenueChartMarkets } from '../../charts/venue-charts';
import { ChartLookContext, chartColourToken, highLowOf, ownSnapOf } from '../../charts/chart-look';
import { CandleCountdown } from '../../charts/CandleCountdown';
import { useReadClock } from '../../charts/candle-countdown';
import { useCrosshairSnap } from '../../../shared/crosshair-snap';
import type { ChartOrderLine } from '../chart/PriceChart';
import { ChartSourceContext, type ChartSource } from '../chart/chart-source';
import type { DeskMarket } from '../desk/market';
import { isChartInterval } from '../desk/chart-setting';
import { CHART_INTERVALS, type ChartInterval } from '../chart/candles';
import { PriceChart } from '../chart/PriceChart';
import { stepOf } from '../chart/chart-data';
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
import { dayTime, zoneName } from '../desk/time';
import type { DeskParts } from '../futures/VenueFuturesDesk';
import { useDeskView } from '../futures/desk-view';
import { engineProtectionLines } from '../futures/chart-lines';
import { futuresVenueCopy } from '../futures/venue-copy';
import { BOOK_ZOOM, CHART_RANGES, RANGE_READ, changeBetween, dayPnl, type ChartRange } from './chart-ranges';
import { perpsChartCopy } from './chart-copy';
import { perpsCopy } from './copy';
import { Panel, type PanelHead } from './Panel';
import { DeskChartTools, PERP_DESK, type DeskChartMenu } from './DeskChartTools';
import { useDeskChartSwitches } from './desk-chart-switches';
import { DeskChartAlerts } from './DeskChartAlerts';
import { ChartSession } from './ChartSession';
import './chart.css';

const NO_MARKETS: readonly DeskMarket[] = [];
const NO_BARS: readonly never[] = [];

/** The perp market as the chart workbench's parts name it: the venue's chart listing when it has one, else its own. */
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

/** The account's day P&L changes slowly: read it far less often than the book. */
const HISTORY_POLL_MS = 30_000;

/** The chart's interval as picked and the range, when one is picked, that reads its own interval. */
export interface ChartView {
  range: ChartRange | null;
  picked: ChartInterval;
}
export type ChartViewState = readonly [ChartView, (next: ChartView) => void];
const FIRST_VIEW: ChartView = { range: null, picked: '15m' };
const VIEW_KEY = 'intafaced.customer.perps.chart-view.v1:';

const isChartView = (value: unknown): value is ChartView =>
  typeof value === 'object' &&
  value !== null &&
  isChartInterval((value as Partial<ChartView>).picked) &&
  ((value as Partial<ChartView>).range === null || (CHART_RANGES as readonly unknown[]).includes((value as Partial<ChartView>).range));

/**
 * A chart's view, held where it is called (the layout panel holds it across the markets its chart shows) and kept on
 * this device under `place`, the chart panel's own id, so the next visit opens at the interval picked (J-charts-desk-01).
 */
export function useChartView(place: string): ChartViewState {
  return useDeviceSetting<ChartView>(VIEW_KEY + place, FIRST_VIEW, isChartView);
}

/** A chart's view as its layout keeps it, in its panel's settings. */
export const settingsOfView = ({ range, picked }: ChartView): DeskPanel['settings'] => ({ interval: picked, range });

/** The view a layout keeps for a chart panel, or null when it names none. */
export function viewOfSettings(settings: DeskPanel['settings']): ChartView | null {
  const view: unknown = { range: settings.range ?? null, picked: settings.interval };
  return isChartView(view) ? view : null;
}

/** What this device shows a chart panel at, as settings; none when nobody picked one here. */
export function deviceChartSettings(place: string): DeskPanel['settings'] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(VIEW_KEY + place) ?? 'null');
    return isChartView(stored) ? settingsOfView(stored) : {};
  } catch {
    return {};
  }
}

/**
 * The perp desk's chart panel, in the redesign's chrome: a head with the market, its last price and the change over the
 * chart, the chart's tools at the end; the candles with their OHLC readout at the top; a foot with the ranges, the
 * interval and auto-scale. Beside it, a book and trades column that collapses: the position's open P&L and the account's
 * day P&L, Long and Short keys that set the ticket's side and bring it up (they send nothing), the book and the tape
 * with zoom keys at the foot. Every figure is the venue's own, read through svc-trade's user-venue door; the stop and
 * target lines are today's (ExitLines), which move a resting order only in place and never cancel one to replace it.
 */
export function PerpsChart({
  market,
  test,
  venueId = '',
  venueName,
  layers,
  head,
  alertKey,
  name,
  testId = 'perps-chart',
  bookStartsOpen = true,
  view: heldView,
}: {
  market: VenueMarket;
  test: boolean;
  venueId?: string;
  venueName: string;
  layers: DeskParts['chartLayers'];
  /** The panel header's market search and menu, shared with the desk's other panels. */
  head: PanelHead;
  /** The frame's own key in the head (a price alert on this market). */
  alertKey: ReactNode;
  /** The panel's name, when the layout has two charts ("Chart 2"); absent, "Chart". */
  name?: string;
  testId?: string;
  /** Whether the book and trades column starts open: a half-width chart (Two charts) starts it closed. */
  bookStartsOpen?: boolean;
  /**
   * The interval and range, held by the panel around the chart: the chart mounts afresh on each market, and a market
   * picked keeps the interval the panel already has. Absent, the chart holds its own.
   */
  view?: ChartViewState;
}) {
  const p = perpsCopy.useCopy().t;
  const { t } = perpsChartCopy.useCopy();
  const venue = useVenueApi();
  const { timeZone } = usePreferences();
  const ownView = useChartView(testId);
  const [{ range, picked }, setView] = heldView ?? ownView;
  const [bookOpen, setBookOpen] = useState(bookStartsOpen);
  const bookId = useId();
  const menuId = useId();
  const [host, setHost] = useState<ChartHost | null>(null);
  const [menu, setMenu] = useState<DeskChartMenu | null>(null);
  const { switches } = useDeskChartSwitches();
  const menuKeys = useRef<Partial<Record<DeskChartMenu, HTMLButtonElement | null>>>({});
  const closeMenu = () => {
    const key = menu ? menuKeys.current[menu] : null;
    setMenu(null);
    key?.focus();
  };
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
  const { interval, limit } = range ? RANGE_READ[range] : { interval: picked, limit: CANDLE_LIMIT };
  const candleKey = `venue-candles:${symbol}:${interval}${limit === CANDLE_LIMIT ? '' : `:${limit}`}`;
  const candles = useVenueRead((signal) => venue.candles(symbol, interval, limit, signal), candleKey, VENUE_POLL_MS);
  const clockOffsetMs = useReadClock(candles.data?.asOf ?? null);
  const tape = useVenueRead((signal) => venue.trades(symbol, TAPE_ROWS, signal), `venue-tape:${symbol}`, VENUE_POLL_MS);
  const chart = useMemo(
    () => (candles.data ? venueChartCandles(candles.data.value, interval, Date.parse(candles.data.asOf), limit) : null),
    [candles.data, interval, limit],
  );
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
  useCrosshairSnap(host, ownSnapOf(look, look.mode === 'line' || look.mode === 'area' ? 'line' : 'bars'));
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
  const engineLines = engineProtectionLines(symbol, protections.data?.protections ?? [], look, ft);
  const { hideBalances } = useDeskView();
  const accountLines = hideBalances ? [] : [...layers.lines, ...layers.orderLines, ...engineLines];
  const chartLines = [...accountLines, ...extremeLines];
  const last = tape.data?.value[0];
  const first = chart?.[0];
  const latest = chart?.[chart.length - 1];
  const change = first && latest ? changeBetween(first.o, latest.c) : null;
  const since = first ? dayTime(first.t, timeZone) : '';
  const signed = (v: string) => `${v.startsWith('-') ? '−' : '+'}${displayAmount(v.replace(/^-/, ''))}`;

  const figures = (
    <span className="pdc-figures">
      <span className="pdc-price lt-num" aria-label={t('Last price')} data-testid="perps-chart-last" data-trade-id={last?.tradeId}>
        {last ? displayAmount(last.price) : t('No print')}
      </span>
      {change ? (
        <span className="pdc-change lt-signed" data-direction={change.direction} title={t('Change name')} data-testid="perps-chart-change">
          <span className="lt-num">
            {change.pct === null
              ? t('Change no pct', { diff: signed(change.diff) })
              : t('Change', { diff: signed(change.diff), pct: signed(change.pct) })}
          </span>{' '}
          <span className="pdc-since">{t('Since', { time: since })}</span>
        </span>
      ) : null}
      <TestMark test={test} />
    </span>
  );
  const menuKey = (id: DeskChartMenu, label: string, icon: ReactNode) => (
    <Button
      tone="quiet"
      size="sm"
      aria-label={label}
      title={label}
      aria-expanded={menu === id}
      aria-controls={`${menuId}-${id}`}
      aria-haspopup="dialog"
      data-testid={`perps-chart-${id}`}
      ref={(el) => {
        menuKeys.current[id] = el;
      }}
      onClick={() => setMenu((now) => (now === id ? null : id))}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && menu === id) {
          event.preventDefault();
          setMenu(null);
        }
      }}
    >
      {icon}
    </Button>
  );
  const tools = (
    <span className="pdc-tools">
      {menuKey('drawings', t('Drawing tools'), <PenLine aria-hidden="true" />)}
      {menuKey('studies', t('Indicators'), <ChartSpline aria-hidden="true" />)}
      {menuKey('compare', t('Comparisons'), <ChartCandlestick aria-hidden="true" />)}
      <Button
        tone="quiet"
        size="sm"
        aria-label={t(bookOpen ? 'Hide book' : 'Show book')}
        title={t(bookOpen ? 'Hide book' : 'Show book')}
        aria-expanded={bookOpen}
        aria-controls={bookId}
        data-testid="venue-book-tape-toggle"
        onClick={() => setBookOpen((open) => !open)}
      >
        {bookOpen ? <PanelRightClose aria-hidden="true" /> : <PanelRightOpen aria-hidden="true" />}
      </Button>
      <ButtonLink
        tone="quiet"
        size="sm"
        href={chartsHref(symbol)}
        aria-label={t('Full chart')}
        title={t('Full chart')}
        data-testid="perps-chart-workbench"
      >
        <Expand aria-hidden="true" />
      </ButtonLink>
      {alertKey}
    </span>
  );

  return (
    <Panel name={name ?? p('Chart')} head={head} testId={testId} type="chart" figures={figures} tools={tools}>
      <ChartSourceContext.Provider value={source}>
        <div
          className="pdc"
          data-book={bookOpen ? 'open' : 'closed'}
          data-market={symbol}
          data-testid="venue-market"
          data-featureset={describeFeatureset(PERP_DESK)}
        >
          <div className="pdc-main" data-testid="venue-chart">
            <ReadProblem failure={candles.failure ?? tape.failure} venueName={venueName} />
            <div className="pdc-body">
              {chart === null && candles.failure ? (
                <StateBlock kind="empty" title={t('No chart from venue', { venue: venueName })} body={candles.failure.message} />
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
                  colourToken={chartColourToken(look)}
                  interval={interval}
                  resetKey={`${symbol}:${interval}:${limit}`}
                  tickSize={market.tickSize}
                  orderLines={chartLines}
                  fills={[]}
                  timeZone={zoneName(timeZone)}
                  labels={labels}
                  onHost={setHost}
                  symbol={symbol}
                  view={switches}
                />
              )}
              <CandleCountdown host={host} bars={chart ?? NO_BARS} interval={interval} offsetMs={clockOffsetMs} />
              <DeskChartTools
                idPrefix={menuId}
                layer={head.layer}
                host={chart !== null && chart.length > 0 ? host : null}
                bars={chart ?? NO_BARS}
                market={deskMarketOf(market, compareMarkets)}
                markets={compareMarkets}
                interval={interval}
                open={menu}
                onClose={closeMenu}
              />
            </div>
            {layers.orders?.(chart !== null && chart.length > 0 ? host : null)}
            <DeskChartAlerts host={chart !== null && chart.length > 0 ? host : null} market={market} levels={switches.alertLevels} />
            <div className="pdc-foot" data-testid="perps-chart-foot" data-lit-segmented="fit">
              <Segmented
                label={t('Ranges')}
                value={range ?? ('' as ChartRange)}
                onChange={(next) => setView({ range: next, picked })}
                options={CHART_RANGES.map((id) => ({ value: id, label: id, name: t(`Range ${id}`) }))}
                marks={{ 'data-testid': 'perps-chart-ranges' }}
              />
              <span className="pdc-interval">
                <span className="pdc-interval-word">{t('Interval')}</span>
                <Menu
                  size="sm"
                  align="start"
                  label={intervalLabel(interval)}
                  triggerLabel={t('Interval menu', { interval: intervalLabel(interval) })}
                  testId="perps-chart-interval"
                  container={head.layer}
                  items={CHART_INTERVALS.map((id) => ({
                    key: id,
                    label: intervalLabel(id),
                    testId: `perps-chart-interval-${id}`,
                    onSelect: () => setView({ range: null, picked: id }),
                  }))}
                />
              </span>
              {market.session.known && host && latest ? (
                <ChartSession host={host} session={market.session.value} newestMs={latest.t} stepMs={stepOf(interval)} />
              ) : null}
              <Button
                tone="quiet"
                size="sm"
                className="pdc-autoscale"
                title={t('Auto-scale name')}
                disabled={host === null}
                data-testid="perps-chart-autoscale"
                onClick={() => host?.chart.applyOptions({ rightPriceScale: { autoScale: true } })}
              >
                <Maximize2 aria-hidden="true" /> {t('Auto-scale')}
              </Button>
            </div>
          </div>
          <BookColumn id={bookId} market={market} venueName={venueName} layers={layers} hidden={!bookOpen} />
        </div>
      </ChartSourceContext.Provider>
    </Panel>
  );
}

const decimalsOf = (step: string) => step.split('.')[1]?.length ?? 0;

/**
 * The book and trades column: the P&L head, the side keys, the book or the tape, and the zoom keys at its foot. `only`
 * draws one of the two in a panel of its own: the ladder keeps the column's head, keys and foot, the trades stand alone.
 */
export function BookColumn({
  id,
  market,
  venueName,
  layers,
  hidden = false,
  only,
}: {
  /** The column's own id, which the panel's toggle names: each panel on the desk makes its own. */
  id: string;
  market: VenueMarket;
  venueName: string;
  layers: DeskParts['chartLayers'];
  hidden?: boolean;
  only?: 'book' | 'tape';
}) {
  const { t } = perpsChartCopy.useCopy();
  const venue = useVenueApi();
  const { timeZone } = usePreferences();
  const [tab, setTab] = useState<'book' | 'tape'>(only ?? 'book');
  const [zoom, setZoom] = useState(BOOK_ZOOM.length - 1);
  const symbol = market.symbol;
  const [size, setSize] = useState(market.lotSize);
  const [sizeFor, setSizeFor] = useState(symbol);
  if (sizeFor !== symbol) {
    setSizeFor(symbol);
    setSize(market.lotSize);
  }
  const lot = parseAmount(market.lotSize);
  const stepSize = (direction: 1 | -1) => {
    const now = /^\d+(\.\d+)?$/.test(size.trim()) ? parseAmount(size.trim()) : 0n;
    const next = now + BigInt(direction) * lot;
    setSize(formatAmount(next < lot ? lot : next));
  };
  const pick = (price: string, side: 'ask' | 'bid') => layers.toTicket(side === 'ask' ? 'buy' : 'sell', { price, size });
  const book = useVenueRead((signal) => venue.book(symbol, BOOK_DEPTH, signal), `venue-book:${symbol}`, VENUE_POLL_MS);
  const tape = useVenueRead((signal) => venue.trades(symbol, TAPE_ROWS, signal), `venue-tape:${symbol}`, VENUE_POLL_MS);
  const levels = BOOK_ZOOM[zoom]!;
  const asks = book.data?.value.asks.slice(0, levels) ?? [];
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
  const printTime = (iso: string) => localeTime(new Date(iso), { timeZone: zoneName(timeZone), hourCycle: 'h23' }, 'en-GB');
  const asOf = (iso: string) => {
    try {
      return dateTimeFormatter({ timeZone: zoneName(timeZone), timeStyle: 'medium' }, 'en-GB').format(new Date(iso));
    } catch {
      return iso;
    }
  };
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
        amount: t('Size col', { base: market.baseAsset }),
        spread: t('Spread'),
        last: t('Last trade'),
        pick: (price) => t('Pick price', { price }),
      }}
      onPick={pick}
      rowMarks={(_, side) => ({ 'data-testid': 'perps-book-row', 'data-side': side })}
      priceMarks={{ 'data-testid': 'perps-book-price' }}
      amountMarks={{ 'data-testid': 'perps-book-amount' }}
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
        rowMarks={(print) => ({ 'data-testid': 'perps-tape-row', 'data-side': print.side ?? 'unknown' })}
      />
    ) : (
      <p className="lt-note" role="status">
        {t('Reading the venue')}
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
          <PnlHead market={market} layers={layers} />
          <div className="pdc-sides" role="group" aria-label={t('Book and trades')} data-testid="perps-book-sides" data-lit-keys="tight">
            <Button
              tone="up"
              size="sm"
              aria-label={t('Ticket long', { symbol })}
              data-testid="perps-book-long"
              onClick={() => layers.toTicket('buy', { size })}
            >
              {t('Long')}
            </Button>
            <span className="pdc-size" data-testid="perps-book-size" data-lit-keys="stepper">
              <Button tone="quiet" size="sm" aria-label={t('Less size', { base: market.baseAsset })} onClick={() => stepSize(-1)}>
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
              aria-label={t('Ticket short', { symbol })}
              data-testid="perps-book-short"
              onClick={() => layers.toTicket('sell', { size })}
            >
              {t('Short')}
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
      <ReadProblem failure={book.failure ?? tape.failure} venueName={venueName} />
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
          <span className="lt-note" data-testid="perps-book-as-of">
            {book.data ? t('As of', { time: asOf(book.data.asOf) }) : null}
          </span>
          <span className="pdc-zoom">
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

/** The position's open P&L on this market, its open orders, and the account's P&L over the day, each the venue's own. */
function PnlHead({ market, layers }: { market: VenueMarket; layers: DeskParts['chartLayers'] }) {
  const { t } = perpsChartCopy.useCopy();
  const venue = useVenueApi();
  const { hideBalances } = useDeskView();
  const owner = layers.owner;
  const history = useVenueRead(
    (signal) => (owner ? venue.accountHistory(owner, 'day', signal) : Promise.resolve(null)),
    `venue-history:${owner ?? ''}:day`,
    HISTORY_POLL_MS,
  );
  if (!owner)
    return (
      <p className="lt-note pdc-pnl" data-testid="perps-book-pnl">
        {t('No wallet')}
      </p>
    );
  const series = history.data?.value?.pnl;
  const day = series?.known ? dayPnl(series.value) : null;
  const quote = history.data?.value?.asset ?? market.quoteAsset;
  const money = (v: string) =>
    hideBalances ? HIDDEN_MASK : `${v.startsWith('-') ? '−' : '+'}${displayAmount(v.replace(/^-/, ''), 2)} ${quote}`;
  const direction = (v: string) => (hideBalances ? undefined : v.startsWith('-') ? 'down' : /[1-9]/.test(v) ? 'up' : 'flat');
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
          <dd className="lt-num lt-signed" data-direction={day ? direction(day) : undefined} data-testid="perps-book-day-pnl">
            {day ? money(day) : history.data ? t('Not published') : history.failure ? t('Not read') : '…'}
          </dd>
        </div>
      </dl>
      <p className="pdc-orders lt-num" data-testid="perps-book-orders">
        {layers.position ? null : t('No position')} {t('Open orders', { count: String(layers.openOrders) })}
      </p>
    </div>
  );
}
