import type { Candle } from '../../../data/types';

export interface ChartLib {
  LineSeries: unknown;
  HistogramSeries: unknown;
  AreaSeries: unknown;
  BarSeries: unknown;
  CandlestickSeries: unknown;
  BaselineSeries: unknown;
  createSeriesMarkers(series: unknown, markers: unknown[]): { setMarkers(markers: unknown[]): void };
}

export interface ChartSeries {
  setData(data: unknown[]): void;
  update(point: unknown): void;
  applyOptions(options: Record<string, unknown>): void;
  createPriceLine(options: Record<string, unknown>): unknown;
  removePriceLine(line: unknown): void;
  priceLines(): ReadonlyArray<{ options(): { price: number; axisLabelVisible: boolean; title?: string } }>;
  attachPrimitive(primitive: unknown): void;
  detachPrimitive(primitive: unknown): void;
  priceToCoordinate(price: number): number | null;
  coordinateToPrice(y: number): number | null;
  dataByIndex(index: number, mismatchDirection?: number): unknown;
  seriesType(): string;
  priceScale(): { width(): number; applyOptions?(options: Record<string, unknown>): void };
  getPane(): { paneIndex(): number; getHeight(): number; getSeries(): readonly ChartSeries[] };
  lastValueData(globalLast: boolean): { noData: boolean; price?: number; color?: string };
  priceFormatter(): { format(price: number): string; formatTickmarks(prices: readonly number[]): string[] };
  options(): Record<string, unknown>;
  data(): readonly unknown[];
}

export interface ChartApi {
  addSeries(definition: unknown, options?: Record<string, unknown>, pane?: number): ChartSeries;
  removeSeries(series: ChartSeries): void;
  panes(): Array<{
    setStretchFactor(factor: number): void;
    paneIndex(): number;
    moveTo(index: number): void;
    setHeight(height: number): void;
    getHeight(): number;
    getStretchFactor(): number;
    getSeries(): ChartSeries[];
    getHTMLElement(): HTMLElement | null;
  }>;
  removePane(index: number): void;
  timeScale(): {
    fitContent(): void;
    applyOptions(options: Record<string, unknown>): void;
    options(): { barSpacing: number; rightOffsetPixels?: number };
    scrollPosition(): number;
    width?(): number;
    scrollToPosition(position: number, animated: boolean): void;
    scrollToRealTime(): void;
    timeToCoordinate(time: number): number | null;
    coordinateToTime(x: number): number | null;
    timeToIndex(time: number, findNearest?: boolean): number | null;
    coordinateToLogical(x: number): number | null;
    logicalToCoordinate(logical: number): number | null;
    getVisibleLogicalRange(): { from: number; to: number } | null;
    setVisibleLogicalRange(range: { from: number; to: number }): void;
    subscribeVisibleLogicalRangeChange(handler: (range: { from: number; to: number } | null) => void): void;
    unsubscribeVisibleLogicalRangeChange(handler: (range: { from: number; to: number } | null) => void): void;
    getVisibleRange(): { from: number; to: number } | null;
    setVisibleRange(range: { from: number; to: number }): void;
    subscribeVisibleTimeRangeChange(handler: (range: { from: number; to: number } | null) => void): void;
    unsubscribeVisibleTimeRangeChange(handler: (range: { from: number; to: number } | null) => void): void;
  };
  setCrosshairPosition(price: number, time: number, series: ChartSeries): void;
  clearCrosshairPosition(): void;
  subscribeCrosshairMove(
    handler: (param: {
      time?: number;
      point?: { x: number; y: number };
      logical?: number;
      paneIndex?: number;
      hoveredObjectId?: unknown;
    }) => void,
  ): void;
  unsubscribeCrosshairMove(
    handler: (param: {
      time?: number;
      point?: { x: number; y: number };
      logical?: number;
      paneIndex?: number;
      hoveredObjectId?: unknown;
    }) => void,
  ): void;
  subscribeClick(handler: (param: { time?: number; point?: { x: number; y: number }; logical?: number }) => void): void;
  unsubscribeClick(handler: (param: { time?: number; point?: { x: number; y: number }; logical?: number }) => void): void;
  applyOptions(options: Record<string, unknown>): void;
  options(): Record<string, unknown>;
  priceScale(id: 'left' | 'right'): { options(): { autoScale?: boolean }; width?(): number };
  takeScreenshot(): HTMLCanvasElement;
  remove(): void;
}

export const barNumber = (chart: { timeScale(): Pick<ReturnType<ChartApi['timeScale']>, 'timeToIndex'> }, bar: Candle) =>
  chart.timeScale().timeToIndex(Math.floor(bar.t / 1000));

export interface ChartHost {
  lib: ChartLib;
  chart: ChartApi;
  main: ChartSeries;
  element: HTMLElement;
  tickSize: string;
  symbol: string;
}

export type ChartOrderHost = Pick<ChartHost, 'chart' | 'main' | 'element' | 'tickSize'>;
