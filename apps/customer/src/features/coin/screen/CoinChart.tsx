import { useMemo, useRef, useState } from 'react';
import { useChartBinding, useRestart } from '../../../shared/chart-binding';
import { useChartOptionsInPlace, useMainSeriesBars, type StageSeries, type StageTimeScale } from '../../../shared/chart-stage';
import { useSeriesMarkers } from '../../../shared/series-markers';
import { ChartCanvas } from '@intafaced/ui/lit/templates';
import { usePreferences } from '../../../shared/preferences';
import { planUpdate, priceFormat, toLinePoint } from '../../trade';
import { axisTime, tickMark } from '../../trade';
import { fmtPrice, type Candle } from './deps';
import { highLow, type Direction } from './coin-math';
import { boxColours } from '../../../shared/box-colours';
import { loadChartLibrary } from '../../trade';

interface SeriesApi extends StageSeries {
  applyOptions(options: Record<string, unknown>): void;
}
interface CrosshairParam {
  time?: number;
}
interface ChartApiLike {
  addSeries(definition: unknown, options?: Record<string, unknown>): SeriesApi;
  remove(): void;
  applyOptions(options: Record<string, unknown>): void;
  timeScale(): StageTimeScale;
  subscribeCrosshairMove(handler: (param: CrosshairParam) => void): void;
  unsubscribeCrosshairMove(handler: (param: CrosshairParam) => void): void;
}
const LEFT_ROOM_PX = 40;
const RIGHT_OFFSET_BARS = 8;

interface Marker {
  time: number;
  position: 'aboveBar' | 'belowBar';
  shape: 'circle';
  size: number;
  color: string;
  text: string;
}
interface Engine {
  createChart(host: HTMLElement, options: Record<string, unknown>): ChartApiLike;
  LineSeries: unknown;
  createSeriesMarkers(series: SeriesApi, markers: Marker[]): { setMarkers(markers: Marker[]): void };
}
const engineOf = (): Engine | undefined => (window as unknown as { LightweightCharts?: Engine }).LightweightCharts;

function readColors(box: Element | null) {
  const v = boxColours(box);
  return {
    panel: v('--lit-solid-bg'),
    text: v('--lit-text-2'),
    line: v('--coin-chart-line'),
    label: v('--coin-chart-label'),
    fg: v('--lit-text-1'),
    up: v('--market-up-text'),
    down: v('--market-down-text'),
  };
}

export interface CoinChartProps {
  candles: readonly Candle[];
  resetKey: string;
  tickSize: string;
  direction: Direction;
  timeZone: string | undefined;
  label: string;
  onScrub: (candle: Candle | null) => void;
}

export function CoinChart({ candles, resetKey, tickSize, direction, timeZone, label, onScrub }: CoinChartProps) {
  const { upColor } = usePreferences();
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const chart = useRef<ChartApiLike | null>(null);
  const line = useRef<SeriesApi | null>(null);
  const [ready, setReady] = useState(false);
  const onMove = useRef<((param: CrosshairParam) => void) | null>(null);

  const zone = { language: 'en-GB', timeZone };
  const latest = useRef({ candles, onScrub, zone });
  latest.current = { candles, onScrub, zone };
  const byTime = useMemo(() => new Map(candles.map((c) => [Math.floor(c.t / 1000), c])), [candles]);
  const lookup = useRef(byTime);
  lookup.current = byTime;

  useChartBinding<Engine, ChartApiLike>(
    host,
    {
      load: loadChartLibrary,
      engine: engineOf,
      ready: () => true,
      admit: () => true,
      build: (lib, element, session) => {
        const c = readColors(element);
        if (Object.values(c).some((value) => value === '')) return;
        const api = lib.createChart(element, {
          autoSize: true,
          handleScroll: false,
          handleScale: false,
          layout: {
            background: { type: 'solid', color: c.panel },
            textColor: c.text,
            fontFamily: getComputedStyle(element).fontFamily,
            fontSize: 12,
            attributionLogo: true,
          },
          grid: { vertLines: { visible: false }, horzLines: { visible: false } },
          leftPriceScale: { visible: false },
          rightPriceScale: { visible: false, scaleMargins: { top: 0.2, bottom: 0.1 } },
          localization: { timeFormatter: (seconds: number) => axisTime(seconds, latest.current.zone) },
          timeScale: {
            borderVisible: false,
            timeVisible: true,
            secondsVisible: false,
            fixLeftEdge: false,
            fixRightEdge: false,
            rightOffset: RIGHT_OFFSET_BARS,
            tickMarkFormatter: (seconds: number, kind: number) => tickMark(seconds, kind, latest.current.zone),
          },
          crosshair: {
            mode: 1,
            vertLine: { color: c.line, width: 1, style: 2, labelBackgroundColor: c.label },
            horzLine: { visible: false, labelVisible: false },
          },
        });
        session.chart = api;
        line.current = api.addSeries(lib.LineSeries, {
          color: c.up,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerRadius: 4,
          priceFormat: priceFormat(tickSize),
        });
        const move = (param: CrosshairParam) => {
          const candle = param.time === undefined ? undefined : lookup.current.get(param.time);
          latest.current.onScrub(candle ?? null);
        };
        onMove.current = move;
        api.subscribeCrosshairMove(move);
        engine.current = lib;
        chart.current = api;
        setReady(true);
      },
      teardown: (api) => {
        if (api && onMove.current) api.unsubscribeCrosshairMove(onMove.current);
        onMove.current = null;
        chart.current = null;
        engine.current = null;
        line.current = null;
        setReady(false);
      },
      restyle: () => {
        if (!line.current) return;
        const c = readColors(host.current);
        line.current.applyOptions({ color: direction === 'down' ? c.down : c.up });
      },
    },
    useRestart([]),
    useRestart([direction, upColor, ready]),
  );

  useChartOptionsInPlace(line, ready, { priceFormat: priceFormat(tickSize) }, tickSize);

  useMainSeriesBars(chart, line, ready, candles, {
    key: resetKey,
    fitKey: resetKey,
    plan: planUpdate,
    points: () => ({ points: candles.map(toLinePoint), report: null }),
    onFit: () => {
      const scale = chart.current?.timeScale();
      const width = host.current?.clientWidth ?? 0;
      if (scale && width > LEFT_ROOM_PX * 4 && candles.length > 1) {
        const last = candles.length - 1;
        const perBar = (width - 2 * LEFT_ROOM_PX) / last;
        scale.setVisibleLogicalRange({ from: -LEFT_ROOM_PX / perBar, to: last + LEFT_ROOM_PX / perBar });
      }
    },
  });

  useSeriesMarkers<SeriesApi, Marker>(
    engine,
    line,
    () => {
      const c = readColors(host.current);
      const extremes = highLow(candles);
      return extremes
        ? [
            { at: extremes.high, position: 'aboveBar' as const },
            { at: extremes.low, position: 'belowBar' as const },
          ]
            .map(({ at, position }) => ({
              time: Math.floor(candles[at.index]!.t / 1000),
              position,
              shape: 'circle' as const,
              size: 0,
              color: c.text,
              text: `$${fmtPrice(at.price, tickSize)}`,
            }))
            .sort((a, b) => a.time - b.time)
        : [];
    },
    useRestart([candles, tickSize, ready]),
  );

  return (
    <ChartCanvas label={label} host={host} marks={{ 'data-testid': 'coin-chart' }} hostMarks={{ 'data-testid': 'coin-chart__host' }} />
  );
}
