/**
 * The workbench chart's seam: what the chart hands to the parts drawn on top of it (studies, drawings, alert and order
 * lines, comparison series). The workbench chart owns the one Lightweight Charts instance and the main series; each add-on
 * gets this host once the chart is ready, draws with it, and returns a cleanup that removes everything it added.
 *
 * Bars are the chart's own candles as the service sent them (decimal strings), oldest first. Time is epoch seconds, the
 * library's own unit.
 */
import type { Candle } from '../../data/types';

/** The parts of the vendored library (`features/trade/vendor`, Lightweight Charts 5.2.1) the add-ons use. */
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
  priceLines(): ReadonlyArray<{ options(): { price: number; axisLabelVisible: boolean } }>;
  attachPrimitive(primitive: unknown): void;
  detachPrimitive(primitive: unknown): void;
  priceToCoordinate(price: number): number | null;
  coordinateToPrice(y: number): number | null;
  dataByIndex(index: number, mismatchDirection?: number): unknown;
  seriesType(): string;
  /** The price scale the series is on: its width in pixels, 0 while hidden. */
  priceScale(): { width(): number; applyOptions?(options: Record<string, unknown>): void };
  getPane(): { paneIndex(): number; getHeight(): number; getSeries(): readonly ChartSeries[] };
  /** The price its last-price tag shows: the last bar's, or with `globalLast` false the last bar in view's. */
  lastValueData(globalLast: boolean): { noData: boolean; price?: number };
  /** The series' own price format: the price scale writes its tick labels with it. */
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
    /** The series drawn in this pane, in the order they were added. */
    getSeries(): ChartSeries[];
    /** The pane's own element (its row in the chart's layout), or null before it is laid out. */
    getHTMLElement(): HTMLElement | null;
  }>;
  removePane(index: number): void;
  timeScale(): {
    fitContent(): void;
    /** Sets the time scale's own options (its `barSpacing`, the space from one bar to the next, among them). */
    applyOptions(options: Record<string, unknown>): void;
    /** Scrolls the newest bar into view at the scale's end. */
    scrollToRealTime(): void;
    timeToCoordinate(time: number): number | null;
    coordinateToTime(x: number): number | null;
    /** The bar number a time sits at on the chart's shared scale, which counts from the earliest bar of any series on it. */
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
    handler: (param: { time?: number; point?: { x: number; y: number }; logical?: number; paneIndex?: number }) => void,
  ): void;
  unsubscribeCrosshairMove(
    handler: (param: { time?: number; point?: { x: number; y: number }; logical?: number; paneIndex?: number }) => void,
  ): void;
  subscribeClick(handler: (param: { time?: number; point?: { x: number; y: number }; logical?: number }) => void): void;
  unsubscribeClick(handler: (param: { time?: number; point?: { x: number; y: number }; logical?: number }) => void): void;
  applyOptions(options: Record<string, unknown>): void;
  options(): Record<string, unknown>;
  /** A price scale by its side: whether it fits itself to the bars in view (the library turns that off on an axis drag). */
  priceScale(id: 'left' | 'right'): { options(): { autoScale?: boolean } };
  takeScreenshot(): HTMLCanvasElement;
  remove(): void;
}

/** A bar's number on the chart's shared scale: with a comparison on, never its place among the main market's bars. */
export const barNumber = (chart: { timeScale(): Pick<ReturnType<ChartApi['timeScale']>, 'timeToIndex'> }, bar: Candle) =>
  chart.timeScale().timeToIndex(Math.floor(bar.t / 1000));

export interface ChartHost {
  lib: ChartLib;
  chart: ChartApi;
  /** The main price series (candles, bars, line, area, columns or Heikin Ashi). */
  main: ChartSeries;
  /** The element the chart draws in; overlays (toolbars, legends) sit beside it, never inside the canvas. */
  element: HTMLElement;
  /** The market's tick size as a decimal string: every price an add-on shows or stores is rounded to it. */
  tickSize: string;
  symbol: string;
}

/**
 * What a chart other than the workbench's (the venue desk's `PriceChart`) hands to trading from the chart
 * (J-charts-desk-15): the library's chart, its main price series, the element it draws in and the market's tick.
 */
export type ChartOrderHost = Pick<ChartHost, 'chart' | 'main' | 'element' | 'tickSize'>;

/** An add-on draws on the host and returns the function that removes all it added. */
export type ChartAddon = (host: ChartHost, bars: readonly Candle[]) => () => void;
