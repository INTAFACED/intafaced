import { useContext, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { chartValue } from '../../../../shared/chart-value';
import { usePreferences } from '../../../../shared/preferences';
import { removeAfterItsPartsLetGo, useChartOptionsInPlace } from '../../../../shared/chart-stage';
import { clearingTop, clearTopOf } from '../../../../shared/chart-overlay';
import { useChartBinding, useRestart, useSeriesPriceLines } from '../../../../shared/chart-binding';
import { useChartPart } from '../../../../shared/chart-part';
import { useSeriesMarkers } from '../../../../shared/series-markers';
import type { Candle } from '../../../../data/types';
import { useSummit } from '../summit/summit-context';
import type { ChartInterval } from './candles';
import type { ChartApi, ChartHost, ChartSeries } from '../../../charts';
import {
  ChartLookContext,
  DEFAULT_CHART_LOOK,
  candleColoursIn,
  chartLookOptions,
  mainSeriesLook,
  showsCountdown,
  type DeskChartMode,
} from '../../../charts';
import { SERIES_KIND, mainPoints, seriesOptions } from '../../../charts';
import { fillMarkers, legendValues, movingAverage, planUpdate, priceFormat, toVolumeBar, type FillMark, type Marker } from './chart-data';
import { onceEveryLineHasItsCandles, showKeptView, viewIntoThePast } from './kept-view';
import { boxColours } from '../../../../shared/box-colours';
import { openOf } from '../../../../shared/chart-intervals';
import { PRICE_AXIS_TYPE, tickClearance } from '../../../charts';
import { viewKeys } from '../../../charts';
import { clockTime, dayDate, monthShort, stamp, yearOf, type Zone as ShownZone } from '../../../../shared/time';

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
    grid: v('--lit-line-strong'),
    line: v('--lit-line-strong'),
    up: v('--market-up'),
    down: v('--market-down'),
    volUp: v('--market-vol-up'),
    volDown: v('--market-vol-down'),
    accent: v('--lit-text-1'),
    ma: [v('--lit-study-1'), v('--lit-study-2'), v('--lit-study-3')],
  };
}

const closesOnly = (mode: DeskChartMode) => mode === 'line' || mode === 'area';
const candleShaped = (mode: DeskChartMode) => mode === 'candles' || mode === 'heikin-ashi';

const faded = (colour: string) =>
  colour.startsWith('#') ? `${colour.slice(0, 7)}66` : colour.replace(/^rgba?\(([^,]+,[^,]+,[^,)]+).*\)$/, 'rgba($1, 0.4)');

function seriesColours(mode: DeskChartMode, c: Colors, own: string | null): Record<string, unknown> {
  const line = own ?? c.accent;
  const options = seriesOptions(mode, mode === 'bars' && own ? { up: own, down: own, line } : { up: c.up, down: c.down, line });
  return mode === 'area' ? { ...options, topColor: faded(line) } : options;
}

export interface ChartOrderLine {
  price: string;
  side: 'buy' | 'sell';
  title?: string;
  tone?: 'up' | 'down' | 'neutral';
  dashed?: boolean;
  entry?: { side: string; size: string; result: string };
  kind?: 'entry' | 'stop' | 'target' | 'liquidation';
  axisOnly?: boolean;
}

export interface PriceChartProps {
  candles: readonly Candle[];
  mode: DeskChartMode;
  colourToken?: string | null;
  interval: ChartInterval;
  resetKey: string;
  tickSize: string;
  orderLines: readonly ChartOrderLine[];
  fills: readonly FillMark[];
  timeZone: string | undefined;
  labels: {
    buy: string;
    sell: string;
    open: string;
    high: string;
    low: string;
    close: string;
    change: string;
    volume: string;
    chart: string;
  };
  onHost?: (host: ChartHost | null) => void;
  symbol?: string;
  view?: ChartView;
  legendAt?: HTMLElement | null;
  volumeAt?: HTMLElement | null;
  showVolume?: boolean;
  bare?: boolean;
  opensAt?: number;
  behind?: boolean;
  stopsAtFirst?: boolean;
  keys?: string;
}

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
const VOLUME_OVER = { priceScaleId: 'volume' };
const VOLUME_FOOT = { scaleMargins: { top: 0.75, bottom: 0 } };
const RIGHT_OFFSET = 6;
export const RIGHT_ROOM_PX = 44;

interface Zone {
  language: string;
  timeZone: string | undefined;
}
const shownZoneOf = (timeZone: string | undefined): ShownZone =>
  timeZone === 'UTC' ? 'UTC' : timeZone === 'Etc/GMT-8' ? 'UTC+8' : 'device';

export const axisTime = (seconds: number, zone: Zone): string => stamp(seconds * 1000, shownZoneOf(zone.timeZone));

export function tickMark(seconds: number, kind: number, zone: Zone): string {
  const at = seconds * 1000;
  const shown = shownZoneOf(zone.timeZone);
  if (kind === 0) return yearOf(at, shown);
  if (kind === 1) return monthShort(at, shown);
  if (kind === 2) return dayDate(at, shown);
  return clockTime(at, shown, { bare: true });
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
  const summit = useSummit();
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const chart = useRef<ChartApiLike | null>(null);
  const main = useRef<SeriesApi | null>(null);
  const volume = useRef<SeriesApi | null>(null);
  const averages = useRef<SeriesApi[]>([]);
  const lines = useRef<unknown[]>([]);
  const shown = useRef<readonly Candle[] | null>(null);
  const fittedFor = useRef<string | null>(null);
  const spacedByTrader = useRef(false);
  const scaledFor = useRef(symbol);
  const latest = useRef(candles);
  latest.current = candles;
  const handHost = useRef(onHost);
  handHost.current = onHost;
  const [ready, setReady] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [viewKey] = useState(() => viewKeys((run) => void requestAnimationFrame(run)));

  const formatTime = (seconds: number) => stamp(seconds * 1000, shownZoneOf(timeZone));
  const zone = useRef({ language, timeZone });
  zone.current = { language, timeZone };
  const opening = useRef({ bare, opensAt, summit });
  opening.current = { bare, opensAt, summit };

  const [follow] = useState(() => ({
    move: (param: CrosshairParam) => setHover(param.time ?? null),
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

  const buildChart = (lib: Engine, element: HTMLElement) => {
    const c = readColors(element);
    if (hasEmptyColour(c)) return;
    const api = lib.createChart(element, {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: c.bg },
        textColor: c.text,
        fontFamily: getComputedStyle(element).fontFamily,
        fontSize: PRICE_AXIS_TYPE,
        attributionLogo: true,
        panes: { separatorColor: c.line, separatorHoverColor: c.line, enableResize: false },
      },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderVisible: false, entireTextOnly: true },
      localization: { timeFormatter: (seconds: number) => axisTime(seconds, zone.current) },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        ensureEdgeTickMarksVisible: true,
        rightOffset: RIGHT_OFFSET,
        ...(opening.current.summit ? { rightOffsetPixels: RIGHT_ROOM_PX } : {}),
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
    fittedFor.current = null;
    spacedByTrader.current = false;
  };
  const loadChart = () => import('../../vendor/lightweight-charts.standalone.production.js');
  const binding = { load: loadChart, engine: engineOf, ready: () => true, admit: () => true, restyle: () => {} };
  useChartBinding<Engine, ChartApiLike>(host, { ...binding, build: buildChart, teardown: dropChart }, 0, 0);

  const look = useContext(ChartLookContext);
  const countsDown = useRef(false);
  countsDown.current = showsCountdown(look);
  const ownColour = () => (colourToken ? boxColours(host.current)(colourToken) || null : null);

  const formatRef = useRef(priceFormat(tickSize, language));
  formatRef.current = priceFormat(tickSize, language);
  const clearanceRef = useRef<ReturnType<typeof tickClearance> | null>(null);
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;
  const tickSizeRef = useRef(tickSize);
  tickSizeRef.current = tickSize;
  const languageRef = useRef(language);
  languageRef.current = language;
  const appliedMarket = useRef('');
  const hostedTick = useRef(tickSize);

  const seriesScene = useRestart([mode, upColor, accessibleColours]);
  useChartPart<ChartApiLike, SeriesApi>(ready > 0 ? chart.current : null, seriesScene, {
    draw: (api, replaced) => {
      const lib = engine.current;
      if (!lib || !api) return replaced;
      const c = readColors(host.current);
      main.current = null;
      if (replaced) api.removeSeries(replaced);
      if (scaledFor.current !== symbolRef.current) {
        api.applyOptions({ rightPriceScale: { autoScale: true } });
        for (const drawnForTheLastMarket of [volume.current, ...averages.current]) drawnForTheLastMarket?.setData([]);
      }
      scaledFor.current = symbolRef.current;
      hostedTick.current = tickSizeRef.current;
      appliedMarket.current = `${symbolRef.current}:${tickSizeRef.current}:${languageRef.current}`;
      lines.current = [];
      shown.current = null;
      let own: SeriesApi | null = null;
      const clearance = tickClearance(
        () => (own && main.current === own ? own : null),
        PRICE_AXIS_TYPE,
        (price) => own?.priceFormatter().format(price) ?? formatRef.current.formatter(price),
        (tickmarksFormatter) => own?.applyOptions({ priceFormat: { tickmarksFormatter } }),
        () => countsDown.current,
      );
      clearanceRef.current = clearance;
      const clearOfTags = { ...formatRef.current, tickmarksFormatter: clearance.formatter };
      own = main.current = api.addSeries(lib[SERIES_KIND[mode]], {
        ...seriesColours(mode, c, ownColour()),
        priceFormat: clearOfTags,
        autoscaleInfoProvider: clearingTop(() => clearTopOf(host.current)),
      });
      own.attachPrimitive(clearance.primitive);
      averages.current.forEach((s) => s.applyOptions({ visible: !closesOnly(mode), priceFormat: clearOfTags }));
      if (host.current)
        handHost.current?.({
          lib,
          chart: api,
          main: main.current,
          element: host.current,
          tickSize: tickSizeRef.current,
          symbol: symbolRef.current,
        });
      setReady((n) => n + 1);
      return own;
    },
    erase: () => {},
  });

  const marketScene = useRestart([symbol, tickSize, language, ready]);
  useChartPart(main, marketScene, {
    draw: () => {
      const api = chart.current;
      const lib = engine.current;
      const series = main.current;
      const clearance = clearanceRef.current;
      if (!api || !lib || !series || !clearance) return null;
      const nextKey = `${symbol}:${tickSize}:${language}`;
      if (appliedMarket.current === nextKey) return null;
      appliedMarket.current = nextKey;
      const clearOfTags = { ...formatRef.current, tickmarksFormatter: clearance.formatter };
      series.applyOptions({ priceFormat: clearOfTags });
      averages.current.forEach((s) => s.applyOptions({ priceFormat: clearOfTags }));
      const symbolChanged = scaledFor.current !== symbol;
      const tickChanged = hostedTick.current !== tickSize;
      if (symbolChanged) {
        scaledFor.current = symbol;
        api.applyOptions({ rightPriceScale: { autoScale: true } });
        series.setData([]);
        for (const drawnForTheLastMarket of [volume.current, ...averages.current]) drawnForTheLastMarket?.setData([]);
        for (const line of lines.current) series.removePriceLine(line);
        lines.current = [];
        shown.current = null;
      }
      if (symbolChanged || tickChanged) {
        hostedTick.current = tickSize;
        if (host.current) handHost.current?.({ lib, chart: api, main: series, element: host.current, tickSize, symbol });
      }
      return null;
    },
    erase: () => {},
  });

  const { up: otherUp, down: otherDown } = look.candleColours.other;
  const columnPair = mode === 'columns' ? `${otherUp}:${otherDown}:${accessibleColours}` : '';
  const fedPair = useRef(columnPair);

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
        const past = fittedFor.current === resetKey ? null : viewIntoThePast(chart.current?.timeScale(), shown.current);
        series.setData(mainPoints(mode, candles, 0, pair));
        vol.setData(candles.map((x) => toVolumeBar(x, volColors)));
        averages.current.forEach((s, i) => s.setData(movingAverage(candles, MA_PERIODS[i]!)));
        if (fittedFor.current !== resetKey) {
          const time = chart.current?.timeScale();
          const { opensAt } = opening.current;
          if (time && opensAt !== undefined) {
            const spacing = spacedByTrader.current ? undefined : opensAt;
            if (spacing !== undefined) time.applyOptions({ barSpacing: spacing });
            const on = chart.current;
            onceEveryLineHasItsCandles(() => {
              if (chart.current === on) showKeptView(time, past, candles, spacing);
            });
          } else time?.fitContent();
          spacedByTrader.current = opensAt !== undefined;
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

  useSeriesPriceLines(
    main,
    lines,
    () => {
      const c = readColors(host.current);
      const ink = summit ? boxColours(host.current)('--lit-on-accent') : '';
      return orderLines.map((order) => ({
        price: chartValue(order.price),
        color: order.tone === 'neutral' ? c.text : (order.tone ?? (order.side === 'buy' ? 'up' : 'down')) === 'up' ? c.up : c.down,
        lineWidth: 1,
        lineStyle: order.dashed === false ? 0 : 2,
        axisLabelVisible: true,
        ...(ink && order.tone !== 'neutral' ? { axisLabelTextColor: ink } : {}),
        ...(order.axisOnly ? { axisLabelColor: boxColours(host.current)('--lit-solid-bg-raised'), axisLabelTextColor: c.accent } : {}),
        title: order.axisOnly ? '' : (order.title ?? (order.side === 'buy' ? labels.buy : labels.sell)),
      }));
    },
    useRestart([orderLines, ready, labels.buy, labels.sell, summit, symbol]),
  );

  useSeriesMarkers(
    engine,
    main,
    () => {
      const c = readColors(host.current);
      return fillMarkers(
        fills,
        candles,
        (at) => openOf(interval, at),
        { up: c.up, down: c.down },
        { buy: labels.buy.charAt(0), sell: labels.sell.charAt(0) },
      );
    },
    useRestart([fills, fills.length > 0 ? candles : null, interval, ready, labels.buy, labels.sell, symbol]),
  );

  const lookKey = JSON.stringify(look);
  const { priceScale, timeScale: timeScaleOn, logScale, gridLines } = view;
  const lookOptions = chartLookOptions(look, gridLines);
  useChartOptionsInPlace(chart, ready > 0, { timeScale: { fixLeftEdge: stopsAtFirst } }, String(stopsAtFirst));
  useChartOptionsInPlace(
    chart,
    ready > 0 && summit,
    () => {
      const labelBackgroundColor = boxColours(host.current)('--lit-solid-bg-raised');
      return { crosshair: { vertLine: { labelBackgroundColor }, horzLine: { labelBackgroundColor } } };
    },
    String(ready > 0),
  );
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
      {legendAt === undefined ? readout : legendAt ? createPortal(readout, legendAt) : null}
      {volumeAt && legend
        ? createPortal(
            <span className="lt-signed lt-num" data-direction={legend.direction} data-testid="pc-volume-value">
              {legend.volume}
            </span>,
            volumeAt,
          )
        : null}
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
