/**
 * External: WorkbenchChart: the chart workbench's own adapter to the vendored Lightweight Charts 5.2.1 (`features/trade/vendor`,
 * Apache-2.0, notice kept beside the file). The desk keeps `trade/chart/PriceChart`; this one draws every chart style,
 * the colour scheme, older history in front of the loaded bars, a moved view for "go to date", keyboard zoom and pan,
 * and hands a `ChartHost` to the add-ons drawn on top (studies, drawings).
 *
 * TradingView attribution stays on (`layout.attributionLogo: true`), as the licence asks. Colours come from the app's
 * role tokens (`--lit-*`, and `--market-*` for gain and loss), never from literals here.
 */
import { useContext, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useCentredBar, useChartOptionsInPlace, useChartStage, useMainSeriesBars, useMainSeriesLines } from '../../../shared/chart-stage';
import { chartValue } from '../../../shared/chart-value';
import { useCrosshairSnap } from '../../../shared/crosshair-snap';
import { usePreferences } from '../../../shared/preferences';
import type { Candle } from '../../../data/types';
import { legendValues, planUpdate, priceFormat } from '../../trade';
import { axisTime, loadChartLibrary, tickMark } from '../../trade';
import { barNumber, type ChartApi, type ChartHost, type ChartLib, type ChartSeries } from './chart-host';
import { viewKeys } from './chart-keys';
import { DEFAULT_CHART_SETTINGS, type ChartSettings } from './chart-settings';
import { ChartLookContext, chartLookOptions, highLowOf, mainSeriesLook, snapOf } from './chart-look';
import type { PriceLine } from './price-lines';
import { dateTimeFormatter } from '@intafaced/i18n/display';
import '../../../shared/charts.css';
import {
  PERCENT_PRICE_FORMAT,
  SCHEME_TOKENS,
  SERIES_KIND,
  firstHeldValue,
  percentBase,
  rebasePoints,
  seriesOptions,
  seriesPoints,
  type ChartStyle,
  type ColourScheme,
  type DrawnPoint,
  type SchemeColors,
} from './chart-style';
import { boxColours } from '../../../shared/box-colours';

type Engine = ChartLib & { createChart(host: HTMLElement, options: Record<string, unknown>): ChartApi } & Record<string, unknown>;
const engineOf = (): Engine | undefined => (window as unknown as { LightweightCharts?: Engine }).LightweightCharts;

const hasEmptyColour = (c: ReturnType<typeof readColors>) =>
  [c.bg, c.text, c.grid, c.border, ...Object.values(c.series)].some((value) => value === '');

function readColors(scheme: ColourScheme, box: Element | null) {
  const v = boxColours(box);
  const tokens = SCHEME_TOKENS[scheme];
  return {
    bg: v('--lit-page'),
    text: v('--lit-text-2'),
    grid: v('--lit-line'),
    border: v('--lit-line-strong'),
    series: { up: v(tokens.up), down: v(tokens.down), line: v(tokens.line) } satisfies SchemeColors,
  };
}

function writeDrawn(element: HTMLElement | null, chart: ChartApi | null, series: ChartSeries | null) {
  if (!element || !chart || !series) return;
  const options = series.options() as {
    upColor?: string;
    downColor?: string;
    priceFormat?: { minMove?: number; formatter?: (price: number) => string };
  };
  const data = series.data() as ReadonlyArray<{ time: number }>;
  const layout = (chart.options() as { layout?: { background?: { color?: string } } }).layout;
  const values: Record<string, string> = {
    'data-drawn': series.seriesType(),
    'data-drawn-bars': String(data.length),
    'data-drawn-first': data.length > 0 ? String(data[0]!.time * 1000) : '',
    'data-drawn-last': data.length > 0 ? String(data[data.length - 1]!.time * 1000) : '',
    'data-drawn-up': options.upColor ?? '',
    'data-drawn-down': options.downColor ?? '',
    'data-drawn-bg': layout?.background?.color ?? '',
    'data-drawn-format': options.priceFormat?.formatter ? options.priceFormat.formatter(0) : '',
    'data-drawn-min-move': options.priceFormat?.minMove === undefined ? '' : String(options.priceFormat.minMove),
  };
  for (const [name, value] of Object.entries(values)) element.setAttribute(name, value);
}

export interface WorkbenchChartProps {
  candles: readonly Candle[];
  style: ChartStyle;
  scheme: ColourScheme;
  resetKey: string;
  symbol: string;
  tickSize: string;
  timeZone: string | undefined;
  labels: { open: string; high: string; low: string; close: string; change: string; chart: string; keys: string };
  onReachStart?: () => void;
  percent?: boolean;
  focus?: { index: number; nonce: number } | null;
  children?: (host: ChartHost | null, bars: readonly Candle[]) => ReactNode;
  onHost?: (host: ChartHost | null) => void;
  settings?: ChartSettings;
  priceLines?: readonly PriceLine[];
}

const NO_LINES: readonly PriceLine[] = [];

export function WorkbenchChart({
  candles,
  style,
  scheme,
  resetKey,
  symbol,
  tickSize,
  timeZone,
  labels,
  onReachStart,
  percent = false,
  focus,
  children,
  onHost,
  settings = DEFAULT_CHART_SETTINGS,
  priceLines = NO_LINES,
}: WorkbenchChartProps) {
  const { language, upColor } = usePreferences();
  const element = useRef<HTMLDivElement>(null);
  const reachStart = useRef(onReachStart);
  reachStart.current = onReachStart;
  const oldest = useRef<Candle | undefined>(undefined);
  oldest.current = candles[0];
  const moved = useRef(false);
  const [viewKey] = useState(() => viewKeys((run) => void requestAnimationFrame(run)));
  const [hover, setHover] = useState<number | null>(null);
  const [rebase, setRebase] = useState({ base: '', first: '' });
  const zone = useRef({ language, timeZone });
  zone.current = { language, timeZone };

  const stage = useChartStage<Engine, ChartApi, ChartSeries, ChartHost>(element, {
    load: () => loadChartLibrary().then(() => (hasEmptyColour(readColors('standard', element.current)) ? undefined : engineOf())),
    create: (lib, el) => {
      const c = readColors('standard', el);
      return lib.createChart(el, {
        autoSize: true,
        layout: {
          background: { type: 'solid', color: c.bg },
          textColor: c.text,
          fontFamily: getComputedStyle(el).fontFamily,
          fontSize: 12,
          attributionLogo: true,
          panes: { separatorColor: c.border, separatorHoverColor: c.border, enableResize: true },
        },
        grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
        rightPriceScale: { borderColor: c.border },
        localization: { timeFormatter: (seconds: number) => axisTime(seconds, zone.current) },
        timeScale: {
          borderColor: c.border,
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 6,
          tickMarkFormatter: (seconds: number, kind: number) => tickMark(seconds, kind, zone.current),
        },
        crosshair: { mode: 0 },
      });
    },
    onCrosshairMove: (param) => setHover(param.time ?? null),
    onVisibleRangeChange: (range) => {
      for (const [name, value] of [
        ['data-view-from', range?.from],
        ['data-view-to', range?.to],
      ] as const) {
        if (value === undefined) element.current?.removeAttribute(name);
        else element.current?.setAttribute(name, String(value));
      }
      const api = stage.chart.current;
      if (!moved.current || !range || !oldest.current || !api) return;
      if (range.from - (barNumber(api, oldest.current) ?? 0) < 5) reachStart.current?.();
    },
    series: (lib) => {
      const colors = readColors(scheme, element.current).series;
      const format = percent ? PERCENT_PRICE_FORMAT : priceFormat(tickSize, language);
      return { definition: lib[SERIES_KIND[style]], options: { ...seriesOptions(style, colors), priceFormat: format } };
    },
    seriesKey: JSON.stringify([style, scheme, tickSize, symbol, upColor, percent, language]),
    host: (lib, api, series, el) => ({ lib, chart: api, main: series, element: el, tickSize, symbol }),
    onHost,
  });
  const { host } = stage;

  const look = useContext(ChartLookContext);
  const lookKey = JSON.stringify(look);
  const bars = SERIES_KIND[style] === 'CandlestickSeries' || SERIES_KIND[style] === 'BarSeries' ? 'bars' : 'line';
  const { priceScale, timeScale: timeScaleOn, logScale, gridLines } = settings;
  const lookOptions = chartLookOptions(look, gridLines);
  useChartOptionsInPlace(
    stage.chart,
    stage.ready,
    {
      ...lookOptions,
      rightPriceScale: { visible: priceScale, mode: logScale && !percent ? 1 : 0 },
      timeScale: { visible: timeScaleOn, ...(lookOptions.timeScale as Record<string, unknown>) },
    },
    JSON.stringify([priceScale, timeScaleOn, logScale, gridLines, percent, lookKey]),
  );
  useChartOptionsInPlace(
    stage.main,
    stage.ready,
    () => {
      const colors = readColors(scheme, element.current).series;
      return mainSeriesLook(look, symbol, SERIES_KIND[style] === 'CandlestickSeries' ? colors : null);
    },
    JSON.stringify([host === null, style, scheme, tickSize, symbol, upColor, percent, language, lookKey]),
  );
  useCrosshairSnap(host, snapOf(look, bars));

  const extremes = look.highLow ? highLowOf(candles) : null;
  const base = Number(rebase.base);
  const at = (price: string) => (percent ? (base > 0 ? (chartValue(price) / base - 1) * 100 : null) : chartValue(price));
  const extremeLines = extremes
    ? [
        { price: at(extremes.high), title: labels.high },
        { price: at(extremes.low), title: labels.low },
      ].flatMap((line) =>
        line.price === null ? [] : [{ price: line.price, token: '--lit-text-2', lineWidth: 1, lineStyle: 1, title: line.title }],
      )
    : [];

  const lineKey = [
    ...priceLines.map((line) => `${line.price}|${line.label}`),
    ...extremeLines.map((line) => `${line.price}|${line.title}`),
  ].join(',');
  useMainSeriesLines(
    stage.main,
    host,
    [
      ...priceLines.map((line) => ({
        price: chartValue(line.price),
        token: '--lit-text-2',
        lineWidth: 1,
        lineStyle: 2,
        title: line.label,
      })),
      ...extremeLines,
    ],
    lineKey,
    (lines) =>
      element.current?.setAttribute(
        'data-drawn-price-lines',
        lines
          .map((line) => (line as { options?: () => { price?: number; title?: string } }).options?.())
          .map((options) => (options ? `${options.price ?? ''}|${options.title ?? ''}` : ''))
          .join('\n'),
      ),
  );

  useMainSeriesBars(stage.chart, stage.main, host, candles, {
    key: JSON.stringify([style, scheme, resetKey, percent]),
    fitKey: resetKey,
    plan: (before, bars) => (style === 'heikin-ashi' || percent ? { kind: 'reset' } : planUpdate(before, bars)),
    points: () => {
      const colors = readColors(scheme, element.current).series;
      const drawn = seriesPoints(style, candles, colors) as DrawnPoint[];
      const base = percentBase(drawn);
      return { points: percent ? (base === null ? [] : rebasePoints(drawn, base)) : drawn, report: base };
    },
    onFit: () => {
      moved.current = false;
    },
    onDrawn: (series, base) => {
      const first = firstHeldValue(series);
      writeDrawn(element.current, stage.chart.current, series);
      setRebase({
        base: percent && base !== null ? String(base) : '',
        first: percent && first !== undefined ? first.toFixed(2) : '',
      });
    },
  });

  useCentredBar(stage.chart, focus, (index) => {
    const bar = candles[index];
    return (bar && stage.chart.current && barNumber(stage.chart.current, bar)) ?? index;
  });

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    moved.current = true;
    const scale = stage.chart.current?.timeScale();
    if (scale && viewKey(scale, event.key)) event.preventDefault();
  };

  const formatTime = useMemo(
    () => (seconds: number) =>
      dateTimeFormatter(
        {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
          ...(timeZone ? { timeZone } : {}),
        },
        language === 'en' ? 'en-GB' : language,
      ).format(seconds * 1000),
    [language, timeZone],
  );
  const byTime = useMemo(() => new Map(candles.map((c) => [Math.floor(c.t / 1000), c])), [candles]);
  const focusBar = (hover !== null ? byTime.get(hover) : undefined) ?? candles[candles.length - 1];
  const legend = focusBar ? legendValues(focusBar, tickSize, language) : null;

  return (
    <div className="wc-root">
      <div className="wc-stage">
        <div
          ref={element}
          data-testid="wc-host"
          className="wc-host"
          role="application"
          tabIndex={0}
          aria-label={labels.chart}
          aria-description={labels.keys}
          data-style={style}
          data-scheme={scheme}
          data-scale={percent ? 'percent' : 'price'}
          data-base={rebase.base}
          data-first-percent={rebase.first}
          data-bars={candles.length}
          data-price-lines={priceLines.map((line) => line.price).join(' ')}
          data-log={logScale && !percent ? 'on' : 'off'}
          data-grid={gridLines ? 'on' : 'off'}
          data-first={candles[0] ? String(candles[0].t) : ''}
          data-last={candles.length > 0 ? String(candles[candles.length - 1]!.t) : ''}
          onKeyDown={onKey}
          onPointerDown={() => (moved.current = true)}
          onWheel={() => (moved.current = true)}
        />
        {legend && focusBar ? (
          <div className="wc-legend" data-testid="chart-legend">
            {settings.showTime && (
              <span data-testid="wc-time" className="wc-time">
                {formatTime(Math.floor(focusBar.t / 1000))}
              </span>
            )}
            <span>
              {labels.open} <b>{legend.open}</b>
            </span>
            <span>
              {labels.high} <b>{legend.high}</b>
            </span>
            <span>
              {labels.low} <b>{legend.low}</b>
            </span>
            <span>
              {labels.close} <b>{legend.close}</b>
            </span>
            {settings.showChange && (
              <span className="wc-change" data-direction={legend.direction}>
                {labels.change} {legend.change}
              </span>
            )}
          </div>
        ) : null}
      </div>
      {children?.(host, candles)}
    </div>
  );
}
