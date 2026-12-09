/**
 * PriceChart: the adapter between the desk and the vendored Lightweight Charts 5.2.1
 * (`features/trade/vendor`, Apache-2.0, notice kept beside the file). Candles or a line, a volume pane at a
 * quarter of the height, MA(5/10/20), the last-price tag on the axis, the person's open orders as price lines
 * and their fills as B/S markers. New ticks go through `series.update()`; the chart is never re-mounted for one.
 *
 * TradingView attribution stays on: `layout.attributionLogo: true` draws the logo link the licence asks for.
 * Colours come from the app's role tokens at mount (`--lit-*`, and `--market-*` for gain and loss), never from literals here.
 */
import { useContext, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { chartValue } from '../../../../shared/chart-value';
import { usePreferences } from '../../../../shared/preferences';
import { removeAfterItsPartsLetGo, useChartOptionsInPlace } from '../../../../shared/chart-stage';
import { clearingTop } from '../../../../shared/chart-overlay';
import { useChartBinding, useRestart, useSeriesPriceLines } from '../../../../shared/chart-binding';
import { useChartPart } from '../../../../shared/chart-part';
import { useSeriesMarkers } from '../../../../shared/series-markers';
import type { Candle } from '../../../../data/types';
import type { ChartInterval } from './candles';
import type { ChartApi, ChartHost, ChartSeries } from '../../../charts';
import {
  ChartLookContext,
  DEFAULT_CHART_LOOK,
  candleColoursIn,
  chartLookOptions,
  mainSeriesLook,
  type DeskChartMode,
} from '../../../charts';
import { SERIES_KIND, mainPoints, seriesOptions } from '../../../charts';
import {
  fillMarkers,
  legendValues,
  movingAverage,
  planUpdate,
  priceFormat,
  stepOf,
  toVolumeBar,
  type FillMark,
  type Marker,
} from './chart-data';
import { boxColours } from '../../../../shared/box-colours';
import { tickClearance } from '../../../charts';
import { viewKeys } from '../../../charts';
import { dateTimeFormatter } from '@intafaced/i18n/display';

// The library's own objects, as the chart seam types them (charts/chart-host.ts): the same ones `onHost` hands out.
type SeriesApi = ChartSeries;
interface CrosshairParam {
  time?: number;
}
type ChartApiLike = ChartApi;
interface Engine {
  createChart(host: HTMLElement, options: Record<string, unknown>): ChartApiLike;
  CandlestickSeries: unknown;
  LineSeries: unknown;
  HistogramSeries: unknown;
  AreaSeries: unknown;
  BarSeries: unknown;
  BaselineSeries: unknown;
  createSeriesMarkers(series: SeriesApi, markers: Marker[]): { setMarkers(markers: Marker[]): void };
}
const engineOf = (): Engine | undefined => (window as unknown as { LightweightCharts?: Engine }).LightweightCharts;

interface Colors {
  bg: string;
  text: string;
  grid: string;
  line: string;
  up: string;
  down: string;
  volUp: string;
  volDown: string;
  accent: string;
  ma: [string, string, string];
}
const hasEmptyColour = (c: Colors) =>
  Object.values(c)
    .flat()
    .some((value) => value === '');

function readColors(box: Element | null): Colors {
  const v = boxColours(box);
  return {
    bg: v('--lt-ground') || v('--lit-page'),
    text: v('--lit-text-2'),
    grid: v('--lit-line'),
    line: v('--lit-line-strong'),
    up: v('--market-up'),
    down: v('--market-down'),
    volUp: v('--market-vol-up'),
    volDown: v('--market-vol-down'),
    accent: v('--lit-text-1'),
    ma: [v('--lit-study-1'), v('--lit-study-2'), v('--lit-study-3')],
  };
}

/** A chart type drawn from each bar's close alone. */
const closesOnly = (mode: DeskChartMode) => mode === 'line' || mode === 'area';
/** A chart type drawn as candles, so the person's candle look (body, border, wick and their colours) applies to it. */
const candleShaped = (mode: DeskChartMode) => mode === 'candles' || mode === 'heikin-ashi';

/** The same colour, mostly see-through: an area's fill under its line. */
const faded = (colour: string) =>
  colour.startsWith('#') ? `${colour.slice(0, 7)}66` : colour.replace(/^rgba?\(([^,]+,[^,]+,[^,)]+).*\)$/, 'rgba($1, 0.4)');

/** The main series' colours for a chart type, in `own` (a colour picked for it) or the app's. */
function seriesColours(mode: DeskChartMode, c: Colors, own: string | null): Record<string, unknown> {
  const line = own ?? c.accent;
  const options = seriesOptions(mode, mode === 'bars' && own ? { up: own, down: own, line } : { up: c.up, down: c.down, line });
  return mode === 'area' ? { ...options, topColor: faded(line) } : options;
}

export interface ChartOrderLine {
  price: string;
  side: 'buy' | 'sell';
  /** The line's own words (a position's entry, stop, target or liquidation); without it, the side's word. */
  title?: string;
  /** Its colour: up, down or a quiet neutral; without it, the side's colour. Solid unless `dashed`. */
  tone?: 'up' | 'down' | 'neutral';
  dashed?: boolean;
}

export interface PriceChartProps {
  candles: readonly Candle[];
  mode: DeskChartMode;
  /** The role token the chart type is drawn in; absent, the accent for a line or area, up and down for bars. Candles take none. */
  colourToken?: string | null;
  interval: ChartInterval;
  /** Changes when the market or interval changes: the view is fitted again, otherwise it is left where the person put it. */
  resetKey: string;
  tickSize: string;
  orderLines: readonly ChartOrderLine[];
  fills: readonly FillMark[];
  /** IANA zone, or undefined for the device's own. Times on the axis and legend follow the person's setting. */
  timeZone: string | undefined;
  labels: {
    buy: string;
    sell: string;
    open: string;
    high: string;
    low: string;
    close: string;
    change: string;
    /** The readout's volume word, before the candle's volume. */
    volume: string;
    chart: string;
  };
  /**
   * Hands the chart to what draws on it from outside (the venue desk's orders on the chart, J-charts-desk-15; the perp
   * desk's studies, comparisons and drawings) once its main series is ready, again when that series is recreated, and
   * null when the chart goes.
   */
  onHost?: (host: ChartHost | null) => void;
  /** The market drawn, handed on with the host to the add-ons that key their state by it. */
  symbol?: string;
  /**
   * The chart settings this chart draws (the perp desk's, held with the account): the legend's time and change, the
   * price and time scales, log scale and grid lines. Absent, everything shows on a linear scale, as before.
   */
  view?: ChartView;
  /** Where the readout is drawn, when the room has a bar for it (null until that bar is there); absent, above the plot. */
  legendAt?: HTMLElement | null;
  /**
   * Where the focused candle's volume is written again, beside the room's own Volume word (the perp desk's, as the
   * redesign's S01 writes "Volume 12.70 K"), in the candle's direction colour; absent or null, it is written only in the readout.
   */
  volumeAt?: HTMLElement | null;
  /** Whether the volume shows; folded, its bars are hidden (and its own pane, off the redesign's chart, shrinks to almost nothing). Absent, it shows. */
  showVolume?: boolean;
  /** The redesign's chart (the perp desk): volume stands along the candles' foot, and no average is drawn until one is added. */
  bare?: boolean;
  /** The space from one candle to the next, in pixels, that it opens at, the newest candle at the end; absent, all of them in view. */
  opensAt?: number;
  /** Set while the newest bar is out of view: the library's label would show an older bar's price, so it is not drawn. */
  behind?: boolean;
  /** Set once no candle is older than the first: a drag back stops there. */
  stopsAtFirst?: boolean;
  /**
   * The keys' description, given where the chart moves by keyboard (the perp desk): the plot takes focus, the arrows pan by
   * ten bars, + and - zoom around the right edge and Home shows the newest bars again, as the Charts room's chart does
   * (chart-keys.ts). Absent, the plot takes no focus.
   */
  keys?: string;
}

/** The price pane's share of the chart's height against the volume pane's 1: three to one, or almost all of it while folded. */
const PRICE_SHARE = 3;
const PRICE_SHARE_FOLDED = 3000;

export interface ChartView {
  showTime: boolean;
  showChange: boolean;
  priceScale: boolean;
  timeScale: boolean;
  logScale: boolean;
  gridLines: boolean;
}
const SHOW_ALL: ChartView = { showTime: true, showChange: true, priceScale: true, timeScale: true, logScale: false, gridLines: true };

const MA_PERIODS = [5, 10, 20] as const;
/** Volume drawn over the candles is on a scale of its own, along the plot's last quarter. */
const VOLUME_OVER = { priceScaleId: 'volume' };
const VOLUME_FOOT = { scaleMargins: { top: 0.75, bottom: 0 } };
/** The empty bars after the newest candle. */
const RIGHT_OFFSET = 6;
/** The axes' type size, as the redesign draws them; the price scale's tick labels keep clear of its tags at it. */
const AXIS_TYPE = 13;

/**
 * The band at the plot's top the room lays a strip over, in pixels: `--pc-clear-top` on the chart's element, in rem (the
 * perp desk's order strip in a wide room). Unset, or in any other unit, there is none.
 */
function clearTopOf(el: HTMLElement | null): number {
  if (!el) return 0;
  const value = getComputedStyle(el).getPropertyValue('--pc-clear-top').trim();
  if (!value.endsWith('rem')) return 0;
  return parseFloat(value) * parseFloat(getComputedStyle(el.ownerDocument.documentElement).getPropertyValue('font-size'));
}

interface Zone {
  language: string;
  timeZone: string | undefined;
}
const stamp = (seconds: number, zone: Zone, options: Intl.DateTimeFormatOptions) =>
  dateTimeFormatter({ ...options, ...(zone.timeZone ? { timeZone: zone.timeZone } : {}) }, zone.language).format(seconds * 1000);

/** Crosshair label on the time axis: "14 Oct, 02:15". */
export const axisTime = (seconds: number, zone: Zone): string =>
  stamp(seconds, zone, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Tick labels, by the library's tick kind (0 year, 1 month, 2 day, 3 and 4 time): "02:15", "14", "Oct", "2026". */
export function tickMark(seconds: number, kind: number, zone: Zone): string {
  if (kind === 0) return stamp(seconds, zone, { year: 'numeric' });
  if (kind === 1) return stamp(seconds, zone, { month: 'short' });
  if (kind === 2) return stamp(seconds, zone, { day: 'numeric' });
  return stamp(seconds, zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

export function PriceChart({
  candles,
  mode,
  colourToken = null,
  interval,
  resetKey,
  tickSize,
  orderLines,
  fills,
  timeZone,
  labels,
  onHost,
  symbol = '',
  view = SHOW_ALL,
  legendAt,
  volumeAt,
  showVolume = true,
  bare = false,
  opensAt,
  behind = false,
  stopsAtFirst = false,
  keys,
}: PriceChartProps) {
  const { upColor, accessibleColours, language } = usePreferences();
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const chart = useRef<ChartApiLike | null>(null);
  const main = useRef<SeriesApi | null>(null);
  const volume = useRef<SeriesApi | null>(null);
  const averages = useRef<SeriesApi[]>([]);
  const lines = useRef<unknown[]>([]);
  const shown = useRef<readonly Candle[] | null>(null);
  const fittedFor = useRef<string | null>(null);
  const latest = useRef(candles);
  latest.current = candles;
  // The host for the parts drawn from outside (onHost): handed over with each new main series, taken back with the chart.
  const handHost = useRef(onHost);
  handHost.current = onHost;
  const [ready, setReady] = useState(0); // bumps whenever the main series is (re)created
  const [hover, setHover] = useState<number | null>(null);
  const [viewKey] = useState(() => viewKeys((run) => void requestAnimationFrame(run)));

  // Legend: "14 Oct, 02:15" in the person's zone, like every other time in the app.
  const formatTime = useMemo(
    () => (seconds: number) =>
      // Day before month ("14 Oct"), like every other time in the app: plain "en" would write "Oct 14".
      dateTimeFormatter(
        {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
          ...(timeZone ? { timeZone } : {}),
        },
        language === 'en' ? 'en-GB' : language,
      ).format(seconds * 1000),
    [language, timeZone],
  );
  // The axis labels are drawn by the library, which reads UTC unless told otherwise (critic M3). The chart is created
  // once, so its formatters read the current zone and language from here.
  const zone = useRef({ language, timeZone });
  zone.current = { language, timeZone };
  const opening = useRef({ bare, opensAt });
  opening.current = { bare, opensAt };

  // The pointer and the bars in view, followed while the chart is there.
  const [follow] = useState(() => ({
    move: (param: CrosshairParam) => setHover(param.time ?? null),
    // The bars in view, as logical bar indexes (0 is the first candle), written on the host as the Charts room's chart
    // does, so a pan, a zoom or an interval switch keeping the right edge can be read back. Written, not rendered, so a
    // pan doesn't re-render the chart each frame; no range, no attribute.
    range: (range: { from: number; to: number } | null) => {
      for (const [name, value] of [
        ['data-view-from', range?.from],
        ['data-view-to', range?.to],
      ] as const) {
        if (value === undefined) host.current?.removeAttribute(name);
        else host.current?.setAttribute(name, String(value));
      }
    },
  }));

  // One chart per mount. It is removed only after the parts drawn on it let go, so `dropChart` removes it, not the binding.
  const buildChart = (lib: Engine, element: HTMLElement) => {
    const c = readColors(element);
    // A colour token that reads empty (the page's styles not applied, as under a test DOM) would make the library
    // throw "Failed to parse color" outside any caller; with no colours there is nothing honest to draw.
    if (hasEmptyColour(c)) return;
    const api = lib.createChart(element, {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: c.bg },
        textColor: c.text,
        fontFamily: getComputedStyle(element).fontFamily,
        fontSize: AXIS_TYPE,
        attributionLogo: true,
        panes: { separatorColor: c.line, separatorHoverColor: c.line, enableResize: false },
      },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderVisible: false },
      localization: { timeFormatter: (seconds: number) => axisTime(seconds, zone.current) },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: RIGHT_OFFSET,
        tickMarkFormatter: (seconds: number, kind: number) => tickMark(seconds, kind, zone.current),
      },
      crosshair: { mode: 0 },
    });
    engine.current = lib;
    chart.current = api;
    volume.current = api.addSeries(
      lib.HistogramSeries,
      {
        priceFormat: { type: 'volume' },
        priceLineVisible: false,
        lastValueVisible: false,
        ...(opening.current.bare ? VOLUME_OVER : {}),
      },
      opening.current.bare ? 0 : 1,
    );
    if (opening.current.bare) volume.current.priceScale().applyOptions?.(VOLUME_FOOT);
    averages.current = (opening.current.bare ? [] : MA_PERIODS).map((_, i) =>
      api!.addSeries(lib.LineSeries, {
        color: c.ma[i],
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      }),
    );
    const panes = api.panes();
    panes[0]?.setStretchFactor(3);
    panes[1]?.setStretchFactor(1);
    api.subscribeCrosshairMove(follow.move);
    api.timeScale().subscribeVisibleLogicalRangeChange(follow.range);
    setReady((n) => n + 1);
  };
  const dropChart = () => {
    handHost.current?.(null);
    const api = chart.current;
    api?.unsubscribeCrosshairMove(follow.move);
    api?.timeScale().unsubscribeVisibleLogicalRangeChange(follow.range);
    if (api) removeAfterItsPartsLetGo(api);
    chart.current = null;
    engine.current = null;
    main.current = null;
    volume.current = null;
    averages.current = [];
    lines.current = [];
    shown.current = null;
  };
  const loadChart = () => import('../../vendor/lightweight-charts.standalone.production.js');
  const binding = { load: loadChart, engine: engineOf, ready: () => true, admit: () => true, restyle: () => {} };
  useChartBinding<Engine, ChartApiLike>(host, { ...binding, build: buildChart, teardown: dropChart }, 0, 0);

  const ownColour = () => (colourToken ? boxColours(host.current)(colourToken) || null : null);

  // The main series follows the mode, and is made again when a preference re-values the up and down colours ("red for
  // up", accessible colours): the volume bars, lines, markers and add-ons drawn with it then read the new ones.
  const seriesScene = useRestart([mode, tickSize, language, symbol, upColor, accessibleColours]);
  useChartPart<ChartApiLike, SeriesApi>(ready > 0 ? chart.current : null, seriesScene, {
    draw: (api, replaced) => {
      const lib = engine.current;
      if (!lib || !api) return replaced;
      const c = readColors(host.current);
      main.current = null;
      if (replaced) api.removeSeries(replaced);
      lines.current = [];
      shown.current = null;
      const format = priceFormat(tickSize, language);
      let own: SeriesApi | null = null;
      const clearance = tickClearance(
        () => (own && main.current === own ? own : null),
        AXIS_TYPE,
        format.formatter,
        (tickmarksFormatter) => own?.applyOptions({ priceFormat: { ...format, tickmarksFormatter } }),
      );
      const clearOfTags = { ...format, tickmarksFormatter: clearance.formatter };
      own = main.current = api.addSeries(lib[SERIES_KIND[mode]], {
        ...seriesColours(mode, c, ownColour()),
        priceFormat: clearOfTags,
        autoscaleInfoProvider: clearingTop(() => clearTopOf(host.current)),
      });
      own.attachPrimitive(clearance.primitive);
      // The axis follows the first series on it (the averages were added first), so they carry the price format too.
      averages.current.forEach((s) => s.applyOptions({ visible: !closesOnly(mode), priceFormat: clearOfTags }));
      if (host.current) handHost.current?.({ lib, chart: api, main: main.current, element: host.current, tickSize, symbol });
      setReady((n) => n + 1);
      return own;
    },
    erase: () => {},
  });

  const look = useContext(ChartLookContext);
  // Each column takes the "All other chart types" up or down colour (C65); a change of that pair draws every column again.
  const { up: otherUp, down: otherDown } = look.candleColours.other;
  // Strings only: the look's object is made again on renders that change nothing, and a feed on each would never settle.
  const columnPair = mode === 'columns' ? `${otherUp}:${otherDown}:${accessibleColours}` : '';
  const fedPair = useRef(columnPair);

  // Feed candles: `update` for the newest ones, a full reset only when the window moved or the columns' colours changed.
  useChartPart(main, useRestart([candles, mode, ready, resetKey, columnPair, otherUp, otherDown, accessibleColours]), {
    draw: () => {
      const series = main.current;
      const vol = volume.current;
      if (!series || !vol || candles.length === 0) return null;
      const c = readColors(host.current);
      const recolour = fedPair.current !== columnPair;
      fedPair.current = columnPair;
      const plan = recolour ? ({ kind: 'reset' } as const) : planUpdate(shown.current, candles);
      const volColors = { up: c.volUp, down: c.volDown };
      const columnLook = {
        ...DEFAULT_CHART_LOOK,
        candleColours: { ...DEFAULT_CHART_LOOK.candleColours, other: { up: otherUp, down: otherDown } },
      };
      const pair = mode === 'columns' ? candleColoursIn(columnLook, boxColours(host.current), accessibleColours).other : c;
      if (plan.kind === 'reset') {
        series.setData(mainPoints(mode, candles, 0, pair));
        vol.setData(candles.map((x) => toVolumeBar(x, volColors)));
        averages.current.forEach((s, i) => s.setData(movingAverage(candles, MA_PERIODS[i]!)));
        if (fittedFor.current !== resetKey) {
          const time = chart.current?.timeScale();
          const { opensAt } = opening.current;
          if (opensAt !== undefined) {
            time?.applyOptions({ barSpacing: opensAt });
            time?.scrollToRealTime();
          } else time?.fitContent();
          fittedFor.current = resetKey;
        }
      } else {
        const tail = candles.slice(plan.from);
        for (const point of mainPoints(mode, candles, plan.from, pair)) series.update(point);
        for (const x of tail) vol.update(toVolumeBar(x, volColors));
        const since = Math.floor(tail[0]!.t / 1000);
        averages.current.forEach((s, i) => {
          for (const p of movingAverage(candles, MA_PERIODS[i]!)) if (p.time >= since) s.update(p);
        });
      }
      shown.current = candles;
      return null;
    },
    erase: () => {},
  });

  // The person's open orders as dashed price lines.
  useSeriesPriceLines(
    main,
    lines,
    () => {
      const c = readColors(host.current);
      return orderLines.map((order) => ({
        price: chartValue(order.price),
        color: order.tone === 'neutral' ? c.text : (order.tone ?? (order.side === 'buy' ? 'up' : 'down')) === 'up' ? c.up : c.down,
        lineWidth: 1,
        lineStyle: order.dashed === false ? 0 : 2,
        axisLabelVisible: true,
        title: order.title ?? (order.side === 'buy' ? labels.buy : labels.sell),
      }));
    },
    useRestart([orderLines, ready, labels.buy, labels.sell]),
  );

  // B/S markers for the person's fills.
  useSeriesMarkers(
    engine,
    main,
    () => {
      const c = readColors(host.current);
      return fillMarkers(
        fills,
        candles,
        stepOf(interval),
        { up: c.up, down: c.down },
        { buy: labels.buy.charAt(0), sell: labels.sell.charAt(0) },
      );
    },
    useRestart([fills, candles, interval, ready, labels.buy, labels.sell]),
  );

  const lookKey = JSON.stringify(look);
  const { priceScale, timeScale: timeScaleOn, logScale, gridLines } = view;
  const lookOptions = chartLookOptions(look, gridLines);
  useChartOptionsInPlace(chart, ready > 0, { timeScale: { fixLeftEdge: stopsAtFirst } }, String(stopsAtFirst));
  useChartOptionsInPlace(
    chart,
    ready > 0,
    {
      ...lookOptions,
      rightPriceScale: { visible: priceScale, mode: logScale ? 1 : 0 },
      timeScale: { visible: timeScaleOn, ...(lookOptions.timeScale as Record<string, unknown>) },
    },
    JSON.stringify([priceScale, timeScaleOn, logScale, gridLines, lookKey]),
  );
  useChartOptionsInPlace(
    main,
    ready > 0,
    () => {
      const c = readColors(host.current);
      const parts = candleColoursIn(look, boxColours(host.current), accessibleColours);
      const own = ownColour();
      return {
        // Bars in their up and down pair, and columns, take the "All other chart types" colours (C65).
        ...(candleShaped(mode)
          ? {}
          : seriesColours(mode, (mode === 'bars' && !own) || mode === 'columns' ? { ...c, ...parts.other } : c, own)),
        ...mainSeriesLook(look, symbol, candleShaped(mode) ? { up: c.up, down: c.down, parts } : null),
        ...(behind ? { lastValueVisible: false, title: '' } : {}),
      };
    },
    JSON.stringify([ready, mode, colourToken, symbol, lookKey, accessibleColours, behind]),
  );

  useChartOptionsInPlace(
    volume,
    ready > 0,
    () => {
      if (!bare) chart.current?.panes()[0]?.setStretchFactor(showVolume ? PRICE_SHARE : PRICE_SHARE_FOLDED);
      return { visible: showVolume };
    },
    JSON.stringify([ready, showVolume, bare]),
  );

  const byTime = useMemo(() => new Map(candles.map((c) => [Math.floor(c.t / 1000), c])), [candles]);
  const focus = (hover !== null ? byTime.get(hover) : undefined) ?? candles[candles.length - 1];
  const legend = focus ? legendValues(focus, tickSize, language) : null;

  const readout = (
    <div role="img" aria-label={labels.chart}>
      {legend && focus ? (
        <div data-testid="pc-legend" className="lt-row lt-note lt-num" aria-hidden="true">
          {view.showTime ? <span>{formatTime(Math.floor(focus.t / 1000))}</span> : null}
          <span data-testid="pc-ohlc">
            {labels.open} <b>{legend.open}</b>
          </span>
          <span data-testid="pc-ohlc">
            {labels.high} <b>{legend.high}</b>
          </span>
          <span data-testid="pc-ohlc">
            {labels.low} <b>{legend.low}</b>
          </span>
          <span data-testid="pc-ohlc">
            {labels.close} <b>{legend.close}</b>
          </span>
          <span data-testid="pc-volume">
            {labels.volume} <b>{legend.volume}</b>
          </span>
          {view.showChange ? (
            <span className="lt-signed" data-direction={legend.direction}>
              {labels.change} {legend.change}
            </span>
          ) : null}
          {!closesOnly(mode) && !bare ? (
            <span className="lt-line-key">
              {MA_PERIODS.map((p, i) => (
                <span key={p} data-line={i + 1}>
                  MA({p})
                </span>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="lt-stack-tight lt-tight">
      {/* The named picture is the legend's strip; the plot stays outside it, because the engine draws the attribution
          link the licence asks for inside the plot, and an image may hold no link (axe nested-interactive). */}
      {legendAt === undefined ? readout : legendAt ? createPortal(readout, legendAt) : null}
      {volumeAt && legend
        ? createPortal(
            <span className="lt-signed lt-num" data-direction={legend.direction} data-testid="pc-volume-value">
              {legend.volume}
            </span>,
            volumeAt,
          )
        : null}
      {/* The plot's own positioned box: the order marks drawn over it (VenueChartOrders, portalled into the host's parent)
          take their coordinates from the plot's top, not from above the legend strip. The host names the candles given
          (count, first and last open time in epoch ms), as the Charts room's chart does. */}
      <div className="lt-canvas">
        <div
          ref={host}
          data-testid="pc-host"
          className="lt-chart-host"
          data-bars={candles.length}
          data-first={candles.length > 0 ? String(candles[0]!.t) : ''}
          data-last={candles.length > 0 ? String(candles[candles.length - 1]!.t) : ''}
          data-price-lines={orderLines.length ? orderLines.map((line) => line.title ?? line.side).join(' | ') : undefined}
          {...(keys
            ? {
                role: 'application',
                tabIndex: 0,
                'aria-label': labels.chart,
                'aria-description': keys,
                onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
                  const scale = chart.current?.timeScale();
                  if (scale && viewKey(scale, event.key)) event.preventDefault();
                },
              }
            : {})}
        />
      </div>
    </div>
  );
}
