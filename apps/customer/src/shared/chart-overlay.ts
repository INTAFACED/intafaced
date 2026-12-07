/**
 * Keeping what is drawn over a Lightweight Charts chart in step with it (J-charts-desk-15: orders on the venue desk's
 * chart). The chart is the library's own object, typed here by the few calls these hooks make, so they know no screen.
 *
 * - `useChartOverlay`: the pointer over the chart and its context menu reach the screen's handlers, and the screen draws
 *   again on a pan, a zoom, a resize and when the price scale or the price pane has moved (new bars rescale it; a study
 *   pane moved above or below it shifts it), read once a second: a chart that doesn't move draws nothing again. Everything is unsubscribed when the chart goes.
 * - `useChartPriceLines`: price lines on the chart's own canvas, drawn again only when their key changes, with the price
 *   scale taking every line in (`useChartPricesInView`), so a line far from the bars stays on the chart to read and to drag.
 */
import { useEffect, useRef, useState } from 'react';
import type { ChartValue } from './chart-value';
import { boxColours } from './box-colours';

export interface CrosshairPoint {
  point?: { x: number; y: number };
  paneIndex?: number;
}

export interface PricePaneHost {
  chart: { panes(): ReadonlyArray<{ paneIndex(): number; getHeight(): number }> };
  main: { getPane(): { paneIndex(): number } };
}

/**
 * Where the price pane sits in the chart, from the host's top: the panes above it (a study moved up) and their separators.
 * The library measures a pane's coordinates from that pane's own top, and the overlay is laid over the whole host.
 */
export function pricePane(host: PricePaneHost): { index: number; top: number; height: number } {
  const index = host.main.getPane().paneIndex();
  const panes = host.chart.panes();
  let top = 0;
  for (const pane of panes) if (pane.paneIndex() < index) top += pane.getHeight() + PANE_SEPARATOR_PX;
  const height = panes.find((pane) => pane.paneIndex() === index)?.getHeight() ?? 0;
  return { index, top, height };
}

/** The library draws one pixel between panes. */
const PANE_SEPARATOR_PX = 1;

export interface OverlayHost {
  chart: PricePaneHost['chart'] & {
    subscribeCrosshairMove(handler: (param: CrosshairPoint) => void): void;
    unsubscribeCrosshairMove(handler: (param: CrosshairPoint) => void): void;
    timeScale(): {
      subscribeVisibleLogicalRangeChange(handler: (range: { from: number; to: number } | null) => void): void;
      unsubscribeVisibleLogicalRangeChange(handler: (range: { from: number; to: number } | null) => void): void;
    };
  };
  main: PricePaneHost['main'] & {
    createPriceLine(options: Record<string, unknown>): unknown;
    removePriceLine(line: unknown): void;
    applyOptions(options: Record<string, unknown>): void;
    /** The price at a height in the price pane, null while the series has no bars. */
    coordinateToPrice(y: number): number | null;
    /** The series' options now: the scale answer the chart set (clearingTop) is kept under the lines' own. */
    options?(): Record<string, unknown>;
  };
  element: HTMLElement;
}

/** How often the price scale is read for a move with no event of its own: it moves as new bars arrive. */
const SCALE_READ_MS = 1000;

/** Two heights in the price pane: the prices at both stay the same exactly while the price scale hasn't moved. */
const SCALE_PROBE_PX = [0, 100] as const;

/**
 * Where the price scale and the price pane sit now, as one value to compare with the last read. The pane's top and height
 * count too: a study pane moved above or below the price pane shifts it with the scale and the host's size unchanged,
 * and every overlay places itself at the pane's top.
 */
function scaleAt(host: PricePaneHost & { main: Pick<OverlayHost['main'], 'coordinateToPrice'> }): string {
  const pane = pricePane(host);
  return [...SCALE_PROBE_PX.map((y) => String(host.main.coordinateToPrice(y))), pane.top, pane.height].join(',');
}

/**
 * Subscribes the screen's handlers to the chart's pointer and context menu while `host` is there, and returns a number
 * that changes whenever the overlay should be drawn again. A handler not given when the chart arrives is not subscribed:
 * without `onContextMenu` the chart's own menu stays, and without `onCrosshair` a pointer move draws nothing again.
 */
export function useChartOverlay(
  host: OverlayHost | null,
  handlers: { onCrosshair?: (param: CrosshairPoint) => void; onContextMenu?: (event: MouseEvent) => void },
): number {
  const [frame, setFrame] = useState(0);
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!host) return;
    let queued = false;
    const redraw = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        setFrame((n) => n + 1);
      });
    };
    const onMove = (param: CrosshairPoint) => {
      redraw();
      latest.current.onCrosshair?.(param);
    };
    const onContext = (event: MouseEvent) => {
      event.preventDefault();
      latest.current.onContextMenu?.(event);
    };
    const crosshair = latest.current.onCrosshair !== undefined;
    const contextMenu = latest.current.onContextMenu !== undefined;
    if (crosshair) host.chart.subscribeCrosshairMove(onMove);
    host.chart.timeScale().subscribeVisibleLogicalRangeChange(redraw);
    const resize = new ResizeObserver(redraw);
    resize.observe(host.element);
    let scale = scaleAt(host);
    const timer = window.setInterval(() => {
      const now = scaleAt(host);
      if (now === scale) return;
      scale = now;
      redraw();
    }, SCALE_READ_MS);
    if (contextMenu) host.element.addEventListener('contextmenu', onContext);
    return () => {
      if (crosshair) host.chart.unsubscribeCrosshairMove(onMove);
      host.chart.timeScale().unsubscribeVisibleLogicalRangeChange(redraw);
      resize.disconnect();
      window.clearInterval(timer);
      if (contextMenu) host.element.removeEventListener('contextmenu', onContext);
    };
  }, [host]);
  return frame;
}

/** One line on the chart's canvas. `token` names the colour role (`--market-up`), read from the app's theme when drawn. */
export interface PriceLineSpec {
  price: ChartValue;
  token: string;
  lineWidth: number;
  /** The library's line style: 0 solid, 2 dashed. */
  lineStyle: number;
  title: string;
}

/**
 * Draws `lines` on the chart's main series, again only when `key` changes (it must carry every value the lines draw).
 * `onDrawn`, when given, is handed the library's own lines just drawn, so what it holds can be read back from them.
 */
export function useChartPriceLines(
  host: OverlayHost | null,
  lines: readonly PriceLineSpec[],
  key: string,
  onDrawn?: (drawn: readonly unknown[]) => void,
): void {
  const latest = useRef(lines);
  latest.current = lines;
  const report = useRef(onDrawn);
  report.current = onDrawn;
  useEffect(() => {
    if (!host) return;
    const specs = latest.current;
    const colour = boxColours(host.element);
    const drawn = specs.map((line) =>
      host.main.createPriceLine({
        price: line.price,
        color: colour(line.token),
        lineWidth: line.lineWidth,
        lineStyle: line.lineStyle,
        axisLabelVisible: true,
        title: line.title,
      }),
    );
    report.current?.(drawn);
    return () => {
      for (const line of drawn) host.main.removePriceLine(line);
    };
  }, [host, key]);
  useChartPricesInView(
    host,
    lines.map((line) => line.price),
    key,
  );
}

/**
 * The price scale takes in every one of `prices` as well as the bars, so a line far from them (a stop, a target, an
 * order) stays on the chart to read and to drag; set again only when `key` changes (it must carry every price). An answer
 * the chart already gives (a band kept clear at the top, clearingTop) is kept under it, and given back after.
 */
export function useChartPricesInView(host: OverlayHost | null, prices: readonly ChartValue[], key: string): void {
  const latest = useRef(prices);
  latest.current = prices;
  useEffect(() => {
    if (!host) return;
    const held = [...latest.current];
    if (held.length === 0) return;
    const before = host.main.options?.().autoscaleInfoProvider as Provider | undefined;
    host.main.applyOptions({ autoscaleInfoProvider: takingIn(held, before) });
    return () => host.main.applyOptions({ autoscaleInfoProvider: before });
  }, [host, key]);
}

interface Autoscale {
  priceRange: { minValue: number; maxValue: number } | null;
  /** Pixels the scale leaves free above the highest and below the lowest price, beside its own margins. */
  margins?: { above: number; below: number };
}
type Provider = (original: () => Autoscale | null) => Autoscale | null;

/**
 * The price scale's range with every one of `prices` in it as well as the bars'. The library answers a null range (not
 * only a null answer) while the series has no bars yet; reading through it would throw inside the chart's paint.
 */
export function takingIn(prices: readonly number[], under?: Provider): (original: () => Autoscale | null) => Autoscale {
  return (original) => {
    const base = under ? under(original) : original();
    const low = Math.min(...prices, base?.priceRange?.minValue ?? Infinity);
    const high = Math.max(...prices, base?.priceRange?.maxValue ?? -Infinity);
    return { ...base, priceRange: { minValue: low, maxValue: high } };
  };
}

/**
 * The scale's own answer, with a band `above()` pixels tall kept free at the plot's top: no bar and no line taken into
 * view is drawn in it, so a strip laid over the plot there (the perp desk's order strip) covers nothing drawn.
 */
export function clearingTop(above: () => number): Provider {
  return (original) => {
    const base = original();
    const band = above();
    if (!base || !(band > 0)) return base;
    return { ...base, margins: { above: Math.max(band, base.margins?.above ?? 0), below: base.margins?.below ?? 0 } };
  };
}
