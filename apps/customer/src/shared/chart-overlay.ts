import { useEffect, useRef, useState } from 'react';
import type { ChartValue } from './chart-value';
import { boxColours } from './box-colours';
import { observeResize } from './outside';

export interface CrosshairPoint {
  point?: { x: number; y: number };
  paneIndex?: number;
  time?: number;
  sourceEvent?: unknown;
}

export function pointerIn(): (param: CrosshairPoint) => boolean {
  let here = false;
  return ({ point, sourceEvent }) => {
    if (!point) here = false;
    else if (sourceEvent) here = true;
    return here;
  };
}

export interface PricePaneHost {
  chart: { panes(): ReadonlyArray<{ paneIndex(): number; getHeight(): number }> };
  main: { getPane(): { paneIndex(): number } };
}

export function pricePane(host: PricePaneHost): { index: number; top: number; height: number } {
  const index = host.main.getPane().paneIndex();
  const panes = host.chart.panes();
  let top = 0;
  for (const pane of panes) if (pane.paneIndex() < index) top += pane.getHeight() + PANE_SEPARATOR_PX;
  const height = panes.find((pane) => pane.paneIndex() === index)?.getHeight() ?? 0;
  return { index, top, height };
}

const PANE_SEPARATOR_PX = 1;

function widthOf(ask: () => number | undefined): number {
  try {
    return ask() ?? 0;
  } catch {
    return 0;
  }
}

export const scaleWidthOf = (main: { priceScale?(): { width(): number } }): number => widthOf(() => main.priceScale?.().width());

export interface PlotHost {
  element: HTMLElement;
  chart: { timeScale(): { width?(): number }; priceScale?(id: 'left' | 'right'): { width?(): number } };
  main: { priceScale(): { width(): number } };
}

export function plotWidth({ element, chart, main }: PlotHost): number {
  const alongTime = chart.timeScale().width?.() ?? 0;
  if (alongTime > 0) return alongTime;
  return element.clientWidth - widthOf(() => chart.priceScale?.('left').width?.()) - scaleWidthOf(main);
}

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
    coordinateToPrice(y: number): number | null;
    options?(): Record<string, unknown>;
    attachPrimitive?(primitive: unknown): void;
    detachPrimitive?(primitive: unknown): void;
  };
  element: HTMLElement;
}

const SCALE_PROBE_PX = [0, 100] as const;

function scaleAt(host: PricePaneHost & { main: Pick<OverlayHost['main'], 'coordinateToPrice'> }): string {
  const pane = pricePane(host);
  return [...SCALE_PROBE_PX.map((y) => String(host.main.coordinateToPrice(y))), pane.top, pane.height].join(',');
}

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
    const stopResize = observeResize(host.element, redraw);
    let scale = scaleAt(host);
    const followScale = () => {
      const now = scaleAt(host);
      if (now === scale) return;
      scale = now;
      redraw();
    };
    const views = [{ zOrder: () => 'top', renderer: () => ({ draw: followScale }) }];
    const atEachDraw = { updateAllViews: () => undefined, paneViews: () => views };
    host.main.attachPrimitive?.(atEachDraw);
    if (contextMenu) host.element.addEventListener('contextmenu', onContext);
    return () => {
      if (crosshair) host.chart.unsubscribeCrosshairMove(onMove);
      host.chart.timeScale().unsubscribeVisibleLogicalRangeChange(redraw);
      stopResize();
      host.main.detachPrimitive?.(atEachDraw);
      if (contextMenu) host.element.removeEventListener('contextmenu', onContext);
    };
  }, [host]);
  return frame;
}

export interface PriceLineSpec {
  price: ChartValue;
  token: string;
  lineWidth: number;
  lineStyle: number;
  title: string;
}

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
  margins?: { above: number; below: number };
}
type Provider = (original: () => Autoscale | null) => Autoscale | null;

export function takingIn(prices: readonly number[], under?: Provider): (original: () => Autoscale | null) => Autoscale {
  return (original) => {
    const base = under ? under(original) : original();
    const low = Math.min(...prices, base?.priceRange?.minValue ?? Infinity);
    const high = Math.max(...prices, base?.priceRange?.maxValue ?? -Infinity);
    return { ...base, priceRange: { minValue: low, maxValue: high } };
  };
}

export function clearTopOf(el: HTMLElement | null): number {
  if (!el) return 0;
  const value = getComputedStyle(el).getPropertyValue('--pc-clear-top').trim();
  if (!value.endsWith('rem')) return 0;
  const px = parseFloat(value) * parseFloat(getComputedStyle(el.ownerDocument.documentElement).getPropertyValue('font-size'));
  return Number.isFinite(px) ? px : 0;
}

export function clearingTop(above: () => number): Provider {
  return (original) => {
    const base = original();
    const band = above();
    if (!base || !(band > 0)) return base;
    return { ...base, margins: { above: Math.max(band, base.margins?.above ?? 0), below: base.margins?.below ?? 0 } };
  };
}
