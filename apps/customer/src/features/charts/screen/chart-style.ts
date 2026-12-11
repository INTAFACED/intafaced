import type { Candle } from '../../../data/types';
import { chartValue } from '../../../shared/chart-value';
import type { DeskChartMode } from './chart-look';
import { toBar, toLinePoint, toSeconds } from '../../trade';

export const CHART_STYLES = ['candles', 'bars', 'line', 'area', 'columns', 'heikin-ashi'] as const;
export type ChartStyle = (typeof CHART_STYLES)[number];
export const isChartStyle = (value: unknown): value is ChartStyle => (CHART_STYLES as readonly unknown[]).includes(value);

export const COLOUR_SCHEMES = ['standard', 'inverted', 'mono'] as const;
export type ColourScheme = (typeof COLOUR_SCHEMES)[number];
export const isColourScheme = (value: unknown): value is ColourScheme => (COLOUR_SCHEMES as readonly unknown[]).includes(value);

export const PRICE_BASES = ['last', 'bid', 'mark'] as const;
export type PriceBasis = (typeof PRICE_BASES)[number];
export const PUBLISHED_BASES: readonly PriceBasis[] = ['last'];
export const BASIS_UNPUBLISHED = 'trade.chart.basis_unpublished' as const;

export interface SchemeColors {
  up: string;
  down: string;
  line: string;
}
export const SCHEME_TOKENS: Readonly<Record<ColourScheme, { up: string; down: string; line: string }>> = {
  standard: { up: '--market-up', down: '--market-down', line: '--lit-text-1' },
  inverted: { up: '--market-down', down: '--market-up', line: '--lit-text-1' },
  mono: { up: '--lit-text-1', down: '--lit-text-3', line: '--lit-text-1' },
};

export function heikinAshi(candles: readonly Candle[]): Array<{ time: number; open: number; high: number; low: number; close: number }> {
  const out: Array<{ time: number; open: number; high: number; low: number; close: number }> = [];
  let prev: { open: number; close: number } | null = null;
  for (const c of candles) {
    const o = chartValue(c.o);
    const h = chartValue(c.h);
    const l = chartValue(c.l);
    const cl = chartValue(c.c);
    const close = (o + h + l + cl) / 4;
    const open: number = prev ? (prev.open + prev.close) / 2 : (o + cl) / 2;
    out.push({ time: toSeconds(c.t), open, high: Math.max(h, open, close), low: Math.min(l, open, close), close });
    prev = { open, close };
  }
  return out;
}

export type SeriesKind = 'CandlestickSeries' | 'BarSeries' | 'LineSeries' | 'AreaSeries' | 'HistogramSeries';
export const SERIES_KIND: Readonly<Record<ChartStyle, SeriesKind>> = {
  candles: 'CandlestickSeries',
  bars: 'BarSeries',
  line: 'LineSeries',
  area: 'AreaSeries',
  columns: 'HistogramSeries',
  'heikin-ashi': 'CandlestickSeries',
};

export function seriesPoints(style: ChartStyle, candles: readonly Candle[], colors: SchemeColors): unknown[] {
  if (style === 'heikin-ashi') return heikinAshi(candles);
  if (style === 'line' || style === 'area') return candles.map((c) => ({ time: toSeconds(c.t), value: chartValue(c.c) }));
  if (style === 'columns')
    return candles.map((c) => ({
      time: toSeconds(c.t),
      value: chartValue(c.c),
      color: chartValue(c.c) >= chartValue(c.o) ? colors.up : colors.down,
    }));
  return candles.map((c) => ({
    time: toSeconds(c.t),
    open: chartValue(c.o),
    high: chartValue(c.h),
    low: chartValue(c.l),
    close: chartValue(c.c),
  }));
}

export function seriesOptions(style: ChartStyle, colors: SchemeColors): Record<string, unknown> {
  switch (style) {
    case 'line':
      return { color: colors.line, lineWidth: 2 };
    case 'area':
      return { lineColor: colors.line, topColor: colors.line, bottomColor: 'transparent', lineWidth: 2 };
    case 'columns':
      return { color: colors.up };
    case 'bars':
      return { upColor: colors.up, downColor: colors.down, thinBars: false };
    default:
      return { upColor: colors.up, downColor: colors.down, wickUpColor: colors.up, wickDownColor: colors.down, borderVisible: false };
  }
}

export const PERCENT_PRICE_FORMAT = { type: 'custom', minMove: 0.01, formatter: (value: number) => `${value.toFixed(2)}%` } as const;

export type DrawnPoint = { time: number } & Partial<Record<'open' | 'high' | 'low' | 'close' | 'value', unknown>>;
const PRICE_FIELDS = ['open', 'high', 'low', 'close', 'value'] as const;

export function percentBase(points: readonly DrawnPoint[]): number | null {
  const first = points[0];
  if (!first) return null;
  const base = Number(first.close ?? first.value);
  return Number.isFinite(base) && base > 0 ? base : null;
}

export function rebasePoints(points: readonly DrawnPoint[], base: number): DrawnPoint[] {
  return points.map((point) => {
    const out: DrawnPoint = { ...point };
    for (const field of PRICE_FIELDS) {
      const price = point[field];
      if (typeof price === 'number') out[field] = (price / base - 1) * 100;
    }
    return out;
  });
}

const NEAREST_RIGHT = 1;

export function firstHeldValue(series: { dataByIndex(index: number, mismatchDirection?: number): unknown }): number | undefined {
  const at = series.dataByIndex(0, NEAREST_RIGHT) as Partial<Record<'close' | 'value', number>> | null | undefined;
  const value = at ? (at.close ?? at.value) : undefined;
  return typeof value === 'number' ? value : undefined;
}

export function mainPoints(mode: DeskChartMode, candles: readonly Candle[], from: number, c: { up: string; down: string }): unknown[] {
  if (mode === 'heikin-ashi') return heikinAshi(candles).slice(from);
  const tail = candles.slice(from);
  if (mode === 'columns') return tail.map((x) => ({ ...toLinePoint(x), color: chartValue(x.c) >= chartValue(x.o) ? c.up : c.down }));
  return mode === 'line' || mode === 'area' ? tail.map(toLinePoint) : tail.map(toBar);
}
